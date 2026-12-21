#!/usr/bin/env bash
# Runs on the file host, at boot and every hour (files/host/), and by hand
# after any change to the mount or the network. NFS to the storage runs in
# clear on a private path (accepted risk, see README.md), so this lets the
# file service run only while that path is the one recorded:
#   - every hop before the storage is a private address (RFC 1918), and
#   - the hops are exactly FILES_HOPS, in order.
# It writes the result to FILES_HOP_STATE: "ok <unix seconds> <hops>" when it
# passes, "fail <unix seconds> <reason>" when not. The service reads that file
# (FILES_HOP_FILE) and answers 503 unless it passed within 26 hours.
#   FILES_STORAGE=<the storage volume's mount point on the host> FILES_HOPS=<a.b.c.d,e.f.g.h,...> \
#     FILES_HOP_STATE=<state file> ./hop-check.sh
# MOUNTINFO overrides /proc/self/mountinfo and TRACEROUTE the traceroute
# command (both used to test this script); TRIES and PAUSE how often a path
# that differs is traced again before it counts.
set -euo pipefail

: "${FILES_STORAGE:?set FILES_STORAGE to the storage mount point}"
: "${FILES_HOPS:?set FILES_HOPS to the recorded hops, comma separated}"
: "${FILES_HOP_STATE:?set FILES_HOP_STATE to the file the service reads}"
mountinfo=${MOUNTINFO:-/proc/self/mountinfo}
traceroute=${TRACEROUTE:-traceroute}
tries=${TRIES:-3}
pause=${PAUSE:-10}

write() {
  local tmp
  tmp=$(mktemp "$FILES_HOP_STATE.XXXXXX")
  printf '%s %s %s\n' "$1" "$(date +%s)" "$2" >"$tmp"
  chmod 644 "$tmp"
  mv -f "$tmp" "$FILES_HOP_STATE"
}
fail() {
  write fail "$*"
  echo "hop-check: FAIL: $*" >&2
  exit 1
}

ip_to_int() {
  local a b c d n
  IFS=. read -r a b c d <<<"$1"
  for n in "$a" "$b" "$c" "$d"; do
    [[ $n =~ ^[0-9]+$ ]] && ((n <= 255)) || return 1
  done
  echo $(((a << 24) | (b << 16) | (c << 8) | d))
}

private() {
  local n
  n=$(ip_to_int "$1") || return 1
  (((n & 0xFF000000) == 0x0A000000)) ||   # 10.0.0.0/8
    (((n & 0xFFF00000) == 0xAC100000)) || # 172.16.0.0/12
    (((n & 0xFFFF0000) == 0xC0A80000))    # 192.168.0.0/16
}

dir=$(realpath -m "$FILES_STORAGE")
# The last entry for the mount point is the one in effect.
line=$(awk -v dir="$dir" '$5 == dir { l = $0 } END { print l }' "$mountinfo")
[ -n "$line" ] || fail "$dir is not a mount point"

# Fields after the " - " separator: fstype, source, super options.
rest=${line#* - }
read -r fstype source super <<<"$rest"
case $fstype in nfs | nfs4) ;; *) fail "$dir is a $fstype mount, not NFS" ;; esac

# addr= is the server address the kernel really uses; the source may be a name.
if [[ ,$super, =~ ,addr=([^,]+), ]]; then server=${BASH_REMATCH[1]}; else server=${source%:*}; fi
ip_to_int "$server" >/dev/null || fail "server address '$server' is not an IPv4 address"

# One probe per hop, numbers only. The hops are every answer before the
# server; a hop that does not answer is a '*' and never matches.
trace() {
  "$traceroute" -n -q 1 -w 2 -m 16 "$server" 2>/dev/null |
    awk 'NR > 1 && $1 ~ /^[0-9]+$/ { print $2 }'
}

why=""
for ((try = 1; try <= tries; try += 1)); do
  ((try == 1)) || sleep "$pause"
  mapfile -t answers < <(trace)
  if [ "${#answers[@]}" -eq 0 ] || [ "${answers[-1]}" != "$server" ]; then
    why="the trace did not reach $server"
    continue
  fi
  hops=("${answers[@]:0:${#answers[@]}-1}")
  why=""
  for hop in "${hops[@]}"; do
    private "$hop" || why="hop $hop is not a private address"
  done
  got=$(
    IFS=,
    echo "${hops[*]}"
  )
  [ -n "$why" ] || [ "$got" = "$FILES_HOPS" ] || why="the hops are $got, not $FILES_HOPS"
  [ -n "$why" ] || break
done
[ -z "$why" ] || fail "$why"

write ok "$got"
echo "nfs: $fstype, server $server, options $super"
echo "hop-check: ok, the path to $server is $got"
