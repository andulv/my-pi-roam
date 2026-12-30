#!/usr/bin/env bash
# Offline Linux snapshot. Never stop the user's server automatically.
set -euo pipefail
umask 077
out=${1:?Usage: backup.sh /private/path/archive.gpg}
cd "$HOME"
python3 - <<'PY'
import json, subprocess, sys
from pathlib import Path
pis=json.loads(subprocess.check_output(['pi-roam','list','--json']))['pis']
if not pis or any(p['state']!='stopped' for p in pis):
    sys.exit('Stop all Pis from an external shell first; refusing live snapshot.')
if not Path('.local/share/pi/pis/default/server/store.sqlite').is_file():
    sys.exit('Expected default Linux data layout not found')
PY
[[ $out = /* && ! -e $out && ! -L $out ]] || { echo 'Use a new absolute output path' >&2; exit 1; }
mountpoint -q /my-pi-roam && [[ -d /my-pi-roam/plugins ]] || { echo "Missing /my-pi-roam mount or plugins" >&2; exit 1; }
paths=(.local/share/pi)
[[ ! -d .config/pi ]] || paths+=(.config/pi)
for dir in "${paths[@]}" /my-pi-roam; do
  [[ $(realpath -m "$out") != "$(realpath "$dir")"/* ]] || exit 1
done
tmp=$(mktemp "${out}.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
tar --exclude='.local/share/pi/pis/.*.secrets-key-*' -czf - "${paths[@]}" -C / my-pi-roam | gpg --no-symkey-cache --compress-algo none --symmetric --cipher-algo AES256 > "$tmp"
ln -T -- "$tmp" "$out"
echo 'Saved encrypted archive. Keep vault recovery keys separately.'
