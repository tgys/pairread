#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
SPLICE="/home/tei/projects/twilio/ios/tools/splice"
IPA="$ROOT/dist/Pairread.ipa"
ANISETTE="${ANISETTE_SERVER:-http://127.0.0.1:6970}"

export LD_LIBRARY_PATH="/tmp/splice-libs:\
/nix/store/8m7dc8jxfsw2b3drl98hh4nj6nda5nyl-libsecret-0.21.8.2/lib:\
/nix/store/rj0sh9bqfc62j2jvh6zahd0a9rpnwgw9-glib-2.90.0/lib:\
/nix/store/ig6jj8rp18mdzzjy0z1yjrnx881r5sqv-gnutls-3.8.13/lib:\
/nix/store/pd1w2rqykvhzj8lm8zy3zgb87d1ri2x8-libplist-2.7.0/lib:\
/nix/store/l6l825shs2ynvscvbhfrmny8jwa73szl-libimobiledevice-1.4.0/lib:\
/nix/store/ylvk5w7v5hng8yk4x84dz9hdg2h9wjq7-libusbmuxd-2.1.1/lib:\
/nix/store/yaaga9a036ndjm9aq25ns8i3ms0nddrq-libimobiledevice-glue-1.3.3/lib:\
/nix/store/b6xbnazwg7giz5pfpdnhy61n5hahb1kh-libtatsu-1.0.5/lib:\
/nix/store/39jzpf9ray7mxjnlmqbrxlyz0dsz0448-openssl-3.6.3/lib:\
/nix/store/m9y00qgmfbzvlffgbx0hi5hc38dps46q-pcre2-10.49/lib:\
/nix/store/459kh2fvd4n7ayy4jbmsafq64pm4yyhj-util-linux-minimal-2.42.4-lib/lib:\
/nix/store/zy879gpqy4w1yyzf1q0cbfkpa9fvs7xf-libffi-3.8.0/lib:\
${LD_LIBRARY_PATH:-}"
export SSL_CERT_FILE="/home/tei/projects/twilio/ios/tools/ca-bundle/apple-trust.pem"
export NIX_SSL_CERT_FILE="$SSL_CERT_FILE"
export CURL_CA_BUNDLE="$SSL_CERT_FILE"
export OPENSSL_CONF="/home/tei/projects/twilio/ios/tools/openssl-etc/openssl.cnf"
unset SSL_CERT_DIR

if [[ ! -x "$SPLICE" ]]; then
  echo "missing splice binary at $SPLICE" >&2
  exit 1
fi
if [[ ! -f "$IPA" ]]; then
  echo "missing IPA at $IPA — download from GitHub Actions first" >&2
  exit 1
fi

if ! curl -sf -m 8 "$ANISETTE/" >/dev/null; then
  echo "Anisette server at $ANISETTE is not returning headers." >&2
  exit 1
fi

if ! idevice_id -l | grep -q .; then
  echo "No iPhone connected over USB. Plug it in, unlock it, and trust this computer." >&2
  exit 1
fi

echo "Device: $(idevice_id -l | head -1)"
echo "Developer Mode: $(idevicedevmodectl list 2>/dev/null | tail -n +1 || true)"
echo
echo "If Developer Mode is disabled: iPhone → Settings → Privacy & Security → Developer Mode → On, then reboot."
echo

echo "Log in to your Apple ID (2FA code will be requested if Apple asks):"
"$SPLICE" --anisette-server "$ANISETTE" login

"$SPLICE" --anisette-server "$ANISETTE" install "$IPA"
echo
echo "On the iPhone: Settings → General → VPN & Device Management → trust the developer,"
echo "then open Pairread from the home screen."
