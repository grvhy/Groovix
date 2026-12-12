# Groovix | by grvhy

![version](https://img.shields.io/badge/version-1.7.0-5865F2) ![node](https://img.shields.io/badge/node-%E2%89%A520.12-339933) ![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2) ![license](https://img.shields.io/badge/license-BSD--3--Clause-lightgrey) [![Tests](https://github.com/grvhy/Groovix/actions/workflows/tests.yml/badge.svg)](https://github.com/grvhy/Groovix/actions/workflows/tests.yml)

**Groovix** is an all-in-one Discord bot built for the **Old Gen / Next Gen Services** community: tickets, vouches, verification, levels, self roles, giveaways, polls, server logs and strong protection against raids, nukes and spam bots. It remembers everything it counts, repairs itself on start, and never needs its code edited to change a setting. Please keep in mind that Groovix is updated regularly and constantly improving its features! 

> Join the server: https://discord.gg/xb360

---

## Contents

- [Features](#features)
- [Commands](#commands)
- [Quick start](#quick-start)
- [Settings](#settings)
- [Folder layout](#folder-layout)
- [Saved data and backups](#saved-data-and-backups)
- [Testing](#testing)
- [Updating](#updating)
- [Privacy of this repository](#privacy-of-this-repository)
- [Owner and license](#owner-and-license)

## Features

### Tickets and vouches
- Ticket panel with Old Gen, Next Gen and General Support, short channel names (`oldgen-user-0001`), claim, unclaim, transfer, transcripts and ticket logs.
- Ticket access is separated: staff and Ticket Support see every ticket, Old Gen hosters only Old Gen tickets, and Next Gen hosters only Next Gen tickets. Existing channels are repaired on start.
- Ticket analytics: `/ticket stats` counts tickets opened, closed, reopened and deleted, blocked cross-service attempts and the average time to close; `/ticket blocked` lists who was stopped.
- Vouch tracking with a leaderboard and a sticky "How To Vouch" note.
- Ticket and vouch counts are saved, backed up and checked against the server on every start, so they never reset.
- `/counts` compares saved totals with the server and lets admins correct, undo and review every change.

### Verification and member activity
- New members get the Unverified role and see only the verify channel; one button swaps it for the Member role.
- 50 rotating welcome lines and 50 rotating exit lines, each using only the member's username.
- A banned notice in the exit channel when the spam trap catches someone.
- Thank-you message for server boosters and a clean server invite panel.

### Levels and self roles
- Every message earns XP once a minute; levels run to 100 with a new name-colour role every 5 levels, from Slate to Prismatic.
- Server boosters earn x1.5 XP on weekdays and x2.5 XP at weekends.
- `/rank`, `/levelslb` (overall, weekly, monthly, messages, reactions), optional level-up messages, and a roadmap message with a banner and an Opt-Out button.
- Missing level roles, badge emojis and role icons are made by the bot. `/levels import` brings levels over from the level roles and old Arcane level-up messages, so nobody starts again.
- Self roles: button messages for region, platform, pings and XP opt-out. A button never hands out a role with staff permissions.

### Protection
- **Anti-raid:** join-rate limits, account-age checks and automatic lockdown.
- **Settings audit log:** `/security audit` shows who changed a protection setting, when, and the value before and after.
- **Anti-spam:** message, repeat and mention limits with timeouts.
- **Anti-nuke:** watches mass channel, role and ban actions, quarantines the account and tries to restore what was removed.
- **Groovix Shield spam trap:** anyone who writes in the trap channel is banned permanently, with a live "Trapped" counter.
- **Link guard** and new-account detection. Staff roles are never checked.
- **Scam guard**: crypto, fake giveaway and fake Nitro scams are removed and the sender is timed out; the same message in several channels is removed everywhere.
- **Picture check** in the chat channels: warning, timeout, then ban.
- **Threat Defence**: every harmful attempt is logged in one channel, numbered.
- Limits are changed from Discord with `/antiraid` and `/antinuke`. Every action is saved as an incident that admins can review, undo and export as a branded PDF.

### Moderation and logs
- Timeout, mute, kick, ban, hackban, unban and role-wide actions, each with a reason that is logged.
- `/security limits|set|reset` lets Administrators change link-warning limits, timeout durations and scam escalation from Discord; changes are saved and logged.
- `/modhistory user [event] [from] [to]` gives staff a private, paginated review of retained warnings, removed messages, timeouts and bans with timestamps and reasons.
- Timeout appeals: a timed-out member gets a private message with an Appeal button (or uses `/appeal` in a private chat with the bot) and explains what happened; staff answer each appeal with Approve or Deny and a logged reason, and `/appeals list` shows what is waiting.
- Server logs grouped into a few tidy channels: members, roles, messages, channels, voice, server, commands and security.
- Deleted and edited messages are logged with their text and author, even after a restart.

### Community tools
- **Giveaways:** preview before posting, start, edit, end, reroll, cancel and list, with restart-safe timers and a host footer.
- **Polls:** timed polls with saved votes, colour choices and results.
- **Webhooks and embeds:** `/webhook` and `/embedcreator` with a preview before publishing; GIF avatars and pictures, button colours and emojis from any server.
- **Rules:** a clean rules message that admins edit from Discord.
- `/say` with custom emojis, including emojis from other servers.

### Always-on helpers
- `/healthcheck` checks permissions, role order, channels and saved data before going live.
- Rotating status lines with live numbers and alerts for raids, giveaways ending soon and ticket rushes.
- Every message footer uses the bot's current avatar; change the avatar and kept messages are redrawn.
- An updates feed that posts each new version once.
- One home server: in any other server the bot sits in (a backup server), it does nothing but offer `/recovery`.

## Commands

58 slash commands, each with its own subcommands:

`/antinuke` `/antiraid` `/appeal` `/appeals` `/autorole` `/ban` `/banner` `/cmdreload` `/commands` `/counts` `/detect` `/embedcreator` `/embedextract` `/giveaway` `/hackban` `/healthcheck` `/honeypot` `/inchannel` `/incidents` `/info` `/inrole` `/kick` `/kickrole` `/leveladmin` `/levels` `/levelslb` `/lockdown` `/logs` `/modhistory` `/mute` `/notice` `/ping` `/poll` `/purge` `/rank` `/recovery` `/resourceusage` `/rules` `/say` `/security` `/selfroles` `/serverinfo` `/setvouchcount` `/slowmode` `/ticket` `/timeout` `/unban` `/unlock` `/unmute` `/untimeout` `/userinfo` `/verify` `/vouch` `/vouchlb` `/vouchscan` `/warn` `/warns` `/webhook`

Run `/commands` in Discord for the full list at your permission level.

## Quick start

You need [Node.js](https://nodejs.org) **20.12 or newer** and a bot application from the [Discord Developer Portal](https://discord.com/developers/applications).

1. In the Developer Portal, open your application > **Bot** and turn on **Presence Intent**, **Server Members Intent** and **Message Content Intent**.
2. Invite the bot to your server with the `bot` and `applications.commands` scopes. Put its role above every role it must manage.
3. Get the code and install:
   ```bash
   git clone https://github.com/grvhy/Groovix.git
   cd Groovix
   npm install
   ```
4. Copy `.env.example` to `.env`, paste your bot token after `BOT_TOKEN=` and replace the placeholder IDs with your own.
5. Check the setup, then start:
   ```bash
   npm run check
   npm start
   ```
6. In Discord, run `/healthcheck` and fix anything it flags.

Hosting on a bot host (24/7) is covered step by step in [docs/HOSTING.md](docs/HOSTING.md).

## Settings

Everything is set in `.env`; nothing is hard-coded to one server. The main groups:

| Group | Examples |
| --- | --- |
| Bot | `BOT_TOKEN`, `CLIENT_ID`, `OPERATOR` |
| Tickets | `TICKET_CATEGORY_ID`, `TICKET_PANEL_CHANNEL_ID`, `TICKET_LOG_CHANNEL_ID`, `STAFF_ROLE_IDS` |
| Vouches | `VOUCH_CHANNEL_ID`, `HOSTER_ROLE_ID`, `VOUCH_ROLE_IDS` |
| Verification | `VERIFY_CHANNEL_ID`, `MEMBER_ROLE_ID`, `UNVERIFIED_ROLE_ID` |
| Member activity | `WELCOME_CHANNEL_ID`, `EXIT_CHANNEL_ID`, `BOOSTER_CHANNEL_ID` |
| Protection | `ANTIRAID_*`, `ANTISPAM_*`, `ANTINUKE_*`, `HONEYPOT_CHANNEL_ID` |
| Giveaways | `GIVEAWAY_ROLE_IDS`, `GIVEAWAY_LOG_CHANNEL_ID` |
| Levels | `LEVELS_CHANNEL_ID`, `LEVELS_ROADMAP_CHANNEL_ID`, `LEVELS_LEADERBOARD_CHANNEL_ID`, `LEVEL_BOOST_*`, `SELF_ROLES_CHANNEL_ID` |
| Logs | `SERVER_LOGS_CATEGORY_ID`, `LOG_*_CHANNEL_ID` |
| Extras | `FOOTER_TIMEZONE`, `MESSAGE_MEMORY*`, `UPDATES_FEED`, `DISCORD_BACKUP` |

`.env.example` explains every setting line by line.

## Folder layout

```text
Groovix/
├── index.js            starts the bot, loads commands and events
├── commands/           one file per slash command
├── events/             Discord event handlers (joins, messages, buttons, timers)
├── utils/              shared logic: tickets, vouches, protection, logs, branding, storage
├── data/               message lists, status lines and the changelog
├── assets/             fonts, the Groovix Shield image, level badges and the roadmap banner
├── emoji-pack/         ready-to-upload custom emojis
├── profile-kit/        profile banner and avatar ring
├── scripts/            setup check (npm run check)
├── tests/              unit tests and a simulated Discord server
├── storage/            saved data, created while running (not in git)
├── docs/               hosting guide and notes
├── .env.example        every setting, with placeholder IDs
├── CHANGELOG.md        every version
└── LICENSE
```

## Saved data and backups

Groovix writes everything it must remember to `storage/`: counts, ticket numbers, levels, incidents, settings, polls and giveaways. Daily copies are kept for a week, and a backup is also posted to a private Discord channel so a wiped host can be restored on the next start. When you update, keep `.env` and `storage/`; everything else can be replaced.

## Testing

```bash
npm test          # unit tests
npm run simulate  # runs the real bot against a simulated Discord server
```

Both run without a bot token and without touching a real server. GitHub Actions runs them on every push and pull request (`.github/workflows/tests.yml`).

## Updating

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version. The current version is **v1.7.0**.

## Privacy of this repository

No bot token is stored here, and every server, channel, role, user and emoji ID has been replaced with a placeholder (they all start with `1000000000000`). Put your own values in `.env`, which git ignores. See [SECURITY.md](SECURITY.md).

## Owner and license

Groovix is made and maintained by **Groovhy** on Discord ( groovhy ) / **[Grvhy](https://github.com/grvhy/)** on GitHub.

[Discord](https://discord.gg/WKCKvXY4) · [GitHub](https://github.com/grvhy/) · [Ko-fi](https://ko-fi.com/grvhy)

Required third-party copyright and licence notices are retained in [LICENSE](LICENSE). Released under the BSD 3-Clause License.
