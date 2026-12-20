#!/usr/bin/env bash
set -euo pipefail

fail() {
  echo "$*" >&2
  echo "Muse Archive failure: ubuntu.sh ${BASH_LINENO[0]}" >&2
  exit 1
}
trap 'echo "Muse Archive failure: ubuntu.sh $LINENO" >&2' ERR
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
[[ -z $release_commit || $release_commit =~ ^[0-9a-f]{40}$ ]] || fail "Invalid Muse Archive release commit."

umask 077
exec 9>/run/lock/muse-archive-install.lock
flock -n 9 || fail "Another Muse Archive installation is running."
if [[ ! -f $settings && ( -e $app/server.py || -e $app/server.js || -e $unit_path || -L $unit_path ) ]]; then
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
  trap - EXIT INT TERM ERR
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
    echo "Muse Archive rollback completed." >&2
  fi
  rm -rf -- "$stage"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
chmod 0711 "$stage"
install -d -m 0755 "$stage/app" "$stage/app/public"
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

source "$src/deploy/files.sh"
echo "Muse Archive step: packages"
ensure_packages curl iproute2 ca-certificates git libimage-exiftool-perl python3 python3-venv python3-aiohttp python3-dotenv python3-yarl

echo "Muse Archive step: settings"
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
  echo "Muse Archive step: vault"
  runuser -u muse-archive -- /usr/bin/test -r "$vault_path/master-spec/model.json" ||
    fail "Could not read the existing vault at $vault_path. Check its path and storage before upgrading."
fi

echo "Muse Archive step: settings"
port=${requested_port:-$previous_port}
origin=${requested_origin:-$previous_origin}
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port >= 1024 && port <= 65535 )) || fail "Invalid loopback port."
echo "Muse Archive step: files"
for file in "${app_files[@]}"; do
  install -D -m 0644 "$src/$file" "$stage/app/$file"
done
echo "Muse Archive step: venv"
python_bin="$app/.venv/bin/python"
install -d -m 0755 "$app"
if [[ ! -x $python_bin ]]; then
  /usr/bin/python3 -m venv "$app/.venv"
fi
echo "Muse Archive step: pip"
"$python_bin" -m pip install --disable-pip-version-check --no-input --quiet -r "$stage/app/requirements.txt"
echo "Muse Archive step: permissions"
# The installer runs with umask 077. Repair existing environments on retry too.
chgrp -hR muse-archive "$app/.venv"
chmod -R g=rX,o= "$app/.venv"
staged_server() {
  runuser -u muse-archive -- "$python_bin" -s -B -X utf8 "$stage/app/server.py" "$@"
}
echo "Muse Archive step: check"
staged_server --check || fail "Python or SQLite check failed. The installed version has not been replaced."
normalize_origin() {
  staged_server --normalize-origin "$1"
}
echo "Muse Archive step: origin"
origin=$(normalize_origin "$origin") || fail "Expected an HTTPS origin or an empty value for SSH access."
previous_origin=$(normalize_origin "$previous_origin")

echo "Muse Archive step: port"
listeners=$(ss -H -ltnp "sport = :$port")
if [[ -n $listeners ]]; then
  pid=$(systemctl show "$unit" -p MainPID --value || true)
  while IFS= read -r listener; do
    [[ $pid =~ ^[1-9][0-9]*$ && $listener == *"pid=$pid,"* ]] ||
      fail "TCP $port is already occupied. Choose another loopback port."
  done <<<"$listeners"
fi

echo "Muse Archive step: database"
if [[ -f $settings || -e $db_path || -L $db_path ]]; then
  staged_server --verify-db "$db_path" || fail "Could not verify the two accounts and sessions in $db_path. Check the existing database before upgrading."
else
  if [[ -z ${MUSE_LOGIN_1:-} || -z ${MUSE_PASSWORD_1:-} || -z ${MUSE_LOGIN_2:-} || -z ${MUSE_PASSWORD_2:-} ]]; then
    for i in 1 2; do
      read -r -p "Login $i: " "MUSE_LOGIN_$i" </dev/tty
      IFS= read -rs -p "Password $i: " "MUSE_PASSWORD_$i" </dev/tty
      echo >&2
      export "MUSE_LOGIN_$i" "MUSE_PASSWORD_$i"
    done
  fi
  MUSE_DB_PATH="$db_path" staged_server --init-accounts
fi
unset MUSE_PASSWORD_1 MUSE_PASSWORD_2 MUSE_LOGIN_1 MUSE_LOGIN_2
echo "Muse Archive step: prepare"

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
# Keep the server key outside both the application and the SQLite backup directory.
connection_key=/etc/muse-archive-connections.key
if [[ ! -e $connection_key && ! -L $connection_key ]]; then
  head -c 32 /dev/urandom >"$stage/connections.key"
  chgrp muse-archive "$stage/connections.key"
  chmod 0640 "$stage/connections.key"
  targets+=("$connection_key")
  staged+=("$stage/connections.key")
fi
for file in "${app_files[@]}"; do
  install -d -m 0755 "$(dirname "$app/$file")"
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
echo "Muse Archive step: backup"
for target in "${targets[@]}"; do
  if [[ -e $target || -L $target ]]; then
    install -d "$(dirname "$stage/backup$target")"
    cp -al -- "$target" "$stage/backup$target" 2>/dev/null ||
      cp -a -- "$target" "$stage/backup$target"
  fi
done

if systemctl is-active --quiet "$unit"; then previous_active=1; fi
echo "Muse Archive step: stop"
switching=1
if [[ -f $unit_path ]] || (( previous_active )); then
  systemctl stop "$unit"
fi
echo "Muse Archive step: replace"
for index in "${!targets[@]}"; do
  changed_files+=("${targets[$index]}")
  mv -Tf -- "${staged[$index]}" "${targets[$index]}"
done
echo "Muse Archive step: restart"
systemctl daemon-reload
restart_attempted=1
systemctl restart "$unit"
echo "Muse Archive step: health"
probe "$port" "$origin" || fail "The new service did not return HTTP 200 on 127.0.0.1:$port."
systemctl is-active --quiet "$unit" || fail "The new Muse Archive systemd service is inactive."
echo "Muse Archive step: enable"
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
