# The file service

The file service moves the bytes of /cloud and is the only thing that mounts
the storage. Run it with `compose.yaml` (see the comment at its top for the
deploy steps). This page records how the hop between the service and its
storage is protected, and how to mount the storage.

## The hop between the service and the storage

Decision: the hop goes through an encrypted point-to-point tunnel
(WireGuard), and NFS runs over the tunnel addresses.

Reason: it encrypts every byte with no Kerberos realm to run, and the service
already treats the storage as a plain mount, so no code path changes.

Rejected:

- A private network alone: it isolates the traffic but does not encrypt it.
- NFS with Kerberos privacy (`sec=krb5p`): it needs a KDC and keytabs on both
  hosts, which is too much to run for one mount.

## Mount recipe

1. Bring up the WireGuard tunnel between the machine that runs the service and
   the machine that holds the storage. Each side gets one tunnel address, and
   the NFS export allows only the service's tunnel address.
2. Mount the export through the storage's tunnel address, never its address on
   the ordinary network:

   ```
   <storage tunnel address>:<export>  <mount point>  nfs  hard,_netdev  0 0
   ```

   Use `hard` (the default), never `soft`: a soft mount gives up on a write
   that may still arrive, and the file is then lost or half written. While the
   storage is away, the service answers 503 by itself (`mount.ts`) and
   continues when it is back.
3. Make the mount point the `FILES_STORAGE` of `compose.yaml`. The bind uses
   `rslave` propagation, so a mount that comes back after the container
   started is seen inside it.
4. The first time only, run `init` once the storage is mounted (see the top of
   `compose.yaml`).
5. Keep the tunnel up before the mount: order the mount after the tunnel
   interface (for example with a systemd `After=` on the WireGuard unit), so a
   reboot does not mount an unreachable address.

## Check the hop

A mount that silently falls back to the plain network address would undo the
encryption without any error. On the file host, after mounting and after any
change to the mount or the tunnel, run:

```
FILES_STORAGE=<mount point> FILES_TUNNEL_CIDR=<tunnel subnet> files/hop-check.sh
```

It reads the mount's server address from `/proc/self/mountinfo`, prints the
NFS version and options, and exits non-zero unless the address is inside the
tunnel subnet (or the path is not an NFS mount at all). It is a manual check:
`smoke.sh` does not call it, because CI has no NFS mount.

## Measured

`files/bench.sh <mount point>` writes 1 GiB sequentially, reads it back (with
the page cache dropped when run as root) and times 200 small
create/fsync/rename operations. It refuses a directory that is not a mount
unless `--allow-local` is given. Run it on the file host before the tunnel and
again after it, and fill in the table (change = (after - before) / before).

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
