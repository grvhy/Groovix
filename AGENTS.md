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
