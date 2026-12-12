# Changelog

Newest first. The bot posts the same entries in its updates channel.

## v1.7.0 — Ticket analytics, one purple look, and no more doubles

- **Tickets:** ticket analytics. /ticket stats now shows tickets opened, closed, reopened and deleted, blocked cross-service attempts and the average time to close, for today, the last 7 days, the last 30 days or all time, per service.
- **Tickets:** /ticket blocked (staff only) lists every time a hoster tried to use a ticket of a service that is not theirs: who, when, which ticket and which button or command. Each attempt is also written to Ticket Logs.
- **Logs:** Groovix uses the log channels that already exist in the Server Logs category and never creates log channels by itself. /healthcheck names any left over from earlier so they can be deleted.
- **Fixed:** doubles after an update. A second copy of Groovix on the same host now waits instead of starting, and a second copy running somewhere else with the same token is noticed and reported in the console and in /healthcheck.
- **Updates:** an update posts its own version only. Older posts are left alone instead of the whole list being posted again.
- **Look:** every embed Groovix sends is purple. A colour picked in /poll, /giveaway, /webhook or /embedcreator is still used. Kept messages such as the panels and notices turn purple on the next start.
- **Verification:** verifying never shows the Approve Groovix button. Approval stays optional, and members who want it are pointed to the message in the Updates channel.
- **Tickets:** transcript pictures. Every avatar is now saved inside the transcript file, so it shows the real picture instead of a question mark.
- **Health check:** start-up health reports are posted in Groovix Security Logs.

## v1.6.9 — Commands reach Discord again, and a command for the appeal channel

- **Fixed:** slash commands were not updating on Old Gen Services ("Invalid Form Body" in the console). /giveaway edit listed its colour option twice, and Discord refuses the whole command list for one fault like that.
- **Commands:** every command is now checked against Discord's rules before it is sent. One with a fault is left out and named in the console, and all the others still update.
- **Appeals:** /appeals channel lets staff choose the channel where timeout appeals are reviewed. Groovix first posts a test message with buttons there, changes it and removes it, and saves the channel only when that works.
- **Appeals:** /appeals channel with nothing chosen tests the current channel, and a channel that members can see is refused, because appeals are private.
- **Tickets:** Owner, Co-Owner, Admin, Moderator and Ticket Support see and manage all three ticket types. Old Gen hosters only see and manage Old Gen tickets; Next Gen hosters only Next Gen tickets. Neither group sees General Support tickets.
- **Tickets:** once a ticket is closed, the red button reads Delete, not Close. Tickets already closed get the new button on the next start.
- **Logs:** a change of appeal channel is logged with who, when and why, and appears in /security audit.
- **Health check:** /healthcheck now says whether Discord accepted the commands on the last start.
- **Tickets:** existing ticket role access is repaired on start without changing customer or individually added member access. Wrong-service hosters cannot use ticket buttons or commands.

## v1.6.8 — Timeout appeals and a recovery fix

- **Appeals:** a member who is timed out gets a private message from Groovix with an Appeal button, and explains what happened in a short form. One appeal per timeout.
- **Appeals:** staff see each appeal with the member's record and answer it with Approve or Deny. A reason is asked for, logged, and sent to the member.
- **Appeals:** approving lifts the timeout at once. /appeals list shows what is waiting, and /appeal works in a private chat with Groovix.
- **Fixed:** running /recovery rebuild in a second server no longer pulls Groovix's settings away from Old Gen Services. Commands, panels and logs stay with the home server, and a server already affected is put right on the next start.
- **Recovery:** a spare server made ready with /recovery rebuild takes over by itself only when the home server is gone.
- **Commands:** 58 commands: /appeal and /appeals are new.
- **Appeal reviews:** New timeout appeals go to Groovix Review Log; an existing APPEALS_CHANNEL_ID setting remains configurable.

## v1.6.7 — Settings audit log, webhook upgrades and a home server

- **Settings audit log:** /security audit shows who changed a protection limit, timeout or scam step, when, and the value before and after. Anti-raid and anti-nuke changes are listed too.
- **Anti-Raid:** raid mode now switches on at 18 joins in 10 seconds (it was 8).
- **Server Logs:** an animated emoji that is added now moves in its log entry and is marked Animated.
- **Message Logs:** a deleted message shows the avatar and display name of the member behind it when Discord does not name who deleted it.
- **Webhooks:** the avatar and the picture can be a GIF, as a file or as a pasted link (Tenor and Giphy links work).
- **Webhooks:** choose the button colour (blue, green, red or grey), an emoji for the button and an emoji for the headline, from any server.
- **Links:** Pic Perms holders may post links, and single people can be allowed with LINK_EXEMPT_USER_IDS. Scams are still removed.
- **Home server:** Groovix works in Old Gen Services only. In another server it does nothing, and only /recovery is available there.
- **Fixed:** the command count. 56 commands are loaded and 56 are reported.
- **Settings file:** the backup server invite is no longer kept in it. Save it with /recovery backup.

## v1.6.6 — Threat Defence, scam guard and instant verification

- **Fixed:** verification gives the Member role the moment the check is passed. Approve Groovix is optional afterwards and never holds anyone back.
- **Threat Defence:** every harmful attempt (anti-nuke, anti-raid, scams, removed links, explicit pictures, the spam trap) is logged in the new Threat Defence channel, numbered, under an overview message.
- **Scams:** crypto, fake giveaways, fake Nitro and gift links are removed at once and the sender is timed out; a third time is a ban.
- **Cross-channel spam:** the same message, link or picture sent to several channels is removed everywhere and the sender is timed out.
- **Staff:** Owner, Co-Owner, Admin and Moderator can post any link. Groovix does nothing.
- **Links:** the warning goes to the sender alone. A member who keeps posting links is timed out.
- **Explicit pictures:** now checked in General, PS Chat, Trickshotting, Links, Socials, Memes and Ticket Support: warning, timeout, then ban.
- **Spam Trap:** unchanged. Anything posted there is an instant permanent ban.
- **Tickets:** numbers carry on from Ticket Tool with no zeros in front, such as oldgen-name-598.
- **Levels:** level-up messages are off now the levels channel is gone. Name colours are still given.
- **Leaderboard:** the kept message no longer shows a page number, and the Reactions board counts every reaction in the server's history.
- **Anti-Nuke:** the emoji.gg bot can add, copy, delete and back up emojis without setting it off.
- **Updates:** every line in these posts starts with its section in bold.
- **Protection controls:** /security limits, set and reset configure warning limits, timeout durations and scam escalation from Discord; changes are saved and logged.
- **Member history:** /modhistory lets staff review retained warnings, removed messages, timeouts and bans with timestamps and reasons, privately with filters and page buttons.
- **Credits:** Groovhy / Grvhy owner links for Discord, GitHub and Ko-fi; required licence notices retained.
- **Fixed:** scam cleanup removes matching copies only, never unrelated recent messages.

## v1.6.5 — Security check, auto roles and a new welcome layout

- **New /security status:** one private answer that checks the anti-raid, anti-spam and anti-nuke settings, the log and backup channels, and who holds which staff permission, and lists what to fix.
- **Commands:** New /autorole for Owner, Co-Owner, Admin and Moderator: bulk add and bulk remove give or take a role for a whole target group (asks before it starts), temp add and temp remove change one member's role for a set time, and revoke ends a temp role early. Every change is logged with its reason.
- **Welcome and exit messages:** the display name in bold, the mention and the username in a box under it, and the person's own avatar and display name in the footer.
- **Leaderboard:** Leaderboard message footer reads Groovix | Leaderboards.
- **Level roadmap:** every level shows its badge emoji again. A badge that goes missing is made again and the roadmap is redrawn by itself.
- **Pic Perms role:** its holders can send GIFs from Discord's emoji, GIF and sticker picker.
- **/cmd role:** its holders can use all the All Users slash commands.
- **Health check:** /healthcheck also checks the Pic Perms and /cmd roles and the temp roles.
- **Link guard:** invites to partner servers the owner allows (LINK_ALLOWED_INVITES) may be posted; every other invite is still removed.
- **Settings file:** the backup server invite, the partner invites and the XP Exempt role are filled in. Only the bot token and client secret are left to paste.

## v1.6.4 — Clear logs, stronger protection and new staff tools

- **Logs:** every entry now says who did what in a sentence at the top (who deleted, edited, changed, banned), and each log channel has its own running number: Ticket Events, Message Events, Member Events, Security Events, Command Events, Giveaway Events and Voice Events.
- **Leaderboards:** members who leave are hidden from the vouch, XP, weekly, monthly, messages and reactions boards. Nothing is deleted: they carry on where they left off when they join again.
- **Backup:** Backup message reads Groovix Backup and lists everything it holds.
- **Giveaways:** the entry count is in bold.
- **Info:** /info shows who made Groovix, the GitHub page, the source code, and the Terms of Service and Privacy Policy.
- **Fixed:** Decorative emojis removed from command replies, including /kick.
- **Spam Trap:** the Trapped button has its own animated emoji; the picture on the message is unchanged.
- **Hoster Roles:** Clear Roles button removed. Press a role button again to take it off.
- **Levels:** Level badges 5 to 100 redrawn with their numbers in Montserrat ExtraBold; the roadmap picture, badge emojis and role icons are updated by the bot, and spare copies are removed.
- **Ticket Support:** questions about help, a ticket, a reply or closing get an answer that fits. Spamming the channel is warned once, then timed out.
- **Anti-nuke:** whoever adds an unknown bot is stopped and the bot is banned; renames and permission changes now count; server name, icon and banner changes are put back.
- **Anti-spam:** mentions spread over several messages and repeated @everyone or @here are stopped. Anti-raid: brand-new accounts with no profile picture count twice.
- **Commands:** New staff commands for Owner, Co-Owner, Admin and Moderator: /lockdown, /unlock, /purge, /slowmode, /warn and /warns.

## v1.6.3 — Counted logs, cleaner tickets and stricter channels

- **Logs:** every kind of entry and every slash command now has its own saved counter, still with the avatar, name and time of whoever did it.
- **Logs:** New /logs search finds logged events by type, command, user and time range; /logs counters shows every count.
- **Tickets:** no emojis on the ticket messages or buttons, Manage Ticket and Set Username / Details, and Ticket Support can unclaim other people's tickets.
- **Levels:** Level-ups are posted as an embed in Groovix-Levels, without the siren. Badges for levels 80 to 100 redrawn to match the rest.
- **Leaderboard:** a Messages top 10 that counts every message, including the server's history.
- **Hoster Roles:** Cipher, xbG and XBLX buttons for hosters only, plus Clear Roles.
- **Ticket Support channel:** 50 different replies that point members to their ticket.
- **Links:** Links from members are removed with a 15 second warning (50 different lines) and no timeout.
- **Memes:** an explicit picture is removed, the member is timed out and warned.
- **Spam Trap message reworded:** a trap for spammers, with a reminder about suspicious private messages.
- **Fixed:** /healthcheck looks at the verify channel as it is now, so deleted messages and bots that left are no longer reported, and checks the new channels.
- **Backup:** Backup message without the emoji; .env.example needs only the bot token and the client secret.

## v1.6.2 — Clean messages, polls, hosts and logs

- **Included:** Includes every v1.6.1 fix: live reaction board, ticket Manage button and quieter Xbox notice.
- **Fixed:** Fixed @everyone role mentions across polls, giveaways, webhooks and logs.
- **Giveaways:** Giveaway host option lets staff run a giveaway for someone else; shared colour list and clean prize/winner wording.
- **Polls:** seven answers with separate emoji boxes, no time limit and scheduled posting.
- **Tickets:** Transcript creator header, ticket details and participant message totals; paginated vouch leaderboard.
- **Logs:** Logs show the actor, event number and time, without emojis or review hints; existing incident numbering preserved.
- **Updates:** Fresh copies of update posts with timestamps, updated vouch reminder and Xbox notice.
- **Recovery:** Recovery uses the working HTTPS Wispbyte address, retaining listener port 9301.
- **Live statistics in the five existing channels:** humans, Old Gen Hosters, Next Gen Hosters, bots and unverified members.
- **Levels:** 100 rotating level-up messages in Groovix-Levels; legacy Rankings remains history-only.
- **Polls:** Clean bold poll questions and options, closed timestamp and vote count; scheduled posts retry safely.
- **Hoster Roles:** Cipher, xbG and XBLX hoster role icons with a read-only panel; no role members or permissions are changed.

## v1.6.1 — Live Reactions Board, Quieter Notice & Ticket Manage Button

- **Reactions on the leaderboard:** the leaderboard message now catches up within about half a minute of a reaction or new XP, instead of waiting several minutes
- **Private boards:** picking a board from the leaderboard message, `/levelslb` and My Level answer only to you and close by themselves after 2 minutes. The leaderboard message stays the place everyone looks at, and its menu resets after each use
- **Xbox Enforcement Notice:** one warning sign in the headline instead of two, and no role ping above it. Notices are now posted without a ping
- **Ticket Manage button:** hosters can add or remove a member, hand a ticket to another hoster, rename it and send the transcript from a new Manage button inside the ticket, so they no longer need `/ticket` in their command list
- **Health check:** no more Integrations steps for hoster roles, clearer advice for the approval page, and a warning if the leaderboard message ever fails to update

## v1.6.0 — Reactions, Notices, Cleaner Commands & Server Recovery

- **Reactions leaderboard:** every reaction you add is counted, and taken off again if you remove it. The leaderboard channel now shows Overall XP and Most Reactions together, and `/levelslb` has a Reactions board
- **Reaction history:** the Arcane import also counts the reactions already on the server's messages, so nobody starts from zero
- **100 level-up messages:** a different line for every level-up, always with the logo, your mention, your new level and the siren
- **Member commands:** members now see and use only `/vouch`, `/vouchlb`, `/levelslb`, `/levels opt in`, `/levels opt out` and `/commands`. `/banner`, `/info` and `/ping` are for staff
- **Cleaner command list:** staff see staff commands, admins see admin commands, and the developer command answers the operator only. `/commands` now ends with Groovix | Commands and the time
- **Level management moved:** the admin level tools are now `/leveladmin` (status, setup, import, set, addxp, reactions, reset, sync, panels)
- **Xbox Enforcement Notice:** kept in its thread with the official Xbox enforcement history, case review and support links
- **Vouch reminder:** posted in the updates channel, asking for a vouch after a service. `/notice list`, `refresh` and `post` manage both notices
- **Verification watch:** if another bot hands out the Member role, Groovix logs it, makes sure the member is let in properly, and `/healthcheck` names that bot
- **Stronger anti-nuke:** handing out dangerous permissions or an Administrator role now counts towards the limit, like deleting channels does
- **Server layout saved:** roles, channels, permissions and who holds which role are saved on the host every day. A damaged server, or a new empty one, never replaces the saved copy
- **Rebuild:** `/recovery rebuild` makes every role, category and channel that is missing from the saved layout again, with its permissions, in this server or in a new one. It shows what is missing first and changes nothing that still exists
- **Add members back:** when you verify you approve Groovix once on Discord's own page. If the server ever has to be rebuilt, `/recovery addmembers` adds everyone who approved straight back, with the Member role and their ordinary roles
- **Already verified?** Press Verify again, or the button on the message posted with `/recovery post`, to approve. `/recovery status` shows the saved layout, the approval page and how many members have approved
- **Backup server:** the owner can keep a second server ready and save its invite with `/recovery backup`. If this server is ever lost, `/recovery notify` sends every member one private message with the link

## v1.5.9 — Levels, Roadmap & Self Roles

- **Levels:** every message earns XP (text, photos, emojis, stickers and GIFs), once a minute. XP, levels and the leaderboard are saved and backed up, so nothing resets
- **Name colours to Level 100:** a new colour every 5 levels, from Slate to Prismatic. New tiers: Solar Flare (80), Crimson Laser (85), Aurora (90), Nebula (95) and Prismatic (100)
- **Boosters:** server boosters earn x1.5 XP on weekdays and x2.5 XP at weekends
- **Level-ups:** announced in the levels channel, and the new name colour is given automatically
- **`/rank` and `/levelslb`:** your level, XP and rank, and leaderboards for overall XP, this week, this month and messages
- **Roadmap:** a new banner showing the XP needed for every colour, with an Opt-Out button underneath. `/xp optout` and `/xp optin` do the same
- **Arcane import:** `/levels import` reads the level roles and the old level-up messages, so everyone carries on from where they were
- **Set-up by itself:** Groovix creates any level role and badge emoji that is missing and puts each badge on its role as the role icon, without moving anyone in or out of a role
- **Self roles:** four messages with buttons for region, platform, pings and XP opt-out. `/selfroles post`, `set` and `reset`
- **Message log:** a deleted Discord notice such as "pinned a message" is now logged as what it was
- **Health check:** `/healthcheck` now covers the level channels, level roles and self roles

## v1.5.8 — Deleted Messages Remembered, Emojis From Anywhere & A Steady Status

- **Deleted messages:** Groovix now keeps its own copy of what members write, so the message log shows the text, the author and the files of a deleted message even after a restart or an update
- **Older messages:** on start Groovix reads the newest messages in every channel, so messages sent while it was offline, or before it joined, are known as well
- **Edited messages:** an edit to an older message now shows what it said before
- **Deleted by:** when Discord says who removed a message, the log names them
- **`/say` emojis:** an emoji picked from a server Groovix is not in is copied into Groovix's own emoji collection and shown properly; it takes no emoji slot in the server
- **Status:** every line now stays in the bubble over the avatar. Discord's own Watching activity is gone, so the status no longer disappears every few turns
- **Bio:** Groovix no longer writes its bio; it stays exactly as typed in the Developer Portal
- **Health check:** `/healthcheck` reports how many messages are remembered and which channels it can't read back

## v1.5.7 — Smarter Status, Live Bio & Giveaway Preview

- **Status:** 60 new witty lines, Watching lines, and no more command tips
- **Live numbers:** the status now shows raiders trapped, open tickets, vouches, running giveaways and boosts
- **Status alerts:** the status switches to a raid warning the moment raid mode or anti-nuke trips, flags a giveaway with under an hour left, and shows a busy rush when lots of tickets are open
- **Bio:** Groovix now keeps its own bio up to date with the member count, tickets handled, vouches and raiders trapped
- **Giveaway preview:** `/giveaway preview` shows the message and its Enter button privately, with **Publish** and **Discard**
- **Giveaway message:** the green tick now sits in front of Role Required, Winners moved below it, and "Verified giveaway" is gone
- **Tickets:** `/transfer` was removed; `/ticket transfer` does the same job
- **Health check:** `/healthcheck` also reports on the bio
- **Welcome and exit messages:** every join and every leave now gets a different line from a list of 50, showing only the username, and the list starts again from the top when it runs out
- **Banned notice:** when the spam trap bans someone, the exit channel now shows a banned message with the reason
- **`/say` emojis:** an emoji picked from another server's copy is swapped for this server's emoji of the same name, and newly added emojis are found straight away
- **Footers:** the time now follows a `|` in every footer, for example `Groovix | Welcome | 04/12/2026 14:57`

## v1.5.6 — Giveaways, Shorter Tickets & 50 Statuses

- **Giveaways:** `/giveaway start` posts a blurple giveaway with one **Enter** button; pressing it again withdraws. When it ends the message turns dark slate, the button switches off and the winners are pinged
- **Giveaway tools:** `/giveaway edit` (prize, time, winners, role), `/giveaway end`, `/giveaway reroll`, `/giveaway cancel` and `/giveaway list`; giveaways keep their entries and still end on time after a restart
- **Giveaway footer:** shows the avatar and display name of whoever started it, then `| Giveaways` and the date
- **Giveaway access:** only the Owner, Co-Owner, Admins, Moderators and the <@&100000000000081000> role can use `/giveaway`
- **Giveaway logs:** every start, edit, end, reroll and cancel is logged in <#100000000000166000> with the Giveaway ID
- **Ticket names:** channels are now `oldgen-user-0001`, `nextgen-user-0001` and `support-user-0001`; open tickets are renamed on start and the numbers carry on
- **Claims:** a hoster can unclaim their own ticket; only the Owner, Co-Owner, Admins and Moderators can unclaim someone else's
- **Transfer:** `/transfer` hands your claimed ticket to another hoster, with the reason saved in the ticket logs
- **Ticket logs:** now posted in <#100000000000162000>
- **Say:** `/say` shows custom emojis typed as `:name:`
- **Polls:** the colour option has a list to pick from and still takes your own hex code; a poll picture no longer appears twice after a vote
- **Status:** 50 rotating status lines
- **Backups:** the Discord backup now carries every saved file. Polls, the rules wording, the log channel list and giveaways were being left out once more than 10 files were saved
- **Environment example:** the new settings are filled in; only the bot token needs pasting

## v1.5.5 — Anti-Nuke Controls, Undo & More Greetings

- **Anti-nuke controls:** `/antinuke status` shows the limits, what is watched and who is trusted; `/antinuke set` changes the action limit, the detection window and quarantine or ban; `/antinuke reset` goes back to the defaults
- **Trusted people:** the server owner can add and remove trusted people with `/antinuke trust` and `/antinuke untrust`
- **Undo:** `/incidents undo` reverses a protective action with a reason: it unbans, removes the timeout or gives back the roles a quarantine took away
- **Security log:** anti-nuke alerts now say how to reverse a false alarm, and every undo is logged with who did it and why
- **Review:** undone incidents are marked in `/incidents review` and `/incidents view`
- **Welcome and exit:** 25 more welcome messages and 25 more exit messages, 50 of each in rotation

## v1.5.4 — Polls & Server Logs

- **Polls:** `/poll create` posts a poll with a button for each answer (up to 10), live result bars, a closing timer, multiple choice, anonymous voting, hidden results, a voters-only role, a role ping, a picture and a colour
- **Poll controls:** **My vote**, **Who voted**, **Remove my vote** and **End poll** buttons, plus `/poll end`, `/poll results` and `/poll list`; polls keep their votes and still close on time after a restart
- **Server logs:** member, role, message, channel, voice, server and command logs are kept in private channels in the Server Logs category, grouped so the category stays short
- **What is logged:** joins and leaves, kicks, bans, nicknames, roles, edited and deleted messages, polls, channels, threads, voice, stages, soundboard, invites, webhooks, auto-mod, applications, events, emojis, stickers, server settings and every slash command
- **Ping:** `/ping` now ends with the bot avatar and `Groovix | Ping Status`, with the date kept
- **Rules:** admins can now change the rules message from Discord with `/rules edit`, `/rules add`, `/rules remove` and `/rules text`; `/rules reset` puts the original wording back
- **Embed creator:** `/embedcreator` now follows the same access as `/webhook`
- **Backups:** the saved-data backup in <#100000000000151000> is now posted through a webhook named **Groovix Backup**
- **Health check:** `/healthcheck` also checks the log channels
- **Environment example:** every setting is filled in; only the bot token needs pasting

## v1.5.3 — Server Rules Panel

- **Rules message:** a clean, numbered rules panel is kept in <#100000000000051000>, with clickable ticket and vouch channels
- **Readable layout:** two matching embeds hold all twelve rules and the reminder without exceeding Discord's limits
- **Groovix branding:** bot avatar and `Groovix | Rules` footer, refreshed automatically when the avatar changes
- **Admin control:** `/rules panel` replaces the rules message with a fresh copy
- **Environment example:** added `RULES_CHANNEL_ID` and kept every setting from the supplied environment template; no private values are included

## v1.5.2 — Crash Fix & Full Test Run

- **Crash fixed:** the bot no longer goes offline when the `logs` folder is missing; it makes the folder itself, and a log file that can't be written can never stop the bot
- **Cleaner console:** removed the Discord "ephemeral", "fetchReply" and "ready" warnings
- **Embed creator:** the **Delete** button no longer shows "This interaction failed"
- **Faster backups:** saved counts are copied to the backup channel within 2 minutes of a change
- **Spam trap:** the **Trapped** number carries on from the trap message if the saved file is ever lost
- **Updates feed:** updates already in this channel are never posted a second time, even on a new disk
- **Full test run:** every command, button, menu and pop-up is now run against a simulated server before each release

## v1.5.1 — Webhook Preview & Count Check

- **Webhook preview:** `/webhook create` and `/webhook edit` show the colour, headline, avatar, emojis and footer before anything is posted, with **Publish**, **Edit text** and **Cancel**
- **Count check:** `/counts check` compares saved vouch counts and ticket numbers with the server and corrects mismatches
- **Safe corrections:** every correction is logged, and `/counts undo` puts the last one back
- **Correction history:** `/counts history` shows who corrected what
- **Invite:** updated the server invite to https://discord.gg/xb360, keeping the logo and copyable link
- **Commands:** fixed the operator command list exceeding Discord limits; command sections now respond within the allowed size
- **Correction PDF:** `/counts export` exports all saved corrections with actor, UTC timestamp, reason and before/after totals in the slate audit layout
- **Backup rehearsal:** `/counts backupcheck` checks the latest local and Discord vouch/ticket backups without changing live data

## v1.5.0 — Health Check, Webhooks & Automatic Counts

- **Health check:** `/healthcheck` tests permissions, role order, verification channels and saved data, and runs on every start
- **Automatic counts:** vouches posted while the bot was off are counted on start, and ticket numbers always carry on from the highest one
- **Webhooks:** `/webhook create`, `/webhook edit`, `/webhook delete` with colour, headline, avatar, picture, button and custom emojis
- **Boosts:** a thank-you message for every server boost
- **Invite:** the server invite message is kept up to date
- **Updates feed:** every update is posted here automatically
- **Spam trap:** new **Spam Trap!** headline

## v1.4.0 — Groovix Shield & Audit Reports

- **Groovix Shield spam trap:** anyone who writes in the trap channel is banned for good, with a live **Trapped** counter
- **Reasons everywhere:** timeout, mute, kick, ban, unban, blacklist and mass actions take a reason, logged in the server logs
- **Incident review:** `/incidents review` filters by user, action and date
- **PDF audit:** `/incidents export` sends the full report
- **Counts that stay:** vouches, ticket numbers and the Trapped count survive restarts and updates
- **Avatar sync:** a new bot avatar updates every message and report
- **Welcome & Exit:** member count removed, footer reads `Groovix | Exit`

## v1.3.0 — Incident Log & Batch Moderation

- **`/inrole` actions:** Timeout, Kick and Ban buttons under the list
- **Security log:** every anti-raid, anti-spam and anti-nuke action is saved and posted in `#security-log`
- **Incidents:** `/incidents list`, `view`, `stats`
- **Verification:** server logo on the button, members can't verify twice
- **Vouch sticky note:** new **How To Vouch!** message
- **Live tuning:** `/antiraid set` and `/antiraid reset`

## v1.2.0 — Verification & Anti-Raid

- **Verification:** new members get Unverified and only see the verify channel until they press **Verify**
- **Welcome & Exit:** a different message for every member, in rotation
- **Anti-raid:** join floods switch raid mode on
- **Anti-spam:** floods, repeats and mass pings are timed out
- **Anti-nuke:** mass channel or role deletions are stopped and undone
- **Commands:** `/verify`, `/antiraid`

## v1.0.7 — Ticket & Vouch Stability

- **Ticket numbering:** `oldgenservices-user-0001` style channel names
- **Vouch baseline:** `/setvouchcount`
- **Channel discovery:** the vouches channel is found even without a setting
- **Clearer errors:** staff commands say exactly which permission is missing

## v1.0.6 — Instant Commands

- **Instant slash commands:** new commands appear the moment the bot starts
- **Slash badge:** the green `{/}` badge on the Groovix profile
- **Status styling:** bold server name and numbers

## v1.0.5 — Support Tickets

- **Ticket panel:** Old Gen Services, Next Gen Services and General Support
- **Order cards:** claim, gamertag, details and status
- **Close reasons:** Order Completed, No Response, Cancelled
- **Transcripts:** saved to the transcript channel
- **Housekeeping:** 24h reminder, 48h automatic close
- **Blacklist:** `/ticket blacklist`

## v1.0.4 — Vouch Hub

- **Automatic vouches:** @mention a hoster in the vouches channel and the count goes up
- **Commands:** `/vouch`, `/vouchlb` leaderboard, `/vouchscan`
- **Sticky note:** **How To Vouch!** always stays at the bottom of the channel

## v1.0.3 — Scam & Dodgy Link Protection

- **Link catcher:** fake Nitro, phishing links, IP grabbers and foreign invites are removed on sight
- **Automatic mute:** 60 minute timeout for accounts posting them
- **Scanner:** `/detect scan` finds bot accounts, brand-new accounts and accounts without an avatar
- **Message wipe:** clear everything a compromised account posted

## v1.0.2 — Moderation Suite

- **Moderation:** `/kick`, `/ban`, `/timeout`
- **Hackban:** `/hackban` bans an account by ID before it joins
- **Mass kick:** `/kickrole` removes everyone holding a role
- **Channel access:** `/inchannel` lists who can see a channel

## v1.0.1 — Embed Engine & Utility Suite

- **Embed creator:** `/embedcreator` with a live preview
- **Embed extract:** `/embedextract` copies any embed from a message link
- **Say:** `/say` speaks as Groovix in any channel
- **Diagnostics:** `/resourceusage` shows CPU, memory and uptime

## v1.0.0 — Foundation & Core Systems

- **Core commands:** `/ping`, `/info`, `/serverinfo`, `/userinfo`, `/banner`
- **Permission levels:** Operator, Admin, Staff and All Users
- **Live status:** rotating bot status with the server's member count
- **Developer tools:** `/cmdreload` and `/errortest`
