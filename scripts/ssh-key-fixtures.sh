#!/bin/bash
# Makes lib/ssh-key-fixtures.json: public keys in every form a member may
# paste, made with gpg, ssh-keygen, openssl and puttygen, each beside what
# gpg --export-ssh-key or ssh-keygen -i prints for it. Every name is made
# up, and the private keys are thrown away with the temporary folder.
#   PUTTYGEN=puttygen bash scripts/ssh-key-fixtures.sh > lib/ssh-key-fixtures.json
set -euo pipefail
PUTTYGEN=${PUTTYGEN:-puttygen}
W=$(mktemp -d)
trap 'gpgconf --homedir "$W/gpg" --kill all; rm -rf "$W"' EXIT
export GNUPGHOME=$W/gpg
mkdir -m 700 "$GNUPGHOME" "$W/out"
printf "no-auto-check-trustdb\ntrust-model always\n" > "$GNUPGHOME/gpg.conf"
cd "$W"

G() { gpg --batch --quiet --yes --pinentry-mode loopback --passphrase '' "$@" 2>/dev/null; }
fpr() { gpg --with-colons --list-keys "$1" | awk -F: '$1=="fpr"{print $10}' | sed -n "${2:-1}p"; }
FAR=20990101T000000
OLD=20200101T000000
primary() { G "${@:3}" --quick-gen-key "$1 <$1@example.test>" "${2:-ed25519}" cert "$FAR"; }
sub() { G "${@:4}" --quick-add-key "$(fpr "$1@example.test")" "$2" "${3:-auth}" "$FAR"; }
# save <name>: the armored key, and what gpg says its SSH key is.
save() {
  gpg --armor --export "$1@example.test" > "out/$1.txt"
  gpg --export-ssh-key "$1@example.test" > "out/$1.ssh" 2>/dev/null || rm -f "out/$1.ssh"
}

for algo in ed25519 rsa3072 nistp256 nistp384 nistp521 brainpoolP256r1 rsa1024; do
  name=pgp-${algo,,}
  primary "$name"; sub "$name" "$algo"; save "$name"
done
G --quick-gen-key "pgp-primary <pgp-primary@example.test>" ed25519 cert,auth never
save pgp-primary
primary pgp-no-auth; sub pgp-no-auth cv25519 encr; save pgp-no-auth
primary pgp-two ed25519 --faked-system-time "$OLD"
sub pgp-two ed25519 auth --faked-system-time "$OLD"; sub pgp-two rsa3072; save pgp-two
primary pgp-revoked-subkey; sub pgp-revoked-subkey ed25519
printf 'key 1\nrevkey\ny\n0\n\ny\nsave\n' | gpg --quiet --no-tty --command-fd 0 --pinentry-mode loopback --passphrase '' --edit-key pgp-revoked-subkey@example.test >/dev/null 2>&1
save pgp-revoked-subkey
primary pgp-revoked; sub pgp-revoked ed25519
sed 's/^:---/---/' "$GNUPGHOME/openpgp-revocs.d/$(fpr pgp-revoked@example.test).rev" | gpg --batch --quiet --import 2>/dev/null
save pgp-revoked
G --faked-system-time "$OLD" --quick-gen-key "pgp-expired <pgp-expired@example.test>" ed25519 cert 1y
F=$(fpr pgp-expired@example.test)
G --faked-system-time "$OLD" --quick-add-key "$F" ed25519 auth never; save pgp-expired
primary pgp-expired-subkey ed25519 --faked-system-time "$OLD"
F=$(fpr pgp-expired-subkey@example.test)
G --faked-system-time "$OLD" --quick-add-key "$F" ed25519 auth 1y; save pgp-expired-subkey
# The same key before and after its owner moved the subkey's day.
primary pgp-renewed; F=$(fpr pgp-renewed@example.test)
G --quick-add-key "$F" ed25519 auth 20400101T000000; save pgp-renewed
mv out/pgp-renewed.txt out/pgp-before-renewal.txt; mv out/pgp-renewed.ssh out/pgp-before-renewal.ssh
sleep 1
G --quick-set-expire "$F" 20500101T000000 "$(fpr pgp-renewed@example.test 2)"; save pgp-renewed
primary pgp-100-subkeys; for _ in $(seq 99); do sub pgp-100-subkeys cv25519 encr; done
sub pgp-100-subkeys ed25519; save pgp-100-subkeys

for spec in ed25519: rsa:3072 ecdsa:256 ecdsa:384 ecdsa:521; do
  type=${spec%:*} bits=${spec#*:}
  ssh-keygen -q -t "$type" ${bits:+-b "$bits"} -N '' -C "$type$bits@example" -f "k$type$bits"
  cp "k$type$bits.pub" "out/line-$type$bits.txt"; cp "k$type$bits.pub" "out/line-$type$bits.ssh"
  ssh-keygen -e -m RFC4716 -f "k$type$bits.pub" > "out/ssh2-$type$bits.txt"
  ssh-keygen -i -m RFC4716 -f "out/ssh2-$type$bits.txt" > "out/ssh2-$type$bits.ssh"
done
"$PUTTYGEN" ked25519 -O private \
  -C 'a long comment of made-up words, long enough that it runs over one line of the file' \
  -o k.ppk --new-passphrase /dev/null
"$PUTTYGEN" k.ppk -O public -o out/ssh2-puttygen.txt
ssh-keygen -i -f out/ssh2-puttygen.txt > out/ssh2-puttygen.ssh

openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out rsa.pem
openssl pkey -in rsa.pem -pubout -out out/pem-rsa.txt
openssl rsa -in rsa.pem -RSAPublicKey_out -out out/pem-pkcs1.txt 2>/dev/null
ssh-keygen -i -m PKCS8 -f out/pem-rsa.txt > out/pem-rsa.ssh
ssh-keygen -i -m PEM -f out/pem-pkcs1.txt > out/pem-pkcs1.ssh
for curve in P-256 P-384 P-521; do
  openssl genpkey -quiet -algorithm EC -pkeyopt ec_paramgen_curve:$curve -out ec.pem
  openssl pkey -in ec.pem -pubout -out "out/pem-${curve,,}.txt"
  ssh-keygen -i -m PKCS8 -f "out/pem-${curve,,}.txt" > "out/pem-${curve,,}.ssh"
done
openssl genpkey -quiet -algorithm ED25519 -out ed.pem; chmod 600 ed.pem
openssl pkey -in ed.pem -pubout -out out/pem-ed25519.txt
ssh-keygen -y -f ed.pem > out/pem-ed25519.ssh

openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:1024 -out weak.pem
openssl pkey -in weak.pem -pubout -out out/pem-rsa1024.txt
openssl genpkey -quiet -algorithm X25519 | openssl pkey -pubout -out out/pem-x25519.txt
openssl genpkey -quiet -genparam -algorithm DSA -pkeyopt dsa_paramgen_bits:2048 -out dsa.param
openssl genpkey -quiet -paramfile dsa.param | openssl pkey -pubout -out out/pem-dsa.txt
openssl req -x509 -newkey ed25519 -nodes -keyout /dev/null -subj /CN=example.test -out out/x509.txt 2>/dev/null
ssh-keygen -q -s ked25519 -I made-up -n made-up kecdsa256.pub && cp kecdsa256-cert.pub out/certificate.txt

python3 - <<'PY'
import json, pathlib
out = pathlib.Path("out")
print(json.dumps({p.stem: {"text": p.read_text(), "ssh": (out / f"{p.stem}.ssh").read_text().splitlines() if (out / f"{p.stem}.ssh").exists() else []} for p in sorted(out.glob("*.txt"))}, indent=1))
PY
