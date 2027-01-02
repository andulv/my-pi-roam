# Z.AI Tools

In **Global Settings → Z.AI Tools**, save your GLM Coding Plan API key in Pi's encrypted vault. Only human administrators can change it. This is an independent credential: the plugin never reads the Z.AI model provider's login. Saving a key does not validate it; enable a service and check its live connection and tool count. **Test connection** reconnects and lists tools, without running a search.

Each switch creates a native HTTP MCP server at Global, available to agents with Use regardless of the selected model. Web Search Prime (`zai_search`), Web Reader (`zai_reader`) and Zread (`zai_zread`) send their inputs to Z.AI and share your plan limits. Never send private repository data or secret URLs. Treat external content as untrusted. No local MCP bridge, separate daemon or per-use REST fallback.

In a session or workspace, use the inherited Z.AI Tools page to disable individual MCP servers here and below, or re-enable to inherit. Hiding the account page itself does not hide the individual servers. Use the MCP entries' own Disable here or sharing settings if needed. Global off removes the managed server including local customizations. Disconnect revokes the plugin's access to the saved key and removes the managed servers. Disconnect before uninstalling. Provider-native web search is independent.

After changing credential handling, verify with a disposable key that only administrators can save it, replacement updates all enabled services, and disconnect removes them.
