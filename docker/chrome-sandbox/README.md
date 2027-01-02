# Chromium's sandbox

Why it was off: Docker's *default* seccomp profile allows `clone`/`unshare`/`setns`
with namespace flags only for containers with CAP_SYS_ADMIN. This container has none
(and `no-new-privileges` rules out the setuid fallback), so Chrome could not create the
user namespace its sandbox needs, and the old tooling base set `chromiumSandbox: false`.
This container runs as the non-root instance owner, so the sandbox works once that syscall gate is removed.

## Files

- `seccomp-chrome.json` — the upstream Docker/moby default profile
  (github.com/moby/profiles, `seccomp/default.json`) plus exactly one group allowing
  `clone`, `setns`, `unshare` — the same group Playwright ships for this purpose.
  Compose reads it relative to the compose file and sends it to the daemon inline.
- `../tests/verify-chrome-sandbox.sh` — five checks to run inside the running container.

The Playwright CLI config (`chromiumSandbox: true`) is written by the `Dockerfile`
itself (`/opt/playwright-cli.config.json`); there is nothing to copy here.

## compose

    security_opt:
      - no-new-privileges:true
      - seccomp=${PWD}/docker/chrome-sandbox/seccomp-chrome.json

## Apply and verify (from the deploy folder, on the host)

    ./deploy.sh start pi-0
    ./deploy.sh exec pi-0 sh < docker/tests/verify-chrome-sandbox.sh

Expected: `userns OK`, `Chrome launched`, `Layer 1 Sandbox Namespace`,
`Seccomp-BPF sandbox Yes`, then a PASS after independently checking the
Playwright CLI browser's own sandbox report.

The one-off `--allow-chrome-scheme-url` flag lets headless Chrome dump
`chrome://sandbox/` instead of the New Tab page. It is not a sandbox override
and does not belong in the normal Playwright configuration.

## If something fails

- `opening seccomp profile (...) failed` at `up`: an old compose handed the path to
  the daemon instead of reading it itself — use `${PWD}/docker/chrome-sandbox/seccomp-chrome.json`.
- `unknown syscall` from the daemon: Docker is older than the profile. Take
  `seccomp/default.json` from the moby/profiles tag matching
  `docker version -f '{{.Server.Version}}'` and append the same one group.
- `No usable sandbox` from Chrome: the profile is not applied — check
  `docker inspect "$(./deploy.sh id pi-0)" --format '{{json .HostConfig.SecurityOpt}}'`.
- Check 2 (`unshare -U`) still fails: seccomp is not the gate; look for SELinux
  denials on the host (`ausearch -m AVC -ts recent`).
- Chrome launched directly (not through the CLI): pass `--disable-dev-shm-usage`
  or add `shm_size: 1gb` to compose; `/dev/shm` is 64 MiB by default.

Not using Playwright's own `utils/docker/seccomp_profile.json` as-is: its base is an
old default profile with no `clone3` rule (EPERM, not ENOSYS), which breaks glibc's
`pthread_create` on this Debian 13 image.
