#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
[ "$(id -u):$(id -g)" = "1000:1000" ] || { echo "Expected Docker host user 1000:1000"; exit 1; }
mkdir -p config
chmod 700 config
if [ ! -e config/server-key.pem ]; then
    docker compose run --rm --no-deps -T -v "$PWD/config:/keys:rw,Z" chisel server --keygen /keys/server-key.pem >/dev/null
fi
chmod 600 config/server-key.pem
python3 - <<'PY'
import json, pathlib, secrets
path = pathlib.Path("config/users.json")
if not path.exists():
    # Never start with an empty auth map: that disables authentication.
    with path.open("x") as f:
        json.dump({"phone1:" + secrets.token_urlsafe(32): [r"^R:0\.0\.0\.0:18443$"]}, f)
        f.write("\n")
if not json.loads(path.read_text()):
    raise SystemExit("Empty auth configuration refused")
PY
chmod 600 config/users.json
