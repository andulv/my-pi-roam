# Chisel

One outbound client per Pi, managed from a project thing. It forwards `127.0.0.1:18443` to the same address inside the [CatHerder tunnel server](../../infra/chisel/). The phone provides the reverse listener. No Docker socket, public service port, VPN or shared Docker network.

## Pair

1. In a private terminal run `ssh -t herder@catherder.eu /srv/chisel/pi-code laptop`. Use a different name for each Pi. Running it again with the same name shows the same credential. Do not paste it into chat.
2. **+ New → Chisel tunnel** in your project. Paste that line into **Pi pairing code** and connect. Only human administrators can manage it. This is one client for the entire Pi, not one per page. It starts when Pi starts and Chisel reconnects after network loss. A second thing cannot replace a pairing.
3. In [Android device](../android/) → gear → **Test and switch to Chisel**. For a new phone use `chisel` as its address. **Native → Check status** tests the actual phone. Connected in Chisel means the server accepted the tunnel, not that the phone is online. The browser iframe is LAN-only.

**Disconnect and forget** stops the process and clears Pi’s vault entry. Delete the thing to remove it completely. Revoke access on the server with `/srv/chisel/pi-code --revoke laptop`. For a rejected pin, verify the server before re-pairing.

## Client binary

Linux amd64: include `/usr/bin/setpriv` (util-linux) and Chisel 1.13.1 in the Pi image:

```dockerfile
COPY --from=jpillora/chisel:1.13.1@sha256:4b6e4c590a55d9f6aa733404277d1e5fa5879e9cad324b4a30d9f33dab335c95 /ko-app/chisel /usr/local/bin/chisel
```

For development, the same executable can live in `~/.local/bin/chisel` if absent in `/usr/local/bin`. The plugin verifies its SHA-256 before launching it. It does not download code. Pi and the child share the same trusted OS account. The client receives authentication through its own `AUTH` environment, never command arguments or chat. Do not share this account with untrusted processes. `setpriv` stops the client on parent death. The server URL and both ends of the TCP forward are fixed. Chisel uses HTTPS plus the paired server key; Android still verifies its own phone certificate before using API credentials.

## Development

`npm ci --ignore-scripts`, `npm run check`, `npm test`. Use `CHISEL_INTEGRATION=1 npm test` to run the optional Pi and loopback integration test with the binary above. No real account is required.
