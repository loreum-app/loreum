# shellcheck shell=bash
# Backup retention, sourced by loreum-backup and ops/test/retention-test.sh.
#
# A backup is named by the UTC time it started, as YYYY-MM-DDTHHMMSSZ.
# Names in any other form are never selected for deletion.

BACKUP_NAME_PATTERN='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z$'

# Reads backup names on stdin and prints the ones to keep, newest first: the
# newest backup of each of the newest $1 days, $2 ISO weeks, and $3 months
# that have backups. A day, week, or month without a backup does not count
# against the limit, so missed nights never shorten the history.
retention_keep() {
  local keep_daily=$1 keep_weekly=$2 keep_monthly=$3
  local name day week month
  local -A seen_day=() seen_week=() seen_month=() keep=()
  local days=0 weeks=0 months=0

  while IFS= read -r name; do
    day=${name:0:10}
    month=${name:0:7}
    week=$(date -u -d "$day" +%G-W%V)
    if [[ -z ${seen_day[$day]:-} ]]; then
      seen_day[$day]=1
      if ((days < keep_daily)); then keep[$name]=1; fi
      days=$((days + 1))
    fi
    if [[ -z ${seen_week[$week]:-} ]]; then
      seen_week[$week]=1
      if ((weeks < keep_weekly)); then keep[$name]=1; fi
      weeks=$((weeks + 1))
    fi
    if [[ -z ${seen_month[$month]:-} ]]; then
      seen_month[$month]=1
      if ((months < keep_monthly)); then keep[$name]=1; fi
      months=$((months + 1))
    fi
  done < <(grep -E "$BACKUP_NAME_PATTERN" | sort -r -u)

  local kept
  for kept in "${!keep[@]}"; do printf '%s\n' "$kept"; done | sort -r
}

# Reads backup names on stdin and prints the ones retention_keep drops,
# newest first.
retention_prune() {
  local names
  names=$(grep -E "$BACKUP_NAME_PATTERN" | sort -r -u)
  [[ -n $names ]] || return 0
  comm -23 <(printf '%s\n' "$names" | sort) \
    <(printf '%s\n' "$names" | retention_keep "$@" | sort) | sort -r
}
