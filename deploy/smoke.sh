#!/usr/bin/env bash
# The image as deployed: compose up with Postgres, migrations, then probe
# sign-in, OAuth discovery and the MCP challenge. ci runs it with the image
# loaded as ghcr.io/nycu-winlab/portal:ci.
set -euo pipefail
trap 'docker compose logs' EXIT

cat > .env <<ENV
PORTAL_VERSION=ci
PORTAL_PORT=3000
POSTGRES_PASSWORD=ci-$(openssl rand -hex 8)
BETTER_AUTH_URL=http://localhost:3000
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
KEYCLOAK_ISSUER=https://auth.winlab.tw/realms/winlab
KEYCLOAK_CLIENT_ID=ci
KEYCLOAK_CLIENT_SECRET=ci
ENV
docker compose up -d --wait

docker compose logs migrate | grep -q "migrations applied"
test "$(curl -s -o /dev/null -w '%{http_code}' localhost:3000/sign-in)" = 303
test "$(curl -s -o /dev/null -w '%{http_code}' localhost:3000/)" = 307
# Each response is read whole before grep: with pipefail, grep -q closing
# the pipe early makes curl fail with exit 23 now and then.
grep -q '"resource":"http://localhost:3000/mcp"' <<<"$(curl -sf localhost:3000/.well-known/oauth-protected-resource/mcp)"
# Better Auth's old issuer path names the portal's own server (issue: a
# client that cached it went to Better Auth's sign-in and ended on /).
grep -q '"authorization_endpoint":"http://localhost:3000/oauth/authorize"' <<<"$(curl -sf localhost:3000/.well-known/oauth-authorization-server/api/auth)"
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:3000/mcp -H 'content-type: application/json' -d '{}')" = 401
grep -qi 'www-authenticate: Bearer resource_metadata=' <<<"$(curl -s -D - -o /dev/null -X POST localhost:3000/mcp -H 'content-type: application/json' -d '{}')"
# A toolsets query string must not change the resource a client is told to use.
grep -qi 'www-authenticate: Bearer resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"' <<<"$(curl -s -D - -o /dev/null -X POST 'localhost:3000/mcp?toolsets=all' -H 'content-type: application/json' -d '{}')"
echo "smoke passed"
