#!/data/data/com.termux/files/usr/bin/bash
# This installer contains no device credential. Run with bash from Termux.
set -eu
set +x
umask 077
cd "$HOME"
command -v pkg >/dev/null || { echo 'Run in Termux on Android.' >&2; exit 1; }
base="$HOME/.catherder"
mkdir -p "$base"
chmod 700 "$base"
if [ ! -x "$base/chisel" ] || [ ! -f "$base/version-1.13.1" ]; then
    pkg install -y golang
    GOBIN="$base" go install github.com/jpillora/chisel@v1.13.1
    "$base/chisel" --version
    touch "$base/version-1.13.1"
fi
read -r -s -p 'Paste the private value from /srv/chisel/phone-code and press Enter: ' pairing
printf '\n'
if [[ ! $pairing =~ ^[A-Za-z0-9+/]{43}=:phone1:[A-Za-z0-9_-]{43}$ ]]; then
    echo 'Incorrect format. Existing settings have not been changed.' >&2
    exit 1
fi
printf '%s\n' "$pairing" > "$base/pairing.new"
mv -f "$base/pairing.new" "$base/pairing"
unset pairing
cat > "$HOME/start-phone" <<'EOF'
#!/data/data/com.termux/files/usr/bin/bash
set -eu
set +x
base="$HOME/.catherder"
IFS=: read -r pin user pass < "$base/pairing"
export AUTH="$user:$pass"
exec "$base/chisel" client --fingerprint "$pin" --keepalive 25s --max-retry-interval 30s \
    https://tunnel.catherder.eu/ R:0.0.0.0:18443:127.0.0.1:8443
EOF
chmod 700 "$HOME/start-phone"
echo 'Starting the tunnel. Ctrl-C stops it. Run ~/start-phone to reconnect.'
exec bash "$HOME/start-phone"
