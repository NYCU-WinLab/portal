#!/usr/bin/env bash
# Throughput and latency of the storage mount, run on the file host before and
# after a change to the mount or the network (see "Measured" in README.md).
#   files/bench.sh [--allow-local] <directory on the mount>
# Writes 1 GiB sequentially, reads it back (page cache dropped when allowed),
# then times 200 small create/fsync/rename operations. BENCH_MIB and BENCH_OPS
# shrink the run for a quick try. Removes its own files.
set -euo pipefail

allow_local=0
if [ "${1:-}" = "--allow-local" ]; then
  allow_local=1
  shift
fi
[ $# -eq 1 ] || {
  echo "usage: $0 [--allow-local] <directory>" >&2
  exit 2
}
mib=${BENCH_MIB:-1024}
ops=${BENCH_OPS:-200}
[[ $mib =~ ^[0-9]+$ && $mib -ge 1 && $ops =~ ^[0-9]+$ && $ops -ge 1 ]] || {
  echo "bench: BENCH_MIB and BENCH_OPS must be positive integers" >&2
  exit 2
}

parent=$(realpath -m "$1")
if [ "$allow_local" -eq 0 ]; then
  mountpoint -q "$parent" || {
    echo "bench: $parent is not a mount point (use --allow-local to test a plain directory)" >&2
    exit 1
  }
fi
mkdir -p "$parent"
dir=$(mktemp -d "$parent/.bench.XXXXXX")
trap 'rm -rf "$dir"' EXIT

now_ms() { echo $(($(date +%s%N) / 1000000)); }
mbps() { awk -v m="$1" -v ms="$2" 'BEGIN { if (ms < 1) ms = 1; printf "%.1f", m * 1000 / ms }'; }

t0=$(now_ms)
dd if=/dev/zero of="$dir/big" bs=1M count="$mib" conv=fsync status=none
t1=$(now_ms)

sync
if ! { echo 3 >/proc/sys/vm/drop_caches; } 2>/dev/null; then
  echo "bench: cannot drop the page cache (not root); the read may come from memory" >&2
fi

t2=$(now_ms)
dd if="$dir/big" of=/dev/null bs=1M status=none
t3=$(now_ms)
rm -f "$dir/big"

t4=$(now_ms)
lat="$dir/lat"
: >"$lat"
for ((i = 0; i < ops; i++)); do
  s=$(date +%s%N)
  printf 'x' >"$dir/f$i.tmp"
  sync "$dir/f$i.tmp"
  mv "$dir/f$i.tmp" "$dir/f$i"
  e=$(date +%s%N)
  awk -v s="$s" -v e="$e" 'BEGIN { printf "%.3f\n", (e - s) / 1000000 }' >>"$lat"
done
sort -n "$lat" | awk '{ v[NR] = $1 }
  END {
    m = int((NR + 1) / 2); p = int(NR * 0.95); if (p < NR * 0.95) p++; if (p < 1) p = 1
    printf "small ops median: %s ms\nsmall ops p95: %s ms\nsmall ops max: %s ms\n", v[m], v[p], v[NR]
  }' >"$dir/summary"

echo "write: $(mbps "$mib" $((t1 - t0))) MB/s"
echo "read: $(mbps "$mib" $((t3 - t2))) MB/s"
cat "$dir/summary"
echo "small ops rate: $(mbps "$ops" $(($(now_ms) - t4))) ops/s ($ops create/fsync/rename)"
