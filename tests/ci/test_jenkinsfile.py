"""What each branch may do in the Jenkinsfile, and what the build step pushes (docker and aws are stand-ins)."""

import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

TEXT = (Path(__file__).resolve().parents[2] / "Jenkinsfile").read_text(encoding="utf-8")
STAGES = {part.split("')", 1)[0]: part for part in TEXT.split("        stage('")[1:]}
UPSTREAM = dict(re.findall(r"^    (api|ui|uiRef):\s+'([^']+)'", TEXT, re.M))
SERVER_CONTACT = ("onServer(", "withSsh", "refreshPullSecret(", "smokeTest(", "MDS_HOST")
STAND_INS = """
docker() { cat >/dev/null </dev/null; echo "docker $*" >> calls.txt; }
aws() {
  echo "aws $*" >> calls.txt
  case "$*" in *describe-images*) echo sha256:abc ;; *get-login-password*) echo token ;; esac
}
"""


def modes(stage):
    condition = re.search(r"when \{ expression \{ (.+) \} \}", STAGES[stage]).group(1)
    return set(re.findall(r"'([a-z]+)'", condition))


def build(target):
    script = re.search(r"sh '''\n(.*?)'''", STAGES["Build & push to ECR"], re.S).group(1).replace("\\\\", "\\")
    with tempfile.TemporaryDirectory() as folder:
        env = {**os.environ, "WORKSPACE": ".", "AWS_REGION": "region", "ECR_REGISTRY": "registry", "ECR_PREFIX": "mds",
               "OAN_PREFIX": "openg2p/mds", "TARGET": target, "IMAGE_TAG": f"{target}-12345678-b1" if target else "",
               "OAN_TAG": "123456789012", "UPSTREAM_API": UPSTREAM["api"], "UPSTREAM_UI": UPSTREAM["ui"],
               "UPSTREAM_SEED": "seed:1", "UPSTREAM_UI_REF": UPSTREAM["uiRef"], "GIT_URL": "url", "GIT_COMMIT": "commit"}
        if not target:
            del env["IMAGE_TAG"]
        done = subprocess.run([shutil.which("bash") or "bash"], input=(STAND_INS + script).encode(), cwd=folder, env=env,
                              capture_output=True)
        assert done.returncode == 0, done.stderr.decode()
        calls = Path(folder, "calls.txt").read_text().splitlines()
        return calls, Path(folder, "oan-images.txt").read_text().split()


class Jenkinsfile(unittest.TestCase):
    def test_agristack_publishes_whatever_the_action_says_and_never_from_a_pull_request(self):
        body = re.search(r"def mode\(\) \{\n(.*?)\n\}", TEXT, re.S).group(1).splitlines()
        self.assertIn("env.BRANCH_NAME == PUBLISH_BRANCH && !env.CHANGE_ID) { return 'publish' }", body[0])
        self.assertIn("PUBLISH_BRANCH = 'develop_agristack'\n", TEXT)
        self.assertIn("BRANCH_ENV = [develop: 'develop', staging: 'staging']\n", TEXT)

    def test_agristack_runs_only_stages_without_the_server(self):
        running = {name for name in STAGES if "publish" in modes(name)}
        self.assertEqual(running, {"Lint", "Build & push to ECR"})
        for name in running:
            for contact in SERVER_CONTACT:
                self.assertNotIn(contact, STAGES[name])
        failure = TEXT[TEXT.index("        failure {"):]
        self.assertLess(failure.index("if (mode() in ['lint', 'publish']) { return }"), failure.index("onServer("))
        self.assertRegex(TEXT, r"cron\(env\.BRANCH_NAME in \['develop', 'staging'\] \?")

    def test_the_other_stages_run_as_before(self):
        self.assertEqual({name: modes(name) - {"publish"} for name in STAGES}, {
            "Lint": {"lint", "deploy"}, "Build & push to ECR": {"deploy"},
            "Refresh ECR pull secret": {"deploy", "rollback", "refresh"}, "Sync Ansible": {"deploy"},
            "Backup": {"backup", "deploy"}, "Deploy": {"deploy"}, "Rollback": {"rollback"},
            "Verify": {"deploy", "verify", "rollback"}})

    def test_agristack_takes_the_upstream_release_from_the_file(self):
        for name, key in (("Api", "api"), ("Ui", "ui"), ("UiRef", "uiRef")):
            self.assertRegex(TEXT, rf"def upstream{name}\(\) \{{\n    return mode\(\) == 'publish' \? UPSTREAM\.{key} :")
        for parameter, key in (("UPSTREAM_API", "api"), ("UPSTREAM_UI", "ui"), ("UPSTREAM_UI_REF", "uiRef")):
            self.assertIn(f"name: '{parameter}', defaultValue: '{UPSTREAM[key]}'", TEXT)
        self.assertIn("@sha256:", UPSTREAM["api"])
        self.assertIn("@sha256:", UPSTREAM["ui"])

    def test_agristack_pushes_two_images_under_the_pinned_name_only(self):
        calls, references = build("")
        self.assertEqual([c for c in calls if c.startswith("docker push")], [
            "docker push registry/openg2p/mds/master-data-api:123456789012",
            "docker push registry/openg2p/mds/master-data-ui:123456789012"])
        self.assertEqual(references, ["registry/openg2p/mds/master-data-api:123456789012@sha256:abc",
                                      "registry/openg2p/mds/master-data-ui:123456789012@sha256:abc"])
        self.assertFalse([c for c in calls if "repository-names mds/" in c or "db-seed" in c or "latest" in c])

    def test_develop_pushes_what_it_pushed_before(self):
        calls, references = build("develop")
        self.assertEqual([c for c in calls if c.startswith("docker push")], [
            f"docker push registry/{name}" for image in ("master-data-api", "master-data-ui", "master-data-db-seed")
            for name in (f"mds/{image}:develop-12345678-b1", f"mds/{image}:develop-latest",
                         f"openg2p/mds/{image}:123456789012")])
        self.assertEqual(len(references), 3)
        tags = "-t registry/mds/master-data-api:develop-12345678-b1 -t registry/mds/master-data-api:develop-latest " \
               "-t registry/openg2p/mds/master-data-api:123456789012 ."
        self.assertTrue([c for c in calls if c.startswith("docker build") and c.endswith(tags)])


if __name__ == "__main__":
    unittest.main()
