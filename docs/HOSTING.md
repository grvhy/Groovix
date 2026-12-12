# Running this bot 24/7 on a bot hosting service

This folder is the Groovix bot by grvhy.

## What you need
- An account on any Discord bot hosting service that supports **Node.js 20 or newer**.
- Your bot's **token** (Discord Developer Portal > your application "Groovix" > Bot).
  If you no longer have it saved, "Reset Token" gives you a new one. Resetting it disconnects
  the bot from Lovable until you paste the new token into the Discord connection there.

## Steps
1. Create a Node.js server on the hosting site.
2. Upload this zip and unpack it so `index.js` and `package.json` sit in the main folder.
3. Rename `.env.example` to `.env` and replace `paste_your_bot_token_here` and `paste_your_client_secret_here` with your own.
   (If the host has an "Environment Variables" page, you can enter the same names and values there instead.)
4. Set the start file / start command to `index.js` (or `npm start`). Most hosts install packages
   automatically; if not, run `npm install` once in the host's console.
5. Start the server. The console should show "Logged in as Groovix".
6. In Discord, run `/ticket panel` in # 🎟️ | Create-A-Ticket, then press one of the service buttons to test it.

## Notes
- In the Developer Portal > Bot, keep these three switches on: Presence Intent, Server Members Intent,
  Message Content Intent. The bot will not start without them.
- Tickets are created as private channels in the Support/Tickets category. Closed tickets are noted
  in the Ticket-Log channel.

## Status line
The bot's profile shows a rotating line. See "Status and bio (v1.5.7)" below.

## Tickets and vouches (added)
- See "Ticket system (v1.0.7)" below for the ticket commands.
- Set `VOUCH_CHANNEL_ID` in `.env`. In that channel only, a message that @mentions a hoster, or `/vouch hoster:`,
  makes the bot reply with an embed showing the hoster's new vouch count. Mentions in other channels are ignored.
- A "How to vouch" sticky note is kept as the last message in the vouches channel.
- `/vouchlb` shows hosters ranked by their total vouches (top 10 by default, `/vouchlb show:25` for more).
- Counts are saved in `storage/vouches.json` (since v1.4.0) and survive restarts and updates.

## Instant slash commands (new)
- Commands are added straight to every server the bot is in each time it starts, so new ones show up
  right after a restart on Wispbyte. Old global copies are cleared so nothing shows up twice.
- If commands still don't show: make sure `CLIENT_ID` is your bot's Application ID, and that the bot was invited
  with the `applications.commands` scope. Press Ctrl+R in Discord to refresh.

## /ticket and /vouch fixes
- Both give a clear message when something is wrong (missing permissions, wrong channel, etc).
- If `VOUCH_CHANNEL_ID` is empty, the bot uses any channel with "vouch" in its name.
- The "How to vouch" note is posted as soon as the bot starts.

## /detect (Ban Members permission)
- `/detect scan` lists bot accounts, brand-new accounts, accounts with no profile picture and anyone caught posting
  dodgy links. Pick accounts, then press Kick, Ban, Ban + wipe messages or Wipe messages only.
- Wiping deletes their messages (and the pictures, videos and files in them) in every channel the bot can manage.
- `/detect user` deals with one account straight away.
- An alert is sent to `DETECT_LOG_CHANNEL_ID` (or the ticket log channel) when a bot or suspicious account joins.

## Dodgy link catcher (automatic)
- Deletes invites to other servers, fake or expired invites, fake Discord/Steam links, IP grabber links and
  "free Nitro" scams, including when a message is edited to add one.
- The poster gets a 60-minute timeout and the block is logged. Invites to your own server and messages from
  staff (Manage Messages) are left alone.
- The bot needs: Manage Messages, Moderate Members, Kick Members, Ban Members, and its role above members' roles.

## v1.2.0: verification, welcome/goodbye, anti-raid, anti-nuke

**One-time setup after updating**
1. Server Settings > Roles: drag the **Groovix Bot** role to the very top of the list. Anti-nuke can only stop
   people whose highest role is below the bot's role.
2. Give the bot **View Audit Log**, **Manage Roles**, **Manage Channels**, **Kick Members**, **Ban Members**,
   **Moderate Members** and **Manage Messages** (or Administrator).
3. Run `/verify lock` once. It sets the channel permissions so the Unverified role only sees the verify channel
   and the Member role cannot see the Verification category. Run it again after adding new channels.
4. Add the new lines from `.env.example` to your `.env` (all IDs are already filled in). Put your co-owner's and
   trusted admins' user IDs in `ANTINUKE_TRUSTED_IDS`.

**Verification**
- Everyone who joins gets the Unverified role. The bot keeps one verification message in the verify channel
  (posted automatically on start, or with `/verify panel`).
- Pressing **Verify** asks one quick question (press the right emoji), then swaps Unverified for Member.
- `/verify user @someone` verifies a person by hand.

**Welcome and goodbye**
- A different message for each person, taken in order from `data/welcome-messages.json` and
  `data/exit-messages.json`. When the list ends it starts again from the top. `{username}` is the person's username, and it is the only thing a message shows: no counts.
  Edit those files to change the wording. The place in the list is saved in `storage/greetings.json`.

**Anti-raid**
- 18 joins in 10 seconds switches raid mode on for 10 minutes: the accounts in that wave and anyone who joins
  while it is on are kicked (or banned with `ANTIRAID_ACTION=ban`), verification is paused, and no welcome or
  goodbye messages are posted for them. `/antiraid on`, `/antiraid off` and `/antiraid status` control it by hand.
- Spam: 6 messages in 5 seconds, the same message 4 times, or 6+ pings in one message deletes the messages and
  times the sender out for 10 minutes (60 during a raid). Four different spammers within a minute starts raid mode.
- Staff with Manage Messages are never touched by the spam check.

**Anti-nuke**
- Watches the audit log. 3 destructive actions in 10 seconds by the same person or bot (deleting or creating
  channels or roles, banning, kicking, creating webhooks, deleting emojis) stops them: people lose all their
  roles and are timed out for 28 days (or banned with `ANTINUKE_ACTION=ban`), bots are banned.
- Deleted channels and roles are created again (as new copies: old messages cannot be brought back).
- A member prune, or dangerous permissions switched on for @everyone, triggers it straight away.
- A bot added by anyone who is not trusted is removed at once.
- Never touched: the server owner, this bot, `OPERATOR` and the IDs in `ANTINUKE_TRUSTED_IDS`.
- All alerts go to `DETECT_LOG_CHANNEL_ID`.
- Every number above can be changed in `.env`.

## Latest changes
- `/vouchscan` (staff): reads the whole vouches channel, counts @mentions per hoster (ignores bots and self-vouches) and shows a ranked board. Add `apply:true` to save the totals as the bot's counts; `hosters_only:false` counts everyone mentioned. The bot needs Read Message History in the vouches channel.
- `/setvouchcount hoster count` (staff): sets a hoster's current vouch count; the next vouch counts up from it. Saved in `storage/vouches.json`.
- `/ping` is registered globally so Discord shows the green {/} badge on the bot's profile (can take up to an hour to appear the first time). All other commands sync to your server instantly on restart.
- "Old Gen Services" in the status is shown in bold letters automatically.

## Ticket system (v1.0.7)
Setup: give the bot **Manage Channels**, **Manage Roles**, **Read Message History** and **Attach Files**, and put its role
above the staff and hoster roles. All channel and role IDs are already filled in `.env.example`.

Commands (staff and hosters):
- `/ticket panel` — posts the "OGS Support" panel with Old Gen Services, Next Gen Services and General Support buttons.
- `/ticket add @user` / `/ticket remove @user` — add or remove a member from the current ticket.
- `/ticket rename new-name` — rename the current ticket channel.

How it works:
- One open ticket per member; members with the Ticket Blacklist role cannot open tickets.
- Channels are named like `oldgen-groovhy-0001`, `nextgen-groovhy-0001` and `support-groovhy-0001` in the Services category (since v1.5.6; open tickets with the old long names are renamed on start). The number is saved in `storage/tickets.json` (since v1.4.0) and survives restarts and updates.
- The Order Card in each ticket has Claim / Unclaim, Set Username / Details, Close and Pending / In Progress / Completed buttons.
- Only staff and hosters can close. Close → confirm → pick a reason (Order Completed, No Response, Cancelled).
- Closed tickets become `closed-0001`; the creator can read but not type. Buttons: Transcript, Open, Delete (5-second countdown).
- Transcripts (HTML) go only to # 📕 | Ticket-Transcript, never to DMs.
- "Order Completed" with a claimed hoster asks the customer to vouch in # ✅ | Vouches.
- 24 hours quiet: reminder ping. 48 hours quiet: transcript saved and ticket closed automatically.
- Every action is logged in the Ticket-Log channel.

## v1.3.0: incident log, /antiraid set, /inrole actions

1. Upload the new files, but keep your own `.env`. (From v1.4.0 the counts live in the `storage` folder; see the v1.4.0 section.)
2. Copy the new lines from `.env.example` into `.env`: `SECURITY_LOG_CHANNEL_ID`, `INROLE_BULK_LIMIT`, `VERIFY_BUTTON_EMOJI`.
3. The bot needs **Manage Channels** and access to the Server Logs category. On start it creates a private
   `#security-log` channel there (only admins and the bot can see it). To let other staff roles read it, add them in the channel's permissions.
4. Saved incidents and changes made with `/antiraid set` are kept when you update (from v1.4.0 they live in the `storage` folder).
5. The Verify button uses the emoji in `VERIFY_BUTTON_EMOJI`. The bot must be in the server that owns that emoji; if Discord refuses it, the bot uses ✅ instead.

## v1.4.0: spam trap, reasons, incident review + PDF, counts that never reset

**Updating from v1.3.0**
1. Stop the bot. Upload the new files over the old ones. Keep your `.env`.
   You no longer need to protect `data/tickets.json` and `data/vouches.json` by hand: the update zip does not contain
   them any more, and on the first start the bot copies your existing counts into the new `storage` folder.
2. Copy the new lines at the bottom of `.env.example` into `.env` (`HONEYPOT_CHANNEL_ID` and the lines after it).
3. Run `npm install` once in the host's console (one new package, `pdfkit`, builds the PDF report). Most hosts do this by themselves.
4. Start the bot. Give it **Ban Members**, **Manage Messages** and **Attach Files** in the spam trap channel.

**Vouch and ticket counts never reset**
- Everything the bot must remember is now in the `storage` folder: vouch counts for every hoster, staff member and
  vouch role, ticket numbers, the Trapped count, incidents and settings. Update zips never contain that folder, so
  uploading a new version can't overwrite it. Don't delete it.
- Files are saved safely (a crash or power cut can't leave half a file), the last good copy is kept as `.bak`, and one
  copy per day for the last 7 days is kept in `storage/backups`. A damaged file is never replaced with zeros.
- A second copy is posted in a private `#groovix-backup` channel in the Server Logs category (created automatically,
  refreshed every 2 minutes when something changed). If the `storage` folder is ever missing, for example after
  moving to a new host, the bot puts the counts back from that message before it logs in. `DISCORD_BACKUP=off` switches this off.
- If your counts were already reset before this update, set them once more with `/setvouchcount` or `/vouchscan apply:true`.
  From then on they stay.

**Groovix Shield spam trap**
- Channel `100000000000106000` (`HONEYPOT_CHANNEL_ID`). The bot keeps the "Spam Trap!" message there,
  with the footer "Groovix | Trapper" and a grey button that can't be pressed: `Trapped: 0`.
- Any person or bot who writes there is banned for good at once. Their message is removed, along with anything they
  posted elsewhere in the last hour. The button counts only the bans made by the trap, and the number is saved.
- Never banned: the server owner, `OPERATOR` and `ANTINUKE_TRUSTED_IDS` (their message is just removed). Everyone else
  is, staff included, so tell your team not to test it.
- The shield picture: upload `groovix-shield.png` (128×128, in the emoji pack) as a server emoji named `Groovix_Shield`,
  then run `/honeypot emoji` and pick it from the emoji picker. Until then the bot shows the same picture from its own
  files and 🛡️ on the button.
- `/honeypot panel` posts a fresh message, `/honeypot status` shows the count. Every trap is logged in `#security-log`.

**Reasons on moderation commands**
- `/timeout`, `/mute` (same as timeout), `/untimeout`, `/unmute`, `/kick`, `/ban`, `/hackban`, `/unban`, `/kickrole`,
  `/detect` and `/ticket blacklist` have a `reason` option. The Timeout / Kick / Ban buttons under `/inrole` ask for one in a pop-up.
- The reason is written to Discord's own audit log and posted in `#security-log` with who did it and to whom.
  Left empty, it is saved as "No reason given".
- Staff can't use these on themselves, the bot, the server owner or anyone whose highest role is not below their own.

**Incident review panel and PDF**
- `/incidents review` opens a private panel with three filters: user (the person, or the staff member who did it),
  moderation action, and date (last 24 hours, 7, 30 or 90 days). Exact dates: `/incidents review from:2026-12-01 to:2026-12-31`.
- **Export PDF** on the panel, or `/incidents export`, sends the full audit report: every incident, no filters.
  The page is a custom size, 1000 points wide and exactly as tall as the report, so there is no empty paper.
  (Very long logs continue on a second page of the same kind, because PDF readers can't open a page taller than 200 inches.)
- The header uses the bot's avatar and the name in `REPORT_SERVER_NAME`.

**Avatar changes**
- Every embed footer and the PDF take the bot's avatar at the moment they are made. When you change the avatar, the bot
  redraws the messages it keeps (verification, spam trap, ticket panel, "How To Vouch" note) by itself, usually within
  seconds, and always after a restart.

**Verify button emoji**
- Upload any emoji from the emoji pack to your server, then run `/verify emoji` and pick it. The button updates straight
  away and the choice is saved. The bot must be in the server that owns the emoji.

**Welcome and exit messages**
- The member count line is gone from both. The exit footer now reads "Groovix | Exit".

## v1.5.0: health check, automatic counts, webhooks, boosts, invite, updates feed

**Updating:** upload the new files over the old ones and keep your `.env` and the `storage` folder. Add the new lines at the
bottom of `.env.example` to your `.env` only if you want to change them; the defaults are already your server's channels.

**Health check**
- `/healthcheck` (Manage Server) tests permissions, role order, the verification channels, every channel the bot posts in and the
  storage folder. ✅ is ready, ⚠️ is worth a look, ❌ stops a feature working. Only you see the reply.
- It also runs on every start. Problems are posted once in `#security-log`; a healthy server stays quiet.
- Before going live you can run it from the host console without starting the bot: `npm run check`.

**Counts that look after themselves**
- On every start the bot reads the vouches channel. Vouches posted while it was off are counted and answered. If the saved counts
  are gone, they are rebuilt from its own "now has N vouches" replies plus any vouch it never answered.
- Ticket numbers always continue from the highest number found in the saved file, the ticket channels and the transcript files.
- `/setvouchcount` and `/vouchscan` are still there, but you should not need them.

**Webhooks** (the bot needs Manage Webhooks)
- `/webhook create channel:` then optional `name`, `color` (name or hex), `avatar`, `image`, `ping`. A form opens for the
  headline, the message and an optional link button. Type `:emoji_name:` in the form for a custom emoji.
- `/webhook edit message:` pick the message from the list. `/webhook delete message:` removes it.
- Changing `name` or `avatar` on edit posts the message again, because Discord can't change those on a sent message.
- Emojis from other servers only show if @everyone has Use External Emojis in that channel (a Discord rule for webhooks).
- Footer: bot avatar + `Groovix | Webhooks`.

**Boosts:** a thank-you message in `BOOSTER_CHANNEL_ID` for every boost. Footer `Groovix | Boosters`.

**Invite:** one message kept in `INVITE_CHANNEL_ID` with `INVITE_URL`. Footer `Groovix | Invite`.

**Updates feed:** `data/changelog.json` lists every version. On start, versions not yet posted are sent to `UPDATES_CHANNEL_ID`
through a webhook (the first start posts the whole history, about 15 seconds). A deleted post is not sent again.
Footer `Groovix | Updates`. Switch off with `UPDATES_FEED=off`.

**Spam trap:** the headline is now `### Spam Trap! <a:exclaim:100000000000149000>`. The message updates itself on start.

## v1.5.1: webhook preview and count check

**Updating:** delete the old bot files if you like, but keep `.env` and the `storage` folder. Then upload and unpack the new zip.
`storage` holds the vouch counts, ticket numbers, open tickets, the Trapped count, the logs and your settings.

**Webhook preview**
- After the form of `/webhook create` or `/webhook edit`, only you see a preview: the name and avatar it posts as, the channel,
  the colour, and the message exactly as it will look with its footer.
- **Publish** posts it. **Edit text** opens the form again with what you typed. **Cancel** drops it. Nothing is posted before Publish.
- The preview warns when a `:emoji_name:` was not found, and when an edit will post the message again (new name or avatar).
- A preview lasts 15 minutes.

**Count check** (server owner, `OPERATOR`, `ANTINUKE_TRUSTED_IDS` and anyone with Administrator)
- `/counts check` reads the vouches channel, the ticket channels and the transcripts, and lists every saved number that does
  not match. Checking changes nothing.
- ⬆️ saved is too low: **Correct all too low** raises these to the server's number.
- ⬇️ saved is higher than the server shows (usually because old messages were deleted): only lowered when you pick it from the list.
- ✋ a count set with `/setvouchcount` or `/vouchscan apply:true` is shown as set by hand and is not treated as a mistake.
- Every correction is posted in `#security-log` with who did it and the numbers before and after, saved in
  `storage/counts.json`, and a fresh copy goes to `#groovix-backup` straight away.
- `/counts undo` puts the last correction back. A number that has moved on since (a new vouch or ticket) is left alone.
- `/counts history` shows the last corrections.

## v1.5.2: crash fix and the full test run

- **The crash is fixed.** The bot used to go offline with `ENOENT ... logs/ticket.log` when the `logs` folder was
  missing (for example after clearing the host before an update). It now makes the folder itself, and if the log
  file can't be written for any reason it carries on and logs to the console only. You never need to create `logs`.
- When updating you still keep only `.env` and `storage`. Everything else can be deleted before unpacking the zip.
- The log file starts again after 5 MB (the previous one is kept as `ticket.log.old`), so it can't fill the disk.
- Counts are copied to `#groovix-backup` within 2 minutes of a change (was 10).
- If `storage` is lost **and** there is no backup, the bot now also carries the **Trapped** number on from the trap
  message and does not post the whole updates history a second time.
- `npm run simulate` runs the whole bot against a pretend Discord server on your host or PC: a first start on an
  empty disk, every slash command with and without its options, every button, menu and pop-up, joins, leaves,
  vouches, boosts, spam and the trap, then a restart, then a start with `storage` deleted. It never logs in,
  never uses your token and never touches your real `storage` folder. Add `-- --details` to see every step.

## v1.5.3: server rules message

- Keep `.env` and `storage` when updating. Add `RULES_CHANNEL_ID=100000000000051000` from `.env.example` to your
  existing `.env`; if you leave it out, the bot still uses that channel by default.
- On start, Groovix keeps one clean rules message in the rules channel. It contains two matching embeds so all
  twelve rules and the reminder fit Discord's limits. Ticket and vouch channel names are clickable.
- The footer uses the current bot avatar and `Groovix | Rules`. Avatar changes redraw the existing message.
- `/rules panel` (Manage Server) replaces the panel with a fresh copy. `/healthcheck` also checks that channel.
- The supplied private environment file was used only to compare setting names. Its token and other private values
  were not copied into `.env.example` or the package.

## Server logs (v1.5.4)

The bot creates these private channels in the Server Logs category by itself and keeps related logs together,
so the category stays short. The footer of every entry names the exact log, for example `Groovix | Thread Logs`.

| Channel | What is written there |
| --- | --- |
| `#member-logs` | New Member Logs, User Logs: joins (account age, invite used), leaves, kicks, bans, nicknames, usernames, avatars, timeouts |
| `#role-logs` | Role Logs: roles created, changed, deleted, given and taken |
| `#message-logs` | Message Logs and Poll Logs: edits, deletes, bulk deletes (with a text copy), polls started and closed |
| `#channel-logs` | Channel Logs and Thread Logs |
| `#voice-logs` | Voice Channel Logs, Stage Logs, Soundboard Logs |
| `#server-logs` | Invite, Webhook, Auto-Mod Update, Application, Event, Emoji & Sticker and Server Settings Logs |
| `#command-logs` | Admin Command Logs: every slash command, who ran it, where and with what |
| `#security-log` | Anti-Nuke, Anti-Raid, Anti-Bot, Anti-Spam, spam trap and moderation actions |

- Only admins and the bot can see them. To let other staff read a channel, add their role in its permissions.
- The bot needs **View Audit Log** to say who made a change, and **Manage Server** to show which invite a new member used.
- During a burst (raid, mass delete) each channel takes 25 entries per 10 seconds; the rest are counted in one line.
- `SERVER_LOGS=off` in `.env` switches these logs off. `#security-log` always stays on.
- `/healthcheck` lists any log channel that is missing or that the bot can't write to.

## Polls (v1.5.4)

- `/poll create question option1 option2 …` posts a poll with a button for each answer (up to 10) and live result bars.
  Optional: `duration` (10 minutes to 2 weeks, or no limit; default 1 day), `multiple` (pick several), `anonymous`,
  `hide-results` (shown only when it closes), `voters` (only this role can vote), `ping` (role to notify), `channel`,
  `image` and `colour`.
- Under the poll: **My vote**, **Who voted** (not on anonymous polls), **Remove my vote** and **End poll** (staff or the person who started it).
- `/poll end`, `/poll results` and `/poll list` manage polls by their number, shown at the bottom of each poll.
- Votes are saved in `storage/polls.json`, so a poll carries on after a restart and still closes on time.
- Staff only (Manage Messages). Polls started and closed are written to `#message-logs`.

## Giveaways (v1.5.6)

- `/giveaway start prize duration` posts a giveaway with one **Enter** button. Optional: `winners` (default 1), `role`
  (only that role can enter) and `channel`. Write the duration like `30m`, `2h`, `1d` or `1d 12h`.
- Pressing **Enter** puts a member in and tells them privately; pressing it again withdraws them.
- While it runs the message is blurple. When it ends it turns dark slate, the button is switched off and the winners
  are pinged under it. Winners must still be in the server and still hold the required role.
- `/giveaway edit` changes the prize, the time (`add-time 30m`, or `-30m` to shorten), the number of winners or the role.
  `/giveaway end` ends it now, `/giveaway reroll` draws new winners, `/giveaway cancel` stops it without a winner and
  `/giveaway list` shows what is running. The `id` box lists the giveaways while you type.
- The footer shows the avatar and display name of whoever started the giveaway, then `| Giveaways` and the date.
  Discord does not draw custom emojis in a footer, so the green tick sits on the last line of the message, just above it.
- Only the Owner, Co-Owner, Admins, Moderators and the Giveaways role can use it (`GIVEAWAY_ROLE_IDS` in `.env`).
  Discord still lists the command for everyone; the bot refuses anyone else. To hide it as well, open
  Server Settings ➔ Integrations ➔ Groovix ➔ `/giveaway` and allow only those roles.
- Every start, edit, end, reroll and cancel is logged with its Giveaway ID in the channel set by `GIVEAWAY_LOG_CHANNEL_ID`.
- Giveaways are saved in `storage/giveaways.json`, so they carry on after a restart and still end on time.

## Tickets: claims and transfers (v1.5.6)

- A hoster can unclaim a ticket they claimed themselves. Only the Owner, Co-Owner, Admins and Moderators
  (`TICKET_SENIOR_ROLE_IDS`) can unclaim a ticket somebody else claimed.
- `/ticket transfer user reason` hands a claimed ticket to another hoster of that service. (The separate `/transfer`
  shortcut was removed in v1.5.7; it disappears from Discord on the first start.)
- Ticket logs are posted in the channel set by `TICKET_LOG_CHANNEL_ID`.
  Your existing `.env` does not need editing: the old ticket log channel in it is read as the new Ticket-Logs channel,
  and every new v1.5.6 setting has the right value built in.

## Say, polls and status (v1.5.6)

- `/say` turns `:emoji_name:` into the real emoji. The emoji has to be in this server, or in another server the bot
  has joined, and the bot needs **Use External Emojis** for emojis from other servers.
- `/poll create colour` offers a list of colours and still takes any hex code such as `#5865F2`.
- The status line and the bio: see "Status and bio (v1.5.7)" below.

## Backup webhook (v1.5.4)

Backups in the backup channel (`BACKUP_CHANNEL_ID`) are posted through a webhook named **Groovix Backup**.
The bot needs **Manage Webhooks** in that channel; without it the backup is still posted, under the bot's own name.
Backups posted by older versions are still recognised when counts have to be put back.

## Editing the rules from Discord (v1.5.4)

- `/rules edit number` opens a form with that rule's title and text. `/rules add` adds a rule (optionally at a
  `position`), `/rules remove number` deletes one, `/rules text` changes the introduction and the reminder.
- The rules message in the rules channel is redrawn straight away, and every change is written to `#security-log`.
- The wording is saved in `storage/rules.json` and included in the backup, so it survives updates and restarts.
- Discord allows 6000 characters in the rules message. A change that would not fit is refused, with the number of characters to cut.
- `/rules reset confirm:True` puts the original wording back. Admins only (Manage Server).

## Anti-nuke controls and undo (v1.5.5)

- `/antinuke status` shows the limit (default: 3 destructive actions in 10 seconds), what happens to the person
  (quarantine or ban), what is counted, and who is trusted.
- `/antinuke set action_limit action_seconds action` changes the limits from Discord. `/antinuke reset` goes back to the
  `.env` values. Only the server owner and trusted people can do this, so a rogue admin can't turn the protection down first.
- `/antinuke trust user` and `/antinuke untrust user` change who anti-nuke never touches (server owner only).
  People listed in `ANTINUKE_TRUSTED_IDS` in `.env` stay trusted as well.
- `/antiraid set` and `/antiraid status` do the same for join floods and new accounts.
- Every anti-raid, anti-spam, anti-nuke and spam trap action is posted in `#security-log` with an incident number.
- `/incidents undo id reason` reverses a protective action: a ban becomes an unban, a timeout is removed, and a
  quarantine gives back the roles that were taken. A kick can't be undone. Administrators only; anti-nuke actions
  only by the server owner or a trusted person. Each incident can be undone once, and the undo is logged with its reason.
- Settings and the trusted list are saved in `storage/settings.json`, so they survive restarts and updates.
- Welcome and exit messages: 50 of each, used in order and then from the top again (`data/welcome-messages.json`, `data/exit-messages.json`).

## Status and bio (v1.5.7)

**Status** (the line under the bot's name, changes every 15 seconds). The wording is in `data/status-messages.json`:

| List | How it shows |
|---|---|
| `witty` | A plain line (60 of them). |
| `watching` | With "👀 Watching" in front, inside the bubble. |
| `stats` | A plain line with a live number. A line is skipped while its number is 0. |
| `live` | With the purple LIVE dot when `STATUS_STREAM_URL` is a Twitch or YouTube link; otherwise with "👀 Watching" in front, inside the bubble. |
| `alerts` | Take over when something is happening (below). |

Filled in live: `{server}` `{members}` `{trapped}` `{ticketcount}` (open tickets) `{vouchcount}` `{activegiveaways}` `{boostcount}`.
A line may be up to 128 characters.

Alerts:
- **Raid:** the moment raid mode switches on, or anti-nuke stops someone, the status holds on the raid line. It goes
  back when raid mode ends (10 minutes after an anti-nuke stop).
- **Giveaway ending:** while a giveaway has under an hour left, every second line is the giveaway line.
- **Ticket rush:** while `STATUS_TICKET_RUSH` (10) or more tickets are open, every second line is the rush line.

**Bio** ("About Me"). From v1.5.8 the bio is yours: type it in the Developer Portal and the bot never changes it.
Only `BIO_AUTO=on` makes the bot write it itself (title, a moving line, live numbers, every `BIO_SYNC_MINUTES`).
The old `BIO_SYNC` setting is ignored.

## Giveaways (v1.5.7)

- `/giveaway preview` takes the same details as `/giveaway start` and shows the message and its Enter button to you
  only. **Publish** posts it (the time starts counting then); **Discard** throws it away. A preview waits 15 minutes.
- The giveaway message now reads: Ends, Hosted by, Entries, green tick + Role Required (when a role is set), Winners.
  "Verified giveaway" is gone.

## Profile kit (v1.5.7)

`profile-kit/` holds a 680 x 240 banner and an avatar ring. Upload the banner in the Developer Portal ➔ your bot ➔
Bot ➔ Banner. See `profile-kit/README.txt`.

## Footer time

Every message with a footer and a time shows them as `Groovix | Welcome | 04/12/2026 14:57`. The time is
written in UK time. To use another time zone, add `FOOTER_TIMEZONE=America/New_York` (or any zone name) to `.env`.

## v1.5.8: message memory, emojis from other servers, steady status

**Deleted messages.** Discord tells a bot that a message was deleted, never what it said. Groovix now keeps its
own copy of what members write in `storage/messages.json` (who, where, when, the text and file names), so the
message log shows a deleted or edited message in full even after a restart or an update. On start it also reads
the newest messages of every channel it can see, so messages sent while it was off, or before it joined, are known.
A message that was deleted before Groovix ever saw it cannot be recovered by anyone.

- The copy stays on the host. It is not posted to the backup channel.
- Bot and webhook messages and the Server Logs channels are not kept.
- Settings: `MESSAGE_MEMORY` (on/off), `MESSAGE_MEMORY_DAYS` (30), `MESSAGE_MEMORY_MAX` (15000), `MESSAGE_MEMORY_BACKFILL` (300 per channel on start).
- Groovix needs **Read Message History** in a channel to read it back; `/healthcheck` lists channels where it can't.
- Keep the `storage` folder when you update, as always. If it is lost, the copy is rebuilt from the channels on the next start.

**`/say` emojis from other servers.** A bot can't draw an emoji from a server it is not in. When you pick one from
the emoji list, Groovix downloads its picture and copies it into its own emoji collection (Developer Portal >
your application > Emojis; up to 2,000, no server slot used), then posts that copy. Each emoji is copied once;
the list is in `storage/emojis.json`. A name typed as `:name:` only works for emojis in this server, in a server
Groovix is in, or already in its collection, because a typed name carries no picture to copy.

**Status.** Every line is now a Custom Status, so it always sits in the bubble over the avatar. Discord's own
"Watching" activity removed that bubble while it was up, which looked like the status cutting out. The watching
lines are still there, written as "👀 Watching ...". The purple LIVE mode (`STATUS_STREAM_URL`) is the one thing
that still replaces the bubble, and only while its line is up.

## v1.5.9: levels, roadmap and self roles

**Levels (replaces Arcane).** Every message a member sends earns 15 to 25 XP, once a minute: text, photos, emojis, stickers
and GIFs all count. Level `L` needs `50 x L x L` XP in total, so Level 5 is 1,250 XP and Level 100 is 500,000 XP.
Server boosters earn x1.5 on weekdays and x2.5 at weekends. Levels are saved in `storage/levels.json` and in the backup,
so a restart or an update never resets them.

- Every 5 levels gives the next name colour, from Slate (5) to Prismatic (100). Levels 5 to 75 use the roles and emojis the
  server already has. On start the bot creates the roles for 80, 85, 90, 95 and 100, and on any other server every role
  that is missing. Aurora and Nebula are gradient colours and Prismatic is holographic where the server has enhanced role
  colours (Level 3 boosts); otherwise they are single bright colours.
- **The bot's role must sit above the level roles** in Server Settings > Roles, or it can't hand them out. `/healthcheck`
  says so if it is not.
- The bot uploads the badge emojis for 80 to 100 to the server by itself (`SolarFlare`, `CrimsonLaser`, `Aurora`, `Nebula`,
  `Prismatic`) and puts each badge on its level role as the role icon. If it may not upload emojis it keeps copies in its
  own emoji collection instead. The pictures are also in `emoji-pack/levels/`. Roles that already have an icon are left
  alone; `/leveladmin setup refresh-icons:True` sets all of them again.
- Starting the level system never adds anyone to a level role or removes anyone from one. A member's colour only changes
  when they reach the next colour, or when an admin runs `/leveladmin sync`.
- Level-up messages go to Groovix-Levels, the roadmap (banner, every colour, XP needed, Opt-Out button) is kept in
  Groovix-Roadmap and the leaderboard in Groovix-Leaderboard. Arcane's own channels are left alone.

Commands (v1.5.9; see v1.6.0 below for who may use what): `/rank`, `/levelslb` and `/xp optout|optin` for everyone; `/leveladmin status|setup|import|set|addxp|reset|sync|panels`
for admins.

**Moving over from Arcane.** Run `/leveladmin import` and press Import. The bot reads the level role each member wears and
every old level-up message in the Arcane rankings channel, and puts each member on the highest level it finds. It only
ever raises a member, so it is safe to run more than once. Then switch Arcane's levelling off so two bots don't announce
the same level.

**Self roles.** Four messages with buttons in the self roles channel: region, platform, pings and XP opt-out. They are
posted by themselves the first time the bot starts. `/selfroles post` refreshes them, `create-missing:True` makes roles the
server does not have, and `/selfroles set` points a button at another role or emoji. A button never hands out a role that
carries staff permissions. Once you are happy with them, delete Sapphire's old messages.

**Message log.** Deleting one of Discord's own notices (for example "pinned a message to this channel") is now logged as
what it was.

## v1.6.0: reactions, notices, member commands, verification watch

**Who sees which command.** Discord shows a member only the commands they hold the permission for, so:

- Members see and can use only `/vouch`, `/vouchlb`, `/levelslb`, `/levels opt in`, `/levels opt out` and `/commands`.
- Staff commands need Manage Messages (or the stricter permission the command already asked for, such as Ban Members).
- Admin commands (`/antinuke`, `/antiraid`, `/healthcheck`, `/leveladmin`, `/notice`, `/rules`, `/webhook` and the rest of
  the admin list in `/commands`) are shown to roles with Administrator only.
- `/cmdreload` answers the operator only. Discord always shows every command to Administrators, so it can't be hidden
  from them, but nobody else can run it.
- **One step for you:** a role that uses a command without a staff permission needs adding by hand, because Discord does
  not let a bot do it. Server Settings > Integrations > Groovix > `/ticket`: add your hoster roles. `/giveaway`: add the
  Giveaways role. If your Admin role does not have Administrator, add it to the admin commands the same way.
  `/healthcheck` lists every hoster or giveaway role that still can't see its command.
- `/xp` is gone (`/levels opt in` and `/levels opt out` replace it) and the admin level tools moved to `/leveladmin`.
- `/rank` is a staff command now; members press **My Level** under the roadmap or the leaderboard.

**Reactions.** Every reaction a member adds counts 1, and removing it takes 1 off. The leaderboard message shows Overall
XP and Reactions together. `/leveladmin import` also counts the reactions still on the newest messages of every channel
(`LEVEL_REACTION_SCAN_MESSAGES` per channel, 1000 by default), so the history is not lost. Arcane's own totals can't be
read by another bot: where a number is off, `/leveladmin reactions user count` sets it. The bot needs no new switch in
the Developer Portal for this.

**Level-up messages.** 100 lines in `data/levelup-messages.json`, used in turn. `{user}` is the member and `{level}` the
new level; the logo goes in front. Since v1.6.3 the message is an embed and has no siren.

**Notices.** The Xbox Enforcement Notice is posted in its thread (`XBOX_NOTICE_THREAD_ID`) and the vouch reminder in the
updates channel (`SERVER_UPDATES_CHANNEL_ID`). Each is posted once, without a ping (only `/notice post ping:True` pings `NOTICE_PING_ROLE_ID`), and
only edited after that. A notice you delete is not posted again by itself: `/notice post` does that. The wording is in
`data/notice-texts.json`. The bot needs Send Messages in Threads in the services channel.

**Verification watch.** If another bot gives the Member role or takes Unverified away, Groovix counts it, writes it to
#member-logs and `/healthcheck` names the bot. A member left with both Member and Unverified has Unverified removed so
they are not locked out. To let Groovix do the verifying, switch the other bot's verification off or take Manage Roles
away from it, and delete its message in the verify channel.

**Anti-nuke.** Besides deletes, bans, kicks and webhooks, handing a role dangerous permissions or giving a member a role
with Administrator now counts towards the limit.

**Server layout.** Roles, categories, channels, permissions and which member holds which role are saved in
`storage/snapshot.json` on start and once a day (`SERVER_SNAPSHOT=on`). The saved copy is kept, not replaced, when raid
mode is on, when three or more roles or channels have gone missing since the last save (closed tickets do not count), or
when the bot is looking at a different server. If you removed things yourself, `/recovery save` saves the server as it
is now. Messages and custom emojis are not part of it.

**Server recovery (`/recovery`, admins).**

- `/recovery status`: the saved layout, whether the approval page answers, how many members have approved, what is missing.
- `/recovery rebuild`: lists the roles and channels of the saved layout that are missing; with `confirm: True` it makes
  them again with their colours, permissions, categories and topics. Nothing that exists is changed or deleted. In the
  same server, members get back the ordinary roles that had to be made again. Roles with staff powers are made but never
  handed out: give those by hand. Afterwards the bot's settings follow the new channel and role IDs by themselves
  (`storage/recoverymap.json`); restart the bot once so every panel is posted in its new place.
  This happens only in the home server, or once the home server is gone: a rebuild in a spare server changes no setting.
- `/recovery addmembers` (owner): adds every member who approved Groovix to the server, with the Member role and their
  ordinary roles. Discord sends each of them "An application, Groovix, has added you to the server". Banned people are
  skipped. Joins made this way never set off anti-raid and get no welcome message.
- `/recovery post`: posts a message with an Approve Groovix button for members who verified before this version.
- `/recovery save` (owner): makes the server as it is now the saved layout.
- `/recovery backup link:` (owner): saves the invite of a second server you keep ready. Use an invite that never
  expires and has no limit of uses, and invite Groovix to that server too.
- `/recovery notify` (owner): shows the private message and how many members it would go to; with `confirm: True` it
  is sent, one member at a time (about 50 a minute). Nobody gets it twice in a day, members already in the backup
  server are skipped, and it stops by itself if Discord says it is going too fast. It is never sent automatically.
  It cannot reach members who closed their private messages or who no longer share any server with Groovix, which
  includes members an attacker has already kicked or banned: those come back through `/recovery addmembers`.

**If the server is destroyed and cannot be saved:** Discord does not let a bot create a server. Make a new empty
server, invite Groovix with Administrator, drag its role to the top, run `/recovery rebuild confirm: True`, restart
the bot, then `/recovery addmembers confirm: True`, and finally `/recovery save`.

**Setting up the approval step (once).**

1. Developer Portal > your application > OAuth2 > Redirects: add `http://your-bot.example.com:9301/callback` and save.
2. Same page: Client Secret > Reset Secret, copy it, and paste it after `CLIENT_SECRET=` in `.env` on the host. Do not
   send it to anyone or post it in Discord.
3. Restart the bot and run `/recovery status`. It must say the approval page is running and reachable.

From then on a new member presses Verify, passes the emoji check, presses Approve Groovix, approves on Discord's page
and is given the Member role when Discord sends them back. If the bot cannot reach its own page (host down, port
changed), members are verified at once as before, so nobody is locked out. `VERIFY_APPROVAL=optional` verifies at once
and only offers the approval. Only members who approved can be added back; they can take the approval away in Discord
under User Settings > Authorised Apps. The approvals are kept in `storage/recoverytokens.json`, locked with the client
secret, on the host only: they are never copied into the Discord backup, so keep the `storage` folder safe. Resetting
the client secret makes the saved approvals unusable. The address is plain `http`, so a browser may call the page
"not secure"; no password is ever typed on it.


## v1.6.1: live reactions board, quieter notice, ticket Manage button

Upload as usual, keeping `.env` and `storage`. Nothing new to set up.

- **Leaderboard:** the kept message is redrawn at most `LEVELS_BOARD_REFRESH_SECONDS` (30) seconds after XP or a
  reaction count changed. Its menu, `/levelslb` and My Level answer privately and close by themselves after
  `LEVELS_PRIVATE_CLOSE_SECONDS` (120). `/healthcheck` warns when a redraw failed.
- **Notices:** posted without a ping; the next start takes the old ping line off the Xbox notice and the vouch
  reminder. `/notice post ping:True` is the only way to ping `NOTICE_PING_ROLE_ID`.
- **Tickets:** every ticket has a **Manage** button (add, remove, transfer, rename, transcript) for hosters, who do
  not see `/ticket` in Discord's command list. Open tickets get the button on the next start.
- **Command list:** unchanged from v1.6.0. Server Settings > Integrations only exists on a computer or in a web
  browser, and is only needed for the Giveaways role and `/giveaway`.

## v1.6.2: clean messages, polls, statistics and level-ups

Keep `.env` and the complete `storage` directory when uploading. Do not copy a blank storage folder over yours.
No counts, incident records, ticket history, roles or saved approvals are included in this update.

- **Statistics** replace the separate statistics bot in the five existing channels in Server Statistics. Members
  counts humans, including unverified people, not bots. Hoster and Unverified counts exclude bots. Groovix needs
  Server Members Intent and Manage Channels. Names update within six minutes; unchanged names are not edited.
  Disable the old statistics bot's renaming so the two bots do not fight over channel names.
- **Levels** uses all 100 distinct lines already included in v1.6.1, saving its place through restarts. New
  announcements go to `100000000000169000`; Rankings `100000000000107000` is import history, not a destination.
  A legacy `.env` pointing announcements at that history channel is corrected without moving any role members.
  If introducing Groovix levels, run `/leveladmin import` and confirm its preview to carry Arcane progress across;
  the import only raises progress and does not change members' level roles. New messages are posted on an actual
  level-up; old Arcane messages are not copied or reposted. Check `/healthcheck` if announcements cannot be sent.
- **Polls** offer up to seven answers, with a separate optional emoji input for each. Questions and answers are
  bold; closed polls show the closed time and vote count, without the open-poll hints. Leave duration empty for an
  unlimited poll and use `/poll end` to close it. Schedule accepts the suggested times or `DD/MM/YYYY HH:MM` in the
  footer timezone (Europe/London by default). Schedules and votes survive restarts; temporary posting failures
  retain the pending poll and image for retry. `/healthcheck` reports failed scheduled posts.
- **Giveaways** adds `host` to start/preview. Staff can host for another member without giving that member the
  Giveaways role. The preview owner alone can publish it; a departed host is refused instead of silently changed.
  Polls, giveaways and webhooks share the colour suggestions and accept custom hex values including black.
- **Transcripts** show the ticket creator's username and avatar, Ticket Owner, Ticket Name, Panel Name and each
  participant's message count/mention/username. The full fetched list is in the HTML; long summaries are limited
  in the accompanying Discord embed to stay inside Discord's limits. The existing 5,000-message fetch cap remains.
- **Vouch board** has Previous/Next page buttons instead of the old overflow line; ranks stay numeric.
- **Logs** show the responsible person's display name/avatar, Event number padded to at least three digits and
  time. Event numbers use the existing incident counter, so numbers keep increasing, never restart or get reused.
  Decorative log headline emojis and review footers are removed; original message/evidence text is retained.
- **Updates** are sent as fresh webhook copies with footer timestamps before old copies are removed. Manually
  deleted updates stay deleted. The Xbox notice has the supplied exclamation emoji and no update ping; the vouch
  reminder uses the exact new logo/text. Existing notice messages are refreshed without pinging.
- **Public address**: the Groovix page at `https://your-bot.example.com/` responded during these checks. Use
  `RECOVERY_URL=https://your-bot.example.com` while keeping `WEB_PORT=9301`. Old HTTP Wispbyte settings are mapped
  to this HTTPS address. In Discord Developer Portal → OAuth2 → Redirects, add exactly
  `https://your-bot.example.com/callback`; keep the client secret private on the host. Reachability on the host
  still needs `/healthcheck` after restart. Ordinary verification continues without OAuth when no secret is set.
- **Command visibility** still has Discord's limits: ordinary members see only vouch, vouchlb, levelslb, levels
  opt in/out and commands. Staff/admin/operator checks still apply. Hosters use the ticket Manage button. Discord
  Administrators can see all command names even when Groovix refuses operator-only actions. A role-only giveaway
  user without Manage Messages still needs a Discord command-permission override to see `/giveaway`; the bot cannot
  change that through its bot token. The health report no longer sends hosters to Integrations.

**Hoster icons:** startup applies Cipher to role `100000000000094000`, xbG to `100000000000095000`,
and the xbls emoji to XBLX role `100000000000096000`. A read-only Hoster Roles message is kept in
`100000000000090000`; it does not grant hoster access. Existing role members, permissions, names and colours
stay unchanged. Groovix needs Manage Roles and must sit above these roles; custom role icons require Discord
role-icon support. If unavailable, the emojis still appear in the message and `/healthcheck` explains why.
Messages owned by another bot are left alone.

These checks use simulated Discord, not live attacks. Keep Groovix above roles it must moderate, enable audit-log
access, and do not give untrusted bots Administrator; no bot can guarantee protection against the server owner,
roles above its own, Discord outages or actions it cannot observe.

## v1.6.3: counted logs, log search, cleaner tickets, link and picture rules

**Setting up.** `.env.example` has two lines to fill in, both at the top: `BOT_TOKEN` and `CLIENT_SECRET`. Keep your
existing `.env` and `storage` folder when you update; the new settings all have working defaults.

**Log counters.** Every kind of log entry counts on its own, in its own log: `Timeout Event #004` is the fourth
timeout, `/ban Event #012` the twelfth `/ban`. The footer still shows the avatar and name of whoever did it and the
time. The counts are saved (`storage/logcounters.json`) and are part of the backup, so a restart or an update never
restarts or skips a number. Security entries also carry an **Incident ID**: that is the number `/incidents view` and
`/incidents undo` ask for.

**Log search.** `/logs search` filters by event type, slash command, user and time range (`today`, `yesterday`, `7d`,
`24h`, `01/12/2026`, `01/12/2026 18:30`; UK dates and UK time), with Previous and Next buttons and a link to each
entry. `/logs counters` lists every count. Admins only. Entries logged before v1.6.3 are searchable where they were
security incidents; other older entries were never recorded and are not.

**Profile logs.** Avatar, username, display name, nickname, banner and custom status changes are logged as Profile
events. Discord does not show a member's bio (About Me) to bots, so bio changes cannot be logged.

**Tickets.** No emojis on ticket messages or buttons. `Set Username / Details`, `Manage Ticket`. Only the hoster who
claimed a ticket, or an Owner, Co-Owner, Admin, Moderator or Ticket Support, can unclaim it.

**Levels.** Level-ups are embeds in Groovix-Levels. Give the Member role View Channel and Read Message History there
and turn Send Messages off; `/healthcheck` tells you if members can't see it. The badges for levels 80 to 100 were
redrawn; the bot swaps the pictures once on the first start (emojis it made and the role icons). The leaderboard has a
Messages top 10: the bot reads the message history once in the background (`/leveladmin messages` shows progress,
`recount:True` starts again).

**Hoster Roles.** Cipher, xbG, XBLX and Clear Roles buttons under the Hoster Roles message. Hosters only.

**Ticket Support channel.** A member who writes there gets one of 50 replies pointing to their ticket
(`data/ticket-support-replies.json`), at most one a minute each. Staff and hosters are not answered.

**Links.** A link posted by a member is removed and a warning is shown for 15 seconds (50 lines,
`data/link-warnings.json`). Nobody is timed out. Left alone: staff, hosters, ticket channels, the GIF picker and
Discord's own links. `LINK_ALLOWED_DOMAINS`, `LINK_EXEMPT_CHANNEL_IDS` and `LINK_EXEMPT_ROLE_IDS` add exceptions;
`LINK_GUARD=dodgy` goes back to removing only dangerous links.

**Memes pictures.** An explicit picture in the Memes channel is removed, the member is timed out
(`MEME_GUARD_TIMEOUT_MINUTES`, 60) and warned in the channel and in private; staff can reverse it with
`/incidents undo`. The pictures are judged by a picture model that `npm install` adds as an optional package. It
needs about 500 MB of memory while it checks a picture and a few seconds per picture, runs in its own process and
closes when idle. On a host that can't run it the bot keeps working and reads only file names and captions;
`/healthcheck` says which of the two is in use. No model is perfect: it can miss a picture or flag a harmless one,
which is why the action can be undone. `MEME_GUARD=names` or `off` switches the model off.

**Spam Trap and backup messages.** New Spam Trap wording, redrawn on start. The backup message no longer has an emoji;
older backups are still read.

## v1.6.4: clear logs, stronger protection, new staff tools

Upload the new files, keep `.env` and `storage`, restart. Add the new lines from `.env.example` to your `.env` only
if you want to change them: every one has a working value built in.

**Logs.** Each entry starts with a sentence saying who did what: `@Mia deleted a message by @Sam in #general.` When
Discord does not say who did it (a member deleting their own message leaves no record), the entry says exactly that
instead of naming somebody. The footer number is now the log channel's own running count: `Ticket Events #012`,
`Message Events #340`, `Member Events`, `Security Events`, `Command Events`, `Giveaway Events`, `Voice Events` (and
`Role`, `Channel` and `Server Events`). The count carries on from the entries already posted. `/logs search` and
`/logs counters` still show the count of each kind of entry.

**Leaderboards.** A member who leaves is hidden from `/vouchlb` and every level board, so an active member takes the
place. Their vouches, XP, messages and reactions stay saved; when they join again they are back where they left off.
The bot also checks this against the member list on every start.

**Backup message.** Reads `**Groovix Backup**` and lists the headline of everything in it. Older backups are still
read.

**Spam Trap.** The picture on the message is unchanged. The Trapped button has its own emoji
(`HONEYPOT_TRAPPED_EMOJI`, animated emojis work). Change it in Discord with `/honeypot emoji` and
`place: Trapped button`. The emoji must be in a server the bot is in.

**Hoster Roles.** The Clear Roles button is gone: pressing a role button again takes that role off.

**Level badges.** The numbers on all twenty badges (5 to 100) are redrawn in Montserrat ExtraBold. On the first start the bot replaces
each badge emoji with the new picture, removes spare copies, sets the role icons and reposts the roadmap picture. It
needs **Manage Expressions** for the emojis. No role is deleted and nobody is added to or removed from a role.
`LEVEL_BADGE_REPLACE=off` leaves emojis a person uploaded alone. All twenty pictures are in `emoji-pack/levels`.

**Ticket Support.** A message about help, a ticket, a reply or closing gets an answer that fits (where the ticket is,
how to open one, how to close one). The third message in 15 seconds is removed with a warning; carrying on gets a
timeout (`TICKET_SUPPORT_SPAM_TIMEOUT_MINUTES`, 10) that staff can lift with `/incidents undo`. Staff and hosters are
never answered or timed out. The bot needs **Manage Messages** in that channel and **Timeout Members**.

**Protection.**
- Someone untrusted adds a bot: the bot is banned and that person is quarantined (`ANTINUKE_BOT_ADD_ACTION=log` only
  removes the bot). Add people who may invite bots with `/antinuke trust`.
- Renames and permission changes count against `ANTINUKE_EDIT_LIMIT` (6 in the window; a permission change on one
  channel counts as half). Names are put back.
- Two changes to the server's name, icon or banner inside the window (`ANTINUKE_IDENTITY_LIMIT`) are put back and
  the person is stopped.
- Mentions spread across several messages (`ANTISPAM_MENTION_BURST`) and repeated `@everyone` / `@here`
  (`ANTISPAM_EVERYONE_LIMIT`) get the usual spam timeout.
- A brand-new account with no profile picture counts twice towards the join limit (`ANTIRAID_SUSPECT_ACCOUNT_HOURS`).
Every one of these can be reversed with `/incidents undo` and changed in `.env`; the two anti-nuke limits also with
`/antinuke set`.

**New staff commands.** Staff means four roles: Owner, Co-Owner, Admin and Moderator (`MOD_ROLE_IDS`). Anyone else is
refused, whatever Discord permissions they hold.
- `/lockdown` stops members writing in a channel (`scope: Whole server` for every channel). `/unlock` puts the
  permissions back exactly as they were. The bot needs **Manage Roles** (Manage Permissions) in the channels it locks.
- `/purge amount` removes the newest messages; `user` and `bots_only` narrow it. Messages older than 14 days cannot
  be bulk-deleted by any bot.
- `/slowmode seconds` sets the wait between messages, `0` switches it off.
- `/warn user reason` saves a formal warning, logs it and tells the member privately. The third warning
  (`WARN_TIMEOUT_AT`) times them out for `WARN_TIMEOUT_MINUTES`. `/warns list|remove|clear` manage them.
- `/autorole bulk add|remove target role` gives a role to, or takes it from, a whole group (everyone, members,
  bots, everyone with or without a role). It shows how many members will change and waits for Confirm.
  `/autorole temp add|remove user role duration` changes one member's role for a set time (`30m`, `2h`, `1d`,
  `1w`) and puts it back by itself, also after a restart. `/autorole revoke user` ends a temp role early,
  `/autorole list` shows what is running and `/autorole stop` ends a bulk change. Roles that carry staff
  permissions are never handed out, and Member, Unverified and the level roles are never changed in bulk.
- `/security status` (Administrators) checks the anti-raid, anti-spam and anti-nuke settings, the log and backup
  channels and who holds which staff permission. It changes nothing.
- Perk roles: `PIC_PERMS_ROLE_ID` holders may send GIFs from Discord's picker and `CMD_ROLE_ID` holders may use the
  All Users commands. On start the bot gives the two roles the Discord permission they need (Embed Links, Use
  Application Commands); `PERK_ROLES_AUTO=off` stops that. Nobody is added to or removed from either role.

## v1.6.6: Threat Defence, scam guard and instant verification

**Updating:** upload the new files and keep `.env` and `storage`. Nothing has to be added to `.env`: every new
setting has the right value built in. The lines are in `.env.example` if you want to change one.

**Verification.** Passing the check gives the Member role at once. The Approve Groovix button is offered afterwards
and is never a condition, whatever `VERIFY_APPROVAL` says in an older `.env`. The bot now answers Discord before it
changes roles, so a slow moment can no longer end in "This interaction failed".

**Threat Defence (`THREAT_DEFENCE_CHANNEL_ID`, `100000000000176000`).** Every harmful attempt is logged there:
anti-nuke, anti-raid, anti-spam, scams, removed links, explicit pictures and the spam trap. Each entry has the bot's
avatar and `Groovix | Server Defence #012 | time`. An overview message sits in the channel (`/notice post` puts it
back if it is deleted). Staff actions (`/ban`, `/timeout`, `/warn` and the rest) stay in the security log. The bot
needs View Channel, Send Messages, Embed Links and Read Message History in the channel; without the channel the
entries go to the security log as before. `/healthcheck` and `/security status` both check it.

**Who is never checked.** Owner, Co-Owner, Admin and Moderator (`MOD_ROLE_IDS`) can post any link or picture: the bot
does nothing and logs nothing. Hosters may still post ordinary links, but a scam from a hoster's account is stopped.

**Scams (`SCAM_GUARD`).** Crypto offers, "MrBeast" and other fake giveaways, fake Nitro and gift links, casino codes
and money-for-nothing offers, when they come with a link, a ping, a "message me" or a picture. The message is removed
at once, the sender is timed out for a day (`SCAM_TIMEOUT_MINUTES`), a week the second time, and banned the third
time inside 30 days (`SCAM_BAN_AFTER`, 0 = never ban). Trap links (IP grabbers, fake Discord or Steam pages) count as
scams. `/incidents undo` reverses a timeout or ban that was a mistake.

**The same message in several channels (`CROSS_POST_GUARD`).** Three channels inside a minute, or two when it carries
a link, a ping or a picture: every copy is removed and the sender is timed out for an hour.

**Links.** Removed as before. The warning now goes to the sender alone, as a private message; when their private
messages are closed it is shown in the channel for 15 seconds. Discord has no "only you can see this" for ordinary
chat messages, only for buttons and slash commands. Three removed links inside ten minutes is a 10 minute timeout
(`LINK_TIMEOUT_AT`, 0 = never).

**Explicit pictures (`NSFW_CHANNEL_IDS`).** Checked in General, PS Chat, Trickshotting, Links, Socials, Memes and
Ticket Support. First a warning, then a 1 hour timeout, then a day, then a ban (`NSFW_BAN_AFTER`, 0 = never ban). A
picture the model is very sure about starts one step higher. Strikes are forgotten after 30 days (`STRIKE_DAYS`).

**Spam trap.** Unchanged: anything posted there is an instant permanent ban.

**Tickets.** Numbers have no zeros in front and carry on from Ticket Tool: on the first start its last numbers
(591 Old Gen, 79 Next Gen, 34 General Support) are added once to Groovix's own counts, and open tickets are renamed
to match (`oldgen-name-598`). `TICKET_TOOL_OLDGEN`, `TICKET_TOOL_NEXTGEN` and `TICKET_TOOL_SUPPORT` change the numbers
before that first start.

**Levels.** Level-up messages are off (`LEVEL_UP_MESSAGES=off`); name colours are still given. An older `.env` that
still has `LEVELS_CHANNEL_ID` needs no change. The kept leaderboard message no longer shows a page number, and on the
first start every reaction in the server's history is counted once in the background for the Reactions board
(`LEVELS_REACTION_HISTORY`).

**emoji.gg.** The role in `EMOJI_MANAGER_ROLE_IDS` (`100000000000097000`) can add, copy, rename, delete and back up
emojis and stickers without setting off anti-nuke. Anything else that role does is still watched.

**Updates feed.** Every line starts with its section in bold; the posts from v1.6.2 on are reposted that way.

## v1.6.6 revised: protection controls and member history

Administrators (including the owner/operator) use `/security limits` to see every current limit, `/security set setting value reason` to change one and `/security reset setting reason` to remove its override. Choices include link warning count/window, timeout durations, the scam strike for longer timeouts (`SCAM_REPEAT_AT`), ban strike and strike expiry, picture timeouts, cross-post limits and formal warnings. Minutes are labelled; Discord's maximum timeout is 40,320 minutes (28 days). A repeat scam timeout may not be shorter than the first. Zero disables a ban/timeout threshold only where labelled. Every change is logged, applies immediately and survives restarts in backed-up `settings.json`. Spam-trap permanent bans and staff link exemptions are unchanged.

`/modhistory user [event] [from] [to]` is for Owner, Co-Owner, Admin and Moderator. It shows warnings, removed messages, timeouts and bans (also kicks and reversals), newest first, with actor, timestamp, reason, duration and incident ID where recorded. Buttons are private, limited to the requester, recheck staff access and expire after ten minutes. Banned/former members do not need to be present. History uses the existing retained incidents, warnings and member log journal; it cannot recover unobserved or pruned records. Automatic removal records show only confirmed successful actions; deleted message content is not copied into backups. Older combined records are read from their original action fields.

## v1.6.7: settings audit log, webhook upgrades and a home server

**Settings audit log.** `/security audit [user] [area] [page]` (Administrators) lists every change to a protection
setting, newest first: who changed it, when, the value before and after, and the reason. It covers `/security set`
and `reset`, `/antiraid set` and `reset`, `/antinuke set` and `reset`, and changes the bot makes itself during an
update. The log is saved in `storage/settingsaudit.json` and is part of the backup.

**Anti-raid.** Raid mode switches on at **18 joins in 10 seconds** (it was 8). Because your own `.env` is kept
when you update, the bot raises an old `8` to `18` once on the first start and writes that in the audit log. Any
other value you chose is left alone. Change it any time with `/antiraid set join_limit`.

**Home server (`GUILD_ID`, `100000000000042000`).** Groovix works in Old Gen Services only. In any other server it is
in, such as the backup server, it does nothing: no command sync, no panels, no log channels, no reaction to anything
that happens there. Only `/recovery` is available there. If the home server is ever lost, every server counts as home,
so a rebuilt server works straight away.

**Backup server invite.** No longer a line in `.env`. Delete `BACKUP_INVITE_URL=...` from your `.env`; the link is
built in and can be replaced with `/recovery backup`.

**Commands.** 56 commands are loaded and 56 are reported. The empty test file that made the count look higher is gone.

**Server logs.** An emoji that is added shows in its entry as the emoji itself and as its GIF, so an animated one
moves. The entry says Animated or Still.

**Message logs.** When Discord does not name who deleted a message (it only does when someone else deleted it), the
entry's footer shows the avatar and display name of the member who wrote it, and the sentence says so.

**Links.** Holders of the Pic Perms role may post links (`PIC_PERMS_LINKS=off` stops that). `LINK_EXEMPT_ROLE_IDS`
takes role IDs, `LINK_EXEMPT_USER_IDS` takes user IDs. Scams, fake Nitro links and IP grabbers are still removed.

**Webhooks.** `/webhook create` and `edit`:
- `avatar` and `image` take GIF files; `avatar_link` and `image_link` take a pasted link instead (a direct picture
  or GIF link, or a Tenor or Giphy page). Discord shows "Not a valid value" when something that is not a file is put
  in a file box, so use the link boxes for links.
- `button_color`: blue, green, red or grey. Discord only draws link buttons in grey, so a coloured button shows the
  link privately to whoever presses it. "Link button" keeps the grey button that opens the link at once.
- `button_emoji` and `headline_emoji`: pick the emoji with Discord's emoji button. An emoji from another server is
  copied into the bot's own collection so it can be shown.

**Booster roles.** `NITRO_BOOSTER_ROLE_ID` and `TEMP_NITRO_BOOSTER_ROLE_ID` are saved and checked by `/healthcheck`.
The bot never adds or removes them.

Owner: Discord `groovhy` — https://discord.gg/WKCKvXY4 ; GitHub https://github.com/grvhy/ ; Ko-fi https://ko-fi.com/grvhy . Required licence notices remain in LICENSE.

## v1.6.8: timeout appeals and a recovery fix

**What went wrong after `/recovery rebuild` in the backup server.** A rebuild writes down which new channel and role
replaces each old one, and the bot's settings then follow the new ones. That is right when Old Gen Services itself is
rebuilt. Run in the backup server while Old Gen Services was still there, it pointed every setting (staff roles,
log channels, panels) at the backup server, so commands at home answered "staff only" or did nothing.

**What changed.** A rebuild in a server that is not the home server (`GUILD_ID`) is kept aside and changes no setting.
On every start the bot asks Discord which servers it is in: while the home server is there, settings stay with it; a
list already saved by an older version is moved aside by itself, so **uploading v1.6.8 and restarting is the whole
fix**. Nothing made in the backup server is deleted. If the home server is ever lost, the spare server takes over on
the next start.

**Timeout appeals.** A timed-out member cannot write, press buttons or use commands in the server, so the member side
is a private message:

1. When anyone is timed out, by staff or by the bot, Groovix sends them a private message: server, when it ends, the
   reason, and an **Appeal** button. With private messages closed they can open a chat with Groovix and use `/appeal`.
2. The button opens a short form ("What happened?"). One appeal per timeout, at most `APPEAL_LIMIT_PER_WEEK` a week.
3. The appeal appears for staff in Groovix Review Log (`APPEALS_CHANNEL_ID`) with the member, the reason for the
   timeout, who gave it, their explanation and their record, and three buttons: **Approve**, **Deny**, **History**.
4. Approve and Deny ask for a reason. Approve lifts the timeout at once. Both are logged, appear in `/modhistory`,
   and the member gets the answer in a private message.

`/appeals list` shows what is waiting (or one member's appeals) and `/appeals view` shows one again. Staff means Owner,
Co-Owner, Admin and Moderator. An appeal closes by itself when the timeout ends or is lifted another way.
Appeals are saved in `storage/appeals.json` and are part of the backup.

**Commands.** 58 commands: `/appeal` (private chat only, never listed in the server) and `/appeals` are new.

### v1.6.8 revision: review channel

Set `APPEALS_CHANNEL_ID=100000000000179000` in your kept `.env`, then restart. This is Groovix Review Log. If the setting is missing or empty, the bot uses this channel by default. An explicit setting is still respected. Keep this channel hidden from ordinary members and allow Groovix View Channel, Send Messages and Embed Links; `/healthcheck` checks this. Existing appeal messages stay where they were posted so their buttons still work.

## v1.6.9: commands reach Discord again, and `/appeals channel`

**The console error.** `Could not sync commands to Old Gen Services: Invalid Form Body` meant Discord refused the whole
command list, so no new or changed command reached the server. The fault was in `/giveaway edit`: its `colour` option
was listed twice, which Discord does not allow. That is fixed. Upload v1.6.9, keep `.env` and `storage`, restart, and
the console should say `Synced 58 slash commands to Old Gen Services.`

From now on every command is checked against Discord's rules before the list is sent. A command with a fault is left
out, the console names it and says why (`Slash command /name was left out of the sync ...`), and every other command
still updates. `/healthcheck` shows whether Discord accepted the commands on the last start.

**`/appeals channel`** (Owner, Co-Owner, Admin and Moderator):

- `/appeals channel` with nothing chosen tests the current appeal channel.
- `/appeals channel channel:#name` tests that channel and saves it when the test passes. An optional `reason` is logged.
- `/appeals channel reset:True` goes back to the channel named by `APPEALS_CHANNEL_ID`.

The test is real: Groovix checks View Channel, Send Messages, Embed Links and Read Message History, posts a message
with Approve, Deny and History buttons, changes it, and removes it. A channel is not saved when the test fails or when
members can see the channel, because appeals hold what members wrote in private. The channel chosen in Discord wins
over `APPEALS_CHANNEL_ID`, is kept in `storage/appeals.json`, and the change is logged and listed in `/security audit`.
Appeals already waiting stay in the channel where they were posted.

**Tickets (v1.6.9 revised).** Owner, Co-Owner, Admin, Moderator and Ticket Support see and manage all three ticket types. Old Gen hosters see and manage only Old Gen Services tickets; Next Gen hosters only Next Gen Services tickets. Neither hoster group sees General Support tickets. Buttons and commands enforce the same rule. Existing ticket role access is repaired on start, keeping customers and individually added members unchanged. A closed ticket still shows Transcript, Open and Delete. Keep `.env` and `storage` when installing this revision and restart once.

**Other console lines.** `Recovery: the saved layout was rebuilt in another server ...` is printed once, on the start
that puts the settings back on Old Gen Services; it is the v1.6.8 fix doing its work. The `npm warn deprecated` and
`install-scripts` lines come from the packages Wispbyte installs on every start and can be ignored.

## v1.7.0: ticket analytics, one purple look, and no more doubles

Upload as usual, keeping `.env` and `storage`, then restart. Nothing needs adding to `.env`.

- **Ticket analytics.** `/ticket stats` shows opened, closed, reopened and deleted tickets, blocked cross-service attempts and the average time to close. Pick Today, Last 7 Days, Last 30 Days or All Time, and a service. Tickets saved before this version are counted from their own dates. `/ticket blocked` (Owner, Co-Owner, Admin, Moderator, Ticket Support) lists who tried to use a ticket of another service, and each attempt is written to Ticket Logs.
- **Log channels.** Groovix writes to the log channels you already have and never creates one. If it made its own earlier (`member-logs`, `role-logs`, `security-log` and so on), `/healthcheck` lists them under Server logs; delete them by hand.
- **Doubles.** Everything being done twice means two copies of Groovix are logged in with the same bot token. On the same host the second copy now waits. A copy on another host cannot be stopped from here: `/healthcheck` and the console say when one is seen. To end it for certain, open the Discord Developer Portal, Bot, Reset Token, and paste the new token into `.env` on Wispbyte only. Every other copy stops working at once.
- **Updates feed.** A new version posts one message. Older posts are only posted again when their own wording changed, or when the bot's avatar changes.
- **Purple.** Every embed is purple (`EMBED_COLOR` changes the colour). A colour picked in `/poll`, `/giveaway`, `/webhook` or `/embedcreator` is kept. Panels, notices and other kept messages are redrawn on start; log entries already posted stay as they are.
- **Verification.** No Approve Groovix button when verifying. Members see one small optional line pointing to the approval message in the Updates channel (`RECOVERY_APPROVAL_LINK`).
- **Transcripts.** Avatars are saved inside the file. If a picture cannot be fetched, the person's initial is shown.
- **Groovix Security Logs** (`GROOVIX_LOG_CHANNEL_ID`) receives the start-up health check report.
