#!/usr/bin/env bash
# Build and deploy a credential-free local AgentEval stack to a dedicated Kind cluster.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
backend="$root/evaluation-backend"
name=${KIND_CLUSTER_NAME:-agenteval}
context="kind-$name"
tag=${AGENTEVAL_IMAGE_TAG:-local-$(date -u +%Y%m%d%H%M%S)}
namespace=evaluation

for command in docker kind kubectl python3; do
  command -v "$command" >/dev/null || { echo "Missing dependency: $command" >&2; exit 1; }
done
[[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ && "$tag" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] ||
  { echo 'Invalid Kind cluster name or image tag.' >&2; exit 1; }
[[ -f "$backend/Dockerfile.worker" ]] ||
  { echo 'Clone the evaluation_backend repository into evaluation-backend/ first.' >&2; exit 1; }
docker info >/dev/null

if ! kind get clusters | grep -Fxq "$name"; then
  kind create cluster --name "$name" --wait 180s
fi
kube() { kubectl --context "$context" -n "$namespace" "$@"; }
deploy="$backend/deploy/kubernetes"

if [[ ${AGENTEVAL_SKIP_BUILD:-0} != 1 ]]; then
  docker build -f "$backend/Dockerfile.worker" -t "evaluation-worker:$tag" "$backend"
  docker build -f "$backend/deploy/Dockerfile.mock-guardrail" -t "evaluation-mock-guardrail:$tag" "$backend"
  docker build -f "$root/web/Dockerfile.evaluation" -t "evaluation-ui:$tag" "$root/web"
fi
es_image=$(sed -nE 's/^[[:space:]]*image:[[:space:]]+([^[:space:]]+).*$/\1/p' "$deploy/elasticsearch.yaml")
if ! docker image inspect "$es_image" >/dev/null 2>&1; then
  es_source=${AGENTEVAL_ES_SOURCE:-$es_image}
  docker pull "$es_source"
  if [[ "$es_source" != "$es_image" ]]; then
    docker tag "$es_source" "$es_image"
  fi
fi
kind load docker-image --name "$name" "evaluation-worker:$tag" "evaluation-mock-guardrail:$tag" "evaluation-ui:$tag" "$es_image"

kube create namespace "$namespace" --dry-run=client -o yaml | kube apply -f -
if ! kube get configmap evaluation-model-registry >/dev/null 2>&1; then
  kube create configmap evaluation-model-registry --from-literal=models.json='{}'
fi
# Generate internal credentials on the first deployment. Never overwrite existing Secrets.
create_local_secret() {
  local secret=$1
  shift
  if ! kube get secret "$secret" >/dev/null 2>&1; then
    python3 - "$secret" "$@" <<'PY' | kube create -f -
import base64
import json
import secrets
import sys

print(json.dumps({
    "apiVersion": "v1", "kind": "Secret", "metadata": {"name": sys.argv[1]},
    "type": "Opaque",
    "data": {key: base64.b64encode(secrets.token_urlsafe(32).encode()).decode() for key in sys.argv[2:]},
}))
PY
  fi
}
create_local_secret evaluation-credentials EVAL_TRIGGER_TOKEN EVAL_MODEL_RESOLVER_TOKEN
create_local_secret evaluation-mock-guardrail token
if ! kube get configmap evaluation-guardrails >/dev/null 2>&1; then
  kube apply -f "$deploy/guardrails.yaml"
fi

kube apply -f "$deploy/elasticsearch.yaml" -f "$deploy/uploads.yaml"
kube rollout status statefulset/evaluation-es --timeout=300s
sed -E "s|^([[:space:]]*image:[[:space:]]*)evaluation-mock-guardrail:[^[:space:]]+|\1evaluation-mock-guardrail:$tag|" \
  "$deploy/mock-guardrail.yaml" | kube apply -f -
kube rollout status deployment/evaluation-mock-guardrail --timeout=180s

ssh_name='""'
ssh_key='""'
ssh_hosts='""'
if kube get secret evaluation-git-ssh >/dev/null 2>&1 && kube get configmap evaluation-git-known-hosts >/dev/null 2>&1; then
  ssh_name=evaluation-git-ssh
  ssh_key=ssh-privatekey
  ssh_hosts=evaluation-git-known-hosts
fi
sed -E \
  -e "s|^([[:space:]]*image:[[:space:]]*)evaluation-worker:[^[:space:]]+|\1evaluation-worker:$tag|" \
  -e "s|^  EVAL_WORKER_IMAGE:.*|  EVAL_WORKER_IMAGE: evaluation-worker:$tag|" \
  -e "s|^  EVAL_GIT_SSH_SECRET_NAME:.*|  EVAL_GIT_SSH_SECRET_NAME: $ssh_name|" \
  -e "s|^  EVAL_GIT_SSH_SECRET_KEY:.*|  EVAL_GIT_SSH_SECRET_KEY: $ssh_key|" \
  -e "s|^  EVAL_GIT_SSH_KNOWN_HOSTS_CONFIGMAP:.*|  EVAL_GIT_SSH_KNOWN_HOSTS_CONFIGMAP: $ssh_hosts|" \
  "$deploy/services.yaml" | kube apply -f -
kube rollout status deployment/evaluation-api --timeout=180s

sed -E "s|^([[:space:]]*image:[[:space:]]*)evaluation-ui:[^[:space:]]+|\1evaluation-ui:$tag|" \
  "$root/web/deploy/kubernetes/evaluation-ui.yaml" | kube apply -f -
kube rollout status deployment/evaluation-ui --timeout=180s
kube get deploy,statefulset,pvc
echo "Start the UI with: KUBE_CONTEXT=$context bash scripts/start-ui-forward.sh 18082"
