#!/usr/bin/env bash
# The image as deployed: it starts on an empty directory, refuses a call
# without a ticket, and does not start without its keys.
set -euo pipefail
# hop-check.sh itself runs on the host (CI has no NFS mount); here a passed
# check is written by hand, as the host's timer would.
cd "$(dirname "$0")"
FILES_STORAGE=$(mktemp -d)
chmod 777 "$FILES_STORAGE"
FILES_HOP_DIR=$(mktemp -d)
echo "ok $(date +%s) ci" >"$FILES_HOP_DIR/state"
chmod 755 "$FILES_HOP_DIR"
chmod 644 "$FILES_HOP_DIR/state"
export FILES_STORAGE FILES_HOP_DIR FILES_VERSION=ci FILES_PORT=18080
# A local folder through the same named volume the NFS storage uses.
export FILES_STORAGE_TYPE=none FILES_STORAGE_OPTIONS=bind FILES_STORAGE_DEVICE="$FILES_STORAGE"
export FILES_USER=1000:1000
export FILES_STORAGE_ENCRYPTION=none-accepted
export FILES_URL=http://localhost:18080 FILES_PORTAL_ORIGIN=http://localhost:3000
export FILES_RECEIPTS_URL=http://localhost:3000/api/cloud/receipts
FILES_KEYS="ci:$(openssl rand -base64 32)"
export FILES_KEYS
trap 'docker compose logs; docker compose down -v' EXIT
# An empty directory is a storage that is not mounted: 503, nothing written.
docker compose up -d
for _ in $(seq 30); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' localhost:18080/healthz)" = 503 ] && break
  sleep 1
done
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:18080/uploads)" = 503
test -z "$(ls -A "$FILES_STORAGE")"
docker compose run --rm files node files.mjs init
docker compose up -d --wait
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
test "$(code localhost:18080/healthz)" = 200
test "$(code -X POST localhost:18080/uploads)" = 401
test "$(code localhost:18080/objects/00000000000000000000000000000000)" = 401
test -d "$FILES_STORAGE/objects"
# It runs with no capability and cannot gain privileges.
container=$(docker compose ps -q files)
test "$(docker inspect -f '{{json .HostConfig.CapDrop}}' "$container")" = '["ALL"]'
docker inspect -f '{{json .HostConfig.SecurityOpt}}' "$container" | grep -q 'no-new-privileges:true'
test "$(docker exec "$container" grep CapEff /proc/1/status | tr -d '[:space:]')" = CapEff:0000000000000000
if docker run --rm -e FILES_ROOT=/tmp/x -e FILES_KEYS= -e FILES_TOTAL_TIB=1 -e FILES_STORAGE_ENCRYPTION=none-accepted -e FILES_HOP_FILE=none -e FILES_URL=http://x -e FILES_PORTAL_ORIGIN=http://x -e FILES_RECEIPTS_URL=http://x \
  ghcr.io/nycu-winlab/portal-files:ci; then
  echo "started without keys"
  exit 1
fi
# It refuses to run as root, which could reach every file on the storage.
if out=$(docker run --rm --user 0:0 -e FILES_ROOT=/tmp/x -e FILES_KEYS="$FILES_KEYS" -e FILES_TOTAL_TIB=1 -e FILES_STORAGE_ENCRYPTION=none-accepted -e FILES_HOP_FILE=none -e FILES_URL=http://x -e FILES_PORTAL_ORIGIN=http://x -e FILES_RECEIPTS_URL=http://x \
  ghcr.io/nycu-winlab/portal-files:ci 2>&1); then
  echo "started as root"
  exit 1
fi
grep -q "must not run as root" <<<"$out"
echo "smoke passed"
