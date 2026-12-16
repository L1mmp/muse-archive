#!/usr/bin/env bash
set -euo pipefail

state=/var/lib/muse-archive-update
request=$state/inbox/request
status=$state/status.json
runtime=/run/muse-archive-update
version=/opt/muse-archive/version
repo=https://github.com/L1mmp/muse-archive.git

fail() {
  echo "$*" >&2
  echo "Muse Archive failure: update-worker.sh ${BASH_LINENO[0]}" >&2
  exit 1
}
[[ $EUID == 0 ]] || fail "Run as root."
umask 077

write_status() {
  local phase=$1 commit=${2:-} result=${3:-} details=${4:-} next commit_json=null result_json=
  if [[ -n $commit ]]; then commit_json="\"$commit\""; fi
  if [[ -n $result ]]; then result_json=",\"result\":\"$result\""; fi
  next=$(mktemp "$state/.status.XXXXXX")
  printf '{"state":"%s","commit":%s,"updatedAt":"%s"%s%s}\n' \
    "$phase" "$commit_json" "$(date -u +%FT%TZ)" "$result_json" "$details" >"$next"
  chgrp muse-archive "$next"
  chmod 0640 "$next"
  mv -Tf -- "$next" "$status"
}

# Keep the full output in journald. Only diagnostic codes cross into status.json.
record_progress() {
  local line step=request reason= rollback= location=
  while IFS= read -r line || [[ -n $line ]]; do
    printf '%s\n' "$line"
    case "$line" in
      'Muse Archive step: '*) step=${line#*: }; reason=; location= ;;
      'Muse Archive failure: '*) [[ -n $location ]] || location=${line#*: } ;;
      'Muse Archive update failed. Restoring '*) rollback=started ;;
      'Muse Archive rollback completed.') rollback=restored ;;
      'Rollback needs attention.'*) rollback=failed ;;
      *)
        [[ -z $rollback && -z $reason ]] || continue
        case "$line" in
          *'Permission denied'*|*'Operation not permitted'*) reason=permission ;;
          *'No space left on device'*|*'Disk quota exceeded'*) reason=space ;;
          *'Could not resolve'*|*'Temporary failure resolving'*|*'Name or service not known'*) reason=dns ;;
          *'certificate verify failed'*|*'SSL certificate problem'*) reason=certificate ;;
          *'Connection refused'*|*'Failed to connect'*) reason=connection ;;
          *'timed out'*|*'Timeout was reached'*) reason=timeout ;;
          *'No matching distribution'*|*'Could not find a version'*|*'ResolutionImpossible'*) reason=dependency ;;
          *'No module named'*) reason=module ;;
          *'Python.h: No such file or directory'*) reason=python-headers ;;
          *'No such file or directory'*) reason=missing ;;
          *'already occupied'*) reason=port ;;
          *'Another Muse Archive installation'*) reason=locked ;;
          *'The update request expired.'*) reason=expired ;;
          *'previous update was interrupted.'*) reason=interrupted ;;
          *) continue ;;
        esac
        ;;
    esac
    printf '%s\n' "$step" "$reason" "$rollback" "$location" >"$runtime/diagnostic"
  done
}

if [[ ${1:-} == finish ]]; then
  if [[ ${SERVICE_RESULT:-} != success ]]; then
    commit=
    previous=$(cat "$status" 2>/dev/null || true)
    if [[ $previous == '{"state":"running",'* && $previous =~ \"commit\":\"([0-9a-f]{40})\" ]]; then
      commit=${BASH_REMATCH[1]}
    fi
    diagnostic=()
    if [[ -f $runtime/diagnostic ]]; then
      mapfile -t diagnostic <"$runtime/diagnostic"
    fi
    step=${diagnostic[0]:-unknown}
    reason=${diagnostic[1]:-}
    rollback=${diagnostic[2]:-}
    [[ $step =~ ^[a-z-]{1,32}$ ]] || step=unknown
    case ${SERVICE_RESULT:-} in
      timeout|signal|oom-kill|core-dump) reason=$SERVICE_RESULT ;;
    esac
    details=",\"step\":\"$step\",\"reason\":\"$reason\",\"rollback\":\"$rollback\""
    if [[ ${diagnostic[3]:-} =~ ^(ubuntu|update-worker)\.sh\ [1-9][0-9]{0,4}$ ]]; then
      details+=",\"location\":\"${diagnostic[3]}\""
    fi
    if [[ ${EXIT_CODE:-} == exited && ${EXIT_STATUS:-} =~ ^[1-9][0-9]{0,2}$ ]]; then
      details+=",\"exitCode\":$EXIT_STATUS"
    fi
    if [[ ${INVOCATION_ID:-} =~ ^[a-f0-9]{32}$ ]]; then
      details+=",\"invocation\":\"$INVOCATION_ID\""
    fi
    echo "Muse Archive failed at $step (result=${SERVICE_RESULT:-unknown}, exit=${EXIT_STATUS:-unknown}, reason=${reason:-unknown}, rollback=${rollback:-none})." >&2
    write_status failed "$commit" "" "$details"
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

if [[ ${1:-} == apply ]]; then
  # ExecStopPost runs separately, including on timeout. Preserve the last step for it.
  : >"$runtime/diagnostic"
  LC_ALL=C.UTF-8 bash "$0" run 2>&1 | record_progress
  exit 0
fi

[[ ${1:-} == run ]] || fail "Expected a systemd updater command."
trap 'echo "Muse Archive failure: update-worker.sh $LINENO" >&2' ERR
echo "Muse Archive step: request"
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

echo "Muse Archive step: github"
advertisement=$(release_git ls-remote --exit-code --refs "$repo" refs/heads/main)
commit=${advertisement%%$'\t'*}
[[ $commit =~ ^[0-9a-f]{40}$ && $advertisement == "$commit"$'\t'refs/heads/main ]] ||
  fail "GitHub did not advertise a valid main commit."
write_status running "$commit"

if [[ -f $version && $(<"$version") == "$commit" ]]; then
  write_status succeeded "$commit" already-current
  exit 0
fi

echo "Muse Archive step: download"
checkout=$(mktemp -d "$runtime/source.XXXXXX")
trap 'rm -rf -- "$checkout"' EXIT
release_git -C "$checkout" init --quiet --template=
release_git -C "$checkout" fetch --quiet --no-tags --depth=1 "$repo" "$commit"
[[ $(release_git -C "$checkout" rev-parse --verify 'FETCH_HEAD^{commit}') == "$commit" ]] ||
  fail "The downloaded Git commit does not match GitHub main."
release_git -C "$checkout" checkout --quiet --detach "$commit"
echo "Muse Archive step: sources"
for file in install.sh server.py admin.py deploy/files.sh deploy/ubuntu.sh deploy/update-worker.sh deploy/muse-archive.service deploy/muse-archive-update.path deploy/muse-archive-update.service; do
  [[ -f $checkout/$file && ! -L $checkout/$file ]] || fail "GitHub main is missing $file."
done
echo "Muse Archive step: install"
MUSE_RELEASE_COMMIT="$commit" bash "$checkout/install.sh"
echo "Muse Archive step: version"
[[ -f $version && $(<"$version") == "$commit" ]] || fail "The installer did not record the deployed commit."
write_status succeeded "$commit"
