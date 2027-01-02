#!/bin/sh
# ./deploy.sh exec pi-0 sh < docker/tests/verify-mail.sh
# No network, credentials, or real mail. Use the container's own service user.
set -eu
umask 077
fail() { echo "FAIL: $*" >&2; exit 1; }

[ "${ROAM_MAIL_MBSYNC:-}" = /usr/bin/mbsync ] || fail 'expected ROAM_MAIL_MBSYNC=/usr/bin/mbsync'
[ "${ROAM_MAIL_NOTMUCH:-}" = /usr/bin/notmuch ] || fail 'expected ROAM_MAIL_NOTMUCH=/usr/bin/notmuch'
[ -s /etc/ssl/certs/ca-certificates.crt ] || fail 'missing CA bundle'
for mod in plain login kdexoauth2; do
    test -s "$(find /usr/lib -path "*/sasl2/lib$mod.so" -print -quit)" || fail "missing SASL $mod"
done

scratch=$(mktemp -d /tmp/roam-mail-check.XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
trap 'exit 1' HUP INT TERM
cd "$scratch"
export HOME="$scratch" NOTMUCH_CONFIG="$scratch/.notmuch-config" LANG=C.UTF-8 MANWIDTH=120 MANPAGER=cat PAGER=cat
unset NOTMUCH_PROFILE MANPATH
"$ROAM_MAIL_MBSYNC" --version
"$ROAM_MAIL_NOTMUCH" --version
man -w mbsync
for topic in search show count address search-terms; do
    "$ROAM_MAIL_NOTMUCH" help "$topic" > manual
    grep -qi "notmuch-$topic" manual || fail "missing Notmuch help: $topic"
done

# Mirror the plugin's per-account configuration, including its relative paths.
mkdir -p Maildir/Inbox/cur Maildir/Inbox/new Maildir/Inbox/tmp
cat > .notmuch-config <<'EOF'
[database]
path=.notmuch
mail_root=Maildir
[user]
name=Mail test
primary_email=test@example.invalid
[new]
tags=unread
[maildir]
synchronize_flags=true
EOF
cat > Maildir/Inbox/new/fixture <<'EOF'
From: Demo <sender@example.invalid>
To: Test <test@example.invalid>
Subject: Roam mailbox check
Date: Tue, 1 Apr 2025 10:00:00 +0000
Message-ID: <fixture@example.invalid>

Synthetic message for the local indexing test.
EOF
"$ROAM_MAIL_NOTMUCH" new --no-hooks --quiet
[ "$("$ROAM_MAIL_NOTMUCH" count 'folder:Inbox and tag:unread and body:synthetic')" = 1 ] || fail 'fixture not indexed'
"$ROAM_MAIL_NOTMUCH" show --format=json 'id:fixture@example.invalid' > result.json
grep -q 'Roam mailbox check' result.json || fail 'cannot retrieve fixture'
echo 'PASS: system mail tools, TLS roots, SASL PLAIN/LOGIN/XOAUTH2 modules, manuals and isolated Maildir indexing. No IMAP connection made.'
