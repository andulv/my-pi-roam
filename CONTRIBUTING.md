# CatHerder plugins

Use a short, lowercase kebab-case name for the feature. For example:

| Where | Example |
| --- | --- |
| Folder | `plugins/provider-tools/` |
| Pi Roam ID (`plugin.json` and `plugin()` calls) | `catherder.provider-tools` |
| npm package (`package.json` and lockfile) | `catherder-provider-tools` |
| Display title and README heading | Provider Tools |
| Code Mode prefix | `catherder__provider_tools__` |

Use Title Case and preserve product and acronym spelling (Google Drive, Z.AI, IMAP). Describe what works today even when the name allows future expansion. Keep upstream identities and attribution on forks such as `plugins/browser/`.

- Choose IDs carefully: changing one creates a new plugin identity and can orphan settings, credentials, Things and stored data. Check tool names, callback URLs and tests too.
- Keep the plugin's README current with setup, permissions and test commands. Record user-facing changes in the changelog and keep manifest and package versions aligned.
- Run `pi-roam plugin check` in the plugin directory and the relevant package tests. Use mock credentials, never real account data.
- After registering a source, update the plugin list and source links in `README.md`, then run `scripts/refresh-plugins.py` and `scripts/install.py` from the repository root. Review the generated diff before committing.
- When two plugins supply the same entry, such as a tool's card, Pi Roam keeps the one whose folder name sorts first. Plugins added as a source are named `dir-<folder>-<hash>` there. If a plugin must come before a built-in one, link it from `~/.config/pi/plugins/` instead, as [Agent Messages](plugins/agent-messages/) does. `install.py` and `refresh-plugins.py` handle linked plugins (`"layer": "folder"` in the manifest).
