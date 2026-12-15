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

check "names of times that do not exist are neither kept nor pruned, and the rest are unaffected" \
  "$expected_keep|" \
  "$({ year_of_nightlies; echo 2026-02-30T031500Z; } | retention_keep 7 4 12)|$({ echo 2026-02-30T031500Z; echo 2026-13-01T031500Z; echo 2026-12-15T246000Z; } | retention_prune 7 4 12)"

check "only real UTC times are backup names" "2026-12-15T023000Z 2024-02-29T000000Z" \
  "$(for name in 2026-12-15T023000Z 2024-02-29T000000Z 2026-02-29T000000Z 2026-12-15T240000Z \
    2026-12-15T023060Z 2026-12-15T023000 notes; do
    if backup_name_valid "$name"; then printf '%s ' "$name"; fi
  done | sed 's/ $//')"

if (
  # shellcheck disable=SC2329 # replaces the function retention_prune calls
  retention_keep() { return 1; }
  retention_prune 7 4 12 <<<"2026-12-15T031500Z"
) >/dev/null; then
  check "retention_prune fails when the backups to keep can't be worked out" failure success
else
  check "retention_prune fails when the backups to keep can't be worked out" failure failure
fi

((failures == 0)) || { echo "$failures retention test(s) failed"; exit 1; }
