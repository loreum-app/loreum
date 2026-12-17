# shellcheck shell=bash
# Backup names and retention, sourced by loreum-backup, loreum-restore, and
# ops/test/retention-test.sh.
#
# A backup is named by the UTC time it started, as YYYY-MM-DDTHHMMSSZ, and is
# complete once its MANIFEST.sig is uploaded, which loreum-backup does last.
# Names in any other form, names of times that don't exist (2026-02-30), and
# incomplete backups are never counted as backups.

BACKUP_NAME_PATTERN='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{6}Z$'

# Whether $1 is a backup name of a real UTC time.
backup_name_valid() {
  local name=$1
  [[ $name =~ $BACKUP_NAME_PATTERN ]] || return 1
  [[ $(date -u -d "${name:0:10} ${name:11:2}:${name:13:2}:${name:15:2}" \
    +%Y-%m-%dT%H%M%SZ 2>/dev/null) == "$name" ]]
}

# Reads names on stdin and prints the valid backup names, newest first, once
# each.
backup_names() {
  local name
  while IFS= read -r name; do
    if backup_name_valid "$name"; then printf '%s\n' "$name"; fi
  done | sort -r -u
}

# Prints the names of the complete backups under the rclone location $1,
# newest first.
complete_backups() {
  local listing
  listing=$(rclone lsf -R --files-only --max-depth 2 "${1%/}/") || return 1
  sed -n 's#^\([^/]*\)/MANIFEST\.sig$#\1#p' <<<"$listing" | backup_names
}

# Reads backup names on stdin and prints the ones to keep, newest first: the
# newest backup of each of the newest $1 days, $2 ISO weeks, and $3 months
# that have backups. A day, week, or month without a backup does not count
# against the limit, so missed nights never shorten the history.
retention_keep() {
  local keep_daily=$1 keep_weekly=$2 keep_monthly=$3
  local names name day week month
  local -A seen_day=() seen_week=() seen_month=() keep=()
  local days=0 weeks=0 months=0

  names=$(backup_names)
  while IFS= read -r name; do
    [[ -n $name ]] || continue
    day=${name:0:10}
    month=${name:0:7}
    week=$(date -u -d "$day" +%G-W%V) || return 1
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
  done <<<"$names"

  local kept
  for kept in "${!keep[@]}"; do printf '%s\n' "$kept"; done | sort -r
}

# Reads backup names on stdin and prints the ones retention_keep drops,
# newest first. Fails, printing nothing, if the names to keep can't be
# worked out.
retention_prune() {
  local names kept name
  local -A keep=()
  names=$(backup_names)
  [[ -n $names ]] || return 0
  kept=$(retention_keep "$@" <<<"$names") || return 1
  while IFS= read -r name; do
    if [[ -n $name ]]; then keep[$name]=1; fi
  done <<<"$kept"
  while IFS= read -r name; do
    if [[ -z ${keep[$name]:-} ]]; then printf '%s\n' "$name"; fi
  done <<<"$names"
}
