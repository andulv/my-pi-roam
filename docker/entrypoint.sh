#!/bin/sh
set -eu
# The CLI and the server both use the standard locations under HOME.
[ "$HOME" = /home/node ] && [ -w "$HOME" ] || { echo 'Expected writable /home/node' >&2; exit 1; }
# Match the browser's loopback port for host admission and generated links.
port=${PI_ROAM_PORT:-8799}
[ "$port" != 8798 ] || { echo 'Port 8798 is reserved for the forwarder' >&2; exit 1; }
set -- --port "$port"
if [ -n "${PI_ROAM_PUBLIC_HOST:-}" ]; then
  set -- "$@" --public-host "$PI_ROAM_PUBLIC_HOST"
fi
trap 'pi-roam stop || true; exit 0' TERM INT
pi-roam start "$@"
# Pi stays on loopback; Compose publishes the forwarder only on host loopback.
socat TCP-LISTEN:8798,bind=0.0.0.0,fork,reuseaddr "TCP:127.0.0.1:$port" &
forwarder=$!

# Allow Pi's supervisor time to recover before Docker restarts the container.
failed=0
while :; do
  sleep 15 & wait $! || true
  kill -0 "$forwarder" || { pi-roam stop || true; exit 1; }
  if curl -fsS -m 10 -o /dev/null "http://127.0.0.1:$port/"; then
    failed=0
  else
    failed=$((failed + 1))
    if [ "$failed" -ge 8 ]; then
      pi-roam stop || true
      exit 1
    fi
  fi
done
