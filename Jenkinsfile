// =============================================================================
// CI/CD for the standalone MDS (OpenG2P Master Data Service).
//
// Branch -> environment on the MDS-dev-staging server (single-node RKE2):
//   develop  -> namespace "develop"  https://mds-dev.oanstaging.com      (automatic)
//   staging  -> namespace "staging"  https://mds-staging.oanstaging.com  (automatic)
//   main     -> publish (automatic, nothing is built or deployed): the master-data images Commons staging runs
//               become main's, by digest (stage 'Publish from main' below)
//   anything else (feature branches, PRs) -> lint only, nothing is built or deployed
//
// Publish (main): ci/check_promotion.sh main requires main's tree to be the tree of a staging commit (main changes
// only by a staging -> main merge commit). ci/commons_staging_pins.py reads the master-data-ui and master-data-api
// digests oan-helm pins for Commons staging (environments/staging/values/commons-services.yaml), the artifacts UAT
// ran, and ci/promote_main.py tags those very manifests <registry>/openg2p/mds/<name>:main-<commit12> after checking
// each image's org.opencontainers.image.revision has main's tree. Same digest, no rebuild; a tag is never moved. The
// references are archived as oan-images-main.json, for oan-helm to pin; Commons is deployed only by oan-helm's job.
//
// A deploy:
//   1. lints the Python/JS files and docker-compose.yml
//   2. builds and PUSHES to Amazon ECR (<registry>/mds/<name>:<env>-<commit>-b<build>):
//        master-data-ui       upstream UI source at UPSTREAM_UI_REF + this repo's ui/overrides (docker/ui.Dockerfile)
//        master-data-api      official API image plus the COSS hook sitecustomize.py (docker/api.Dockerfile)
//        master-data-db-seed  official seed image, re-published unchanged
//      The same images are also pushed with the OAN naming that oan-helm pins
//      (<registry>/openg2p/mds/<name>:<first 12 characters of the commit>, used with @sha256:<digest>);
//      the references with digests are archived as oan-images.txt.
//   3. refreshes the "ecr-pull" secret on the cluster so it can PULL from ECR
//      (ci/ecr-pull-secret.sh; ECR tokens last 12h, so a timer refreshes it every 6h too)
//   4. replaces the environment's Ansible tree on the server with deploy/ansible/ from this
//      commit (ci/sync-ansible.sh: drift report, backup, then a symlink swap; each environment
//      has its own tree ~/MDS-service/ansible-<env>, so develop never changes what staging runs)
//   5. backs up and runs the Ansible playbooks from that tree with the ECR image references:
//      03-deploy-mds.yml -> verify.yml, then an HTTPS smoke test
//
// docker_proxy.py / docker_proxy.js are local-only (compose) and are not shipped.
//
// Jenkins setup:
//   - Multibranch Pipeline job on this repository
//   - Credential "mds-dev-staging-ssh" (SSH Username with private key), user "ubuntu"
//   - AWS credential for ECR. AWS_CREDENTIALS lists the IDs to try, first found wins;
//     each may be "Username with password" (access key id / secret access key) or
//     "AWS Credentials". Default: aws-mds-ecr, then the shared aws-ecr-creds.
//     Needs ecr:GetAuthorizationToken and push/pull on the repositories "mds/*".
//     Leave AWS_CREDENTIALS empty to use the agent's own IAM role.
//   - Linux agent with docker, aws CLI v2, ssh, tar, curl, python3 (node optional)
//   - The server's security group must allow SSH (22) from the Jenkins agent
// =============================================================================

// No "def": script bindings, so they are visible inside the declarative stages.
BRANCH_ENV = [develop: 'develop', staging: 'staging']
// Upstream OpenG2P/master-data-service commit of 0.0.0-develop.130 (the UI overrides are built on it).
// Also the fallback when params.UPSTREAM_UI_REF is null: the first build after a parameter is added.
UPSTREAM_UI_REF_DEFAULT = '8ca7f136f38ed17f124ed77d2b697c36c72d11a0'

def upstreamUiRef() {
    return params.UPSTREAM_UI_REF ?: UPSTREAM_UI_REF_DEFAULT
}
HOSTS = [
    develop: [ui: 'mds-dev.oanstaging.com', api: 'mds-api-dev.oanstaging.com'],
    staging: [ui: 'mds-staging.oanstaging.com', api: 'mds-api-staging.oanstaging.com'],
]

def targetEnv() {
    return BRANCH_ENV[env.BRANCH_NAME]
}

def isTimer() {
    return !currentBuild.getBuildCauses('hudson.triggers.TimerTrigger$TimerTriggerCause').isEmpty()
}

// lint | publish (main) | refresh (timer: only renew the ECR pull secret) | deploy | verify | backup | rollback
def mode() {
    if (env.BRANCH_NAME == 'main' && !env.CHANGE_ID) { return 'publish' }
    if (!targetEnv()) { return 'lint' }
    if (isTimer())    { return 'refresh' }
    return params.ACTION
}

// Binding for one AWS credential, by its kind in Jenkins.
def awsBinding(String id, String kind) {
    if (kind == 'aws') {
        return [$class: 'AmazonWebServicesCredentialsBinding', credentialsId: id,
                accessKeyVariable: 'AWS_ACCESS_KEY_ID', secretKeyVariable: 'AWS_SECRET_ACCESS_KEY']
    }
    return usernamePassword(credentialsId: id, usernameVariable: 'AWS_ACCESS_KEY_ID',
                            passwordVariable: 'AWS_SECRET_ACCESS_KEY')
}

// Finds the first AWS_CREDENTIALS entry that exists, once per build.
// The probe has an empty body, so only a missing/mistyped credential is caught here.
def resolveAwsCredential() {
    if (env.AWS_CRED_FOUND) { return }
    for (String rawId : env.AWS_CREDENTIALS.tokenize(',')) {
        def id = rawId.trim()
        for (String kind : ['userpass', 'aws']) {
            try {
                withCredentials([awsBinding(id, kind)]) { }
                env.AWS_CRED_FOUND = "${id}|${kind}"
                echo "AWS credential: ${id} (${kind == 'aws' ? 'AWS Credentials' : 'Username with password'})"
                return
            } catch (org.jenkinsci.plugins.workflow.steps.FlowInterruptedException abort) {
                throw abort                     // build aborted: don't keep probing
            } catch (err) {
                echo "AWS credential ${id} as ${kind}: not usable (${err.message})"
            }
        }
    }
    error "None of the AWS credentials [${env.AWS_CREDENTIALS}] exist in Jenkins (System > Global credentials)."
}

def withAws(Closure body) {
    if (!env.AWS_CREDENTIALS) { body(); return }
    resolveAwsCredential()
    def found = env.AWS_CRED_FOUND.tokenize('|')
    withCredentials([awsBinding(found[0], found[1])]) { body() }
}

def withSsh(Closure body) {
    withCredentials([sshUserPrivateKey(credentialsId: env.SSH_CREDENTIALS,
                                       keyFileVariable: 'SSH_KEY', usernameVariable: 'SSH_USER')]) { body() }
}

// Sets env.ECR_REGISTRY from the AWS account of the credentials in use.
def resolveRegistry() {
    if (!env.ECR_REGISTRY) {
        def account = sh(returnStdout: true,
                         script: 'aws sts get-caller-identity --query Account --output text').trim()
        env.ECR_REGISTRY = "${account}.dkr.ecr.${env.AWS_REGION}.amazonaws.com"
    }
}

// Runs a bash script on the server inside the Ansible venv, from the environment's own tree
// ~/MDS-service/ansible-<env> (made by the Sync Ansible stage). Until the first deploy creates
// it, the old shared tree ~/MDS-service/ansible is used.
def onServer(String script) {
    writeFile file: '.remote.sh', text: """set -euo pipefail
source ~/.venvs/ansible/bin/activate
T=~/MDS-service/ansible-${targetEnv()}
if [ ! -d "\$T" ]; then
  echo "\$T does not exist yet (the first deploy creates it): using ~/MDS-service/ansible"
  T=~/MDS-service/ansible
fi
cd "\$T"
export KUBECONFIG=~/.kube/config PATH=\$PATH:/var/lib/rancher/rke2/bin
V="--vault-password-file \$HOME/.mds_vault_pass"
${script}
"""
    withSsh {
        sh 'ssh -i "$SSH_KEY" $SSH_OPTS "$SSH_USER@$MDS_HOST" "bash -s" < .remote.sh'
    }
}

// Gives the namespace a fresh ECR pull secret. The token goes over ssh stdin only.
def refreshPullSecret(String ns) {
    withAws {
        resolveRegistry()
        withSsh {
            withEnv(["NS=${ns}"]) {
                sh '''
                    tr -d '\\r' < ci/ecr-pull-secret.sh \
                      | ssh -i "$SSH_KEY" $SSH_OPTS "$SSH_USER@$MDS_HOST" 'cat > ~/.mds-ecr-pull-secret.sh && chmod 700 ~/.mds-ecr-pull-secret.sh'
                    aws ecr get-login-password --region "$AWS_REGION" \
                      | ssh -i "$SSH_KEY" $SSH_OPTS "$SSH_USER@$MDS_HOST" "bash ~/.mds-ecr-pull-secret.sh $ECR_REGISTRY $NS"
                '''
            }
        }
    }
}

// Waits until the API /ping and the UI /en answer through the ingress.
// --resolve pins the names to the server IP, so the check does not depend on DNS caches.
// The server IP is looked up from MDS_HOST each run (it changes when the EC2 instance restarts).
def smokeTest(Map hosts) {
    sh """
        MDS_IP=\$(getent hosts "\$MDS_HOST" | awk '{print \$1; exit}')
        [ -n "\$MDS_IP" ] || { echo "cannot resolve \$MDS_HOST"; exit 1; }
        for url in https://${hosts.api}/ping https://${hosts.ui}/en; do
          host=\$(echo "\$url" | cut -d/ -f3)
          for i in \$(seq 1 20); do
            code=\$(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 \
                     --resolve "\$host:443:\$MDS_IP" "\$url" || true)
            case "\$code" in 200|302|307|308) echo "OK  \$url -> \$code"; continue 2 ;; esac
            echo "... \$url -> \$code (attempt \$i/20)"; sleep 15
          done
          echo "FAIL \$url"; exit 1
        done
    """
}

pipeline {
    agent any

    options {
        disableConcurrentBuilds()          // one 2-vCPU node, one Ansible run at a time
        buildDiscarder(logRotator(numToKeepStr: '30'))
        timeout(time: 90, unit: 'MINUTES')
    }

    // The org repo has no Jenkins webhook, so the deploy branches poll for new commits.
    // The timer only renews the ECR pull secret (tokens expire after 12h).
    triggers {
        pollSCM(env.BRANCH_NAME in ['develop', 'staging'] ? 'H/5 * * * *' : '')
        cron(env.BRANCH_NAME in ['develop', 'staging'] ? 'H */6 * * *' : '')
    }

    parameters {
        choice(name: 'ACTION', choices: ['deploy', 'verify', 'backup', 'rollback'],
               description: '''Only on the develop / staging branches (a push always runs "deploy").
deploy   = lint, build + push images to ECR, sync deploy/ansible/, backup, deploy from ECR, verify, smoke test
verify   = verify.yml + smoke test
backup   = backup.yml (in-cluster job + pg_dump kept on the server, newest 5)
rollback = kubectl rollout undo of mds-api and mds-ui''')
        // Upstream OpenG2P master-data-service 0.0.0-develop.130. Move these together: the UI overrides
        // are built on UPSTREAM_UI_REF and call the API of the same version.
        string(name: 'UPSTREAM_API', defaultValue: 'openg2p/master-data-api:0.0.0-develop.130', trim: true,
               description: 'deploy: official API image to re-publish in ECR')
        string(name: 'UPSTREAM_UI', defaultValue: 'openg2p/master-data-ui:0.0.0-develop.130', trim: true,
               description: 'deploy: official UI image of the same version (recorded as the base name only)')
        string(name: 'UPSTREAM_UI_REF', defaultValue: '8ca7f136f38ed17f124ed77d2b697c36c72d11a0', trim: true,
               description: 'deploy: OpenG2P/master-data-service commit whose master-data-ui source the overrides are built on (develop.130)')
        string(name: 'UPSTREAM_SEED', defaultValue: 'openg2p/master-data-db-seed:0.0.0-develop.130', trim: true,
               description: 'deploy: seed (country-pack loader) image to re-publish in ECR. To seed (SEED_AFTER_DEPLOY) it must be the COSS image with the ETH-OAN pack: <registry>/eoan/openg2p-data/master-data-db-seed:<version>-develop.<build> (dist/image.json of the openg2p-data develop build)')
        booleanParam(name: 'BACKUP_BEFORE_DEPLOY', defaultValue: true,
                     description: 'deploy: run backup.yml first')
        booleanParam(name: 'SYNC_ANSIBLE', defaultValue: true,
                     description: 'deploy: replace the server tree ~/MDS-service/ansible-<env> with deploy/ansible/ of this commit (server-only files are kept; the old tree is backed up)')
        booleanParam(name: 'SEED_AFTER_DEPLOY', defaultValue: false,
                     description: 'deploy: run 04-seed-catalogs (COSS ETH-OAN pack from UPSTREAM_SEED; unchanged lists are skipped, changed ones become DRAFTs)')
    }

    environment {
        // Route 53 name of the MDS-dev-staging server; follows the instance's public IP.
        MDS_HOST        = 'mds-dev.oanstaging.com'
        SSH_CREDENTIALS = 'mds-dev-staging-ssh'
        SSH_OPTS        = '-o StrictHostKeyChecking=accept-new -o BatchMode=yes -o ServerAliveInterval=30'
        AWS_REGION      = 'ap-south-1'
        AWS_CREDENTIALS = 'aws-mds-ecr,aws-ecr-creds'
        ECR_PREFIX      = 'mds'
    }

    stages {
        stage('Lint') {
            when { expression { mode() in ['lint', 'deploy', 'publish'] } }
            steps {
                script {
                    [params.UPSTREAM_API, params.UPSTREAM_UI, params.UPSTREAM_SEED].each { img ->
                        if (!(img ==~ /^[A-Za-z0-9._\/:@-]+$/)) {
                            error "Invalid image reference: '${img}'"
                        }
                    }
                    // ETH-OAN (all COSS reference data) is only in the COSS seed image; OpenG2P's
                    // image would fail the seed job with "pack not found" after the deploy.
                    if (mode() == 'deploy' && params.SEED_AFTER_DEPLOY && !params.UPSTREAM_SEED.contains('/eoan/openg2p-data/master-data-db-seed:')) {
                        error "SEED_AFTER_DEPLOY loads the ETH-OAN pack, which only the COSS seed image has: set UPSTREAM_SEED to <registry>/eoan/openg2p-data/master-data-db-seed:<tag>, not '${params.UPSTREAM_SEED}'"
                    }
                    if (!(upstreamUiRef() ==~ /^[0-9a-f]{7,40}$/)) {
                        error "UPSTREAM_UI_REF must be a commit SHA, not '${upstreamUiRef()}'"
                    }
                    currentBuild.description = mode() == 'lint' ? 'lint only' : mode() == 'publish' ? 'publish main' : "${mode()} -> ${targetEnv()}"
                }
                sh '''
                    set -e
                    python3 -m py_compile *.py && echo "python: OK"
                    bash -n ci/ecr-pull-secret.sh && bash -n ci/sync-ansible.sh && bash -n ci/check_promotion.sh && echo "ci scripts: OK"
                    python3 -m unittest discover -s ci -p 'test_*.py' && echo "ci tests: OK"
                    # The API image carries the root hook; the server copy must be the same file.
                    cmp sitecustomize.py deploy/ansible/files/mds-hooks/sitecustomize.py && echo "hook copies: OK"
                    if command -v node >/dev/null 2>&1; then
                      for f in *.js; do node --check "$f"; done && echo "node: OK"
                    else
                      echo "node not available on this agent, skipping JS check"
                    fi
                    if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
                      docker compose -f docker-compose.yml config -q && echo "compose: OK"
                    else
                      echo "docker compose not available on this agent, skipping compose check"
                    fi
                '''
            }
        }

        stage('Promotion path') {
            // develop -> staging -> main only (ci/check_promotion.sh); a pull request from elsewhere fails here.
            when { changeRequest() }
            steps {
                // A fork's branch may be called staging too: only this repository's branches count.
                withEnv(["PROMOTION_HEAD=${env.CHANGE_FORK ? 'fork' : env.CHANGE_BRANCH}"]) {
                    sh 'bash ci/check_promotion.sh pull-request "$CHANGE_TARGET" "$PROMOTION_HEAD"'
                }
            }
        }

        // main: no build and no deploy. The master-data images Commons staging runs (by digest) become main's.
        stage('Publish from main') {
            when { expression { mode() == 'publish' } }
            steps {
                sh 'bash ci/check_promotion.sh main'
                withAws {
                    script { resolveRegistry() }
                    sh '''
                        set -eu
                        images=$(python3 ci/commons_staging_pins.py)
                        echo "Commons staging runs:"; printf '  %s\\n' $images
                        python3 ci/promote_main.py promote --out oan-images-main.json $images
                    '''
                }
                archiveArtifacts artifacts: 'reports/release.json, oan-images-main.json', fingerprint: true
                script {
                    currentBuild.description = 'publish main ' + sh(returnStdout: true, script: 'git rev-parse --short=12 HEAD').trim() +
                        ': pin oan-images-main.json in oan-helm'
                }
            }
        }

        stage('Build & push to ECR') {
            when { expression { mode() == 'deploy' } }
            steps {
                script {
                    env.IMAGE_TAG = "${targetEnv()}-${env.GIT_COMMIT.take(8)}-b${env.BUILD_NUMBER}"
                    env.OAN_TAG = env.GIT_COMMIT.take(12)
                    currentBuild.description = "deploy -> ${targetEnv()} (${env.IMAGE_TAG})"
                }
                withAws {
                    script { resolveRegistry() }
                    withEnv(["TARGET=${targetEnv()}", "UPSTREAM_API=${params.UPSTREAM_API}",
                             "UPSTREAM_UI=${params.UPSTREAM_UI}", "UPSTREAM_SEED=${params.UPSTREAM_SEED}",
                             "UPSTREAM_UI_REF=${upstreamUiRef()}", "OAN_PREFIX=openg2p/mds"]) {
                        sh '''
                            set -eu
                            # Private docker config: the ECR login never touches the agent's ~/.docker.
                            export DOCKER_CONFIG="$WORKSPACE/.docker-ecr"
                            mkdir -p "$DOCKER_CONFIG"
                            aws ecr get-login-password --region "$AWS_REGION" \
                              | docker login --username AWS --password-stdin "$ECR_REGISTRY"

                            for name in master-data-api master-data-ui master-data-db-seed; do
                              for repo in "$ECR_PREFIX/$name" "$OAN_PREFIX/$name"; do
                                if ! aws ecr describe-repositories --region "$AWS_REGION" \
                                       --repository-names "$repo" >/dev/null 2>&1; then
                                  aws ecr create-repository --region "$AWS_REGION" --repository-name "$repo" \
                                    --image-scanning-configuration scanOnPush=true >/dev/null
                                  aws ecr put-lifecycle-policy --region "$AWS_REGION" --repository-name "$repo" \
                                    --lifecycle-policy-text '{"rules":[{"rulePriority":1,"description":"keep the newest 30 images","selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":30},"action":{"type":"expire"}}]}' >/dev/null
                                  echo "created ECR repository $repo"
                                fi
                              done
                            done
                            : > oan-images.txt

                            # build <repo> <dockerfile> <upstream image>
                            build() {
                              ref="$ECR_REGISTRY/$ECR_PREFIX/$1"
                              oan="$ECR_REGISTRY/$OAN_PREFIX/$1"
                              docker build --pull -f "$2" --build-arg BASE_IMAGE="$3" \
                                --build-arg BASE_IMAGE_VERSION="$UPSTREAM_UI_REF" \
                                --label org.opencontainers.image.source="$GIT_URL" \
                                --label org.opencontainers.image.revision="$GIT_COMMIT" \
                                --label org.opencontainers.image.base.name="$3" \
                                -t "$ref:$IMAGE_TAG" -t "$ref:$TARGET-latest" -t "$oan:$OAN_TAG" .
                              docker push "$ref:$IMAGE_TAG"
                              docker push "$ref:$TARGET-latest"
                              docker push "$oan:$OAN_TAG"
                              digest=$(aws ecr describe-images --region "$AWS_REGION" --repository-name "$OAN_PREFIX/$1" \
                                         --image-ids imageTag="$OAN_TAG" --query 'imageDetails[0].imageDigest' --output text)
                              echo "$oan:$OAN_TAG@$digest" | tee -a oan-images.txt
                              docker rmi "$ref:$IMAGE_TAG" "$ref:$TARGET-latest" "$oan:$OAN_TAG" >/dev/null || true
                            }
                            build master-data-api     docker/api.Dockerfile    "$UPSTREAM_API"
                            build master-data-ui      docker/ui.Dockerfile     "$UPSTREAM_UI"
                            build master-data-db-seed docker/mirror.Dockerfile "$UPSTREAM_SEED"

                            docker logout "$ECR_REGISTRY" >/dev/null
                            rm -rf "$DOCKER_CONFIG"
                        '''
                    }
                }
                archiveArtifacts artifacts: 'oan-images.txt', fingerprint: true
            }
        }

        stage('Refresh ECR pull secret') {
            when { expression { mode() in ['deploy', 'rollback', 'refresh'] } }
            steps {
                refreshPullSecret(targetEnv())
            }
        }

        // The playbooks, templates and hooks run from the server's copy of deploy/ansible/, so
        // this comes before Backup (backup.yml runs from it too) and Deploy.
        // ci/sync-ansible.sh prints what changes, backs up the current tree to
        // ~/MDS-service-backups, carries the server-only files over (vault.yml files,
        // inventory/hosts.ini, .vault_pass, artifacts/, collections/) and swaps the new tree in.
        stage('Sync Ansible') {
            when { expression { mode() == 'deploy' && params.SYNC_ANSIBLE != false } }
            steps {
                withSsh {
                    withEnv(["TARGET=${targetEnv()}"]) {
                        sh '''
                            tr -d '\\r' < ci/sync-ansible.sh \
                              | ssh -i "$SSH_KEY" $SSH_OPTS "$SSH_USER@$MDS_HOST" 'cat > ~/.mds-sync-ansible.sh && chmod 700 ~/.mds-sync-ansible.sh'
                            tar -C deploy -czf - \
                                --exclude='ansible/environments/*/vault.yml' \
                                --exclude='ansible/inventory/group_vars/all/vault.yml' \
                                --exclude='ansible/inventory/hosts.ini' \
                                --exclude='ansible/.vault_pass' \
                                --exclude='ansible/artifacts' \
                                --exclude='ansible/collections' \
                                ansible \
                              | ssh -i "$SSH_KEY" $SSH_OPTS "$SSH_USER@$MDS_HOST" "bash ~/.mds-sync-ansible.sh $TARGET"
                        '''
                    }
                }
            }
        }

        stage('Backup') {
            when { expression { mode() == 'backup' || (mode() == 'deploy' && params.BACKUP_BEFORE_DEPLOY) } }
            steps {
                onServer("""
ansible-playbook playbooks/backup.yml -e mds_env=${targetEnv()} \$V
ls -1t artifacts/backups/${targetEnv()}/*.dump 2>/dev/null | tail -n +6 | xargs -r rm -f
""")
            }
        }

        stage('Deploy') {
            when { expression { mode() == 'deploy' } }
            steps {
                script {
                    def repo = "${env.ECR_REGISTRY}/${env.ECR_PREFIX}"
                    def images = " -e mds_api_image=${repo}/master-data-api:${env.IMAGE_TAG}" +
                                 " -e mds_ui_image=${repo}/master-data-ui:${env.IMAGE_TAG}" +
                                 " -e mds_seed_image=${repo}/master-data-db-seed:${env.IMAGE_TAG}" +
                                 " -e mds_image_pull_policy=IfNotPresent"    // tags are unique per build
                    onServer("ansible-playbook playbooks/03-deploy-mds.yml -e mds_env=${targetEnv()}${images} \$V")
                    if (params.SEED_AFTER_DEPLOY) {
                        onServer("ansible-playbook playbooks/04-seed-catalogs.yml -e mds_env=${targetEnv()}${images} \$V")
                    }
                }
            }
        }

        stage('Rollback') {
            when { expression { mode() == 'rollback' } }
            steps {
                onServer("""
kubectl -n ${targetEnv()} rollout undo deploy/mds-api
kubectl -n ${targetEnv()} rollout undo deploy/mds-ui
kubectl -n ${targetEnv()} rollout status deploy/mds-api --timeout=10m
kubectl -n ${targetEnv()} rollout status deploy/mds-ui  --timeout=10m
""")
                echo "Rolled back ${targetEnv()} to the previous ECR image. The next deploy rolls forward again " +
                     "unless the change is reverted in git. If a DB migration ran, restore the pre-deploy dump (RUNBOOK 13.3)."
            }
        }

        stage('Verify') {
            when { expression { mode() in ['deploy', 'verify', 'rollback'] } }
            steps {
                onServer("ansible-playbook playbooks/verify.yml -e mds_env=${targetEnv()} -e verify_external=false \$V")
                smokeTest(HOSTS[targetEnv()])
            }
        }
    }

    post {
        failure {
            script {
                if (mode() in ['lint', 'publish']) { return }
                try {
                    onServer("""
kubectl describe node | sed -n '/Allocated resources/,/Events/p' || true
kubectl -n ${targetEnv()} get pods -o wide || true
kubectl -n ${targetEnv()} get events --sort-by=.lastTimestamp | tail -n 25 || true
kubectl -n ${targetEnv()} logs deploy/mds-ui -c ui --tail=40 || true
""")
                } catch (err) {
                    echo "Diagnostics failed: ${err}"
                }
            }
        }
        always {
            sh 'rm -rf .remote.sh .docker-ecr'
        }
    }
}
