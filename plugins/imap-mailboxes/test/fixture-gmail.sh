#!/bin/sh
# Stand in for mbsync only. Record which synthetic grant was used, never its bytes.
set -eu
secret=$(cat <&3)
case "$* $(env)" in *"$secret"*) exit 1;; esac
grep -Fxq 'Host imap.gmail.com' .mbsyncrc
grep -Fxq 'Port 993' .mbsyncrc
grep -Fxq 'User "ann@gmail.com"' .mbsyncrc
grep -Fxq 'PassCmd "cat <&3"' .mbsyncrc
grep -Fxq 'TLSType IMAPS' .mbsyncrc
grep -Eq '^Sync Pull( PushFlags)?$' .mbsyncrc
case "$secret" in
  abcdefghijklmnop) grep -Fxq 'AuthMechs PLAIN' .mbsyncrc; grant=password;;
  fixture-access-*) grep -Fxq 'AuthMechs XOAUTH2' .mbsyncrc; grant=${secret#fixture-access-};;
  *) exit 1;;
esac
case " $* " in
  *' -l '*)
    echo "login $grant" >> calls
    if [ "$grant" = first ] || [ "$grant" = password ]; then [ ! -e account.json ]; fi
    if [ "$grant" = denied ]; then
      echo "IMAP authentication failed: $secret" >&2
      exit 1
    fi
    exit 0;;
esac
if [ -e simulate-bandwidth-limit ]; then
  echo "[ALERT] Account exceeded bandwidth limits: $secret" >&2
  exit 1
fi
echo "pull $grant" >> calls
if [ -d Maildir/Inbox ]; then exit 0; fi
mkdir -p Maildir/Inbox/cur Maildir/Inbox/new Maildir/Inbox/tmp
printf 'From: Test <t@example.org>\nSubject: Gmail test\nMessage-ID: <local@example.org>\n\nHello\n' >Maildir/Inbox/new/test
printf 'From: Pat <pat@example.org>\nSubject: Second letter\nMessage-ID: <second@example.org>\n\nGreetings\n' >Maildir/Inbox/cur/second:2,S
