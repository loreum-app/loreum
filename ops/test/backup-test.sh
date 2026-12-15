#!/usr/bin/env bash
# Backs up the development database with ops/backup/loreum-backup, restores
# it with loreum-restore, and checks the pings, encryption, and pruning.
# Runs in the ops test container (ops/test/run.sh) with the Docker socket
# mounted. The "remote" is a local directory, which rclone treats like a
# bucket. Needs TEST_PG_CONTAINER, TEST_PG_USER, and TEST_PG_DATABASE.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
: "${TEST_PG_CONTAINER:?}" "${TEST_PG_USER:?}" "${TEST_PG_DATABASE:?}"

failures=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; failures=$((failures + 1)); }
expect_eq() { if [[ $2 == "$3" ]]; then pass "$1"; else fail "$1: expected '$2', got '$3'"; fi; }
remote_backups() { find "$t/remote" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort; }

t=/tmp/backup-test
rm -rf "$t"
mkdir -p "$t/remote" "$t/etc" "$t/env"
age-keygen -o "$t/key.txt" 2>/dev/null
age-keygen -y "$t/key.txt" >"$t/etc/recipients.txt"
printf 'JWT_SECRET=test-secret-1\n' >"$t/env/api.env"
printf 'WIKI_REVALIDATE_SECRET=test-secret-2\n' >"$t/env/web.env"

# Backups from January 2025, before this run's.
for day in 01 02 03 04 05 06 07 08 09 10; do
  mkdir -p "$t/remote/2025-01-${day}T031500Z"
  echo old >"$t/remote/2025-01-${day}T031500Z/db.dump.age"
done

# Records each ping's path and body.
python3 - <<'EOF' &
import http.server
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode()
        with open("/tmp/backup-test/pings", "a") as f:
            f.write(f"{self.path.split('?')[0]} {body.splitlines()[-1] if body else ''}\n")
        self.send_response(200); self.send_header("Content-Length", "0"); self.end_headers()
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 18080), H).serve_forever()
EOF
ping_server=$!
trap 'kill $ping_server' EXIT
sleep 1

cat >"$t/etc/backup.env" <<EOF
BACKUP_REMOTE=$t/remote
BACKUP_AGE_RECIPIENTS_FILE=$t/etc/recipients.txt
HEALTHCHECK_BACKUP_URL=http://127.0.0.1:18080/hc
BACKUP_PG_CONTAINER=$TEST_PG_CONTAINER
BACKUP_PG_USER=$TEST_PG_USER
BACKUP_PG_DATABASE=$TEST_PG_DATABASE
BACKUP_ENV_FILES="$t/env/api.env $t/env/web.env"
BACKUP_WORK_DIR=$t/work
EOF
export BACKUP_CONFIG=$t/etc/backup.env

echo "--- loreum-backup"
"$repo/ops/backup/loreum-backup"
new=$(remote_backups | grep -v '^2025-' || true)
expect_eq "one new backup is uploaded" 1 "$(grep -c . <<<"$new")"
expect_eq "the backup holds the encrypted dump, env files, and checksums" \
  "SHA256SUMS db.dump.age env.tar.age" "$(find "$t/remote/$new" -type f -printf '%f\n' | sort | tr '\n' ' ' | sed 's/ $//')"
expect_eq "the uploaded dump is age-encrypted" "age-encryption.org/v1" \
  "$(head -n 1 "$t/remote/$new/db.dump.age")"
if grep -q test-secret "$t/remote/$new/env.tar.age"; then
  fail "env secrets are not readable in the bucket"
else
  pass "env secrets are not readable in the bucket"
fi
expect_eq "retention prunes January 1-4 and keeps the newest of the 7 newest days" \
  "2025-01-05T031500Z 2025-01-06T031500Z 2025-01-07T031500Z 2025-01-08T031500Z 2025-01-09T031500Z 2025-01-10T031500Z $new" \
  "$(remote_backups | tr '\n' ' ' | sed 's/ $//')"
expect_eq "a successful run pings start, then success" "/hc/start |/hc backup $new uploaded; pruned 4; 7 kept" \
  "$(cut -d' ' -f1 "$t/pings" | head -n 1) |$(sed -n 2p "$t/pings")"
expect_eq "the work directory is emptied" "" "$(ls "$t/work")"

echo "--- loreum-restore (drill)"
"$repo/ops/backup/loreum-restore" --identity "$t/key.txt" --target-db loreum_restore_drill \
  --drop-after --env-dir "$t/restored-env"
expect_eq "the restored env files match the originals" "JWT_SECRET=test-secret-1" \
  "$(cat "$t/restored-env$t/env/api.env")"
expect_eq "the drill drops its scratch database" "" \
  "$(docker exec "$TEST_PG_CONTAINER" psql -U "$TEST_PG_USER" -d postgres -Atc \
    "SELECT datname FROM pg_database WHERE datname = 'loreum_restore_drill'")"

echo "--- loreum-restore into an existing database"
if "$repo/ops/backup/loreum-restore" --identity "$t/key.txt" \
  --target-db "$TEST_PG_DATABASE" 2>"$t/err"; then
  fail "restoring over an existing database is refused"
else
  if grep -q "already exists" "$t/err"; then
    pass "restoring over an existing database is refused"
  else
    fail "restoring over an existing database is refused: $(cat "$t/err")"
  fi
fi

echo "--- loreum-backup with a broken database setting"
: >"$t/pings"
sed -i "s/^BACKUP_PG_CONTAINER=.*/BACKUP_PG_CONTAINER=no-such-container/" "$t/etc/backup.env"
if "$repo/ops/backup/loreum-backup" 2>/dev/null; then
  fail "a backup that cannot dump fails"
else
  pass "a backup that cannot dump fails"
fi
expect_eq "a failed run pings start, then fail with the error in the body" \
  "/hc/start|/hc/fail" "$(cut -d' ' -f1 "$t/pings" | paste -sd '|')"
if grep -q "backup .* failed" "$t/pings"; then
  pass "the fail ping carries the log"
else
  fail "the fail ping carries the log: $(cat "$t/pings")"
fi
expect_eq "a failed run uploads nothing" 7 "$(remote_backups | wc -l)"

((failures == 0)) || { echo "$failures backup test(s) failed"; exit 1; }
