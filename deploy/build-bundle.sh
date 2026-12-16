#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
output=${1:-"$root/muse-archive-setup.sh"}
partial=$(mktemp "$output.XXXXXX")
trap 'rm -f -- "$partial"' EXIT
cat >"$partial" <<'BOOTSTRAP'
#!/usr/bin/env bash
set -euo pipefail

source_dir=$(mktemp -d)
trap 'rm -rf -- "$source_dir"' EXIT
sed '1,/^__MUSE_ARCHIVE_PAYLOAD__$/d' "$0" | base64 --decode |
  tar -xzf - --no-same-owner --no-same-permissions -C "$source_dir"
bash "$source_dir/install.sh" "$@"
exit 0
__MUSE_ARCHIVE_PAYLOAD__
BOOTSTRAP
tar -czf - -C "$root" install.sh auth.js init-accounts.js package.json server.js metadata.js auto-update.js tasks.js guideline.js Instagram-launch-checklist.md \
  deploy/ubuntu.sh deploy/muse-archive.service deploy/update-worker.sh \
  deploy/muse-archive-update.path deploy/muse-archive-update.service \
  public/index.html public/app.js public/guideline.js public/markdown-it.js public/markdown-it-LICENSE.txt public/social.js public/style.css public/inter.woff2 public/Inter-LICENSE.txt |
  base64 >>"$partial"
mv -- "$partial" "$output"
echo "Installer written to $output"
