#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo 'Usage: bash k8s-power.sh stop|start' >&2
  echo 'Stops or starts the Kind cluster in the current kubectl context.' >&2
  echo 'Replica counts are saved for the evaluation namespace by default. Override with KUBE_CONTEXT or KUBE_NAMESPACE.' >&2
  echo 'The UI is forwarded to 127.0.0.1:18082. Override with KUBE_UI_PORT.' >&2
  exit 2
}
[[ $# -eq 1 ]] || usage
case "$1" in stop|start) action=$1 ;; *) usage ;; esac

for command in kubectl docker flock curl nohup; do
  command -v "$command" >/dev/null || { echo "Missing command: $command" >&2; exit 1; }
done

root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
context=${KUBE_CONTEXT:-$(kubectl config current-context)}
namespace=${KUBE_NAMESPACE:-evaluation}
ui_port=${KUBE_UI_PORT:-18082}
[[ "$namespace" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ && "$ui_port" =~ ^[0-9]{1,5}$ ]] || usage
ui_port=$((10#$ui_port))
(( ui_port >= 1 && ui_port <= 65535 )) || usage
kube() { kubectl --context "$context" -n "$namespace" "$@"; }
[[ "$context" =~ ^kind-([a-z0-9][a-z0-9-]*)$ ]] ||
  { echo "Only Docker-backed Kind contexts are supported: $context" >&2; exit 1; }
cluster=${BASH_REMATCH[1]}

state_dir="$root/data/local-deploy/workload-power"
mkdir -p "$state_dir"
exec 9>"$state_dir/$cluster.lock"
flock -n 9 || { echo "Another stop/start is running for $context/$namespace." >&2; exit 1; }

forward_args=(--context "$context" -n "$namespace" port-forward service/evaluation-ui "$ui_port:8080" --address 127.0.0.1)
forward_prefix="$state_dir/$cluster-$namespace-ui-$ui_port"
forward_pid="$forward_prefix.pid"
forward_log="$forward_prefix.log"
ui_url="http://127.0.0.1:$ui_port"

read_forward_pid() {
  local index
  local -a argv
  [[ -f "$forward_pid" ]] || return 1
  read -r pid <"$forward_pid" || return 1
  [[ "$pid" =~ ^[1-9][0-9]*$ && -r "/proc/$pid/cmdline" ]] || return 1
  mapfile -d '' -t argv <"/proc/$pid/cmdline" || return 1
  (( ${#argv[@]} == ${#forward_args[@]} + 1 )) || return 1
  [[ "${argv[0]##*/}" == kubectl ]] || return 1
  for index in "${!forward_args[@]}"; do
    [[ "${argv[index+1]}" == "${forward_args[index]}" ]] || return 1
  done
}

stop_ui_forward() {
  if read_forward_pid; then
    kill "$pid" 2>/dev/null || true
  fi
  rm -f -- "$forward_pid"
}

ui_responds() {
  local config
  config=$(curl -fsS --max-time 2 "$ui_url/evaluation-config.json" 2>/dev/null) || return 1
  [[ "$config" == *'/api/v1/evaluations'* ]]
}

start_ui_forward() {
  local service pid deadline
  service=$(kube get service evaluation-ui --ignore-not-found -o name)
  if [[ -z "$service" ]]; then
    echo "No evaluation-ui service in $context/$namespace."
    return 0
  fi
  if ui_responds; then
    echo "UI available at $ui_url/"
    return 0
  fi
  kube rollout status deployment/evaluation-ui --timeout=180s
  # Close the inherited lock descriptor so the detached forward cannot hold it.
  stop_ui_forward
  nohup kubectl "${forward_args[@]}" </dev/null >"$forward_log" 2>&1 9>&- &
  pid=$!
  printf '%s\n' "$pid" >"$forward_pid"
  deadline=$((SECONDS + 30))
  until ui_responds; do
    if ! kill -0 "$pid" 2>/dev/null || (( SECONDS >= deadline )); then
      echo "UI forwarding failed at $ui_url. See $forward_log." >&2
      stop_ui_forward
      return 1
    fi
    sleep 1
  done
  echo "UI available at $ui_url/"
}

node_list=$(docker ps -a --filter "label=io.x-k8s.kind.cluster=$cluster" --format '{{.Names}}')
if [[ -z "$node_list" ]]; then
  echo "No Docker node containers found for Kind cluster $cluster." >&2
  exit 1
fi
mapfile -t nodes <<<"$node_list"
running_list=$(docker ps --filter "label=io.x-k8s.kind.cluster=$cluster" --format '{{.Names}}')

if [[ "$action" == start ]]; then
  docker start "${nodes[@]}"
  echo 'Waiting for Kubernetes to become ready…'
  deadline=$((SECONDS + 120))
  until kube --request-timeout=4s get --raw=/readyz >/dev/null 2>&1; do
    if (( SECONDS >= deadline )); then
      echo "Kubernetes did not become ready for $context. Replica counts were kept." >&2
      exit 1
    fi
    sleep 2
  done
  kube wait --for=condition=Ready nodes --all --timeout=120s
elif [[ -z "$running_list" ]]; then
  stop_ui_forward
  echo "Kind cluster $cluster is already stopped."
  exit 0
fi

namespace_uid=$(kube get namespace "$namespace" -o jsonpath='{.metadata.uid}')
[[ "$namespace_uid" =~ ^[0-9a-fA-F-]+$ ]] || { echo 'Could not identify the namespace.' >&2; exit 1; }
state="$state_dir/$namespace_uid.tsv"

if [[ "$action" == stop && ! -f "$state" ]]; then
  snapshot=$(mktemp "$state_dir/snapshot.XXXXXX")
  trap 'rm -f -- "$snapshot"' EXIT
  if ! kube get deployments,statefulsets \
    -o go-template='{{range .items}}{{.kind}}/{{.metadata.name}}{{"\t"}}{{.metadata.uid}}{{"\t"}}{{.spec.replicas}}{{"\n"}}{{end}}' >"$snapshot"; then
    exit 1
  fi
  mv -- "$snapshot" "$state"
  trap - EXIT
fi

if [[ ! -f "$state" ]]; then
  echo "No replica counts saved for $context/$namespace. Kubernetes is ready."
  start_ui_forward
  exit 0
fi

echo "$action: $context/$namespace"
if [[ "$action" == stop ]]; then
  kinds=(Deployment StatefulSet)
else
  kinds=(StatefulSet Deployment)
fi

failed=0
for kind in "${kinds[@]}"; do
  scaled=()
  while IFS=$'\t' read -r resource uid replicas; do
    [[ "$resource" == "$kind/"* ]] || continue
    if [[ ! "$resource" =~ ^(Deployment|StatefulSet)/[a-z0-9][a-z0-9.-]*$ || ! "$replicas" =~ ^[0-9]+$ ]]; then
      echo "Invalid replica snapshot entry: $resource" >&2
      failed=1
      continue
    fi
    if ! live_uid=$(kube get "$resource" --ignore-not-found -o jsonpath='{.metadata.uid}'); then
      failed=1
      continue
    fi
    if [[ "$live_uid" != "$uid" ]]; then
      echo "Skipped $resource because it was removed or replaced." >&2
      continue
    fi
    if [[ "$action" == stop ]]; then desired=0; else desired=$replicas; fi
    if kube scale "$resource" --replicas="$desired"; then
      scaled+=("$resource")
    else
      failed=1
    fi
  done <"$state"
  if [[ "$action" == stop ]]; then
    for resource in "${scaled[@]}"; do
      kube rollout status "$resource" --timeout=180s || failed=1
    done
    # Leave the datastore online when an application could not stop cleanly.
    if (( failed )); then break; fi
  fi
done

if (( failed )); then
  echo 'Some workloads could not be scaled. The original replica counts were kept for retry.' >&2
  exit 1
fi
if [[ "$action" == start ]]; then
  rm -- "$state"
  echo 'Original replica counts restored.'
  start_ui_forward
else
  stop_ui_forward
  mapfile -t running_nodes <<<"$running_list"
  docker stop --time 30 "${running_nodes[@]}"
  echo 'Kind nodes stopped. Run start to restore the cluster and its replica counts.'
fi
