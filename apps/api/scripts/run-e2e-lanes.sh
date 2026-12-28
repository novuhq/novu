#!/usr/bin/env bash
# Runs one CI job's share of the Novu V2 E2E suite as two lanes side by side. One lane keeps less than one core busy, so
# a single lane leaves most of the runner idle.
#
# Each lane is one shard of the suite with its own worker, Redis, MongoDB database, ClickHouse database and ports: the
# suite wipes its databases, and a test waits until the whole queue is empty, so lanes can't share those.
#
# Usage: run-e2e-lanes.sh <job-index> <total-jobs> <pnpm-script>
# Needs the services of docker/local/docker-compose.ci.yml (redis-lane-2 included) and a built worker.
# WORKER_NOVU_ENTERPRISE and WORKER_NEW_RELIC_ENABLED reach only the workers, not the tests.
set -euo pipefail
# Gives each background job its own process group, so stopping a lane also stops what pnpm started (node and Mocha).
set -m

job_index=$1
total_jobs=$2
test_script=$3
lanes=2

cd "$(dirname "$0")/../../.."
logs=$(mktemp -d)
worker_pids=()
test_pids=()

finish() {
  local status=$?
  trap - EXIT

  # Still running only when the job is canceled or times out. Gone before the logs are printed, so those are complete.
  for pid in ${test_pids[@]+"${test_pids[@]}"}; do
    kill -KILL -- "-$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  done

  for pid in ${worker_pids[@]+"${worker_pids[@]}"}; do
    kill -- "-$pid" 2>/dev/null || true
  done

  # Printed one lane after the other, as mixed dots can't be told apart.
  for log in "$logs"/*.log; do
    [ -f "$log" ] || continue
    echo "::group::$(basename "$log" .log)"
    cat "$log"
    echo
    echo "::endgroup::"
  done

  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT TERM

# Lane 1 runs on the defaults of .env.test.
use_lane() {
  [ "$1" -eq 1 ] && return

  export REDIS_PORT=6380
  export REDIS_CACHE_SERVICE_PORT=6380
  export MONGO_URL="mongodb://127.0.0.1:27017/novu-test-$1"
  export CLICK_HOUSE_DATABASE="test_logs_$1"
  export API_ROOT_URL=http://localhost:1337
  export TEST_BRIDGE_PORT=49998
}

api_port() { echo $((1335 + $1)); }
worker_port() { echo $((1341 + $1)); }

run_worker() {
  use_lane "$1"
  cd apps/worker
  NODE_ENV=test LOG_LEVEL=warn PORT=$(worker_port "$1") \
    NOVU_ENTERPRISE="${WORKER_NOVU_ENTERPRISE:-false}" NEW_RELIC_ENABLED="${WORKER_NEW_RELIC_ENABLED:-false}" \
    exec node dist/main.js
}

run_tests() {
  use_lane "$1"
  PORT=$(api_port "$1") \
    NOVU_V2_SHARD_INDEX=$(((job_index - 1) * lanes + $1)) NOVU_V2_TOTAL_SHARDS=$((total_jobs * lanes)) \
    exec pnpm --filter @novu/api-service "$test_script"
}

health_checks=()
for lane in $(seq "$lanes"); do
  run_worker "$lane" >"$logs/worker-$lane.log" 2>&1 &
  worker_pids+=($!)
  # Keeps Bash from reporting the worker as terminated in the middle of the logs.
  disown
  health_checks+=("http://127.0.0.1:$(worker_port "$lane")/v1/health-check")
done
wait-on --timeout=180000 "${health_checks[@]}"

for lane in $(seq "$lanes"); do
  run_tests "$lane" >"$logs/tests-$lane.log" 2>&1 &
  test_pids+=($!)
done

failed=0
for index in "${!test_pids[@]}"; do
  if wait "${test_pids[$index]}"; then
    echo "Lane $((index + 1)) passed"
  else
    echo "::error::E2E lane $((index + 1)) failed, see tests-$((index + 1)) below"
    failed=1
  fi
done

exit "$failed"
