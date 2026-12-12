# Groovix Privacy Policy

This policy explains what the Groovix Discord bot ("Groovix", "the bot"), version 1.7.0 and later, stores
about you and why. Groovix is run by [@grvhy](https://github.com/grvhy).

## 1. What Groovix stores

| What | Why |
| --- | --- |
| Your Discord user ID, username and avatar | To show who did what in embeds, logs and leaderboards |
| Server, channel, role and message IDs | To know where its panels, tickets and logs are |
| Level data: XP, level, message and reaction counts, opt-out choice | Levels and leaderboards |
| Vouch, invite, giveaway entry and poll vote records | To run those features and keep their counts |
| Tickets: who opened and handled them, a transcript when one is closed, ticket totals, and who was stopped from using a ticket of another service | Support and dispute handling |
| Moderation records: warnings, confirmed message removals, timeouts, kicks, bans, timestamps, reasons and who acted | Private staff moderation history and audit reports |
| Timeout appeals: the explanation a timed-out member writes, the timeout's reason and end time, the staff decision and its reason | Lets staff review and answer the appeal; shown to the member and the staff team only |
| Server Defence strikes: the times a scam, an explicit picture or a link you posted was removed, kept for 30 days | To decide between a warning, a timeout and a ban |
| Temporary roles: which member, which role, when it ends and who set it | Ending a temp role on time |
| Server log entries: joins, leaves, role and nickname changes, edits, deletions, voice activity, commands used | Server security and review by staff |
| Settings audit log: which administrator changed a protection setting, when, the value before and after, and the reason given | Accountability for changes to server protection (last 1,000 changes) |
| A copy of recent messages (author, channel, time, text and file names) | So the deleted-message log can show what was removed |
| If you approve Groovix on your account: an access pass from Discord for `identify` and `guilds.join` | To add you back if the server is rebuilt |

Groovix does not read private messages between members, does not see your email address or password, and cannot
read your profile bio.

## 2. Where it is kept

- On the machine that hosts the bot, in its storage folder.
- Bot settings and counts are also backed up to a private, staff-only channel in the Discord server. Message
  copies and account approval passes are never included in that backup.
- Account approval passes are stored encrypted on the host only.
- Pictures posted in a channel with picture checks switched on are checked on the host and are not sent to any
  outside service.

## 3. Who can see it

Server staff, through the bot's logs and commands. Leaderboards and vouch counts are visible to server members.
Your data is never sold, and it is not shared with third parties other than Discord itself, which carries every
message the bot sends.

## 4. How long it is kept

- Message copies: 30 days by default, and the oldest are dropped first once a size limit is reached.
- Levels, vouches and other counts: for as long as the bot serves the server. If you leave, you are hidden from
  the leaderboards and your progress is kept in case you come back.
- Moderation records, tickets and log entries: retained within the bot's storage limits (5,000 incidents, 20,000 journal entries and 50 current warnings per member). Older records may be pruned; moderation history cannot recover events the bot did not observe.
- Timeout appeals: the newest 2,000 are kept; older ones are pruned.
- Account approval pass: until you revoke it or staff remove it.

## 5. Your choices

- **Stop earning XP:** `/levels opt out` (and `/levels opt in` to start again).
- **Take back account approval:** Discord **User Settings > Authorised Apps > Groovix > Deauthorise**.
- **See or delete your data:** ask the staff of the server, or open an issue at
  <https://github.com/grvhy/Groovix/issues>. Records needed for server security, such as bans, may be kept.

## 6. Children

Groovix is not meant for anyone under Discord's minimum age for their country.

## 7. Changes

This policy may be updated. The current version is always this file, and its history is public in this repository.

## 8. Contact

Open an issue at <https://github.com/grvhy/Groovix/issues>. See also the [Terms of Service](TERMS.md).
