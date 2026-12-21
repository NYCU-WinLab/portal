#!/usr/bin/env bash
# Encrypted Postgres backup: pg_dump inside the postgres container, piped
# straight into age, so a plain dump never touches the disk.
#
#   BACKUP_AGE_RECIPIENT  age public key (age1...); required. The private key
#                         stays off this machine (see deploy/restore-db.md).
#   BACKUP_DIR            where portal-<UTC timestamp>.sql.age is written; required.
#   BACKUP_KEEP           how many backups to keep (default 14).
#   POSTGRES_CMD          how to reach the postgres container
#                         (default "docker compose exec -T postgres").
#
# Scheduling and the backup target are the operator's.
set -euo pipefail

: "${BACKUP_AGE_RECIPIENT:?set BACKUP_AGE_RECIPIENT to an age public key}"
: "${BACKUP_DIR:?set BACKUP_DIR}"
keep="${BACKUP_KEEP:-14}"
case "$keep" in '' | *[!0-9]* | 0) echo "BACKUP_KEEP must be a positive integer" >&2; exit 1 ;; esac
read -r -a pg <<<"${POSTGRES_CMD:-docker compose exec -T postgres}"

umask 077
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/portal-$stamp.sql.age"
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT

"${pg[@]}" pg_dump -U portal -d portal --no-owner | age -r "$BACKUP_AGE_RECIPIENT" -o "$tmp"
[ -s "$tmp" ] || { echo "backup is empty" >&2; exit 1; }
chmod 600 "$tmp"
mv "$tmp" "$out"

# Keep the newest $keep files (timestamps sort by name).
# shellcheck disable=SC2012
ls -1 "$BACKUP_DIR"/portal-*.sql.age 2>/dev/null | sort -r | tail -n +"$((keep + 1))" | while read -r old; do
  rm -f -- "$old"
done
echo "wrote $out"
