#!/usr/bin/env bash
# Mock mutations: never scale or patch the real cluster.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -f -- "$scratch/calls" "$scratch/output"; rmdir -- "$scratch"' EXIT
export CALLS="$scratch/calls"

kubectl() {
  printf '%s\n' "$*" >> "$CALLS"
  shift 5 # --context NAME --namespace NAME --request-timeout=30s
  local verb="$1" resource="${2:-}" format="${4:-}"
  if [[ "$verb" != get ]]; then return 0; fi
  case "$resource" in
    deployments)
      if [[ "$format" != *status.replicas* ]]; then
        printf '%s\n' evaluation-api evaluation-ui evaluation-mock-guardrail
      fi ;;
    statefulsets) echo evaluation-es ;;
    statefulset/evaluation-es)
      case "$format" in
        *persistentVolumeClaimRetentionPolicy*) [[ "${UNSAFE:-}" != retention ]] || echo unsafe ;;
        *volumeMounts*) echo data ;;
        *volumeClaimTemplates*) echo data ;;
        *ordinals*) echo 0 ;;
        *spec.replicas*) echo 1 ;;
        *) return 1 ;;
      esac ;;
    pvc/data-evaluation-es-0)
      [[ "${UNSAFE:-}" == storage ]] || echo 'original-uid original-volume' ;;
    jobs) echo running-evaluation ;;
    hpa|daemonsets|cronjobs|pods|service/*|deployments,statefulsets,pvc) : ;;
    *) echo "Unexpected mock resource: $resource" >&2; return 1 ;;
  esac
  return 0
}
export -f kubectl
run_script() { bash "$root/scripts/evaluation-k8s.sh" "$@" > "$scratch/output" 2>&1; }

: > "$CALLS"
run_script up
es_ready=0
while IFS= read -r call; do
  [[ "$call" != *'rollout status statefulset/evaluation-es'* ]] || es_ready=1
  if [[ "$call" == *'scale deployment/'* && "$es_ready" == 0 ]]; then
    echo 'FAIL: application started before ES readiness' >&2; exit 1
  fi
  [[ "$call" != *' patch '* && "$call" != *' delete '* && "$call" != *' apply '* ]] || exit 1
done < "$CALLS"
[[ "$es_ready" == 1 ]]

: > "$CALLS"
run_script down
worker_stopped=0
es_stopped=0
while IFS= read -r call; do
  [[ "$call" != *'patch job/running-evaluation'* ]] || worker_stopped=1
  if [[ "$call" == *'scale statefulset/evaluation-es --replicas=0'* ]]; then
    [[ "$worker_stopped" == 1 ]] || { echo 'FAIL: ES stopped before worker suspension' >&2; exit 1; }
    es_stopped=1
  fi
  [[ "$call" != *' delete '* && "$call" != *' apply '* ]] || exit 1
done < "$CALLS"
[[ "$es_stopped" == 1 ]]

for action in up down; do
  for unsafe in retention storage; do
    : > "$CALLS"
    export UNSAFE="$unsafe"
    if run_script "$action"; then echo "FAIL: accepted unsafe $unsafe" >&2; exit 1; fi
    while IFS= read -r call; do
      [[ "$call" != *' scale '* && "$call" != *' patch '* ]] || exit 1
    done < "$CALLS"
  done
done
echo 'PASS: ES startup order, worker shutdown order, unsafe retention/storage rejection.'
