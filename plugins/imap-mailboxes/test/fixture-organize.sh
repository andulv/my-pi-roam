#!/bin/sh
set -eu
[ "$(cat <&3)" = 'test-access' ]
case " $* " in *' -l '*) exit 0;; esac
if grep -qx 'Sync Pull' .mbsyncrc; then
  for f in Inbox Trash; do mkdir -p Maildir/$f/cur Maildir/$f/new Maildir/$f/tmp; done
  printf 'From: Test <user@example.org>\nSubject: Test message\nMessage-ID: <mail@example.org>\n\nHello\n' > Maildir/Inbox/new/sample
elif [ ! -f retry ]; then
  touch retry
  echo "IMAP command 'UID STORE' returned an error: [CANNOT] private-details" >&2
fi
