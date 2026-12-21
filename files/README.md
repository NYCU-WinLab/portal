# The file service

The file service moves the bytes of /cloud and is the only thing that mounts
the storage. Run it with `compose.yaml` (see the comment at its top for the
deploy steps). This page records how the hop between the service and its
storage is protected, and how to mount the storage.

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

`files/host/` has the systemd units that run it at boot and once a day. A
failed check logs `storage_down` with the reason in the service's log, and
the health check from outside (`/healthz` answers 503) raises the alert.

Install on the file host, once:

1. Copy `hop-check.sh` to `/usr/local/sbin/portal-files-hop-check` (mode
   `755`), and the two units to `/etc/systemd/system/`.
2. Write `/etc/portal-files/hop.env` with `FILES_STORAGE`, `FILES_HOPS` (the
   hops recorded in the private runbook) and
   `FILES_HOP_STATE=/var/lib/portal-files-hop/state`.
3. `systemctl daemon-reload`, `systemctl start portal-files-hop.service`, and
   check the state file starts with `ok`. Then
   `systemctl enable --now portal-files-hop.timer`.
4. Set `FILES_HOP_DIR=/var/lib/portal-files-hop` for `compose.yaml`.

After a planned change to the network, trace again by hand, update
`FILES_HOPS` and the runbook, and run the service unit once.

## Mount recipe

1. Mount the export on the file host:

   ```
   <storage address>:<export>  <mount point>  nfs4  vers=4.1,hard,proto=tcp,_netdev,nofail  0 0
   ```

   Use `hard` (the default), never `soft`: a soft mount gives up on a write
   that may still arrive, and the file is then lost or half written. While the
   storage is away, the service answers 503 by itself (`mount.ts`) and
   continues when it is back. `nofail` lets the host boot without it.
2. Check the export squashes root: a file written as root on the mount must
   not be owned by uid 0, and root must not read the service user's private
   files.
3. Mount only a folder owned by the service user with mode `700`, never the
   share root.
4. Make the mount point the `FILES_STORAGE` of `compose.yaml`. The bind uses
   `rslave` propagation, so a mount that comes back after the container
   started is seen inside it.
5. Install the path check (above), then the first time only run `init` once
   the storage is mounted (see the top of `compose.yaml`).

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
