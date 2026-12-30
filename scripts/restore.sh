#!/usr/bin/env bash
# Authenticate before extracting. Only create a new, private staging directory.
set -euo pipefail
umask 077
archive=${1:?Usage: restore.sh archive.gpg /new/private/stage}
stage=${2:?Missing staging directory}
mkdir -m700 -- "$stage"
tmp=$(mktemp "$stage/.decrypt.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
gpg --no-symkey-cache --decrypt -- "$archive" > "$tmp"
tar --no-same-owner -xzf "$tmp" -C "$stage"
python3 - "$stage" <<'PY'
import sqlite3,sys
from pathlib import Path
base=Path(sys.argv[1]).resolve()
store=base/'.local/share/pi/pis/default/server/store.sqlite'
if not store.is_file() or not store.resolve().is_relative_to(base):
    sys.exit('Unexpected archive layout')
with sqlite3.connect(store.as_uri()+'?mode=ro',uri=True) as db:
    if db.execute('pragma integrity_check').fetchall()!=[('ok',)]:
        sys.exit('Store integrity check failed')
PY
echo 'Main store verified. Staged only; no running instance was modified.'
