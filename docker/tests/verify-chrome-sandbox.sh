#!/bin/sh
# From the deployment folder on the host:
# ./deploy.sh exec pi-0 sh < docker/tests/verify-chrome-sandbox.sh
set -eu
say() { printf '\n== %s ==\n' "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

say '1. Container restrictions'
[ "$(id -u)" != 0 ] || fail 'run this as the non-root service user'
grep -E '^(Seccomp|NoNewPrivs):' /proc/self/status
grep -Eq '^Seccomp:[[:space:]]+2$' /proc/self/status || fail 'seccomp filter not active'
grep -Eq '^NoNewPrivs:[[:space:]]+1$' /proc/self/status || fail 'no-new-privileges not active'

say '2. User namespace creation'
unshare -U true || fail 'cannot create a user namespace; check Compose seccomp profile and host policy'
echo 'userns OK'

work=$(mktemp -d /tmp/roam-browser-check.XXXXXXXX)
session="check-$$"
started=false
cleanup() {
    if [ "$started" = true ]; then
        timeout 15 playwright-cli -s="$session" close </dev/null >/dev/null 2>&1 || true
    fi
    rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
cd "$work"
export HOME="$work"

say '3. Headless Chrome (no sandbox override)'
# Without --allow-chrome-scheme-url, headless Chrome can silently dump New Tab.
# Only this disposable test profile needs to navigate to the internal report.
if ! timeout 60 google-chrome --headless=new --no-first-run --no-default-browser-check \
    --disable-dev-shm-usage --user-data-dir="$work/profile" --lang=en-US \
    --allow-chrome-scheme-url --dump-dom chrome://sandbox/ \
    </dev/null > sandbox.html 2>chrome.err; then
    head -c 1200 chrome.err >&2
    fail 'Chrome did not start'
fi
echo 'Chrome launched'

say '4. Chrome sandbox report'
# Preserve table rows and check the actual values, not just the labels.
if ! grep -q 'id="sandbox-status"' sandbox.html; then
    grep -o '<title>[^<]*</title>' sandbox.html | head -1 >&2 || true
    fail 'Chrome did not return the sandbox status page'
fi
tr '\n' ' ' < sandbox.html | sed 's|^.*<table id="sandbox-status">||; s|</tr>|\n|g; s|<[^>]*>| |g' \
    | awk '{$1=$1; print}' > report.txt
grep -E 'Layer 1 Sandbox|PID namespaces|Network namespaces|Seccomp-BPF sandbox |adequately sandboxed' report.txt || true
grep -q 'Layer 1 Sandbox Namespace$' report.txt || fail 'expected Namespace as layer 1'
grep -q 'Seccomp-BPF sandbox Yes$' report.txt || fail 'Seccomp-BPF sandbox is not active'

say '5. Playwright CLI (isolated test session)'
node -e 'if (require(process.env.PLAYWRIGHT_MCP_CONFIG).browser.launchOptions.chromiumSandbox !== true) process.exit(1)' || \
    fail 'chromiumSandbox is not enabled in the CLI config'
started=true
if ! timeout 90 playwright-cli -s="$session" open about:blank </dev/null >cli.log 2>&1; then
    head -c 1200 cli.log >&2
    fail 'Playwright CLI could not launch the browser'
fi
# Check the CLI's browser separately; a successful launch alone is not proof.
if ! timeout 30 playwright-cli -s="$session" run-code 'async (page) => {
    await page.goto("chrome://sandbox/");
    await page.waitForSelector("#sandbox-status tr", {timeout: 5000});
    const rows = await page.locator("#sandbox-status tr").allInnerTexts();
    const status = new Map(rows.map(row => row.split("\t")));
    if (status.get("Layer 1 Sandbox") !== "Namespace" || status.get("Seccomp-BPF sandbox") !== "Yes")
        throw new Error("Unexpected Chrome sandbox report: " + rows.join("; "));
    return "sandbox-verified";
}' </dev/null >report.log 2>&1 || ! grep -qx '"sandbox-verified"' report.log; then
    head -c 1200 report.log >&2
    fail 'could not verify the Playwright browser sandbox'
fi
echo 'PASS: container restrictions, Chromium sandbox and Playwright browser sandbox'
