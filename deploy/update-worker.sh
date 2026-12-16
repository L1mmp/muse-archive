#!/usr/bin/env bash
set -euo pipefail

state=/var/lib/muse-archive-update
request=$state/inbox/request
status=$state/status.json
runtime=/run/muse-archive-update
version=/opt/muse-archive/version
repo=https://github.com/L1mmp/muse-archive.git

fail() { echo "$*" >&2; exit 1; }
[[ $EUID == 0 ]] || fail "Run as root."
umask 077

write_status() {
  local phase=$1 commit=${2:-} result=${3:-} next commit_json=null result_json=
  if [[ -n $commit ]]; then commit_json="\"$commit\""; fi
  if [[ -n $result ]]; then result_json=",\"result\":\"$result\""; fi
  next=$(mktemp "$state/.status.XXXXXX")
  printf '{"state":"%s","commit":%s,"updatedAt":"%s"%s}\n' \
    "$phase" "$commit_json" "$(date -u +%FT%TZ)" "$result_json" >"$next"
  chgrp muse-archive "$next"
  chmod 0640 "$next"
  mv -Tf -- "$next" "$status"
}

if [[ ${1:-} == finish ]]; then
  if [[ ${SERVICE_RESULT:-} != success ]]; then
    commit=
    previous=$(cat "$status" 2>/dev/null || true)
    if [[ $previous == '{"state":"running",'* && $previous =~ \"commit\":\"([0-9a-f]{40})\" ]]; then
      commit=${BASH_REMATCH[1]}
    fi
    write_status failed "$commit"
  fi
  if [[ -e $request || -L $request ]]; then
    # Rename without opening the marker, even if the inbox contains a malformed request.
    discarded=$(mktemp -d "$state/.request.XXXXXX")
    if ! mv -T -- "$request" "$discarded/request" && [[ -e $request || -L $request ]]; then
      fail "Could not clear the Muse Archive update request."
    fi
    rm -rf --one-file-system -- "$discarded"
  fi
  exit 0
fi

[[ ${1:-} == apply ]] || fail "Expected a systemd updater command."
[[ -e $request || -L $request ]] || exit 0
previous=$(cat "$status" 2>/dev/null || true)
[[ $previous != '{"state":"running",'* ]] || fail "The previous update was interrupted."
write_status running
[[ -f $request && ! -L $request ]] || fail "Invalid Muse Archive update request marker."
[[ -n $(find -P "$request" -maxdepth 0 -type f -mmin -20 -print) ]] || fail "The update request expired."
[[ -f /etc/muse-archive.env ]] || fail "The Muse Archive installation is missing its settings."

export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
release_git() {
  git -c protocol.allow=never -c protocol.https.allow=always -c http.followRedirects=false \
    -c http.lowSpeedLimit=1 -c http.lowSpeedTime=45 -c fetch.fsckObjects=true "$@"
}

advertisement=$(release_git ls-remote --exit-code --refs "$repo" refs/heads/main)
commit=${advertisement%%$'\t'*}
[[ $commit =~ ^[0-9a-f]{40}$ && $advertisement == "$commit"$'\t'refs/heads/main ]] ||
  fail "GitHub did not advertise a valid main commit."
write_status running "$commit"

if [[ -f $version && $(<"$version") == "$commit" ]]; then
  write_status succeeded "$commit" already-current
  exit 0
fi

checkout=$(mktemp -d "$runtime/source.XXXXXX")
trap 'rm -rf -- "$checkout"' EXIT
release_git -C "$checkout" init --quiet --template=
release_git -C "$checkout" fetch --quiet --no-tags --depth=1 "$repo" "$commit"
[[ $(release_git -C "$checkout" rev-parse --verify 'FETCH_HEAD^{commit}') == "$commit" ]] ||
  fail "The downloaded Git commit does not match GitHub main."
release_git -C "$checkout" checkout --quiet --detach "$commit"
for file in install.sh server.py admin.py deploy/files.sh deploy/ubuntu.sh deploy/update-worker.sh deploy/muse-archive.service deploy/muse-archive-update.path deploy/muse-archive-update.service; do
  [[ -f $checkout/$file && ! -L $checkout/$file ]] || fail "GitHub main is missing $file."
done
MUSE_RELEASE_COMMIT="$commit" bash "$checkout/install.sh"
[[ -f $version && $(<"$version") == "$commit" ]] || fail "The installer did not record the deployed commit."
write_status succeeded "$commit"
