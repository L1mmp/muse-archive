#!/usr/bin/env bash
set -euo pipefail

fail() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail "Run with sudo."
source /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 24.04 ]] || fail "Expected Ubuntu 24.04."

requested_origin=${1:-}
requested_port=${2:-}
release_commit=${MUSE_RELEASE_COMMIT:-}
src=$(cd "$(dirname "$0")/.." && pwd)
app=/opt/muse-archive
state=/var/lib/muse-archive
update_state=/var/lib/muse-archive-update
settings=/etc/muse-archive.env
unit=muse-archive.service
unit_path=/etc/systemd/system/$unit
update_path=muse-archive-update.path
[[ $src != "$app" ]] || fail "Keep the source checkout outside $app, for example in ~/muse-source."
[[ -z ${NODE_VERSION:-} || $NODE_VERSION =~ ^24\.[0-9]+\.[0-9]+$ ]] || fail "Expected NODE_VERSION=24.x.y."
[[ -z $release_commit || $release_commit =~ ^[0-9a-f]{40}$ ]] || fail "Invalid Muse Archive release commit."

umask 077
exec 9>/run/lock/muse-archive-install.lock
flock -n 9 || fail "Another Muse Archive installation is running."
if [[ ! -f $settings && ( -e $app/server.js || -e $unit_path || -L $unit_path ) ]]; then
  fail "The existing installation is missing $settings. Restore its settings before upgrading."
fi
stage=$(mktemp -d /opt/.muse-archive.deploy.XXXXXX)
switching=0
previous_active=0
restart_attempted=0
enable_attempted=0
update_start_attempted=0
update_enable_attempted=0
changed_files=()

probe() {
  local host=${2#https://}
  local status
  status=$(curl --noproxy '*' --silent --show-error --fail --connect-timeout 2 --max-time 4 \
    --retry 6 --retry-connrefused --retry-delay 1 -H "Host: ${host:-127.0.0.1:$1}" \
    "http://127.0.0.1:$1/" -o /dev/null -w '%{http_code}') && [[ $status == 200 ]]
}

cleanup() {
  local status=$? restored=0 target
  trap - EXIT INT TERM
  if (( status && switching )); then
    echo "Muse Archive update failed. Restoring the previous installation." >&2
    if (( update_start_attempted )); then systemctl stop "$update_path" || restored=1; fi
    if (( update_enable_attempted )); then systemctl disable "$update_path" || restored=1; fi
    if (( restart_attempted )); then systemctl stop "$unit" || restored=1; fi
    if (( enable_attempted )); then
      systemctl disable "$unit" || restored=1
    fi
    for target in "${changed_files[@]}"; do
      if [[ -e $stage/backup$target || -L $stage/backup$target ]]; then
        mv -Tf -- "$stage/backup$target" "$target" || restored=1
      else
        rm -f -- "$target" || restored=1
      fi
    done
    systemctl daemon-reload || restored=1
    if (( previous_active )); then
      systemctl reset-failed "$unit" || true
      systemctl start "$unit" && probe "$previous_port" "$previous_origin" || restored=1
    fi
    if (( restored )); then
      echo "Rollback needs attention. Remaining deployment files are in $stage." >&2
      exit "$status"
    fi
  fi
  rm -rf -- "$stage"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 0711 "$stage"
install -d -m 0755 "$stage/app" "$stage/app/bin" "$stage/app/public"
install -d -m 0700 "$stage/backup"

ensure_packages() {
  local package missing=()
  for package; do
    if [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true) != installed ]]; then
      missing+=("$package")
    fi
  done
  if (( ${#missing[@]} )); then
    apt-get update
    DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y --no-install-recommends "${missing[@]}"
  fi
}

node="$app/bin/node"
installed_node_version=
if [[ -x $node ]]; then
  installed_node_version=$("$node" --version 2>/dev/null) || installed_node_version=
fi
app_files=(auth.js init-accounts.js package.json server.js metadata.js auto-update.js tasks.js guideline.js Instagram-launch-checklist.md
  public/index.html public/app.js public/guideline.js public/markdown-it.js public/markdown-it-LICENSE.txt public/social.js public/style.css public/inter.woff2 public/Inter-LICENSE.txt)
if [[ $installed_node_version =~ ^v24\.[0-9]+\.[0-9]+$ &&
  ( -z ${NODE_VERSION:-} || $installed_node_version == v"$NODE_VERSION" ) ]]; then
  ensure_packages curl iproute2 ca-certificates git libimage-exiftool-perl
else
  ensure_packages curl iproute2 ca-certificates git gpg xz-utils libimage-exiftool-perl
  case $(dpkg --print-architecture) in
    amd64) arch=x64 ;;
    arm64) arch=arm64 ;;
    *) fail "Supported VPS architectures: amd64, arm64." ;;
  esac
  install -d -m 0700 "$stage/download"
  cd "$stage/download"
  dist=https://nodejs.org/dist/latest-v24.x
  [[ -z ${NODE_VERSION:-} ]] || dist=https://nodejs.org/dist/v$NODE_VERSION
  fetch() { curl --fail --silent --show-error --location --retry 3 --proto '=https' --proto-redir '=https' "$1" -o "$2"; }
  fetch "$dist/SHASUMS256.txt" SHASUMS256.txt
  fetch "$dist/SHASUMS256.txt.sig" SHASUMS256.txt.sig
  git clone --quiet --depth 1 https://github.com/nodejs/release-keys.git keys
  GNUPGHOME="$PWD/keys/gpg" gpg --batch --verify SHASUMS256.txt.sig SHASUMS256.txt
  entry=$(grep -E "  node-v24\.[0-9]+\.[0-9]+-linux-$arch\.tar\.xz$" SHASUMS256.txt)
  archive=${entry##* }
  version=${archive%-linux-*}
  [[ -z ${NODE_VERSION:-} || $version == node-v"$NODE_VERSION" ]] || fail "Version mismatch."
  fetch "https://nodejs.org/dist/${version#node-}/$archive" "$archive"
  echo "$entry" | sha256sum --check -
  tar xJf "$archive" "${archive%.tar.xz}/bin/node"
  node="$stage/app/bin/node"
  install -m 0755 "${archive%.tar.xz}/bin/node" "$node"
  app_files+=(bin/node)
  cd /
fi

id muse-archive >/dev/null 2>&1 || useradd --system --user-group --home-dir "$state" --shell /usr/sbin/nologin muse-archive
install -d -o muse-archive -g muse-archive -m 0700 "$state"
install -d -o root -g muse-archive -m 0750 "$update_state"
install -d -o root -g muse-archive -m 0770 "$update_state/inbox"
previous_port=4173
previous_origin=
db_path="$state/accounts.sqlite"
if [[ -f $settings ]]; then
  # Apply the same quoting and escaping rules as the service's EnvironmentFile.
  systemd-run --quiet --wait --pipe --collect --property=User=muse-archive \
    --property="EnvironmentFile=$settings" /usr/bin/awk 'BEGIN {
      printf "%s%c%s%c%s%c%s%c", ENVIRON["PORT"], 0, ENVIRON["MUSE_PUBLIC_ORIGIN"], 0,
        ENVIRON["MUSE_DB_PATH"], 0, ENVIRON["MODEL_VAULT_DIR"], 0
    }' >"$stage/settings-values"
  mapfile -d '' -t settings_values <"$stage/settings-values"
  [[ ${#settings_values[@]} == 4 ]] || fail "Could not read the installed settings."
  previous_port=${settings_values[0]:-4173}
  previous_origin=${settings_values[1]}
  db_path=${settings_values[2]:-.muse-data/accounts.sqlite}
  [[ $db_path == /* ]] || db_path="$app/$db_path"
  vault_path=${settings_values[3]:-vault}
  [[ $vault_path == /* ]] || vault_path="$app/$vault_path"
  runuser -u muse-archive -- /usr/bin/test -r "$vault_path/master-spec/model.json" ||
    fail "Could not read the existing vault at $vault_path. Check its path and storage before upgrading."
fi

port=${requested_port:-$previous_port}
origin=${requested_origin:-$previous_origin}
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port >= 1024 && port <= 65535 )) || fail "Invalid loopback port."
normalize_origin() {
  if [[ -n $1 ]]; then
    "$node" -e '
      const url = new URL(process.argv[1]);
      if (url.protocol !== "https:" || url.href !== url.origin + "/") process.exit(1);
      console.log(url.origin);
    ' "$1"
  fi
}
origin=$(normalize_origin "$origin") || fail "Expected an HTTPS origin or an empty value for SSH access."
previous_origin=$(normalize_origin "$previous_origin")

listeners=$(ss -H -ltnp "sport = :$port")
if [[ -n $listeners ]]; then
  pid=$(systemctl show "$unit" -p MainPID --value || true)
  while IFS= read -r listener; do
    [[ $pid =~ ^[1-9][0-9]*$ && $listener == *"pid=$pid,"* ]] ||
      fail "TCP $port is already occupied. Choose another loopback port."
  done <<<"$listeners"
fi

for file in "${app_files[@]}"; do
  [[ $file != bin/node ]] || continue
  install -m 0644 "$src/$file" "$stage/app/$file"
  if [[ $file == *.js ]]; then "$node" --check "$stage/app/$file"; fi
done

if [[ -f $settings || -e $db_path || -L $db_path ]]; then
  runuser -u muse-archive -- "$node" --input-type=module -e '
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    db.exec("PRAGMA busy_timeout = 5000");
    const count = db.prepare("SELECT count(*) AS n FROM accounts").get().n;
    db.prepare("SELECT token_hash, login, expires_at FROM sessions LIMIT 0").get();
    db.close();
    process.exitCode = count === 2 ? 0 : 1;
  ' "$db_path" || fail "Could not verify the two accounts and sessions in $db_path. Check the existing database before upgrading."
else
  if [[ -z ${MUSE_LOGIN_1:-} || -z ${MUSE_PASSWORD_1:-} || -z ${MUSE_LOGIN_2:-} || -z ${MUSE_PASSWORD_2:-} ]]; then
    for i in 1 2; do
      read -r -p "Login $i: " "MUSE_LOGIN_$i" </dev/tty
      IFS= read -rs -p "Password $i: " "MUSE_PASSWORD_$i" </dev/tty
      echo >&2
      export "MUSE_LOGIN_$i" "MUSE_PASSWORD_$i"
    done
  fi
  MUSE_DB_PATH="$db_path" runuser -u muse-archive -- "$node" "$stage/app/init-accounts.js"
fi
unset MUSE_PASSWORD_1 MUSE_PASSWORD_2 MUSE_LOGIN_1 MUSE_LOGIN_2

if [[ ! -f $settings ]]; then
  cat >"$stage/environment" <<EOF
PORT=$port
MODEL_VAULT_DIR=$state/vault
MUSE_DB_PATH=$db_path
MUSE_PUBLIC_ORIGIN=$origin
EOF
elif [[ $port != "$previous_port" || $origin != "$previous_origin" ]]; then
  cat "$settings" >"$stage/environment"
  printf '\n' >>"$stage/environment"
  if [[ $port != "$previous_port" ]]; then printf 'PORT=%s\n' "$port" >>"$stage/environment"; fi
  if [[ $origin != "$previous_origin" ]]; then printf 'MUSE_PUBLIC_ORIGIN=%s\n' "$origin" >>"$stage/environment"; fi
fi

if [[ -z $release_commit && -e $src/.git ]] &&
  source_status=$(git -C "$src" status --porcelain --untracked-files=normal 2>/dev/null) && [[ -z $source_status ]]; then
  release_commit=$(git -C "$src" rev-parse --verify HEAD 2>/dev/null || true)
fi
printf '%s\n' "$release_commit" >"$stage/version"
chmod 0644 "$stage/version"
install -m 0755 "$src/deploy/update-worker.sh" "$stage/update-worker"
bash -n "$stage/update-worker"

install -d -m 0755 "$app" "$app/bin" "$app/public"
targets=()
staged=()
for file in "${app_files[@]}"; do
  targets+=("$app/$file")
  staged+=("$stage/app/$file")
done
if [[ -f $stage/environment ]]; then
  targets+=("$settings")
  staged+=("$stage/environment")
fi
targets+=("$app/version" "$app/bin/muse-archive-update")
staged+=("$stage/version" "$stage/update-worker")
if [[ ! -e $update_state/status.json ]]; then
  printf '{"state":"idle","commit":null,"updatedAt":"%s"}\n' "$(date -u +%FT%TZ)" >"$stage/update-status"
  chgrp muse-archive "$stage/update-status"
  chmod 0640 "$stage/update-status"
  targets+=("$update_state/status.json")
  staged+=("$stage/update-status")
fi
for unit_file in "$unit" "$update_path" muse-archive-update.service; do
  if ! cmp -s -- "$src/deploy/$unit_file" "/etc/systemd/system/$unit_file"; then
    install -m 0644 "$src/deploy/$unit_file" "$stage/$unit_file"
    targets+=("/etc/systemd/system/$unit_file")
    staged+=("$stage/$unit_file")
  fi
done
for target in "${targets[@]}"; do
  if [[ -e $target || -L $target ]]; then
    install -d "$(dirname "$stage/backup$target")"
    cp -al -- "$target" "$stage/backup$target" 2>/dev/null ||
      cp -a -- "$target" "$stage/backup$target"
  fi
done

if systemctl is-active --quiet "$unit"; then previous_active=1; fi
switching=1
if [[ -f $unit_path ]] || (( previous_active )); then
  systemctl stop "$unit"
fi
for index in "${!targets[@]}"; do
  changed_files+=("${targets[$index]}")
  mv -Tf -- "${staged[$index]}" "${targets[$index]}"
done
systemctl daemon-reload
restart_attempted=1
systemctl restart "$unit"
probe "$port" "$origin" || fail "The new service did not return HTTP 200 on 127.0.0.1:$port."
systemctl is-active --quiet "$unit" || fail "The new Muse Archive systemd service is inactive."
if ! systemctl is-enabled --quiet "$unit"; then
  enable_attempted=1
  systemctl enable "$unit"
fi
if ! systemctl is-enabled --quiet "$update_path"; then
  update_enable_attempted=1
  systemctl enable "$update_path"
fi
if ! systemctl is-active --quiet "$update_path"; then
  update_start_attempted=1
  systemctl start "$update_path"
fi
switching=0
echo "Muse Archive is listening on 127.0.0.1:$port."
