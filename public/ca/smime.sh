#!/bin/sh
# Get a WinLab S/MIME certificate (signed and encrypted mail) as a .p12 file.
# Signs in with your lab account in the browser; the certificate holds the email
# on your lab account (nycu.edu.tw or winlab.tw), lasts 1 year, RSA 2048.
# Keep every old .p12: mail encrypted to an old certificate opens only with its key.
set -eu
FP=3caa3c7b7198b8c235398b62302e65a695eddc9a7c830bc9b040c7f257767870
CA_URL="${WINLAB_CA_URL:-https://ca.winlab.tw}"
FP="${WINLAB_CA_FP:-$FP}"
DIR="${WINLAB_SMIME_DIR:-$HOME/winlab-smime}"

if ! command -v step >/dev/null 2>&1; then
  echo "step is missing. Run first: curl -fsSL https://portal.winlab.tw/ssh-ca/setup.sh | sh" >&2
  exit 1
fi
step ca bootstrap --ca-url "$CA_URL" --fingerprint "$FP" --force >/dev/null
ROOT="$(step path)/certs/root_ca.crt"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# The CA ignores the requested name and writes the email from your sign-in.
step ca certificate mail "$tmp/me.crt" "$tmp/me.key" --provisioner winlab \
  --kty RSA --size 2048 --not-after 8760h >/dev/null
email=$(step certificate inspect "$tmp/me.crt" --format json | tr -d ' \n' | sed 's/.*"names":\["\([^"]*\)".*/\1/')

mkdir -p "$DIR"
chmod 700 "$DIR"
out="$DIR/$email-$(date +%Y%m%d)"
# --legacy: 3DES and SHA-1 MAC, which macOS 14 and older and Windows import.
if [ -n "${WINLAB_P12_PASSWORD_FILE:-}" ]; then
  step certificate p12 "$out.p12" "$tmp/me.crt" "$tmp/me.key" --ca "$ROOT" --legacy \
    --password-file "$WINLAB_P12_PASSWORD_FILE" --force >/dev/null
else
  echo "Choose a password for the .p12 file. Your mail app asks for it once, at import."
  step certificate p12 "$out.p12" "$tmp/me.crt" "$tmp/me.key" --ca "$ROOT" --legacy --force >/dev/null
fi
chmod 600 "$out.p12"
cp "$ROOT" "$DIR/winlab-root.crt"
echo "done: $out.p12 ($email)"
echo "next: import it into your mail app, see https://portal.winlab.tw/wiki/infra/lab-ca"
