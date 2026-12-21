# The file service

The file service moves the bytes of /cloud and is the only thing that mounts
the storage. Run it with `compose.yaml` (see the comment at its top for the
deploy steps). This page records how the hop between the service and its
storage is protected, and how to mount the storage.

## The network drive

With `FILES_DRIVE_URL` set, the service also answers WebDAV at its root, so
members mount the cloud in Finder (Connect to Server), Windows Explorer (Map
network drive) and other WebDAV clients (issue 720). `dav.ts` speaks the
protocol; `dav-portal.ts` asks the portal (`/api/cloud/drive`, signed with
`FILES_KEYS`) one question per request, so names, permissions, quota and
the file log follow the same rules as /cloud. The bytes never leave this
service.

- A member signs in with their user name and a per-device drive password
  made on /cloud/drive. Ten failed sign-ins in 15 minutes from one address,
  or for one user name, close it for the rest of the window (429).
- The drive shows two folders: 我的檔案 and 共用.
- Writing to an existing file keeps the file (its shares and links stay)
  and puts its earlier bytes in the trash.
- Locks are given and refreshed but not enforced: Finder and Explorer
  mount read-only without them.
- Files the clients make for themselves (`._*`, `.DS_Store`, `Thumbs.db`,
  `desktop.ini`) are kept in memory for an hour, up to 256 KiB each, and
  never stored, listed on /cloud or counted.
- Windows Explorer refuses files over 50 MB until the WebClient setting
  `FileSizeLimitInBytes` is raised (at most 4 GB); the wiki page
  `life/cloud-drive` has the steps.

## The hop between the service and the storage

Decision (2026-12-21, accepted risk): NFS to the storage runs in clear
(`sec=sys`), with no tunnel, because the measured path stays on the lab's
private network. Instead of encrypting the hop, the service runs only while
that path is the one recorded, and stops (fail closed) when it changes.

Reason: the storage is a NAS the lab does not run, so a tunnel or Kerberos
would need software and keys on a machine outside our control, for a path
that never leaves the room. The NAS export admits only the file host.

What is accepted: someone with access to that private network could read the
NFS traffic. What is not accepted: the same traffic over any other path.

Rejected:

- A WireGuard tunnel (the earlier decision): it needs a peer on the NAS.
- NFS with Kerberos privacy (`sec=krb5p`): it needs a KDC and keytabs on both
  hosts, which is too much to run for one mount.

## The path check

`hop-check.sh` traces the path from the file host to the storage server and
passes only when every hop before the server is a private address (RFC 1918)
and the hops are exactly `FILES_HOPS`, in order. A hop that does not answer
fails too. A path that differs is traced again (3 tries) before it counts.

It writes `ok <time> <hops>` or `fail <time> <reason>` to a state file. The
file service reads that file (`FILES_HOP_FILE`, from the host directory
`FILES_HOP_DIR`) on every storage check and answers 503 unless the last check
passed within 26 hours. So a changed path, a failed check, a check that did
not run and a start before any check all stop the service.

`files/host/` has the systemd units that run it at boot and every hour. A
failed check logs `storage_down` with the reason in the service's log, and
the health check from outside (`/healthz` answers 503) raises the alert.

The storage check overwrites `.probe` in place every 5 s (no create,
truncate or delete, which the storage server can hold for seconds). A check
with no answer after 5 s makes `/healthz` and new requests answer 503, and
the open uploads and downloads go on; only a check that fails with an error,
or one with no answer for 60 s (`FILES_CUT_MS`), cuts them and logs
`storage_cut`.

Install on the file host, once:

1. Copy `hop-check.sh` to `/usr/local/sbin/portal-files-hop-check` (mode
   `755`), and the two units to `/etc/systemd/system/`.
2. Write `/etc/portal-files/hop.env` with `FILES_STORAGE` (the storage
   volume's mount point, `/var/lib/docker/volumes/portal-files_storage/_data`), `FILES_HOPS` (the
   hops recorded in the private runbook) and
   `FILES_HOP_STATE=/var/lib/portal-files-hop/state`.
3. `systemctl daemon-reload`, `systemctl start portal-files-hop.service`, and
   check the state file starts with `ok`. Then
   `systemctl enable --now portal-files-hop.timer`.
4. Set `FILES_HOP_DIR=/var/lib/portal-files-hop` for `compose.yaml`.

After a planned change to the network, trace again by hand, update
`FILES_HOPS` and the runbook, and run the service unit once.

## Mount recipe

Only the file service's container mounts the storage. Docker mounts it, from
the named volume `storage` in `compose.yaml`, when the container starts, and
lets go of it when the container stops. The host has no fstab entry, and no
other process or container mounts it.

1. Make one folder on the storage for the service, owned by the service's
   user (`FILES_USER`) with mode `700`. Mount only that folder, never the
   share root.
2. Set the volume for `compose.yaml`:

   ```
   FILES_STORAGE_TYPE=nfs4
   FILES_STORAGE_OPTIONS=addr=<server>,vers=4.1,hard,proto=tcp
   FILES_STORAGE_DEVICE=:<export>/<folder>
   ```

   Use `hard` (the default), never `soft`: a soft mount gives up on a write
   that may still arrive, and the file is then lost or half written. While the
   storage is away, the service answers 503 by itself (`mount.ts`) and
   continues when it is back. If the storage is away when the container
   starts, Docker does not start it.

3. Run the service as the folder's user, never root: the service refuses to
   start as uid 0, and runs with no capability, so it cannot `chown` or reach
   another uid's files. Root squash on the export is not relied on: with
   `sec=sys` a client's root can act as any uid anyway.
4. Install the path check (above), then the first time only run `init` (see
   the top of `compose.yaml`).

## Measured

`files/bench.sh <mount point>` writes 1 GiB sequentially, reads it back (with
the page cache dropped when run as root) and times 200 small
create/fsync/rename operations. It refuses a directory that is not a mount
unless `--allow-local` is given. Run it on the file host and record the result in
the table; compare a later run against it (change = (after - before) / before).

| Figure                 | Before | After | Change (%) |
| ---------------------- | ------ | ----- | ---------- |
| Write (MB/s)           |        |       |            |
| Read (MB/s)            |        |       |            |
| Small ops median (ms)  |        |       |            |
| Small ops p95 (ms)     |        |       |            |
| Small ops max (ms)     |        |       |            |
| Small ops rate (ops/s) |        |       |            |

Keep a later comparison (for example after a change to the mount options) as a
dated row set below the table.

Site details (host names, addresses, accounts) are not written here, because
this repository is public. They live in the private ops tracker.
