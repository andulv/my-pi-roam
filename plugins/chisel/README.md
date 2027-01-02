# Chisel

**Global → Settings → Things → Chisel** manages one outbound Chisel client per Pi. The settings exist automatically; there is no project page. Only human Global administrators can manage the client. The listener is shared by processes in Pi’s network namespace, not isolated by workspace. In Docker it stays inside the Pi container.

## Pair and forward

1. Enter the Chisel server’s HTTPS origin and the private Pi pairing code issued by its operator. The code contains the pinned server fingerprint and a restricted Pi login. Never put it in chat or a command. See the [CatHerder server setup](../../infra/chisel/) for a working example.
2. Give the first connection a unique name (default `chisel0`). Enter the **Local port** to listen on inside Pi and the **Server port** to reach on the Chisel server. Both ends use IPv4 loopback, TCP only. Add further connections as needed. Each server port must be allowed by that login’s ACL. A rejected forward can prevent the whole client connecting.
3. **Connect** starts the client. It runs without the settings open, starts automatically with Pi and reconnects after network loss. Connected means the tunnel server accepted the session, not that each service is responding.

**Save and reconnect** changes the forwards using the saved pairing. Applications refer to connections by exact name, so update them if you rename or remove a connection. **Disconnect and forget** stops all forwards and clears the configuration and vault entry. It does not revoke the login on the server. Verify the server before re-pairing.

## For plugin authors

The server-only `catherder.chisel.forwards` registry (`./server`, version 1) exposes `list()` for names and availability, and `resolve(name)` for the current local port and availability. Look up the active provider at operation time, not as a required plugin. Connect only to `127.0.0.1` and verify the destination service separately. Never fall back to another name.

## Client binary

Linux amd64: include `/usr/bin/setpriv` (util-linux) and Chisel 1.13.1 in the Pi image:

```dockerfile
COPY --from=jpillora/chisel:1.13.1@sha256:4b6e4c590a55d9f6aa733404277d1e5fa5879e9cad324b4a30d9f33dab335c95 /ko-app/chisel /usr/local/bin/chisel
```

For development, the same executable can live in `~/.local/bin/chisel` if absent in `/usr/local/bin`. The plugin verifies its SHA-256 before launching it. It does not download code. Pi and the child share the same trusted OS account. The client receives authentication through its own `AUTH` environment, never command arguments or chat. Do not share this account with untrusted processes. `setpriv` stops the client on parent death.

## Development

`npm ci --ignore-scripts`, `npm run check`, `npm test`. Use `CHISEL_INTEGRATION=1 npm test` to run the optional Pi and loopback integration test with the binary above. No real account is required.
