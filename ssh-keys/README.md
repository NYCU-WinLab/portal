# SSH keys for machines

Members keep their SSH public keys on `/keys`. A service reads the keys a member turned on for it there, one for each machine they log in from, or their first key until they turn a key on or off for that service. After that it reads exactly the keys that are on, so a member who deletes the last one is read none. A service is somewhere members log in: a jump host, a platform. Portal admins make services on `/keys/services`; each has a read key its machines fetch the keys with.

## What members can add

The page, `add_ssh_key` and `preview_ssh_keys` read the same forms (`lib/ssh-key-formats.ts`) and keep only the key type and its blob:

| Form | Made with |
|------|-----------|
| OpenSSH lines, several at once | `ssh-keygen` |
| An armored OpenPGP key: its valid authentication subkey, as `gpg --export-ssh-key` picks it | `gpg --armor --export` |
| PEM, `BEGIN PUBLIC KEY` and `BEGIN RSA PUBLIC KEY` | `openssl pkey -pubout` |
| The SSH2 file, RFC 4716 | PuTTYgen, Save public key |

Private keys, SSH certificates, lines with `authorized_keys` options, DSA and RSA under 2048 bits are refused with the reason. OpenPGP signatures, revocations and expiry are checked by [openpgp.js](https://openpgpjs.org), loaded on the server only: a mistake in a parser of our own there would let a revoked key log in.

A key from OpenPGP keeps the earlier expiry of the PGP key and its subkey. After it, the lists below leave the key out. A machine that copied the key earlier does not learn of it: `portal-keys` can serve its copy for a day while the portal is down, and a machine that reads the keys only once keeps them. Adding a newer copy of the same PGP key moves the expiry. Revoking a PGP key tells the portal nothing: the member deletes it on `/keys`.

`lib/ssh-key-fixtures.json` holds test keys beside what `gpg` and `ssh-keygen` print for them; `scripts/ssh-key-fixtures.sh` makes it.

## Read a service's keys

```sh
# every member allowed in, as authorized_keys text
curl -H "Authorization: Bearer wkk_…" "https://portal.winlab.tw/api/ssh-keys/services/<slug>?format=text"
# one member
curl -H "Authorization: Bearer wkk_…" "https://portal.winlab.tw/api/ssh-keys/services/<slug>/<username>?format=text"
```

Without `?format=text` (or `Accept: text/plain`) the answer is JSON: `[{"username": "alice", "keys": ["ssh-ed25519 AAAA… alice"]}]`, or one such object for one member. Every answer carries an `ETag`; send it back as `If-None-Match` to get `304` while nothing changed.

The text list of every member starts with `cert-authority,principals="<usernames>"` lines for the lab CA (ca.winlab.tw), naming every member the service lets in now, at most 40 per line: OpenSSH 9.1 reads only the first 40 names of a `principals=` option, so keep every such line, not just the first. Such a member can then log in with a lab SSH certificate as well as a key, with nothing to change on the machine, and one taken out is refused at the next login. The one-member list has no such line.

A member can also let their own agent in, on the agent settings page. The list then has separate lines like `cert-authority,principals="agent:<handle>"`. That agent logs in only with a short certificate of its own, whose key id names the agent and its owner, so the machine's log shows who it was. Turning the agent or the service off takes the name off the list. A script that reads this list must keep these lines too.

A member can also register their own SSH CA for a service, on the certificates page. The list then has one line for each: `cert-authority,principals="<names>",from="<addresses>" <key> member-ca:<username>`. Only certificates that CA signed, with one of those principals and from one of those addresses, get in. The portal never sees the certificates: the machine's log shows the CA's fingerprint and the key id its owner wrote in. Keep the line whole: without `from=` the CA works from anywhere.

- The line is only in the text list of every member. JSON, the one-member list and the lists of members' keys never carry it, so a reader of plain keys cannot take a CA for a login key. A script that reads the text list itself must skip or keep lines that start with `cert-authority`, never cut the key out of them.
- It is gone at the next read once its member removes it, loses the service or leaves, or has not used the portal in a browser for 90 days. There is no revocation list, so a machine refuses its certificates after its next read of the list; one that cannot reach the portal goes on with its last copy: up to `MAX_AGE` (one day) with `portal-keys`, and for as long as it is cut off with a sync of your own that keeps the old file. A connection already open stays open.
- Only a service that read this list in the last 30 days takes a CA: the page offers no other, and `register_ssh_ca` refuses it. A new service is offered after its first read.
- An agent may ask for a CA or a change to one through MCP, but it waits until the member confirms it on the page.
- Principals take letters, digits and `. _ @ -`, at most 5; addresses are at most 10, no wider than a /16, or a /48 for IPv6: one campus or one site. A wider one would let a stolen CA be used from networks its owner has nothing to do with.

| Status | Meaning |
|--------|---------|
| `401` | No read key, or one the portal does not know (replaced or its service deleted) |
| `403` | The read key belongs to another service |
| `503` | Keycloak could not say who is a member: keep the list read last |

Who is served is decided on every read: the member's Keycloak account must be enabled, an open service takes current lab members (not alumni), and any other service only the members an admin granted. A grant taken away or a key deleted is gone on the next read; an account disabled in Keycloak within 10 minutes.

## Set up a jump host

`portal-keys` is an `AuthorizedKeysCommand`: sshd asks it on each login, it asks the portal, and it keeps the answer so logins still work while the portal is down.

```sh
sudo useradd --system --shell /usr/sbin/nologin portal-keys
sudo install -m 755 portal-keys /usr/local/bin/portal-keys
sudo install -d -o portal-keys -m 700 /etc/portal-keys /var/cache/portal-keys
printf 'SERVICE=b09\nSHARED="p4user"\n' | sudo -u portal-keys tee /etc/portal-keys/env
sudo -u portal-keys sh -c 'umask 077; cat > /etc/portal-keys/token'   # paste the read key, then Ctrl-D
printf 'AuthorizedKeysCommand /usr/local/bin/portal-keys %%u\nAuthorizedKeysCommandUser portal-keys\n' |
  sudo tee /etc/ssh/sshd_config.d/portal-keys.conf
sudo sshd -t && sudo systemctl reload ssh
```

`/var/cache/portal-keys` must exist and be writable by the `AuthorizedKeysCommandUser`: when it is not, `portal-keys` refuses every login, even while the portal answers, and writes why to the system log (`journalctl -t portal-keys`).

`SHARED` lists the accounts every member of the service logs in to (B09's `p4user`); no other account is answered. Add `OWN=yes` to also let a member in to the local account that has their username. It skips accounts under uid 1000 and from 60000 up (`nobody` is 65534), but an account such as `ubuntu` or `admin` is then open to whoever holds that username in Keycloak, so set it only on a machine whose accounts are all members'. Check a login with a key before turning `PasswordAuthentication` off.

A machine that cannot reach the portal serves the list it read last for one day (`MAX_AGE`, in minutes, in `/etc/portal-keys/env`), then nobody. To cut a member off during an outage, delete `/var/cache/portal-keys/<account>`. When the portal refuses the read key (`401`, `403`), the copy is deleted and nobody gets in until the machine holds a working key.

## Read a member's keys

Any member can read another member's public keys, with an API key allowed into SSH 金鑰 (`/api-keys`) or the `list_member_ssh_keys` tool. Such a key only reads: adding a key or picking one for a service takes the page or MCP.

```sh
curl -H "Authorization: Bearer wak_…" "https://portal.winlab.tw/api/ssh-keys/members/<username>?format=text" >> ~/.ssh/authorized_keys
```

Without `format=text` the answer is JSON, and `details` says for each key its label, the machine that holds it and what the member says it is for.

The 成員 page (`/keys/members`) and the `list_ssh_key_members` tool list every member who keeps keys, with the same details, so you can find whose key to put on a machine you open for them.

## Carrel

Carrel reads `/api/ssh-keys/services/carrel/<username>` for each member of a tenant with its own read key. Tenant membership stays in Carrel; the portal answers per member.

An owner on Carrel may also let an agent into one machine by its handle. Carrel then asks `/api/ssh-keys/services/carrel/agents/<handle>`, which answers `{"agent": {"id", "handle", "disabled"}}`, or `{"agent": null}` for a handle nobody has. Carrel keeps the id: when it is gone or another one, the name comes off the machine.
