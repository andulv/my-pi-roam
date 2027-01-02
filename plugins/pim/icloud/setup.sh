#!/bin/sh
set -eu
base="$HOME/.local/share/catherder-icloud"
python3 -m venv "$base"
"$base/bin/python" -m pip install -q pyicloud==2026.12.7
install -m 600 "$(dirname "$0")/bridge.py" "$base/bridge.py"
