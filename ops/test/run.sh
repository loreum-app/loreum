#!/usr/bin/env bash
# Runs the ops script tests in a Linux container: shellcheck, the retention
# rules, blue/green switching behind a real Caddy, and a backup and restore
# of the development database.
#
# Usage: ops/test/run.sh [shellcheck|retention|deploy|backup]...  (default: all)
#
# The backup test reads the database from the running Compose Postgres
# (loreum-postgres${CONTAINER_SUFFIX}) through the Docker socket, with
# POSTGRES_USER and POSTGRES_DB from the root .env. It restores into a
# scratch database, which it drops.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
image=loreum-ops-test

if [[ ${1:-} != --inside ]]; then
  docker build -q -t "$image" "$repo/ops/test" >/dev/null
  pg_user="" pg_db="" suffix=""
  if [[ -f $repo/.env ]]; then
    pg_user=$(sed -n 's/^POSTGRES_USER=//p' "$repo/.env")
    pg_db=$(sed -n 's/^POSTGRES_DB=//p' "$repo/.env")
    suffix=$(sed -n 's/^CONTAINER_SUFFIX=//p' "$repo/.env")
  fi
  # MSYS_NO_PATHCONV keeps Git Bash on Windows from rewriting the paths.
  MSYS_NO_PATHCONV=1 exec docker run --rm --init \
    -v "$repo:/repo:ro" -v /var/run/docker.sock:/var/run/docker.sock \
    -e TEST_PG_CONTAINER="loreum-postgres$suffix" -e TEST_PG_USER="$pg_user" \
    -e TEST_PG_DATABASE="$pg_db" \
    "$image" bash /repo/ops/test/run.sh --inside "$@"
fi
shift

suites=("$@")
((${#suites[@]})) || suites=(shellcheck retention deploy backup)
status=0
for suite in "${suites[@]}"; do
  echo "=== $suite"
  case $suite in
    shellcheck)
      # -x follows the sourced retention.sh.
      (cd /repo && shellcheck -x ops/backup/loreum-backup ops/backup/loreum-restore \
        ops/backup/retention.sh ops/deploy/loreum-deploy ops/test/*.sh ops/test/fake-pm2) &&
        echo "ok   shellcheck reports nothing" || status=1
      ;;
    retention) bash /repo/ops/test/retention-test.sh || status=1 ;;
    deploy) bash /repo/ops/test/deploy-test.sh || status=1 ;;
    backup) bash /repo/ops/test/backup-test.sh || status=1 ;;
    *) echo "unknown suite $suite"; status=1 ;;
  esac
done
exit $status
