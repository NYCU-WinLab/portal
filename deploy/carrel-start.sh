#!/bin/sh
# carrel-deployd runs this from the release directory on every deploy and
# rollback. It starts the image in VERSION in the idle slot of the Compose
# stack in /opt/winlab-portal, points web (Caddy) at it once it is healthy,
# reports ready, then stops the old slot and follows the logs. Until the
# switch the old slot serves, so a version that does not start changes nothing.
# Old and new run together for up to a minute: a migration must keep the
# version before it working.
# The unit needs Type=notify and NotifyAccess=all (see README, Deploy).
set -eu

version=$(cat VERSION)
stack=${PORTAL_STACK:-/opt/winlab-portal}
# The release carries the stack's compose.yaml, so the repo is its source.
cp compose.yaml "$stack/compose.yaml.new"
mv "$stack/compose.yaml.new" "$stack/compose.yaml"
cd "$stack"

tmp=$(mktemp .env.XXXXXX)
sed "s/^PORTAL_VERSION=.*/PORTAL_VERSION=$version/" .env >"$tmp"
mv "$tmp" .env

# The config Caddy runs names the live slot. Its upstream list does not: a
# slot that still finishes requests of the deploy before is on it too.
# No answer: web is still a portal without slots (the first deploy with
# them, or after a rollback past it).
live=$(docker compose exec -T web wget -qO- http://127.0.0.1:2019/config/ 2>/dev/null |
  grep -o '"dial":"app-[a-z]*' | grep -o 'app-[a-z]*' | head -n 1) || true
case $live in
  app-blue) next=app-green ;;
  *) next=app-blue ;;
esac

docker compose pull --quiet migrate "$next"
docker compose up -d --wait postgres
docker compose run --rm -T --no-deps migrate
# When the deploy before was under a minute ago, this slot may still finish
# its requests: wait for that, then start it new.
docker compose rm -sf "$next" || true
docker compose up -d --wait --no-deps --force-recreate "$next"

# Starts web the first time. Later it changes nothing, unless the release
# changed web itself: then the port closes for about a second.
docker compose up -d --no-deps web
# The Caddyfile comes from this release's compose.yaml: Compose does not
# renew the copy in a running container.
caddyfile() {
  sed -n '/^    content: |$/,/^[a-z]/{/^      /{s/^      //;s/[$][$]/$/g;p;};}' compose.yaml
}
i=0
until caddyfile | docker compose exec -T -e SLOT="$next" web caddy reload --config - --adapter caddyfile; do
  i=$((i + 1))
  [ "$i" -lt 20 ] || exit 1
  sleep 0.5
done
systemd-notify --ready

for slot in app-blue app-green; do
  [ "$slot" = "$next" ] || docker compose rm -sf "$slot" || true
done
# Each deploy leaves its image behind; 11-04 they filled the disk and
# Postgres stopped. Keep this one and the 2 newest others for a rollback.
docker images ghcr.io/nycu-winlab/portal --format '{{.Tag}}' |
  grep -vx -e "$version" -e main | tail -n +3 |
  while read -r tag; do
    docker rmi "ghcr.io/nycu-winlab/portal:$tag" >/dev/null 2>&1 || true
  done
docker image prune -f >/dev/null 2>&1 || true
exec docker compose logs -f --since 1s "$next"
