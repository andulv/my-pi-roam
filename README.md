# Pi Roam customizations

Start with [the plugin inventory](INVENTORY.md) and [settings map](SETTINGS.md). Local plugins live in `plugins/`, generated metadata in `manifests/`, and maintenance tools in `scripts/`. Git tracks source, documentation and selected metadata, not user data. Keep private settings outside this public repository. Review diffs for secrets before each commit.

## Routine updates (Linux, Python 3, Pi Roam CLI)

1. Run `scripts/inventory.py` against the running default Pi. Inspect `git diff` and `pi-roam plugin sources`. The inventory records installed plugin metadata, including public Git revisions, not settings values or credentials. Review new source paths and descriptions before committing.
2. Update `SETTINGS.md` and `CHANGELOG.md` manually for workspace or host changes. Check plugin-specific READMEs for tests. Review pending changes before applying them; `pi-roam apply` can roll out other work too.
3. Commit locally. Keep a separate private copy off-device; local Git alone is not disaster recovery.

## Rebuild plugins on a clean Pi

Use the Pi Roam version in `manifests/installed.json`, matching host policy and a trusted checkout at `/my-pi-roam`. Check out the intended Git revision first. Start Pi, then run `scripts/install.py` to preview; `scripts/install.py --apply` installs missing enabled app sources, running their code. It pins Git installs to the recorded revisions (including Session Tree, originally tracking HEAD). It does not update existing sources, change switches, provision the system plugin, or restore accounts. Review `pi-roam plugin list` and compare to the saved manifest **before** refreshing it. Reconnect services and recreate Things if not restoring private data.

## Private recovery (separate from Git)

For ongoing online backups, use Pi Roam Backup Settings and store the vault recovery key separately. Native backups use `pi-roam restore --from <folder>` into a new Pi. The following scripts use a different format for offline Linux snapshots.

1. Secure the vault recovery keys separately first. From an **external terminal**, stop all Pis and other writers (including browser processes); prevent automatic restart. The script checks `pi-roam list` and refuses running or unknown instances. Use the standard Linux paths in `SETTINGS.md`, not custom XDG paths or `--dir`.
2. Set `export GPG_TTY=$(tty)` in an interactive terminal with GnuPG and pinentry. Run `scripts/backup.sh /private/off-device/pi-2026-12-30.gpg` with a new absolute destination in an existing private directory. Choose a strong passphrase and store it separately. Restart Pi normally. The archive includes the whole `~/.local/share/pi/` tree **except vault key directories**, `~/.config/pi/` if present and the `/my-pi-roam/` mount including Git and dependencies. It can be large and highly sensitive. It excludes external projects, host policy, installed application and external symlink targets.
3. Test with `scripts/restore.sh /private/off-device/pi-2026-12-30.gpg /private/new-stage` using only your own trusted archive. Use private encrypted storage with space for both compressed and extracted plaintext. It requires a new staging directory, checks the main SQLite store and never replaces a live home. Remove staged plaintext securely when finished, including after failures.
4. For same-layout recovery, use an empty replacement home at `/work`, same Pi version, user and host environment, with Pi stopped. Inspect staged files and absolute links, then copy `my-pi-roam/` from staging into the empty `/my-pi-roam/` mount with `cp -a /private/new-stage/my-pi-roam/. /my-pi-roam/`. Copy the staged `.local/` and `.config/` (if present) into the empty `/work/` home, preserving permissions. Restore vault access separately or reauthenticate. Start Pi and verify workspaces, plugins and sign-ins before retiring the original. Never merge database files with an existing instance.
