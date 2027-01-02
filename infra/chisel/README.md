# CatHerder phone tunnel

One self-hosted Chisel server, two outbound clients. The Android client forwards PlainApp HTTPS into the server container; each [Pi Chisel client](../../plugins/integrations/chisel/) connects back to that listener via `https://tunnel.catherder.eu/`. Caddy proxies WebSocket upgrades only. A plain web request returns 404. Port 18443 is never published. No VPN, sidecar or shared Docker network.

## Pair a Pi

1. Include the [pinned Linux amd64 executable](../../plugins/integrations/chisel/README.md) in the Pi container, together with `/usr/bin/setpriv`. No Compose changes.
2. From a private terminal: `ssh -t herder@catherder.eu /srv/chisel/pi-code laptop`. Use a distinct name per Pi. First use creates a random login allowed to forward to **only** `127.0.0.1:18443` on this Chisel server. Subsequent calls show the same pairing. Never paste credentials in chat or a shared terminal.
3. In Global or the project containing the device, choose **+ New → Chisel connection**. Name it `Galaxy A17 tunnel`. In Settings enter `https://tunnel.catherder.eu`, paste the private pairing code, set both **Local port** and **Server port** to `18443` and connect. In Android device settings choose **Chisel** → **Galaxy A17 tunnel**. The listener is inside Pi, for Native, not the browser iframe. This server account authorizes only this server port.
4. Revoke a Pi using `/srv/chisel/pi-code --revoke laptop` on the server. Chisel reloads the auth file. To drop active sessions immediately, `docker compose restart chisel` before reusing a revoked name.

## Pair phone1

1. Enable remote access on the phone in PlainApp. Confirm the HTTPS port is 8443. Keep the background service running.
2. Install [Termux](https://f-droid.org/packages/com.termux/) on Android. Copy **only** `termux-setup.sh` into the phone's Downloads folder. The script contains no credentials. Run `termux-setup-storage` in Termux and allow access, then `bash ~/storage/downloads/termux-setup.sh`. This installs Go and builds upstream Chisel v1.13.1 locally. Allow time and storage for the compiler and modules. Do not install the Alpine Linux `.apk` on Android.
3. In a **private terminal** on the Docker host run `/srv/chisel/phone-code` as the deployment user. From another trusted device with SSH access you can use `ssh -t herder@catherder.eu /srv/chisel/phone-code`. This prints the server pin and phone1's reusable secret as one line. Do not post it in chat or save it in shell history. Paste only that line at the hidden prompt in Termux. Clear any clipboard copy and terminal scrollback. Do not share the Termux home or its `.catherder` directory.
4. When it says Connected, try mobile data with Wi-Fi off and check `/health` from a paired Pi. Ctrl-C stops the client. `~/start-phone` starts it again. The client retries after connectivity loss but is not a boot service. Allow background activity for Termux and PlainApp; test with the screen locked. Android power management can still stop them.

**QR option:** On the server run `/srv/chisel/phone-code --qr` in an interactive UTF-8 terminal (at least 46 columns by 24 rows, system libqrencode.so.4). Scan as plain text, copy it, then paste into the Termux prompt. Enter hides the code; otherwise the alternate screen clears after 90 seconds. The credential does not expire when the screen clears. Keep the terminal private: shared viewers or session recording can capture the code.

The setup line is **not** a PlainApp API credential. Android authenticates with PlainApp separately. Verify the phone's certificate independently and pin it before sending secrets. The phone's self-signed certificate is for localhost, not the Docker service name. To check connectivity in the paired Pi container using a previously verified public certificate file:

```sh
curl --noproxy '*' --max-time 10 --cacert /dev/stdin \
  --connect-to localhost:8443:127.0.0.1:18443 https://localhost:8443/health < verified-phone-cert.pem
```

A 200 `OK` checks the service, not API access. A refused connection is expected while the client is offline.

## Reproduce on the Docker host

This example is for host user 1000:1000, Docker Compose, SELinux, host Caddy with `import Caddyfile.d/*.caddyfile`, and the CatHerder Pi deployment. Change the hostname in both Caddy and the Termux installer for another site. Copy the tracked files to `/srv/chisel/` owned by the deployment user. Do not replace an existing `config/` when updating.

```sh
cd /srv/chisel
./init.sh
docker compose config --quiet
docker compose up -d
curl -fsS http://127.0.0.1:9080/health
sudo install -m 640 -o root -g caddy tunnel.caddyfile /etc/caddy/Caddyfile.d/tunnel.caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

## Operations

- `docker compose ps` and `docker compose logs --tail 30 chisel`. Caddy connects to the host’s loopback port 9080. Chisel uses its own Compose network. Never publish the phone port, add other containers to this network or enable SOCKS.
- Protect `config/server-key.pem` and `config/users.json`. Never use an empty auth map. The phone’s reverse permission only allows the designated listener; Pi logins only allow the matching forward. Android pins the phone certificate independently.
- To remove the server, `docker compose down`, remove its Caddy snippet and reload Caddy. Securely store or destroy the configuration.
