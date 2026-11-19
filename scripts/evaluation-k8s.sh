#!/usr/bin/env bash
# Operate existing resources only; never reapply manifests or recreate storage.
set -euo pipefail

usage() {
  echo 'Usage: bash scripts/evaluation-k8s.sh {up|down|status} [--context NAME] [--namespace NAME] [--timeout SECONDS]'
}
fail() { echo "ERROR: $*" >&2; exit 1; }
action="${1:-}"
case "$action" in
  up|down|status) shift ;;
  -h|--help) usage; exit 0 ;;
  *) usage >&2; exit 1 ;;
esac
context="${KUBE_CONTEXT:-kind-dev}"
namespace="${KUBE_NAMESPACE:-evaluation}"
timeout=300
while (($#)); do
  case "$1" in
    --context|--namespace|--timeout)
      (($# >= 2)) && [[ -n "$2" ]] || fail "Missing value for $1"
      case "$1" in
        --context) context="$2" ;;
        --namespace) namespace="$2" ;;
        --timeout) timeout="$2" ;;
      esac
      shift 2 ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
[[ "$timeout" =~ ^[1-9][0-9]{0,4}$ ]] || fail 'Timeout must be a positive integer (1-99999).'
command -v kubectl >/dev/null || fail 'kubectl is required.'
k() { kubectl --context "$context" --namespace "$namespace" --request-timeout=30s "$@"; }
template() { k get "$1" -o go-template="$2"; }
echo "Context: $context; namespace: $namespace; action: $action"
if [[ "$action" == status ]]; then
  k get deployments,statefulsets,pods,services,pvc,jobs
  exit 0
fi
# Read everything needed for safety checks before changing any replicas.
deployments=$(template deployments '{{range .items}}{{.metadata.name}}{{"\n"}}{{end}}')
[[ $'\n'"$deployments"$'\n' == *$'\nevaluation-api\n'* &&
   $'\n'"$deployments"$'\n' == *$'\nevaluation-ui\n'* ]] || fail 'Existing evaluation API/UI resources are required.'
sets=$(template statefulsets '{{range .items}}{{.metadata.name}}{{"\n"}}{{end}}')
[[ "$sets" == evaluation-es ]] || fail 'Expected only the evaluation-es StatefulSet.'
for resource in hpa daemonsets cronjobs; do
  controllers=$(template "$resource" '{{range .items}}{{.metadata.name}}{{"\n"}}{{end}}')
  [[ -z "$controllers" ]] || fail "Namespace contains $resource; manage these controllers first."
done
retention=$(template statefulset/evaluation-es '{{with .spec.persistentVolumeClaimRetentionPolicy}}{{if and .whenScaled (ne .whenScaled "Retain")}}unsafe{{end}}{{if and .whenDeleted (ne .whenDeleted "Retain")}}unsafe{{end}}{{end}}')
[[ -z "$retention" ]] || fail 'ES PVC retention must be Retain for both whenScaled and whenDeleted.'
mount=$(template statefulset/evaluation-es '{{range .spec.template.spec.containers}}{{range .volumeMounts}}{{if or (eq .mountPath "/usr/share/elasticsearch/data") (eq .mountPath "/usr/share/elasticsearch/data/")}}{{.name}}{{"\n"}}{{end}}{{end}}{{end}}')
[[ -n "$mount" && "$mount" != *$'\n'* ]] || fail 'Cannot identify a single ES data mount.'
templates=$(template statefulset/evaluation-es '{{range .spec.volumeClaimTemplates}}{{.metadata.name}}{{"\n"}}{{end}}')
claim_names=()
if [[ $'\n'"$templates"$'\n' == *$'\n'"$mount"$'\n'* ]]; then
  start=$(template statefulset/evaluation-es '{{with .spec.ordinals}}{{.start}}{{else}}0{{end}}')
  replicas=$(template statefulset/evaluation-es '{{.spec.replicas}}')
  [[ "$start" =~ ^[0-9]+$ && "$replicas" =~ ^[0-9]+$ ]] || fail 'Invalid ES ordinal or replica count.'
  count=$((replicas > 0 ? replicas : 1))
  for ((i=start; i<start+count; i++)); do claim_names+=("$mount-evaluation-es-$i"); done
else
  # Resource names are validated by Kubernetes; compare in Bash, not in template code.
  volumes=$(template statefulset/evaluation-es '{{range .spec.template.spec.volumes}}{{.name}}{{" "}}{{with .persistentVolumeClaim}}{{.claimName}}{{end}}{{"\n"}}{{end}}')
  while read -r volume claim; do
    if [[ "$volume" == "$mount" && -n "$claim" ]]; then claim_names+=("$claim"); fi
  done <<< "$volumes"
  ((${#claim_names[@]} == 1)) || fail 'ES data must use a PVC.'
fi
declare -A identities=()
pvc_identity() {
  template "pvc/$1" '{{if and (eq .status.phase "Bound") (not .metadata.deletionTimestamp) (not .metadata.ownerReferences) .metadata.uid .spec.volumeName}}{{.metadata.uid}}{{" "}}{{.spec.volumeName}}{{end}}'
}
for name in "${claim_names[@]}"; do
  identity=$(pvc_identity "$name")
  [[ -n "$identity" ]] || fail "PVC $name must be Bound, retained, and free of deletion owner references."
  identities["$name"]="$identity"
  echo "Preserving ES PVC: $name"
done
mapfile -t apps <<< "$deployments"

wait_for_stop() {
  local scope="$1" deadline=$((SECONDS + timeout)) pods filter
  if [[ "$scope" == all ]]; then
    filter='{{range .items}}{{if and (ne .status.phase "Succeeded") (ne .status.phase "Failed")}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}'
  else
    filter='{{range .items}}{{$es := false}}{{range .metadata.ownerReferences}}{{if and (eq .kind "StatefulSet") (eq .name "evaluation-es")}}{{$es = true}}{{end}}{{end}}{{if and (not $es) (ne .status.phase "Succeeded") (ne .status.phase "Failed")}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}'
  fi
  while :; do
    pods=$(template pods "$filter")
    [[ -n "$pods" ]] || return 0
    ((SECONDS < deadline)) || fail "Timed out waiting for $scope pods to stop."
    sleep 2
  done
}

if [[ "$action" == up ]]; then
  k get service/evaluation-api service/evaluation-ui service/evaluation-es
  k scale statefulset/evaluation-es --replicas=1
  k rollout status statefulset/evaluation-es "--timeout=${timeout}s"
  for name in "${apps[@]}"; do k scale "deployment/$name" --replicas=1; done
  for name in "${apps[@]}"; do k rollout status "deployment/$name" "--timeout=${timeout}s"; done
  echo 'Evaluation is ready. Suspended Jobs are not replayed.'
else
  k scale deployment/evaluation-api --replicas=0
  for name in "${apps[@]}"; do
    [[ "$name" == evaluation-api ]] || k scale "deployment/$name" --replicas=0
  done
  # Wait for the API to exit before listing Jobs, so it cannot create new ones.
  deadline=$((SECONDS + timeout))
  while :; do
    current=$(template deployments '{{range .items}}{{if .status.replicas}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}')
    [[ -n "$current" ]] || break
    ((SECONDS < deadline)) || fail 'Timed out waiting for applications to stop.'
    sleep 2
  done
  unfinished=$(template jobs '{{range .items}}{{$finished := false}}{{if .status.completionTime}}{{$finished = true}}{{end}}{{range .status.conditions}}{{if and (or (eq .type "Complete") (eq .type "Failed")) (eq .status "True")}}{{$finished = true}}{{end}}{{end}}{{if not $finished}}{{.metadata.name}}{{"\n"}}{{end}}{{end}}')
  while IFS= read -r name; do
    [[ -n "$name" ]] || continue
    k patch "job/$name" --type=merge -p '{"spec":{"suspend":true,"parallelism":0}}'
  done <<< "$unfinished"
  wait_for_stop applications-and-workers
  k scale statefulset/evaluation-es --replicas=0
  wait_for_stop all
  echo 'Evaluation scaled to zero. Services, configuration, Secrets and PVCs retained.'
fi
for name in "${!identities[@]}"; do
  identity=$(pvc_identity "$name")
  [[ "$identity" == "${identities[$name]}" ]] ||
    fail "ES PVC identity changed: $name"
done
k get deployments,statefulsets,pvc
