#!/usr/bin/env bash
# Tests ops/backup/retention.sh. Needs GNU date.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR source=../backup/retention.sh
. "$here/../backup/retention.sh"

failures=0
check() {
  local name=$1 expected=$2 actual=$3
  if [[ $expected == "$actual" ]]; then
    echo "ok   $name"
  else
    echo "FAIL $name"
    diff <(printf '%s\n' "$expected") <(printf '%s\n' "$actual") || true
    failures=$((failures + 1))
  fi
}

# Nightly backups through 2026, plus a manual one on the afternoon of the
# last day and a file that is not a backup.
year_of_nightlies() {
  local day=2026-01-01
  while [[ $day < 2026-12-16 ]]; do
    echo "${day}T031500Z"
    day=$(date -u -d "$day + 1 day" +%F)
  done
  echo 2026-12-15T120000Z
  echo notes
}

# 7 newest days; ISO weeks 51 (Dec 14-20), 50, 49 (ends Dec 6), 48 (ends
# Nov 29); the last backup of each month of 2026.
expected_keep='2026-12-15T120000Z
2026-12-14T031500Z
2026-12-13T031500Z
2026-12-12T031500Z
2026-12-11T031500Z
2026-12-10T031500Z
2026-12-09T031500Z
2026-12-06T031500Z
2026-11-30T031500Z
2026-11-29T031500Z
2026-10-31T031500Z
2026-09-30T031500Z
2026-08-31T031500Z
2026-07-31T031500Z
2026-06-30T031500Z
2026-05-31T031500Z
2026-04-30T031500Z
2026-03-31T031500Z
2026-02-28T031500Z
2026-01-31T031500Z'
check "a year of nightly backups keeps 7 days, 4 weeks, and 12 months" \
  "$expected_keep" "$(year_of_nightlies | retention_keep 7 4 12)"

pruned=$(year_of_nightlies | retention_prune 7 4 12)
check "the morning backup of a day with a later backup is pruned" \
  "2026-12-15T031500Z" "$(grep -x 2026-12-15T031500Z <<<"$pruned")"
check "names that are not backups are never pruned" "" "$(grep -x notes <<<"$pruned" || true)"
check "kept and pruned backups together are every backup, once" \
  "$(year_of_nightlies | grep -v notes | sort)" \
  "$(printf '%s\n%s\n' "$expected_keep" "$pruned" | sort)"

check "missed nights do not shorten the history" \
  '2026-12-15T031500Z
2026-12-01T031500Z
2026-11-01T031500Z
2025-12-31T031500Z' \
  "$(printf '%s\n' 2025-12-31T031500Z 2026-11-01T031500Z 2026-12-01T031500Z \
    2026-12-15T031500Z | retention_keep 7 4 12)"

check "no backups prunes nothing" "" "$(retention_prune 7 4 12 </dev/null)"

((failures == 0)) || { echo "$failures retention test(s) failed"; exit 1; }
