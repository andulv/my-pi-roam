# Changelog

## [0.1.0]

- Added named Google app registrations at Global or in a workspace, with admin-only JSON import and same-client replacement. Viewers can choose a registration without seeing its secret.
- Separated clients for people and AI agents. Added Desktop loopback and Web sign-in, including the optional second redirect for connecting both Drive clients.
- Added a server-only sign-in and renewal interface. Each connected account keeps its own grants; changing the client revision requires reconnecting.
