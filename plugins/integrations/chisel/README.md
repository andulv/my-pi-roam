# Chisel

One [Pi Roam configuration Thing](./contract.ts) per outbound client and TCP forward. Create as many as needed, in Global or a project. They can use the same server or different ones. There is no shared server setting or application page.

## Pair a connection

1. As a human admin, choose **+ New → Chisel connection**. Give it a descriptive name such as `Galaxy A17`. Choose Global to make it available across Pi, or a project to limit who can discover and manage it.
2. In its Settings enter the server’s HTTPS origin and the private pairing code issued for this Pi. The code contains the pinned server fingerprint and a restricted login. Never put it in chat or a command. See the [CatHerder server setup](../../../infra/chisel/).
3. Choose an unused **Local port** (1024–65535) and the **Server port** allowed by this login (1–65535). Both ends use IPv4 loopback, TCP only. Click **Connect**. The client runs without an open page, starts with Pi and reconnects after network loss. Connected means the server accepted the connection, not that the destination service is responding.

**Save and reconnect** changes just this connection’s ports. **Disconnect and forget** or deleting the Thing stops its process and clears the vault entry, without revoking the login on the server. Disconnect before changing the server.

## Access

Human viewers can see status and select the connection in a consuming plugin. Only human admins can manage it. Pi permissions govern discovery and configuration, not raw network access: every process in Pi’s network namespace can reach the listener. In Docker it stays inside the Pi container. Authenticate the destination service separately.

The optional server-only [forwards registry](./contract.server.ts) lists paired connections for a caller in a workspace. Show Pi’s name, store the Thing id, and resolve it by passing that id to `list` on each use. Never substitute a different connection if it disappears. Use the port only on `127.0.0.1`.

## Client binary

Linux amd64: include `/usr/bin/setpriv` (util-linux) and Chisel 1.13.1 in the Pi image:

```dockerfile
COPY --from=jpillora/chisel:1.13.1@sha256:4b6e4c590a55d9f6aa733404277d1e5fa5879e9cad324b4a30d9f33dab335c95 /ko-app/chisel /usr/local/bin/chisel
```

For development, the same executable can live in `~/.local/bin/chisel` if absent in `/usr/local/bin`. The plugin verifies its SHA-256 before launching it. It does not download code. Pi and the child share the same trusted OS account. The client receives authentication through its own `AUTH` environment, never command arguments or chat. Do not share this account with untrusted processes. `setpriv` stops the client on parent death.

## Development

`npm ci --ignore-scripts`, `npm run check`, `npm test`. Use `CHISEL_INTEGRATION=1 npm test` to run the optional Pi and loopback integration test with the binary above. No real account is required.
