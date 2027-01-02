# Chat Bylines

Shows the reader’s display name on their own messages, keeps other participants’ existing sender lines and labels assistant replies. Dates are local to the reader and include seconds. Uses the saved message times, not the time a view opens. Queued messages and partial responses have no final timestamp.

Chat messages use slightly smaller text and tighter line spacing. Assistant replies also have compact headings, lists and tables. Text scales with the reader’s font size, and wide tables scroll inside the reply. This does not change the composer or document readers.

Web only. No messages or account information are stored. The transcript exposes a final answer footer but no user bubble extension point. The latter uses scoped DOM attributes; check the transcript selectors when upgrading Pi Roam.

Assistant bylines use each response’s model ID and saved thinking level (provider effort if no Pi level is available). Legacy answers without this metadata omit the missing values.
