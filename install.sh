#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: sudo bash install.sh [--port loopback-port | https://archive.example.com [loopback-port]]"
}

fail() { echo "$*" >&2; exit 1; }

if [[ ${1:-} == --help || ${1:-} == -h ]]; then
  usage
  exit 0
fi

origin=${1:-}
port=${2:-}
if [[ $origin == --port ]]; then
  [[ -n $port ]] || fail "Pass a port after --port."
  origin=
fi
if (( $# > 2 )) || [[ -n $origin && ! $origin =~ ^https://[a-zA-Z0-9.-]+(:[0-9]+)?$ ]]; then
  usage >&2
  exit 2
fi
if [[ -n $port ]]; then
  [[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port >= 1024 && port <= 65535 )) ||
    fail "Invalid loopback port."
fi
[[ $EUID == 0 ]] || fail "Run with sudo."
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || fail "Expected Ubuntu 24.04."

source_dir=$(cd "$(dirname "$0")" && pwd)
if [[ -f $source_dir/deploy/ubuntu.sh ]]; then
  exec bash "$source_dir/deploy/ubuntu.sh" "$origin" "$port"
fi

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

repo=https://github.com/L1mmp/muse-archive.git
checkout=/opt/muse-archive-source
export GIT_TERMINAL_PROMPT=0
if [[ -e $checkout || -L $checkout ]]; then
  [[ ! -L $checkout && -d $checkout/.git ]] || fail "$checkout already exists and is not the Muse Archive checkout."
  [[ $(git -C "$checkout" remote get-url origin) == "$repo" ]] || fail "Unexpected Git origin in $checkout."
  [[ $(git -C "$checkout" symbolic-ref --short HEAD) == main ]] || fail "Expected the main branch in $checkout."
  [[ -z $(git -C "$checkout" status --porcelain) ]] || fail "Commit or move local changes in $checkout before updating."
  git -C "$checkout" pull --ff-only origin main
else
  git clone --depth 1 --single-branch --branch main "$repo" "$checkout"
fi

exec bash "$checkout/deploy/ubuntu.sh" "$origin" "$port"
