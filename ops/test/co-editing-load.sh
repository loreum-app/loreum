#!/usr/bin/env bash
# Runs the co-editing load test (apps/api/scripts/co-editing-load) against the
# built API. The API, Postgres, and Redis run in new containers on a network
# of their own, publish no port, and are removed at the end with their data.
#
# Usage: ops/test/co-editing-load.sh [scenario]...  (default: all of them)
#
#   LOAD_CPUS           cores for the API, Postgres, and Redis (default 0-5)
#   LOAD_WRITER_CPUS    cores for the simulated writers (default 6-9)
#   LOAD_ROOMS          texts open at once (default 200)
#   LOAD_SECONDS        how long people write in each (default 90)
#   LOAD_MEMORY_ROUNDS  rounds of the memory scenario (default 12)
#
# Needs Docker on Linux and about 3 GB of disk. Other work on the machine
# goes first, so measure while it has cores to spare.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
run=loreum-load-$$
cpus=${LOAD_CPUS:-0-5}
writer_cpus=${LOAD_WRITER_CPUS:-6-9}
node_image=node:22.19-bookworm-slim

cleanup() {
  docker ps -aq --filter "label=$run" | xargs -r docker rm -fv >/dev/null
  docker volume ls -q --filter "label=$run" | xargs -r docker volume rm >/dev/null
  docker network ls -q --filter "label=$run" | xargs -r docker network rm >/dev/null
}
trap cleanup EXIT

docker network create --label "$run" "$run" >/dev/null
docker volume create --label "$run" "$run-app" >/dev/null
docker volume create --label "$run" "$run-slot" >/dev/null
subnet=$(docker network inspect -f '{{(index .IPAM.Config 0).Subnet}}' "$run")

common=(--label "$run" --network "$run" --cpu-shares 256)
in_app=(-v "$run-app:/app" -w /app/apps/api)
settings=(
  -e NODE_ENV=production -e CI=1
  -e DATABASE_URL=postgresql://loreum:loreum@postgres:5432/loreum_load
  -e REDIS_URL=redis://redis:6379
  -e JWT_SECRET=load-test-secret-that-protects-nothing
  -e EXPORT_CURSOR_SECRET=load-test-secret-that-protects-nothing
  -e GOOGLE_CLIENT_ID=unused -e GOOGLE_CLIENT_SECRET=unused
  -e GOOGLE_CALLBACK_URL=http://localhost/unused
  -e R2_ENDPOINT=http://localhost:1 -e R2_ACCESS_KEY_ID=unused
  -e R2_SECRET_ACCESS_KEY=unused -e R2_BUCKET=unused
  -e API_HOST=0.0.0.0 -e API_PORT=3021 -e CORS_ORIGIN=http://localhost:3020
  -e COLLABORATION_ENABLED=true -e SECRET_SECTIONS_ENABLED=true
  -e CO_EDITING_ENABLED=true
)

echo "Installing and building"
tar -C "$repo" --exclude=node_modules --exclude=.git --exclude=dist \
  --exclude=.next --exclude=generated --exclude='.env*' -cf - . |
  docker run --rm -i "${common[@]}" --cpuset-cpus "$cpus" "${in_app[@]}" \
    "${settings[@]}" -e NODE_ENV=development "$node_image" bash -c '
      set -e
      tar -C /app -xf -
      cd /app
      npm install --global --silent \
        "$(node -p "require(\"./package.json\").packageManager")"
      pnpm install --frozen-lockfile --reporter=silent </dev/null
      pnpm --filter "./packages/*" build </dev/null >/dev/null
      pnpm --filter api build </dev/null >/dev/null'

echo "Starting Postgres and Redis"
docker run -d "${common[@]}" --cpuset-cpus "$cpus" --network-alias postgres \
  -e POSTGRES_USER=loreum -e POSTGRES_PASSWORD=loreum -e POSTGRES_DB=loreum_load \
  postgres:18-alpine >/dev/null
docker run -d "${common[@]}" --cpuset-cpus "$cpus" --network-alias redis \
  redis:7-alpine >/dev/null
docker run --rm "${common[@]}" --cpuset-cpus "$cpus" "${in_app[@]}" \
  "${settings[@]}" "$node_image" bash -c '
    for _ in $(seq 60); do
      if npx prisma migrate deploy >/tmp/log 2>&1; then exit 0; fi
      grep -q P1001 /tmp/log || break
      sleep 1
    done
    cat /tmp/log
    exit 1'

for slot in api-blue api-green; do
  docker run -d --init "${common[@]}" --cpuset-cpus "$cpus" "${in_app[@]}" \
    "${settings[@]}" --network-alias "$slot" -v "$run-slot:/slot" \
    -e TRUST_PROXY="$subnet" -e PROBE_PORT=9001 \
    -e LOREUM_SLOT="$slot" -e LOREUM_LIVE_SLOT_FILE=/slot/live-slot \
    "$node_image" node scripts/co-editing-load/api-host.mjs >/dev/null
done

docker run --rm --init "${common[@]}" --cpuset-cpus "$writer_cpus" "${in_app[@]}" \
  "${settings[@]}" -e LOAD_ROOMS -e LOAD_SECONDS -e LOAD_MEMORY_ROUNDS \
  "$node_image" npx tsx scripts/co-editing-load/load-test.ts "$@"
