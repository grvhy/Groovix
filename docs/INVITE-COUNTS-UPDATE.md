# v1.5.1 revision

Bot version stays **1.5.1**. Keep your existing **.env** and **storage/** when replacing the bot files.

- The invite panel in channel `100000000000085000` updates on startup to `https://discord.gg/xb360`, followed by the animated server logo and a copyable link. The previous invite in an existing .env is upgraded automatically; other custom invite URLs remain unchanged.
- `/commands` now responds even for the operator: its permission sections stay within Discord's limits.
- `/counts export`: private, full PDF of the **saved** count correction history, with actor IDs/names, UTC timestamps, target, before/after totals, reasons and undo-request notes. Matches the existing slate audit report, fitted pages and current bot avatar. Historical entries previously discarded cannot be recovered; existing retention is the latest 50 corrections.
- `/counts backupcheck`: private admin/owner/trusted-user rehearsal of the most recent local backup per file and newest bot-authored Discord backup in the last 100 channel messages. Checks downloads, JSON structure and count values in memory. No live files are restored, repaired, deleted or overwritten; no channels/messages are created. A valid backup can be older than live data. The command reports missing or invalid backups instead of falling back silently to older ones.

Restart the bot so its slash commands sync. Run `/healthcheck`, `/commands`, `/counts export` and `/counts backupcheck`. Tested with simulated Discord objects, not the live server.
