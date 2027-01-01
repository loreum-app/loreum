#!/usr/bin/env bash
# Tests ops/deploy/loreum-deploy's switch, rollback, and failure handling with
# the real Caddy and stand-in slots (dummy-upstream.py behind fake-pm2).
# Runs in the ops test container (ops/test/run.sh), which owns /opt and the
# proxy ports.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
deploy="$repo/ops/deploy/loreum-deploy"

failures=0
pass() { echo "ok   $1"; }
fail() { echo "FAIL $1"; failures=$((failures + 1)); }
expect_eq() { if [[ $2 == "$3" ]]; then pass "$1"; else fail "$1: expected '$2', got '$3'"; fi; }

# --- a host with two slot checkouts and Caddy installed but not started ----
mkdir -p /tmp/bin
ln -sf "$here/fake-pm2" /tmp/bin/pm2
export PATH="/tmp/bin:$PATH"
export LOREUM_SHARED=/opt/loreum-shared LOREUM_BASE=/opt
export PROXY_START_CMD="caddy start --config /etc/caddy/Caddyfile --adapter caddyfile"
export HEALTH_TIMEOUT=5 WORKER_PAUSE_TIMEOUT=10 WORKER_STEADY_SECONDS=2 MIN_FREE_MB=0
mkdir -p /etc/caddy "$LOREUM_SHARED/env"
cp "$repo/ops/deploy/Caddyfile" /etc/caddy/Caddyfile
# Each slot is a clone of a repository with one commit, so deploy can fetch.
git init -q --bare /tmp/origin.git
git clone -q /tmp/origin.git /tmp/seed 2>/dev/null
git -C /tmp/seed -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m release
git -C /tmp/seed push -q origin HEAD
for slot in blue green; do
  dir=/opt/loreum-$slot
  git clone -q /tmp/origin.git "$dir"
  mkdir -p "$dir/apps/api/dist/src" "$dir/apps/web/.next"
  touch "$dir/apps/api/dist/src/main.js"
  printf '{\n  "version": "0.12.0-%s"\n}\n' "$slot" >"$dir/apps/api/package.json"
done
for env_name in compose api web; do echo "# test" >"$LOREUM_SHARED/env/$env_name.env"; done
echo none >"$LOREUM_SHARED/live-slot"

start_slot() {
  env LOREUM_SLOT="$1" LOREUM_SLOT_DIR="/opt/loreum-$1" LOREUM_API_PORT="$2" \
    LOREUM_WEB_PORT="$3" LOREUM_METRICS_PORT="$4" LOREUM_LIVE_SLOT_FILE="$LOREUM_SHARED/live-slot" pm2 start x
}
slot_header() {
  curl -sS -o /dev/null -D - "http://127.0.0.1:$1/" | tr -d '\r' | sed -n 's/^[Ll]oreum-[Ss]lot: //p'
}
workers() { curl -sS "http://127.0.0.1:$1/v1/health" | sed -n 's/.*"queueWorkers":"\([a-z]*\)".*/\1/p'; }
saves() { cat /tmp/fake-pm2/saves 2>/dev/null | wc -l; }

# --- cutover: blue starts behind a newly started Caddy ---------------------
start_slot blue 3121 3120 9465
sleep 1
expect_eq "a slot started before the first switch keeps its workers paused" paused "$(workers 3121)"
# Caddy runs as its own user, so the files it reads must stay readable under
# an operator's strict umask.
umask 077
"$deploy" switch blue --cutover
expect_eq "cutover sends the web port to blue" blue "$(slot_header 3020)"
expect_eq "cutover sends the API port to blue" blue "$(slot_header 3021)"
expect_eq "cutover marks blue live" blue "$(cat "$LOREUM_SHARED/live-slot")"
expect_eq "blue's workers run once it is live" running "$(workers 3121)"
expect_eq "the current link names blue" /opt/loreum-blue "$(readlink "$LOREUM_SHARED/current")"
expect_eq "traffic-slot is readable by Caddy's user under umask 077" 644 "$(stat -c %a "$LOREUM_SHARED/traffic-slot")"

# --- client address headers through the proxy ------------------------------
headers=$(curl -sS -H 'X-Forwarded-For: 198.51.100.7' -H 'CF-Connecting-IP: 198.51.100.7' \
  http://127.0.0.1:3021/echo-headers)
expect_eq "the API sees cloudflared's X-Forwarded-For with the proxy hop appended" \
  '198.51.100.7, 127.0.0.1' "$(sed -n 's/.*"x-forwarded-for":"\([^"]*\)".*/\1/p' <<<"$headers")"
expect_eq "CF-Connecting-IP reaches the API unchanged" \
  198.51.100.7 "$(sed -n 's/.*"cf-connecting-ip":"\([^"]*\)".*/\1/p' <<<"$headers")"

# --- switch under load: no request fails ------------------------------------
start_slot green 3221 3220 9466
sleep 1
expect_eq "green, started while blue is live, keeps its workers paused" paused "$(workers 3221)"
rm -f /tmp/load-*
load() {
  while [[ ! -f /tmp/load-stop ]]; do
    curl -sS -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:$1$2" >>"/tmp/load-$1" 2>&1 || echo curl-error >>"/tmp/load-$1"
  done
}
for _ in 1 2 3; do load 3020 /slow & load 3021 /slow & load 3021 /v1/health & done
sleep 1
# Eleven switches: to green, then ten rollbacks back and forth, ending on green.
"$deploy" switch green 2>/dev/null
for _ in 1 2 3 4 5 6 7 8 9 10; do "$deploy" rollback 2>/dev/null; done
sleep 1
touch /tmp/load-stop
wait
total=$(cat /tmp/load-3020 /tmp/load-3021 | wc -l)
bad=$(cat /tmp/load-3020 /tmp/load-3021 | grep -vcx 200 || true)
echo "     $total requests through the proxy during eleven switches, $bad not 200"
cat /tmp/load-3020 /tmp/load-3021 | grep -vx 200 | sort | uniq -c | sed 's/^/     /' || true
expect_eq "no request fails while traffic switches slots eleven times" 0 "$bad"
expect_eq "after a switch to green and ten rollbacks, green is live" green "$(slot_header 3021)"
expect_eq "the old slot's workers pause after the switch" paused "$(workers 3121)"
expect_eq "the new slot's workers run" running "$(workers 3221)"

# --- rollback while the old slot's workers still finish a job --------------
touch /tmp/pausing-blue
"$deploy" rollback 2>/tmp/rollback-err &
rollback_pid=$!
for _ in $(seq 1 8); do
  [[ $(slot_header 3021) == blue ]] && break
  sleep 1
done
expect_eq "traffic moves back without waiting for blue's last job" blue "$(slot_header 3021)"
rm -f /tmp/pausing-blue
if wait "$rollback_pid"; then
  pass "the rollback finishes once blue's workers can run"
else
  fail "the rollback finishes once blue's workers can run: $(cat /tmp/rollback-err)"
fi
expect_eq "blue's workers run after the rollback" running "$(workers 3121)"
"$deploy" rollback 2>/dev/null

# --- a slot that fails its health check never gets traffic ------------------
touch /tmp/unhealthy-blue
if "$deploy" switch blue 2>/tmp/switch-err; then
  fail "switching to an unhealthy slot fails"
else
  pass "switching to an unhealthy slot fails"
fi
if grep -q "blue failed its checks; green keeps serving" /tmp/switch-err; then
  pass "the failure says green keeps serving"
else
  fail "the failure says green keeps serving: $(cat /tmp/switch-err)"
fi
expect_eq "the proxy still sends traffic to green" green "$(slot_header 3020)"
expect_eq "green stays live" green "$(cat "$LOREUM_SHARED/live-slot")"
expect_eq "green's workers keep running" running "$(workers 3221)"
rm -f /tmp/unhealthy-blue

# --- rollback starts a stopped idle slot ----------------------------------
"$deploy" stop-idle
sleep 1
expect_eq "stop-idle stops blue" 0 "$(pm2 pid loreum-api-blue)"
expect_eq "stop-idle stops blue's restore worker" 0 "$(pm2 pid loreum-world-restore-blue)"
"$deploy" rollback
expect_eq "rollback starts the stopped slot and sends traffic to it" blue "$(slot_header 3020)"
if [[ $(pm2 pid loreum-world-restore-blue) != 0 ]]; then
  pass "rollback starts the slot's restore worker"
else
  fail "rollback starts the slot's restore worker"
fi

# --- a slot whose restore worker doesn't stay up gets no traffic ------------
for kind in broken crashing; do
  "$deploy" stop-idle
  touch "/tmp/$kind-restore-green"
  if "$deploy" rollback 2>/tmp/switch-err; then
    fail "switching to a slot with a $kind restore worker fails"
  else
    pass "switching to a slot with a $kind restore worker fails"
  fi
  if grep -q "green restore worker does not stay up" /tmp/switch-err; then
    pass "the failure names the $kind restore worker"
  else
    fail "the failure names the $kind restore worker: $(cat /tmp/switch-err)"
  fi
  expect_eq "blue keeps the traffic" blue "$(slot_header 3020)"
  rm -f "/tmp/$kind-restore-green"
done

# --- rollback to a release that has no restore worker -----------------------
touch /tmp/no-restore-green
"$deploy" stop-idle
"$deploy" rollback 2>/dev/null
expect_eq "a release without a restore worker gets the traffic" green "$(slot_header 3020)"
expect_eq "nothing is left of the worker that the slot had" 0 "$(pm2 pid loreum-world-restore-green)"
rm -f /tmp/no-restore-green
"$deploy" rollback 2>/dev/null

# --- a current link that can't be written doesn't stop the switch ----------
saves_before=$(saves)
if LOREUM_CURRENT_LINK=/no-such-dir/current "$deploy" rollback 2>/tmp/link-err; then
  fail "a switch whose current link can't be written exits with an error"
else
  pass "a switch whose current link can't be written exits with an error"
fi
if grep -q "error: green is live, but /no-such-dir/current still names the previous slot" /tmp/link-err; then
  pass "the error says the switch happened and the link did not"
else
  fail "the error says the switch happened and the link did not: $(cat /tmp/link-err)"
fi
expect_eq "traffic still moves to green" green "$(slot_header 3020)"
expect_eq "the switch is still logged" "switch green" \
  "$(tail -n 1 "$LOREUM_SHARED/deploy.log" | cut -d' ' -f2,3)"
expect_eq "the PM2 process list is still saved" "$((saves_before + 1))" "$(saves)"
"$deploy" rollback 2>/dev/null

# --- no rollback past a maintenance-window deploy ---------------------------
echo green >"$LOREUM_SHARED/no-rollback"
# A deploy that fails before the idle slot gets a new release keeps the guard.
if "$deploy" deploy no-such-ref 2>/tmp/deploy-err; then
  fail "a deploy of a ref that doesn't exist fails"
else
  pass "a deploy of a ref that doesn't exist fails"
fi
expect_eq "it keeps the rollback guard on green" green "$(cat "$LOREUM_SHARED/no-rollback" 2>/dev/null)"
expect_eq "blue stays live" blue "$(slot_header 3020)"
if "$deploy" rollback 2>/tmp/rollback-err; then
  fail "rollback to a slot behind a maintenance-window deploy is refused"
else
  pass "rollback to a slot behind a maintenance-window deploy is refused"
fi
expect_eq "the refused rollback leaves blue live" blue "$(slot_header 3020)"
"$deploy" rollback --force 2>/dev/null
expect_eq "rollback --force goes ahead" green "$(slot_header 3020)"
rm -f "$LOREUM_SHARED/no-rollback"
"$deploy" rollback 2>/dev/null

echo
"$deploy" status
echo
echo "--- deploy --dry-run"
"$deploy" deploy v0.12.0 --dry-run 2>&1 | sed 's/^[0-9TZ:-]* //'

pkill -x caddy || true
((failures == 0)) || { echo "$failures deploy test(s) failed"; exit 1; }
