# Session Icons

Install and enable this directory as a Pi Roam plugin. Every session in the Coding sidebar then starts with a chat bubble in the theme's blue, the same glyph the sessions plugin uses for the kind in **+ New** and in a row's menu. Places keep their folder, things keep their own icons, so sessions read apart at a glance in both sidebar layouts:

- **Things: all** (sessions fold over their things): the bubble fills the session's otherwise empty lead column and gives way to the chevron on hover, focus and while open, as a place's folder does.
- **Things: content** (the default) or **Things: none**: sessions have no lead of their own, so the bubble starts the row's link and the names line up with the places and things beside them.

Pinned sessions get the bubble too. Archived rows and a place the reader cannot enter are left as they are. No server code, settings or permissions: the page loads one stylesheet. Disable the plugin to restore the stock look.

The stylesheet selects by the rail's data attributes (`data-coding-item-of="session"`, `data-coding-pinned-item`, `data-coding-fold`, `data-coding-row`), not its hashed class names, so it survives Pi Roam's builds. After a Pi Roam upgrade, check that those attributes still exist: a session row in the tree should carry `data-coding-item-of="session"` on its item and `data-coding-row` on its link, its fold button `data-coding-fold`.

Development: `npm install` and `npm run check`, then `pi-roam apply` and reload the page. Check a session with things shown both ways, a hovered session (chevron, no bubble), a selected session and dark mode.
