#!/usr/bin/env bash
# Manual check, run on the file host (not in CI, which has no NFS mount):
# fails unless the storage mount is served from inside the tunnel subnet.
#   FILES_STORAGE=<mount point> FILES_TUNNEL_CIDR=<a.b.c.d/n> ./hop-check.sh
# MOUNTINFO overrides /proc/self/mountinfo (used to test this script).
set -euo pipefail

: "${FILES_STORAGE:?set FILES_STORAGE to the storage mount point}"
: "${FILES_TUNNEL_CIDR:?set FILES_TUNNEL_CIDR to the tunnel subnet, e.g. 10.8.0.0/24}"
mountinfo=${MOUNTINFO:-/proc/self/mountinfo}
fail() { echo "hop-check: FAIL: $*" >&2; exit 1; }

ip_to_int() {
  local a b c d n
  IFS=. read -r a b c d <<<"$1"
  for n in "$a" "$b" "$c" "$d"; do
    [[ $n =~ ^[0-9]+$ ]] && ((n <= 255)) || return 1
  done
  echo $(((a << 24) | (b << 16) | (c << 8) | d))
}

[[ $FILES_TUNNEL_CIDR =~ ^([0-9.]+)/([0-9]+)$ ]] || fail "FILES_TUNNEL_CIDR must look like 10.8.0.0/24"
net=$(ip_to_int "${BASH_REMATCH[1]}") || fail "bad address in FILES_TUNNEL_CIDR"
bits=${BASH_REMATCH[2]}
((bits <= 32)) || fail "bad prefix length in FILES_TUNNEL_CIDR"
mask=$(((0xFFFFFFFF << (32 - bits)) & 0xFFFFFFFF))

dir=$(realpath -m "$FILES_STORAGE")
# The last entry for the mount point is the one in effect.
line=$(awk -v dir="$dir" '$5 == dir { l = $0 } END { print l }' "$mountinfo")
[ -n "$line" ] || fail "$dir is not a mount point (no entry in $mountinfo)"

# Fields after the " - " separator: fstype, source, super options.
rest=${line#* - }
read -r fstype source super <<<"$rest"
case $fstype in nfs | nfs4) ;; *) fail "$dir is a $fstype mount, not NFS" ;; esac

# addr= is the server address the kernel really uses; the source may be a name.
if [[ ,$super, =~ ,addr=([^,]+), ]]; then server=${BASH_REMATCH[1]}; else server=${source%:*}; fi
addr_int=$(ip_to_int "$server") || fail "server address '$server' is not an IPv4 address"

version=unknown
[[ ,$super, =~ ,vers=([^,]+), ]] && version=${BASH_REMATCH[1]}
echo "nfs version: $version"
echo "options: $super"
echo "server: $server"
if (((addr_int & mask) != (net & mask))); then
  fail "server $server is outside the tunnel $FILES_TUNNEL_CIDR: the hop is not encrypted"
fi
echo "hop-check: ok, $dir is served over the tunnel"
