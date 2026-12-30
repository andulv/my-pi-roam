# Settings map · 2026-12-30

This is a manual, non-secret snapshot of what the plugin project session inherits, not an export of every workspace or browser preference. Refresh it when changing providers, tools or session defaults. For the machine-readable plugin list and config layer presence see `manifests/installed.json`.

- Providers visible here: OpenAI (39 models), Anthropic (18), OpenCode Go (34), Z.AI (3). Counts reflect this session only.
- MCP servers: `zai_search`, `zai_reader`, `zai_zread`. These are workspace Things, not entries in a local mcp.json. Google client, provider search controls and browser tools are also inherited.
- Session defaults, outer to inner: `chat-latest` / medium (default location), then `gpt-6.3-astra` / medium (folder). Both shared, no opening prompt. These settings apply to new sessions.
- Inherited controls include prompt files, skills, templates, tool access, coding, context, subagents, model tools and public address. Review live Things for their values. Do not paste sign-ins or authentication headers into this file.
- Device policy `/etc/pi/pi.json` registers `/opt/piroam-plugins/allow-hosts/`. Supplied by the host, not installed by this repo. Preserve the host configuration separately.
- Linux home `/work`. No user config directory at baseline. Future locations: `~/.config/pi/server/default/pi.json`, `~/.config/pi/plugins/`, `~/.config/pi/server/default/plugins/`, `~/.config/pi/{AGENTS.md,mcp.json,skills/,prompts/}`. Project overrides: `AGENTS.md` and `.pi/{mcp.json,skills/,prompts/}`. Check `pi-roam paths` and `pi-roam config check` privately.
- Private state: `~/.local/share/pi/pis/default/` (server/store.sqlite, search, workers, mail, browser, plugin-sources and plugin-copies); scratch and uploads are siblings of `pis/`. Logs under `~/.local/state/pi/`, cache under `~/.cache/pi/`. Never edit live databases or generated links to change settings.
