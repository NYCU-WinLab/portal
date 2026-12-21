# Encryption at rest

What the portal stores, what encrypts it on disk, and what is still open.

## Decision

Encryption at rest is done by the storage layer, not by the portal in application code: an encrypted volume or share for /cloud files, an encrypted volume for Postgres, and encrypted backups.

Reason: the file service only moves bytes under ids the portal makes, and app-level encryption would add key handling and break the ticket flow for little gain over volume encryption.

The one exception is a secret the portal must read back by itself (Google refresh tokens), which is sealed in code.

## Inventory

| Item                   | Where it lives                                                                                           | What encrypts it                                                                                | Status                       |
| ---------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------- |
| Member files in /cloud | The storage the file service mounts (`files/compose.yaml`, the `storage` volume, mounted at `/storage`) | Nothing: the storage is not encrypted, accepted by Loki on 2026-12-21 (issue 724); the file service runs with `FILES_STORAGE_ENCRYPTION=none-accepted` | accepted |
| Postgres data          | The `postgres` volume in `compose.yaml`                                                                  | The encrypted volume that holds the Docker volume                                               | to verify                    |
| Postgres backups       | Wherever the operator's backup job writes them (the repo has no backup job)                              | Encryption of the backup itself, with a key kept apart from it                                  | to verify                    |
| Mail outbox            | The `mail_outbox` table (`lib/db/mail.ts`), so the Postgres data above                                   | The Postgres volume; mails that carry a link are also blanked after sending (`redactAfterSend`) | to verify (follows Postgres) |
| Temp music copies      | `MUSIC_AUDIO_DIR`, default a `winlab-music-audio` folder in the OS temp directory (`lib/music-audio.ts`) | The disk that holds the temp directory                                                          | to verify                    |
| Google refresh tokens  | Sealed in Postgres with AES-256-GCM (`lib/calendar-crypto.ts`, key from `CALENDAR_SECRET`)               | The portal, in code                                                                             | verified                     |

`FILES_KEYS` (in `files/compose.yaml`) signs and checks upload and download tickets. It does not encrypt files.

## How an operator verifies each item

Run these on the host that has the item. Record the date and result here when done, and change the status to `verified`.

- **/cloud files.** Find the device behind the `storage` volume (`docker volume inspect portal-files_storage`, then `findmnt -T` on its mount point while the service runs). For a local block device, `lsblk -o NAME,TYPE,FSTYPE` must show a `crypt` layer (LUKS) between the disk and the mount. For a network share, the share must be on an encrypted volume on the server. The link to it runs in clear on a private path, an accepted risk that the file service enforces by checking the path (`files/README.md`).
- **Postgres.** Find the device that holds Docker's volume directory (`docker volume inspect <project>_postgres`, then `findmnt -T <Mountpoint>`), and check the same `crypt` layer with `lsblk`.
- **Backups.** Open the backup job's settings and confirm that its output is encrypted (for example a repository password in the backup tool, or an encrypted target volume), then try a restore on a scratch machine using only the key holder's key.
- **Temp music copies.** Run `findmnt -T "${MUSIC_AUDIO_DIR:-/tmp}"` and check the `crypt` layer as above, or confirm the directory is on memory-backed `tmpfs`.
- **Google refresh tokens.** Check that `CALENDAR_SECRET` is set (`.env.example`) and that a stored value starts with `v1.`.

## Key rules

- **Who holds keys.** Volume and backup keys are held by the lab's infrastructure operators, not by the portal and not by the file service. `CALENDAR_SECRET` is held in the portal's `.env`, by the same operators.
- **Never on the same disk.** A key never sits on the same disk as the data it protects or as that data's backup. A volume key is released from a separate place at mount time, and a backup key is stored apart from the backup target.
- **Rotation.**
  - Volume keys: add a new key slot, re-enroll, then remove the old slot, at least once a year and whenever an operator who held a key leaves.
  - Backup keys: start a new encrypted backup set with the new key, and keep the old key until the last backup made with it expires.
  - `CALENDAR_SECRET`: changing it makes every sealed refresh token unreadable, so members link Google again, and it also ends every subscription link (see the top of `lib/calendar-crypto.ts`). Rotate it only on a suspected leak.
- **Loss.** A lost volume or backup key means that data is gone. Keep a second copy of each key with a second operator.

## Residual risk

- **/cloud files are not encrypted at rest**, by decision (issue 724). Anyone with access to the storage's disks reads them in plain.
- **Every other status except the sealed tokens is `to verify`.** The repo cannot see the host, so only an operator can confirm the volumes. Until then, treat those items as not known to be encrypted.
- **No backup job in this repo.** Postgres backups are outside this repository, so their encryption is unknown until an operator records it.
- **Temp music copies** are short-lived audio files, not member data. They are accepted at the encryption level of the temp disk.
- **Data in use and in transit** are out of scope here. A running portal, file service or database process can read plain data, and so can an operator with a root shell on a mounted host.
- **Volume encryption does not protect a live host.** Once the volume is unlocked and mounted, any process with access to it reads plain files.
