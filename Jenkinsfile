// =============================================================================
// CI for the MDS images (OpenG2P Master Data Service).
//
// develop, staging, develop_agristack -> lint, build and push the images to ECR (automatic)
// anything else (main, feature branches, PRs) -> lint only
//
// Nothing is deployed from here. MDS runs in Commons (namespace "commons"), and the oan-helm repository
// deploys it from the image digests in environments/<env>/values/commons-services.yaml. To release a build,
// copy its references from the archived oan-images.txt into that file.
//
// Images, pushed as <registry>/mds/<name>:<env>-<commit>-b<build> and, for oan-helm, as
// <registry>/openg2p/mds/<name>:<first 12 characters of the commit>:
//   master-data-ui       upstream UI source at UPSTREAM_UI_REF + this repo's ui/overrides (docker/ui.Dockerfile)
//   master-data-api      official API image plus the COSS hook sitecustomize.py (docker/api.Dockerfile)
//   master-data-db-seed  official seed image, re-published unchanged
//
// docker_proxy.py / docker_proxy.js are local-only (compose) and are not shipped.
//
// Jenkins setup:
//   - Multibranch Pipeline job on this repository
//   - AWS credential for ECR. AWS_CREDENTIALS lists the IDs to try, first found wins;
//     each may be "Username with password" (access key id / secret access key) or
//     "AWS Credentials". Default: aws-mds-ecr, then the shared aws-ecr-creds.
//     Needs ecr:GetAuthorizationToken and push/pull on the repositories "mds/*".
//     Leave AWS_CREDENTIALS empty to use the agent's own IAM role.
//   - Linux agent with docker, aws CLI v2, python3 (node optional)
// =============================================================================

// No "def": script bindings, so they are visible inside the declarative stages.
BRANCH_ENV = [develop: 'develop', staging: 'staging', develop_agristack: 'agristack']
// develop_agristack always builds on upstream release 1.2.0: a parameter value stored in Jenkins cannot win.
AGRISTACK_UPSTREAM = [
    UPSTREAM_API:    'openg2p/master-data-api:1.2.0@sha256:0ac3ef12ad825f10364147174c2b40543ea1a669d3b042dccfd1337b96fbea44',
    UPSTREAM_UI:     'openg2p/master-data-ui:1.2.0@sha256:01a17049fb51a8cf29f6dad302e5c69ef021dc8261950503f38668af5caea04d',
    UPSTREAM_UI_REF: '139fd47bd14d0901edbde9f9d37bda4d5f4acbfe',
    UPSTREAM_SEED:   'openg2p/master-data-db-seed:1.2.0@sha256:c1e34da6ad06ad4e0437c3cbff14a7ff869d4e0069b0601090431dc666d8bfb4',
]
// Upstream OpenG2P/master-data-service commit of 0.0.0-develop.130 (the UI overrides are built on it).
// Also the fallback when params.UPSTREAM_UI_REF is null: the first build after a parameter is added.
UPSTREAM_UI_REF_DEFAULT = '8ca7f136f38ed17f124ed77d2b697c36c72d11a0'

def upstream(String name) {
    return env.BRANCH_NAME == 'develop_agristack' ? AGRISTACK_UPSTREAM[name] : params[name]
}

def upstreamUiRef() {
    return upstream('UPSTREAM_UI_REF') ?: UPSTREAM_UI_REF_DEFAULT
}

def targetEnv() {
    return BRANCH_ENV[env.BRANCH_NAME]
}

// lint | build
def mode() {
    return targetEnv() ? 'build' : 'lint'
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

// Sets env.ECR_REGISTRY from the AWS account of the credentials in use.
def resolveRegistry() {
    if (!env.ECR_REGISTRY) {
        def account = sh(returnStdout: true,
                         script: 'aws sts get-caller-identity --query Account --output text').trim()
        env.ECR_REGISTRY = "${account}.dkr.ecr.${env.AWS_REGION}.amazonaws.com"
    }
}

pipeline {
    agent any

    options {
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '30'))
        timeout(time: 90, unit: 'MINUTES')
    }

    // The org repo has no Jenkins webhook, so the build branches poll for new commits.
    triggers {
        pollSCM(env.BRANCH_NAME in ['develop', 'staging', 'develop_agristack'] ? 'H/5 * * * *' : '')
    }

    parameters {
        // Upstream OpenG2P master-data-service 0.0.0-develop.130. Move these together: the UI overrides
        // are built on UPSTREAM_UI_REF and call the API of the same version.
        string(name: 'UPSTREAM_API', defaultValue: 'openg2p/master-data-api:0.0.0-develop.130', trim: true,
               description: 'official API image to re-publish in ECR')
        string(name: 'UPSTREAM_UI', defaultValue: 'openg2p/master-data-ui:0.0.0-develop.130', trim: true,
               description: 'official UI image of the same version (recorded as the base name only)')
        string(name: 'UPSTREAM_UI_REF', defaultValue: '8ca7f136f38ed17f124ed77d2b697c36c72d11a0', trim: true,
               description: 'OpenG2P/master-data-service commit whose master-data-ui source the overrides are built on (develop.130)')
        string(name: 'UPSTREAM_SEED', defaultValue: 'openg2p/master-data-db-seed:0.0.0-develop.130', trim: true,
               description: 'Seed (country-pack loader) image to re-publish in ECR')
    }

    environment {
        AWS_REGION      = 'ap-south-1'
        AWS_CREDENTIALS = 'aws-mds-ecr,aws-ecr-creds'
        ECR_PREFIX      = 'mds'
    }

    stages {
        stage('Lint') {
            steps {
                script {
                    [upstream('UPSTREAM_API'), upstream('UPSTREAM_UI'), upstream('UPSTREAM_SEED')].each { img ->
                        if (!(img ==~ /^[A-Za-z0-9._\/:@-]+$/)) {
                            error "Invalid image reference: '${img}'"
                        }
                    }
                    if (!(upstreamUiRef() ==~ /^[0-9a-f]{7,40}$/)) {
                        error "UPSTREAM_UI_REF must be a commit SHA, not '${upstreamUiRef()}'"
                    }
                    currentBuild.description = mode() == 'lint' ? 'lint only' : "build -> ${targetEnv()}"
                }
                sh '''
                    set -e
                    python3 -m py_compile *.py && echo "python: OK"
                    bash -n ci/ecr-pull-secret.sh && bash -n ci/sync-ansible.sh && echo "ci scripts: OK"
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

        stage('Build & push to ECR') {
            when { expression { mode() == 'build' } }
            steps {
                script {
                    env.IMAGE_TAG = "${targetEnv()}-${env.GIT_COMMIT.take(8)}-b${env.BUILD_NUMBER}"
                    env.OAN_TAG = env.GIT_COMMIT.take(12)
                    currentBuild.description = "build -> ${targetEnv()} (${env.IMAGE_TAG})"
                }
                withAws {
                    script { resolveRegistry() }
                    withEnv(["TARGET=${targetEnv()}", "UPSTREAM_API=${upstream('UPSTREAM_API')}",
                             "UPSTREAM_UI=${upstream('UPSTREAM_UI')}", "UPSTREAM_SEED=${upstream('UPSTREAM_SEED')}",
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
    }

    post {
        always {
            sh 'rm -rf .docker-ecr'
        }
    }
}
