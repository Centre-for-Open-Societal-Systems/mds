"""What the Jenkinsfile builds on develop_agristack, and what it pushes (docker and aws are stand-ins)."""

import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

TEXT = (Path(__file__).resolve().parents[2] / "Jenkinsfile").read_text(encoding="utf-8")
RELEASE = dict(re.findall(r"^    (UPSTREAM_\w+): +'([^']+)'", TEXT, re.M))
STAND_INS = """
docker() { cat >/dev/null </dev/null; echo "docker $*" >> calls.txt; }
aws() {
  echo "aws $*" >> calls.txt
  case "$*" in *describe-images*) echo sha256:abc ;; *get-login-password*) echo token ;; esac
}
"""


class Jenkinsfile(unittest.TestCase):
    def test_agristack_builds_on_the_release_in_the_file(self):
        self.assertIn("BRANCH_ENV = [develop: 'develop', staging: 'staging', develop_agristack: 'agristack']\n", TEXT)
        self.assertIn("return env.BRANCH_NAME == 'develop_agristack' ? AGRISTACK_UPSTREAM[name] : params[name]", TEXT)
        self.assertNotIn("params.UPSTREAM", TEXT.replace("// Also the fallback when params.UPSTREAM_UI_REF", ""))
        self.assertEqual(set(RELEASE), {"UPSTREAM_API", "UPSTREAM_UI", "UPSTREAM_UI_REF", "UPSTREAM_SEED"})
        for name in ("UPSTREAM_API", "UPSTREAM_UI", "UPSTREAM_SEED"):
            self.assertRegex(RELEASE[name], r":1\.2\.0@sha256:[0-9a-f]{64}$")

    def test_no_stage_contacts_a_server(self):
        self.assertEqual(re.findall(r"^        stage\('(.+)'\)", TEXT, re.M), ["Lint", "Build & push to ECR"])
        for contact in ("sshagent", "sshUserPrivateKey", "ssh ", "ansible-playbook", "kubectl"):
            self.assertNotIn(contact, TEXT)

    def test_the_images_are_pushed_under_the_name_oan_helm_pins(self):
        script = re.search(r"DOCKER_CONFIG=.*?(?=\n {24}\'\'\')", TEXT, re.S).group(0).replace("\\\\", "\\")
        with tempfile.TemporaryDirectory() as folder:
            env = {**os.environ, **RELEASE, "WORKSPACE": ".", "AWS_REGION": "region", "ECR_REGISTRY": "registry",
                   "ECR_PREFIX": "mds", "OAN_PREFIX": "openg2p/mds", "TARGET": "agristack", "OAN_TAG": "123456789012",
                   "IMAGE_TAG": "agristack-12345678-b1", "GIT_URL": "url", "GIT_COMMIT": "commit"}
            done = subprocess.run([shutil.which("bash") or "bash"], input=(STAND_INS + "set -eu\n" + script).encode(),
                                  cwd=folder, env=env, capture_output=True)
            self.assertEqual(done.returncode, 0, done.stderr.decode())
            references = Path(folder, "oan-images.txt").read_text().split()
        self.assertEqual(references, [f"registry/openg2p/mds/{name}:123456789012@sha256:abc"
                                      for name in ("master-data-api", "master-data-ui", "master-data-db-seed")])


if __name__ == "__main__":
    unittest.main()
