#!/usr/bin/env bash
# Backs up the development database with ops/backup/loreum-backup, restores
# it with loreum-restore, and checks the pings, encryption, signatures,
# pruning, and refusal of tampered backups. Runs in the ops test container
# (ops/test/run.sh) with the Docker socket mounted. The "remote" is a local
# directory, which rclone treats like a bucket. Needs TEST_PG_CONTAINER,
# TEST_PG_USER, and TEST_PG_DATABASE.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
backup_cmd="$repo/ops/backup/loreum-backup"
restore_cmd="$repo/ops/backup/loreum-restore"
: "${TEST_PG_CONTAINER:?}" "${TEST_PG_USER:?}" "${TEST_PG_DATABASE:?}"

failures=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; failures=$((failures + 1)); }
expect_eq() { if [[ $2 == "$3" ]]; then pass "$1"; else fail "$1: expected '$2', got '$3'"; fi; }
# expect_refusal NAME MESSAGE COMMAND...: the command fails and says MESSAGE.
expect_refusal() {
  local name=$1 message=$2
  shift 2
  if "$@" >/dev/null 2>"$t/err"; then
    fail "$name: it succeeded"
  elif grep -q -- "$message" "$t/err"; then
    pass "$name"
  else
    fail "$name: $(tail -n 3 "$t/err")"
  fi
}

t=/tmp/backup-test
rm -rf "$t"
mkdir -p "$t/remote" "$t/etc" "$t/env"
remote_backups() { find "$t/remote" -mindepth 1 -maxdepth 1 -printf '%f\n' | sort; }
# Writes a manifest for the files named, signed with the key given.
sign_backup() {
  local dir=$1 key=$2
  shift 2
  (cd "$dir" && {
    echo "loreum-backup v1"
    echo "name $(basename "$dir")"
    sha256sum "$@"
  } >MANIFEST && rm -f MANIFEST.sig && ssh-keygen -q -Y sign -f "$key" -n loreum-backup MANIFEST)
}
age-keygen -o "$t/key.txt" 2>/dev/null
age-keygen -y "$t/key.txt" >"$t/etc/recipients.txt"
ssh-keygen -q -t ed25519 -N '' -C loreum-backup -f "$t/etc/signing-key"
echo "loreum-backup namespaces=\"loreum-backup\" $(cat "$t/etc/signing-key.pub")" >"$t/etc/allowed-signers"
printf 'JWT_SECRET=test-secret-1\n' >"$t/env/api.env"
printf 'WIKI_REVALIDATE_SECRET=test-secret-2\n' >"$t/env/web.env"

# Backups from January 2025, before this run's, and one from January 11
# whose upload failed before its signature.
for day in 01 02 03 04 05 06 07 08 09 10; do
  mkdir -p "$t/remote/2025-01-${day}T031500Z"
  echo old >"$t/remote/2025-01-${day}T031500Z/db.dump.age"
  echo old >"$t/remote/2025-01-${day}T031500Z/MANIFEST.sig"
done
mkdir -p "$t/remote/2025-01-11T031500Z"
echo partial >"$t/remote/2025-01-11T031500Z/db.dump.age"

# rclone, failing the signature upload while FAIL_SIGNATURE_UPLOAD is set.
mkdir -p "$t/bin"
cat >"$t/bin/rclone" <<'SHIM'
#!/bin/sh
if [ "$1" = copyto ] && [ -n "${FAIL_SIGNATURE_UPLOAD:-}" ]; then
  echo "simulated upload failure" >&2
  exit 1
fi
exec /usr/local/bin/rclone "$@"
SHIM
chmod +x "$t/bin/rclone"

# Records each ping's path and the last line of its body.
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
BACKUP_SIGNING_KEY=$t/etc/signing-key
BACKUP_ALLOWED_SIGNERS=$t/etc/allowed-signers
HEALTHCHECK_BACKUP_URL=http://127.0.0.1:18080/hc
BACKUP_PG_CONTAINER=$TEST_PG_CONTAINER
BACKUP_PG_USER=$TEST_PG_USER
BACKUP_PG_DATABASE=$TEST_PG_DATABASE
BACKUP_ENV_FILES="$t/env/api.env $t/env/web.env"
BACKUP_WORK_DIR=$t/work
EOF
export BACKUP_CONFIG=$t/etc/backup.env

echo "--- loreum-backup"
expect_eq "--list leaves out a backup without a signature" \
  "2025-01-10T031500Z" "$("$restore_cmd" --list | head -n 1)"
"$backup_cmd"
new=$(remote_backups | grep -v '^2025-' || true)
expect_eq "one new backup is uploaded" 1 "$(grep -c . <<<"$new")"
expect_eq "the backup holds the encrypted dump, env files, and a signed manifest" \
  "MANIFEST MANIFEST.sig db.dump.age env.tar.age" \
  "$(find "$t/remote/$new" -type f -printf '%f\n' | sort | tr '\n' ' ' | sed 's/ $//')"
expect_eq "the uploaded dump is age-encrypted" "age-encryption.org/v1" \
  "$(head -n 1 "$t/remote/$new/db.dump.age")"
if grep -q test-secret "$t/remote/$new/env.tar.age"; then
  fail "env secrets are not readable in the bucket"
else
  pass "env secrets are not readable in the bucket"
fi
expect_eq "retention ignores and deletes the incomplete backup, prunes January 1-4, and keeps the 7 newest days" \
  "2025-01-05T031500Z 2025-01-06T031500Z 2025-01-07T031500Z 2025-01-08T031500Z 2025-01-09T031500Z 2025-01-10T031500Z $new" \
  "$(remote_backups | tr '\n' ' ' | sed 's/ $//')"
expect_eq "a successful run pings start, then success" "/hc/start |/hc backup $new uploaded; pruned 5; 7 kept" \
  "$(cut -d' ' -f1 "$t/pings" | head -n 1) |$(sed -n 2p "$t/pings")"
expect_eq "the work directory keeps only the lock file" lock "$(ls "$t/work")"

echo "--- loreum-restore drill into a scratch container"
"$restore_cmd" --backup "$new" --identity "$t/key.txt" --env-dir "$t/restored-env"
expect_eq "the restored env files match the originals" "JWT_SECRET=test-secret-1" \
  "$(cat "$t/restored-env$t/env/api.env")"
expect_eq "the drill removes its scratch container" "" \
  "$(docker ps -a --filter name=loreum-restore- --format '{{.Names}}')"

echo "--- loreum-restore into a running container"
"$restore_cmd" --backup "$new" --identity "$t/key.txt" --into-container "$TEST_PG_CONTAINER" \
  --target-db loreum_restore_test --yes 2>/dev/null
docker exec "$TEST_PG_CONTAINER" psql -U "$TEST_PG_USER" -d postgres -qc "DROP DATABASE loreum_restore_test"
pass "a named backup restores into a new database of a running container"
expect_refusal "restoring over an existing database is refused" "already exists" \
  "$restore_cmd" --backup "$new" --identity "$t/key.txt" --into-container "$TEST_PG_CONTAINER" \
  --target-db "$TEST_PG_DATABASE" --yes

echo "--- tampered backups"
expect_refusal "a restore needs an explicit backup name" "Usage" \
  "$restore_cmd" --identity "$t/key.txt"

# Someone with the bucket key copies a real backup under another name...
replay=2025-01-11T031500Z
cp -r "$t/remote/$new" "$t/remote/$replay"
expect_refusal "a signed backup copied under another name is refused" \
  "does not describe backup $replay" "$restore_cmd" --backup "$replay" --identity "$t/key.txt"
# ...or puts in a dump of their own, encrypted to the public key, and edits
# the manifest to match...
echo "SELECT 1;" | age -R "$t/etc/recipients.txt" -o "$t/remote/$replay/db.dump.age"
(cd "$t/remote/$replay" && { echo "loreum-backup v1"; echo "name $replay"; sha256sum db.dump.age; } >MANIFEST)
expect_refusal "a manifest changed without the signing key is refused" "does not verify" \
  "$restore_cmd" --backup "$replay" --identity "$t/key.txt"
# ...or signs it with a key of their own.
ssh-keygen -q -t ed25519 -N '' -f "$t/attacker-key"
sign_backup "$t/remote/$replay" "$t/attacker-key" db.dump.age
expect_refusal "a backup signed by another key is refused" "does not verify" \
  "$restore_cmd" --backup "$replay" --identity "$t/key.txt"
rm -rf "$t/remote/$replay"

# A backup dated in the future.
future=2099-01-01T000000Z
cp -r "$t/remote/$new" "$t/remote/$future"
expect_refusal "a backup dated in the future is refused" "dated in the future" \
  "$restore_cmd" --backup "$future" --identity "$t/key.txt"
: >"$t/pings"
count_before=$(remote_backups | wc -l)
expect_refusal "a backup run that finds a future-dated backup fails" "dated after this run" "$backup_cmd"
expect_eq "it prunes nothing (its own upload is the only change)" "$((count_before + 1))" \
  "$(remote_backups | wc -l)"
expect_eq "it pings start, then fail" "/hc/start|/hc/fail" "$(cut -d' ' -f1 "$t/pings" | paste -sd '|')"
remote_backups | grep -vx -e "$new" -e '2025-.*' | while read -r extra; do rm -rf "${t:?}/remote/$extra"; done

# An env archive holding a link, signed with the real key (as a compromised
# backup host could), is not extracted.
evil=2025-01-12T031500Z
mkdir -p "$t/evil/etc" "$t/remote/$evil"
ln -s /etc/passwd "$t/evil/etc/api.env"
cp "$t/remote/$new/db.dump.age" "$t/remote/$evil/"
tar -cf - -C "$t/evil" etc | age -R "$t/etc/recipients.txt" -o "$t/remote/$evil/env.tar.age"
sign_backup "$t/remote/$evil" "$t/etc/signing-key" db.dump.age env.tar.age
expect_refusal "an env archive holding a link is not extracted" "links or special files" \
  "$restore_cmd" --backup "$evil" --identity "$t/key.txt" --env-dir "$t/evil-env"
expect_eq "nothing is written for it" "" "$(ls -d "$t/evil-env" 2>/dev/null || true)"
rm -rf "$t/remote/$evil"

echo "--- loreum-backup whose upload fails before the signature"
: >"$t/pings"
expect_refusal "the run fails" "simulated upload failure" \
  env PATH="$t/bin:$PATH" FAIL_SIGNATURE_UPLOAD=1 "$backup_cmd"
partial=$(remote_backups | grep -vx -e "$new" -e '2025-.*')
expect_eq "it uploads every file but the signature" "MANIFEST db.dump.age env.tar.age" \
  "$(find "$t/remote/$partial" -type f -printf '%f\n' | sort | tr '\n' ' ' | sed 's/ $//')"
expect_eq "it pings start, then fail" "/hc/start|/hc/fail" "$(cut -d' ' -f1 "$t/pings" | paste -sd '|')"
expect_eq "--list leaves it out" "$new" "$("$restore_cmd" --list | head -n 1)"
expect_refusal "restoring it is refused" "no signed MANIFEST" \
  "$restore_cmd" --backup "$partial" --identity "$t/key.txt"
: >"$t/pings"
"$backup_cmd" 2>/dev/null
latest=$(remote_backups | tail -n 1)
expect_eq "the next run deletes it, and prunes the older backup of the same day" \
  "2025-01-05T031500Z 2025-01-06T031500Z 2025-01-07T031500Z 2025-01-08T031500Z 2025-01-09T031500Z 2025-01-10T031500Z $latest" \
  "$(remote_backups | tr '\n' ' ' | sed 's/ $//')"
expect_eq "and counts both as pruned" "/hc backup $latest uploaded; pruned 2; 7 kept" "$(sed -n 2p "$t/pings")"

echo "--- loreum-backup while another run holds the lock"
# The other run's work directory is named after the second it started in,
# which a run starting in the same second would compute too.
exec 8>"$t/work/lock"
flock -n 8
now=$(date -u +%s)
for offset in 0 1 2 3 4 5; do
  mkdir -p "$t/work/$(date -u -d "@$((now + offset))" +%Y-%m-%dT%H%M%SZ)"
done
: >"$t/pings"
expect_refusal "a second run is refused" "another loreum-backup is running" "$backup_cmd"
exec 8>&-
expect_eq "it leaves the other run's work directory in place" 7 "$(find "$t/work" -mindepth 1 | wc -l)"
expect_eq "it pings start, then fail" "/hc/start|/hc/fail" "$(cut -d' ' -f1 "$t/pings" | paste -sd '|')"
find "$t/work" -mindepth 1 -maxdepth 1 -type d -exec rm -rf {} +

echo "--- loreum-backup with a broken database setting"
: >"$t/pings"
sed -i "s/^BACKUP_PG_CONTAINER=.*/BACKUP_PG_CONTAINER=no-such-container/" "$t/etc/backup.env"
before=$(remote_backups)
expect_refusal "a backup that cannot dump fails" "backup .* failed" "$backup_cmd"
expect_eq "a failed run pings start, then fail" \
  "/hc/start|/hc/fail" "$(cut -d' ' -f1 "$t/pings" | paste -sd '|')"
if grep -q "backup .* failed" "$t/pings"; then
  pass "the fail ping carries the log"
else
  fail "the fail ping carries the log: $(cat "$t/pings")"
fi
expect_eq "a failed run uploads nothing" "$before" "$(remote_backups)"

((failures == 0)) || { echo "$failures backup test(s) failed"; exit 1; }
