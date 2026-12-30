#!/bin/sh
set -eu
[ "$(cat <&3)" = 'fixture-access' ]
grep -qx 'AuthMechs XOAUTH2' .mbsyncrc
mkdir -p Maildir/Inbox/cur Maildir/Inbox/new Maildir/Inbox/tmp
printf 'From: Test <t@example.org>\nSubject: Local test\nMessage-ID: <local@example.org>\n\nHello\n' >Maildir/Inbox/new/test
