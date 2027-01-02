# CatHerder plugins

## Development principles

If in doubt, simplify. If in doubt about keeping or deleting, delete.

Every additional mechanism should justify itself against the cost of understanding, maintaining, testing and eventually changing it. Being technically correct or handling a conceivable edge case is not sufficient justification for its existence.

Until we have external users, maintain only the current data model, contract and implementation. Git is our historical archive. Introduce migrations when there is actual data or a customer installation that warrants them.

- Define the current contract and create new databases directly at the current schema. Remove obsolete code, tests and documentation together. Do not silently reset existing data.
- Keep fast tests that protect important behaviour or explain a non-obvious rule. Keep development probes out of the suite. Default tests must not start Pi or a browser.
- Commit each coherent change as you go, including cleanup and deletions. Do not leave finished work uncommitted. Check `git status` and the staged diff; keep unrelated work in separate commits and never commit secrets or generated artifacts.

For views, tabs and session integration, follow [Plugin UI: who owns what?](docs/PLUGIN-UI.md).

## Naming and maintenance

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
