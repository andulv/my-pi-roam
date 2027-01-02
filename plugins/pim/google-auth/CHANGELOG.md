# Changelog

## Unreleased

- Allow Contacts sign-in in the creation dialog for people who can make an address book. Renewals still require management access to the created book.

- Support separate Google Calendar and Google Contacts grants for people using the same client registration.

## [0.3.0]

- Admins can edit a Web registration’s exact Pi redirect URIs without handling the secret or reconnecting accounts. Concurrent stale edits are refused.

## [0.2.0]

- Updating a secret or redirect list for the same client no longer requires reconnecting accounts. Sign-ins in progress must restart.
- Server contract v2 separates the stable client binding from the revision used for sign-in, renewal and cached access.

## [0.1.0]

- Added named Google app registrations at Global or in a workspace, with admin-only JSON import and same-client replacement. Viewers can choose a registration without seeing its secret.
- Separated clients for people and AI agents. Added Desktop loopback and Web sign-in, including the optional second redirect for connecting both Drive clients.
- Added a server-only sign-in and renewal interface. Each connected account keeps its own grants.
