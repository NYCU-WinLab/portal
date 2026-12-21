# Restore an encrypted Postgres backup

`deploy/backup-db.sh` writes `portal-<UTC timestamp>.sql.age`, encrypted with the
age public key in `BACKUP_AGE_RECIPIENT`. Only the private key can read it.

## Key rule

Keep the private key apart from the backups and from the machine that makes
them (see `docs/encryption-at-rest.md`). Keep a second copy with a second
operator: a lost key means the backups are gone.

## Restore into a throwaway database

Never restore over the live database as a first step.

```sh
# 1. A scratch database.
docker compose exec -T postgres createdb -U portal portal_restore

# 2. Decrypt with the private key and load. The plain SQL only passes through the pipe.
age -d -i /path/to/private-key.txt portal-<timestamp>.sql.age \
  | docker compose exec -T postgres psql -U portal -d portal_restore -v ON_ERROR_STOP=1

# 3. Check, for example the table list, then drop it.
docker compose exec -T postgres psql -U portal -d portal_restore -c '\dt *.*'
docker compose exec -T postgres dropdb -U portal portal_restore
```

To restore for real, stop the app, restore into an empty `portal` database in
the same way, then start the app.
