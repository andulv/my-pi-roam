# Pi Roam server

Run `./deploy.sh` on the Linux host as the non-root owner of the instance folders. Use local Docker Engine, Docker Compose with `up --wait`, Bash, Git and GNU coreutils. The shared image is `pi-roam-server:local`. Each Pi gets a separate Compose project, network and three writable bind mounts:

```text
instances/pi-0/
├── .env             # PI_ROAM_PORT and optional PI_ROAM_PUBLIC_HOST
├── mounts.yaml      # optional extra directories
├── home/            # /home/node — private Pi data, credentials, settings, caches
├── work/            # /work — projects and files
└── my-pi-roam/      # /my-pi-roam — independent Git checkout
```

The container inherits your numeric UID/GID, not your host home. `HOME=/home/node` is defined in the image. The service starts in `/work`. No deployment directory or sibling instances are mounted. Keep `instances/`, `backups/` and `.delete/` private.

## Create an instance

Run in the host checkout, not inside Pi. The build always installs the latest Pi Roam, reusing Docker's cache for the earlier layers. The build context is only `docker/`. You need network access to GitHub, npm, PyPI and the image and tool registries.

```bash
./deploy.sh build
./deploy.sh create pi-1 8800       # unused host port
./deploy.sh verify pi-1            # Chromium sandbox and offline mail checks
./deploy.sh link pi-1              # private one-time login URL
```

`create` clones the host checkout's `origin` (or a third argument: a trusted Git URL or local checkout). The instance's clone has its own branch, remote and working tree. To try an unpushed commit, use `./deploy.sh create experiment 8801 "$PWD"`; that instance will pull from this host checkout. Never put access tokens in clone URLs. Mount only folders you trust Pi to access.

The instance prepares runtime npm dependencies in the new image, starts Pi, then runs `scripts/install.py --apply` inside it. This installs local plugins, runs plugin setup scripts (including the iCloud helper), follows the sources in `external-plugins.txt`, and verifies they loaded. The Browser plugin may prompt its owner to install Chromium. No agent or provider login is required for deployment.

### Upgrade

```bash
git pull --ff-only                  # deployment checkout
./deploy.sh build                   # one shared image
./deploy.sh upgrade pi-1            # or: ./deploy.sh upgrade --all
./deploy.sh status
```

`upgrade` runs `git pull --ff-only` in each instance's independent checkout using its own upstream. It refuses tracked local edits and doesn't stash, reset or merge. Resolve Git issues there and retry. After a successful pull it stops that container, refreshes runtime dependencies, starts it on the current image and applies plugins. This also starts previously stopped instances. `--all` continues with the others after a failure and returns a nonzero status if any failed. If setup fails after cloning, fix the issue and use `upgrade`, not another `create`. Run `npm ci --ignore-scripts` in an individual plugin to restore its development dependencies if needed.

To adopt an existing installation, use a clean host checkout and keep the existing `instances/` and `backups/` beside `deploy.sh`, outside Git. Stop the relevant containers before moving their bind mounts and review any absolute paths in `mounts.yaml`. Existing per-instance Git remotes remain unchanged. A plugin moved within `plugins/` is re-registered by its new path; the plugin identity and instance data stay the same.

`./deploy.sh plugins pi-1` checks status. Append `--apply` to install missing plugins and update external plugins while the Pi is running. After a dependency or image change use `upgrade`. Removing a plugin from the repository or external list does not uninstall it on an existing Pi; use Pi's Plugins page.

### Access

Set up each Pi's accounts separately. Only loopback is published. Use an SSH tunnel (`ssh -L 8800:127.0.0.1:8800 user@host`) or a TLS proxy preserving Host and WebSockets. Set `PI_ROAM_PUBLIC_HOST=pi.example.com` for one HTTPS hostname (no scheme or path; include a nonstandard HTTPS port). Leave it empty for loopback only on a fresh instance. The entrypoint passes this to Pi's native `--public-host`; add any persistent or additional hostnames in Pi's **Public address** settings. Recreate the container after editing `.env`. Pi uses `PI_ROAM_PORT` both on its loopback and for the published host port. Port 8798 is reserved for the container forwarder. Change shared limits in `docker/compose.yaml`, not `.env`.

## Microsoft IMAP support

The image includes `libsasl2-modules-kdexoauth2` for mbsync. If Microsoft sign-in succeeds but Mail reports missing SASL XOAUTH2, run `./deploy.sh build` on the host, then `./deploy.sh start pi-0` and `./deploy.sh verify pi-0` (substitute the affected instance). This recreates the container with the new image while retaining its home, accounts and credentials. Refresh the mailbox in Pi. The offline mail check verifies the SASL modules, not the remote account.

## Optional folders

Run on the host with Python 3 and PyYAML (Fedora: `sudo dnf install python3-pyyaml` if needed). Use absolute paths. Prefer `--ro`; without it Pi may modify or delete the originals.

```bash
./deploy.sh mount pi-0 "$HOME/documents" --ro --as docs
./deploy.sh mounts pi-0
./deploy.sh restart pi-0           # /work/docs now visible
./deploy.sh unmount pi-0 docs
./deploy.sh restart pi-0
```

`--as` defaults to the source folder name. Batch changes before restarting. File edits are live. Removing a mount only removes the configuration, never the source. `mounts.yaml` is a trusted Compose override: do not expose the deployment tree, credentials or Docker socket.

## Operations

```bash
./deploy.sh status                 # all instances
./deploy.sh config pi-0            # validate layout and Compose
./deploy.sh exec pi-0 pi-roam paths
./deploy.sh logs pi-0              # sensitive: may include owner links
./deploy.sh stop pi-0
./deploy.sh backup pi-0            # GnuPG; defaults to backups/ under this directory
./deploy.sh start pi-0             # applies changed image and settings
./deploy.sh restart pi-0           # force recreation, briefly disconnecting sessions
./deploy.sh down pi-0              # remove container/network, retain files
./deploy.sh help
```

Stop the instance and all host writers before backup. For an off-device destination supply a new absolute `.gpg` path. Set `export GPG_TTY=$(tty)` for pinentry if needed. Each archive includes **vault keys**, the checkout, private settings and mount definitions, not external mount contents. Keep the passphrase separately. Verify decryption before extracting to private staging storage. Inspect ownership and paths; restore only into an absent instance directory. Never merge SQLite stores or run two copies of an identity.

Builds do not restart instances. Before upgrading, back up: Pi may upgrade its stores. See [Chromium sandbox](../docker/chrome-sandbox/README.md) for details.
