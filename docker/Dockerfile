# Pi Roam server + agent tooling, one image, no dependencies on other projects.
#
# Root: the official Node 24 LTS image on Debian 13 (trixie) slim, pinned by
# digest. It also provides the uid-1000 user "node" the container runs as
# (compose `user:`). Everything below is a Debian package, a checksum-pinned
# upstream release, or Pi Roam itself.
#
# Layer order = cache order: rarely-changing tooling first, the Pi Roam installer
# (CACHEBUST) after, entrypoint last. Upgrade Pi Roam with
# --build-arg CACHEBUST=$(date +%s); avoid --no-cache (it re-downloads Chrome).
# Update a tool = bump its version (and checksum) below and rebuild.
FROM node:24-trixie-slim@sha256:8ec5d7557396cfe32d21c3f9c13072355ceab22b584578ca4bb28af31120cffe

# ---------------------------------------------------------------------------
# Agent tooling: OS packages and Python
# ---------------------------------------------------------------------------
# Debian-packaged tools and the Python baseline. The document/PDF/image tools
# (imagemagick, poppler-utils, qpdf, exiftool) are kept so nothing an agent
# could do before disappears; prune them deliberately, not by accident.
# (notmuch is installed with the mail plugin's dependencies further down.)
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    git \
    curl \
    openssh-client \
    ripgrep \
    jq \
    zip \
    unzip \
    sqlite3 \
    less \
    file \
    patch \
    procps \
    imagemagick \
    poppler-utils \
    qpdf \
    exiftool \
    libicu76 \
    python3 \
    python3-pip \
    python3-venv \
    python-is-python3 \
    python3-requests \
    python3-yaml \
    python3-pytest \
    python3-openpyxl \
    python3-bs4 \
    python3-pypdf \
    python3-numpy \
    python3-pandas \
    python3-pil \
    && rm -rf /var/lib/apt/lists/*

# Python tools not packaged by Debian on trixie (checked 2026-10); pinned.
RUN pip3 install --no-cache-dir --break-system-packages \
    python-frontmatter==1.3.0 \
    ruff==0.16.10 \
    uv==0.12.23

# ---------------------------------------------------------------------------
# Agent tooling: upstream releases, checksum-verified
# ---------------------------------------------------------------------------

# OfficeCLI (https://github.com/iOfficeAI/OfficeCLI): pinned release,
# self-contained binary on PATH. Update = bump version + both checksums.
ARG OFFICECLI_VERSION=v1.0.153
ARG OFFICECLI_SHA256_X64=dc1bf7ec9e0bf3ac45c5bd32934842ca2f8939775660526e057642ea68606a80
ARG OFFICECLI_SHA256_ARM64=29c2527491331ac7b1ad6ebb4aa5ff9a666f06353675463aae9a832237ef0fda
RUN set -eu; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
        amd64) asset="officecli-linux-x64"; expected="$OFFICECLI_SHA256_X64" ;; \
        arm64) asset="officecli-linux-arm64"; expected="$OFFICECLI_SHA256_ARM64" ;; \
        *) echo "OfficeCLI: unsupported architecture '$arch'; build fails" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /usr/local/bin/officecli \
        "https://github.com/iOfficeAI/OfficeCLI/releases/download/${OFFICECLI_VERSION}/${asset}"; \
    echo "${expected}  /usr/local/bin/officecli" | sha256sum -c -; \
    chmod +x /usr/local/bin/officecli; \
    officecli --version

# Deterministic, turn-safe OfficeCLI behavior in containers.
ENV OFFICECLI_SKIP_UPDATE=1 \
    OFFICECLI_NO_AUTO_RESIDENT=1

# Google Chrome stable: pinned release + checksum, same version on both
# architectures, plus the fonts pages expect. Update = bump CHROME_VERSION and
# both checksums.
ARG CHROME_VERSION=157.0.8103.78-1
ARG CHROME_SHA256_X64=4d740636b5c96f687798602c5aad6a5a270f44dd02e48db0638ae77aa4867b1b
ARG CHROME_SHA256_ARM64=6be08fb629687039ac7ce966f27c2c5a2dfd1dc1707b549b352de335b3e86dd2
RUN set -eu; \
    arch="$(dpkg --print-architecture)"; \
    case "$arch" in \
        amd64) asset="google-chrome-stable_${CHROME_VERSION}_amd64.deb"; expected="$CHROME_SHA256_X64" ;; \
        arm64) asset="google-chrome-stable_${CHROME_VERSION}_arm64.deb"; expected="$CHROME_SHA256_ARM64" ;; \
        *) echo "Chrome: unsupported architecture '$arch'; build fails" >&2; exit 1 ;; \
    esac; \
    apt-get update; \
    apt-get install -y --no-install-recommends fonts-liberation fonts-dejavu-core; \
    curl -fsSL -o /tmp/chrome.deb \
        "https://dl.google.com/linux/chrome/deb/pool/main/g/google-chrome-stable/${asset}"; \
    echo "${expected}  /tmp/chrome.deb" | sha256sum -c -; \
    apt-get install -y --no-install-recommends /tmp/chrome.deb; \
    rm -rf /tmp/chrome.deb /var/lib/apt/lists/*; \
    google-chrome --version

# Global Node tools: Playwright CLI (the agents' browser driver; it uses the
# Chrome installed above) and TypeScript. Update = bump the pins.
RUN npm_config_cache=/tmp/npmcache NPM_CONFIG_PREFIX=/usr/local \
    npm install -g --no-fund --no-audit @playwright/cli@0.1.23 typescript@5.9.3 \
    && rm -rf /tmp/npmcache /root/.npm \
    && playwright-cli --version && tsc --version

# The CLI's config lookup is workspace-relative, so it cannot live in a project;
# point it at an image copy. chromiumSandbox is ON: the container runs as uid
# 1000 and compose applies chrome-sandbox/seccomp-chrome.json, which allows the
# user namespaces Chrome's sandbox needs. Without that profile Chrome refuses to
# start ("No usable sandbox") — loud, on purpose. An agent can still pass
# --config or --no-sandbox itself; the sandbox guards against web content, not
# against the agent. Idle expiry: 0 = the CLI never closes an idle browser;
# closing one is an explicit act.
RUN printf '%s\n' '{"browser":{"launchOptions":{"chromiumSandbox":true}},"timeouts":{"idle":0}}' \
    > /opt/playwright-cli.config.json
ENV PLAYWRIGHT_MCP_CONFIG=/opt/playwright-cli.config.json


# ---------------------------------------------------------------------------
# Server dependencies: UI port forwarder and the Pi Roam Mail plugin
# ---------------------------------------------------------------------------
# socat forwards the published port to the server's loopback port (entrypoint).
# Mail: isync (mbsync); notmuch as the plain system binary (the mail plugin
# calls it via ROAM_MAIL_NOTMUCH with a per-mailbox configuration); SASL
# modules (PLAIN over TLS for IMAP); TLS roots; man-db for the manual pages
# the plugin documents notmuch with.
#
# The slim root image drops /usr/share/man at dpkg level (path-exclude in
# /etc/dpkg/dpkg.cfg.d/docker). dpkg reads that directory in name order and the
# last matching pattern wins, so the file written below (r > d) re-includes the
# mail tools' pages, plus man-db's own, before the packages are installed.
RUN set -eux; \
    printf '%s\n' \
        '# Pi Roam Mail: keep these manual pages despite the slim image.' \
        'path-include /usr/share/man/man[1578]' \
        'path-include /usr/share/man/man1/notmuch*' \
        'path-include /usr/share/man/man5/notmuch*' \
        'path-include /usr/share/man/man7/notmuch*' \
        'path-include /usr/share/man/man1/mbsync*' \
        'path-include /usr/share/man/man1/isync*' \
        'path-include /usr/share/man/man1/man*' \
        'path-include /usr/share/man/man5/man*' \
        'path-include /usr/share/man/man8/man*' \
        > /etc/dpkg/dpkg.cfg.d/roam-mail-manpages; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        socat \
        isync \
        notmuch \
        libsasl2-modules libsasl2-modules-kdexoauth2 util-linux \
        ca-certificates \
        man-db; \
    rm -rf /var/lib/apt/lists/*; \
    test -s "$(find /usr/lib -path '*/sasl2/libkdexoauth2.so' -print -quit)"; \
    mandb -q

# Explicit paths, so the mail plugin never falls back to a legacy location.
ENV ROAM_MAIL_MBSYNC=/usr/bin/mbsync \
    ROAM_MAIL_NOTMUCH=/usr/bin/notmuch

# Verify every mail capability at build time: the executables and their
# versions, the SASL PLAIN module, and the manual pages present and renderable.
RUN set -eux; \
    test -x "$ROAM_MAIL_MBSYNC"; \
    test -x "$ROAM_MAIL_NOTMUCH"; \
    "$ROAM_MAIL_MBSYNC" --version; \
    "$ROAM_MAIL_NOTMUCH" --version; \
    test -n "$(find /usr/lib -name 'libplain.so' -print -quit)"; \
    man --version; \
    man -w mbsync; \
    man -w notmuch; \
    man -w notmuch-search; \
    man -w notmuch-show; \
    man -w notmuch-count; \
    man -w notmuch-address; \
    man -w notmuch-config; \
    man -w notmuch-hooks; \
    man -w notmuch-search-terms; \
    MANPAGER=cat man notmuch-search-terms > /dev/null; \
    MANPAGER=cat "$ROAM_MAIL_NOTMUCH" help search-terms > /dev/null

# ---------------------------------------------------------------------------
# Optional Android tunnel client. The plugin also checks the executable before use.
COPY --from=jpillora/chisel:1.13.1@sha256:4b6e4c590a55d9f6aa733404277d1e5fa5879e9cad324b4a30d9f33dab335c95 /ko-app/chisel /usr/local/bin/chisel

# Pi Roam server
# ---------------------------------------------------------------------------
# Baked into /opt/piroam (outside $HOME) so the install is an image layer, not
# part of the per-instance home. The installer always takes the
# channel's latest build; to upgrade, rebuild with a new CACHEBUST.
ARG CACHEBUST=0
RUN curl -fsSL https://pi.dev/roam/install.sh \
      | XDG_DATA_HOME=/opt/piroam sh -s -- --yes \
    && ln -sf /opt/piroam/pi/install/current/bin/pi-roam /usr/local/bin/pi-roam \
    && pi-roam --version

# ---------------------------------------------------------------------------
# Runtime utilities and entrypoint
# ---------------------------------------------------------------------------

COPY entrypoint.sh /usr/local/bin/pi-roam-entrypoint
# Explicit mode: the image must not depend on the exec bit surviving the
# copy to the deploy folder (ENTRYPOINT looks the script up on PATH).
RUN chmod 0755 /usr/local/bin/pi-roam-entrypoint

# Runtime: user data in HOME, project files in /work, plugins in /my-pi-roam.
ENV HOME=/home/node \
    NPM_CONFIG_PREFIX=/home/node/.local \
    PATH=/home/node/.local/bin:/opt/piroam/pi/install/current/node/bin:${PATH}
WORKDIR /work

ENTRYPOINT ["pi-roam-entrypoint"]
