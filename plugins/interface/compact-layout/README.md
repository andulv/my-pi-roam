# Compact Layout

Install and enable this directory as a Pi Roam plugin. Desktop panes start with **4 px** of horizontal space on each side. Choose **Your settings → Preferences → Appearance → Pane inset** to change it from 0 to 16 px. Changes apply immediately and follow your Pi Roam account across browsers. Select 16 px for the standard spacing at normal text size, or disable the plugin to restore Pi Roam's own spacing.

This changes the desktop layout's shared `--pane-inset` for pane content and tab alignment. It leaves vertical padding, Chat's own spacing and the mobile strip alone. No mailbox or workspace permissions are needed. The server registers one personal preference; the page applies it through CSS.

Development: `npm install` and `npm run check`. After Pi Roam upgrades, check that `[data-pane-group]` still supplies `--pane-inset`. With two desktop panes open, change the inset and verify both update, then reload to check persistence.
