# Bot architecture
- Centralize role mentions and colour parsing in the shared helpers so every picker handles the server role and selected colour labels consistently.
- Derive statistics from a complete Discord member fetch and pace channel renames; never store counts or mutate member roles for statistics.
- Reserve log event numbers through the existing incident store to preserve historical numbering across upgrades.
- Save scheduled polls through the store and commit publication only after Discord returns a message; failed sends retain their image for retry.
- Build transcript participant counts from the same fetched messages used for the HTML to keep the summary consistent.
- Keep pagination payloads reusable by commands and button listeners so clamped pages and refreshed totals behave identically.
- Apply hoster role icons from packaged emoji PNGs, fingerprinting source and current icon to make startup idempotent; the associated panel is read-only.
- Route member-message threats (scams, cross-channel copies, strikes, the private warning) through `utils/threats.js`; guards call it after skipping `isMod`, so punishments and wording stay in one place.
- File harmful-attempt incidents in Threat Defence from `logIncident` only; staff actions stay in the security log.

- Protection runtime readers use the existing saved settings overrides; validate at the command boundary so .env cannot override an admin change after restart.
- Build member history from retained incidents, formal warnings and member journal metadata, with explicit successful outcomes and subject-only filtering; never duplicate deleted message content or count audit echoes twice.
- Loop over `home.guilds(client)` (utils/home.js), never every server the bot is in; index.js drops events from other servers. Why: the backup server must be left alone, and one saved layout must not be overwritten by another server.
- Record every protection-setting change through `utils/settingsAudit.js` with the actor and both values. Why: `/security audit` is the single history of who changed what.
- A new default that must reach hosts keeping their own .env goes in `applyUpdateDefaults` (utils/protect.js), once, with an audit entry. Why: .env survives updates, so a changed default never arrives by itself.
- Webhook pictures keep their real file type (`imageFileFor`), and pasted links pass `safeLink`. Why: a GIF saved as .png stops moving, and the host must not fetch private addresses.

- Settings follow rebuilt IDs only through `decide`/`settle` in `utils/recovery.js`; a rebuild outside the home server is kept in `spares`. Why: a rebuild in the backup server once pointed every setting away from the home server.
- Timeout appeals live in `utils/appeals.js`; the member side works in private messages only, and commands marked `dmOnly` are registered globally, never per server. Why: a timed-out member cannot use buttons or commands in the server.
- Slash commands are sent with `sync` in `utils/commandCheck.js`, never a bare `rest.put`. Why: Discord refuses the whole list for one faulty command, so a faulty one is left out and named.
- The appeal review channel is read with `channelId()` in `utils/appeals.js` and changed only through `setChannel` after `testChannel` passes. Why: the channel chosen in Discord wins over `.env`, and an untested channel loses appeals.
- Every ticket action uses `isHosterFor` in `utils/tickets.js`; `repairTicketAccess` replaces role overwrites on start while preserving member overwrites. Why: channel access and controls must enforce the same service boundary without losing invited customers.
