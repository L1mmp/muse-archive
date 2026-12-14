#!/usr/bin/env bash
set -euo pipefail

fail() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail "Run with sudo."
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || fail "Expected Ubuntu 24.04."
origin=${1:-}
port=${2:-}
settings=/etc/muse-archive.env
if [[ -f $settings ]]; then
  [[ -n $origin ]] || origin=$(sed -n 's/^MUSE_PUBLIC_ORIGIN=//p' "$settings")
  [[ -n $port ]] || port=$(sed -n 's/^PORT=//p' "$settings")
fi
port=${port:-4173}
[[ -z $origin || $origin =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ ]] || fail "Expected an HTTPS origin or an empty value for SSH access."
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port >= 1024 && port <= 65535 )) || fail "Invalid loopback port."
src=$(cd "$(dirname "$0")/.." && pwd)
app=/opt/muse-archive
[[ $src != "$app" ]] || fail "Keep the source checkout outside $app, for example in ~/muse-source."
state=/var/lib/muse-archive
unit=muse-archive.service

missing=()
for package in git ca-certificates curl gpg xz-utils iproute2; do
  if [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true) != installed ]]; then
    missing+=("$package")
  fi
done
if (( ${#missing[@]} )); then
  apt-get update
  DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y --no-install-recommends "${missing[@]}"
fi
listener=$(ss -H -ltnp "sport = :$port")
if [[ -n $listener ]]; then
  pid=$(systemctl show "$unit" -p MainPID --value || true)
  [[ $pid =~ ^[1-9][0-9]*$ && $listener == *"pid=$pid,"* ]] || fail "TCP $port is already occupied. Choose another loopback port."
fi

case $(dpkg --print-architecture) in
  amd64) arch=x64 ;;
  arm64) arch=arm64 ;;
  *) fail "Supported VPS architectures: amd64, arm64." ;;
esac
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
dist=https://nodejs.org/dist/latest-v24.x
if [[ -n ${NODE_VERSION:-} ]]; then
  [[ $NODE_VERSION =~ ^24\.[0-9]+\.[0-9]+$ ]] || fail "Expected NODE_VERSION=24.x.y"
  dist=https://nodejs.org/dist/v$NODE_VERSION
fi
fetch() { curl --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' "$1" -o "$2"; }
fetch "$dist/SHASUMS256.txt" SHASUMS256.txt
fetch "$dist/SHASUMS256.txt.sig" SHASUMS256.txt.sig
git clone --quiet --depth 1 https://github.com/nodejs/release-keys.git keys
GNUPGHOME="$tmp/keys/gpg" gpg --batch --verify SHASUMS256.txt.sig SHASUMS256.txt
entry=$(grep -E "  node-v24\.[0-9]+\.[0-9]+-linux-$arch\.tar\.xz$" SHASUMS256.txt)
archive=${entry##* }
version=${archive%-linux-*}
[[ -z ${NODE_VERSION:-} || $version == node-v"$NODE_VERSION" ]] || fail "Version mismatch"
install -d "$app" "$app/bin" "$app/public"
if [[ ! -x $app/bin/node || $("$app/bin/node" --version) != "${version#node-}" ]]; then
  fetch "https://nodejs.org/dist/${version#node-}/$archive" "$archive"
  echo "$entry" | sha256sum --check -
  tar xJf "$archive" "${archive%.tar.xz}/bin/node"
  install -m 0755 "${archive%.tar.xz}/bin/node" "$app/bin/node.new"
  mv -f "$app/bin/node.new" "$app/bin/node"
fi
for file in auth.js init-accounts.js package.json server.js; do
  install -m 0644 "$src/$file" "$app/$file.new"
  mv -f "$app/$file.new" "$app/$file"
done
install -m 0644 "$src"/public/* "$app/public/"
id muse-archive >/dev/null 2>&1 || useradd --system --user-group --home-dir "$state" --shell /usr/sbin/nologin muse-archive
install -d -o muse-archive -g muse-archive -m 0700 "$state"
export MUSE_DB_PATH="$state/accounts.sqlite"
node="$app/bin/node"
if [[ -n $origin ]]; then
  origin=$("$node" -e 'console.log(new URL(process.argv[1]).origin)' "$origin")
fi
if [[ ! -f $MUSE_DB_PATH ]] || ! runuser -u muse-archive -- "$node" --input-type=module -e '
  import { DatabaseSync } from "node:sqlite";
  const db = new DatabaseSync(process.env.MUSE_DB_PATH, {readOnly: true});
  process.exitCode = db.prepare("SELECT count(*) AS n FROM accounts").get().n === 2 ? 0 : 1;
'; then
  if [[ -z ${MUSE_LOGIN_1:-}${MUSE_PASSWORD_1:-}${MUSE_LOGIN_2:-}${MUSE_PASSWORD_2:-} ]]; then
    for i in 1 2; do
      read -r -p "Login $i: " "MUSE_LOGIN_$i" </dev/tty
      IFS= read -rs -p "Password $i: " "MUSE_PASSWORD_$i" </dev/tty
      echo >&2
      export "MUSE_LOGIN_$i" "MUSE_PASSWORD_$i"
    done
  fi
  runuser -u muse-archive -- "$node" "$app/init-accounts.js"
  unset MUSE_PASSWORD_1 MUSE_PASSWORD_2 MUSE_LOGIN_1 MUSE_LOGIN_2
fi
cat >runtime.env <<EOF
PORT=$port
MODEL_VAULT_DIR=$state/vault
MUSE_DB_PATH=$MUSE_DB_PATH
MUSE_PUBLIC_ORIGIN=$origin
EOF
install -m 0600 runtime.env "$settings"
install -m 0644 "$src/deploy/$unit" "/etc/systemd/system/$unit"
systemctl daemon-reload
systemctl enable "$unit"
systemctl restart "$unit"
probe_host=${origin#https://}
curl --silent --show-error --fail --retry 6 --retry-connrefused --retry-delay 1 \
  -H "Host: ${probe_host:-127.0.0.1:$port}" "http://127.0.0.1:$port/" -o /dev/null
echo "Muse Archive is listening on 127.0.0.1:$port."
