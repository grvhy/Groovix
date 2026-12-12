require('dotenv').config();
// After a rebuild the channels and roles have new IDs: settings that name an old one follow it (utils/recovery.js).
try { require('./utils/recovery').applyIdMap(); } catch { /* settings stay as written */ }
const { Client, Partials, IntentsBitField, Collection, REST, Routes, Events } = require('discord.js');
const fs = require('fs');
const path = require('path');
const { botLog } = require('./utils/logger');
const status = require('./utils/status');
const bio = require('./utils/bio');
const backup = require('./utils/backup');
const branding = require('./utils/branding');
const { flush: flushIncidents } = require('./utils/incidents');

const token = process.env.BOT_TOKEN;
const clientId = process.env.CLIENT_ID;

botLog('INFO', 'Groovix is starting...');

if (!token || token === 'paste_your_bot_token_here') {
  botLog('ERROR', 'No bot token found. Rename .env.example to .env and put your token after BOT_TOKEN= (no spaces or quotes).');
  process.exit(1);
}

const client = new Client({
  intents: [
    IntentsBitField.Flags.Guilds,
    IntentsBitField.Flags.GuildMembers,
    IntentsBitField.Flags.GuildModeration, // audit log entries for anti-nuke
    IntentsBitField.Flags.GuildMessages,
    IntentsBitField.Flags.MessageContent,
    IntentsBitField.Flags.GuildPresences,
    // Server logs. None of these need a switch in the Developer Portal.
    IntentsBitField.Flags.GuildVoiceStates, // voice, stage and soundboard logs
    IntentsBitField.Flags.GuildInvites, // invite logs
    IntentsBitField.Flags.GuildWebhooks, // webhook logs
    IntentsBitField.Flags.GuildIntegrations, // application logs
    IntentsBitField.Flags.GuildExpressions, // emoji, sticker and soundboard changes
    IntentsBitField.Flags.GuildScheduledEvents, // event logs
    IntentsBitField.Flags.AutoModerationConfiguration, // auto-mod rule changes
    IntentsBitField.Flags.AutoModerationExecution, // messages blocked by auto-mod
    IntentsBitField.Flags.GuildMessagePolls, // Discord's own polls
    IntentsBitField.Flags.GuildMessageReactions, // the Reactions leaderboard
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

// Each events/ file listens for itself, and several share one Discord event (start-up, buttons), so the usual
// warning limit of 10 listeners per event is raised. It is a warning limit only.
client.setMaxListeners(40);

const home = require('./utils/home');
const instance = require('./utils/instance');
client.commands = new Collection();

const commandsPath = path.join(__dirname, 'commands');
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));
for (const file of commandFiles) {
  const filePath = path.join(commandsPath, file);
  const command = require(filePath);
  if ('data' in command && 'execute' in command) {
    client.commands.set(command.data.name, command);
  }
}
// Members see and may use only their own commands (utils/access.js).
require('./utils/access').applyVisibility(client.commands);

const eventsPath = path.join(__dirname, 'events');
const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith('.js'));
for (const file of eventFiles) {
  const filePath = path.join(eventsPath, file);
  const event = require(filePath);
  if (event.once) {
    client.once(event.name, (...args) => event.execute(...args, client));
  } else {
    // Servers other than the home server (a backup server) are left alone: see utils/home.js.
    client.on(event.name, (...args) => { if (home.ignored(args, client)) return undefined; return event.execute(...args, client); });
  }
}

botLog('INFO', 'Finished loading commands and events.');

// Last line of defence: an error nobody caught is written down (with where it happened) and the bot keeps running.
process.on('unhandledRejection', (reason) => {
  botLog('ERROR', `Unhandled Rejection: ${reason instanceof Error ? reason.stack || reason.message : reason}`);
});

process.on('uncaughtException', (error) => {
  botLog('ERROR', `Uncaught Exception: ${error && (error.stack || error.message || error)}`);
});

client.ws.on('shardDisconnect', (event, shardId) => {
  botLog('WARN', `Shard ${shardId} disconnected with code ${event.code}. Starting reconnection attempts...`);
  let attempt = 0;
  const intervals = [0, 3000, 5000];

  const tryReconnect = () => {
    const interval = attempt < intervals.length ? intervals[attempt] : 30000;
    botLog('INFO', `Shard ${shardId} reconnection attempt ${attempt + 1} in ${interval} ms...`);
    setTimeout(() => {
      const shard = client.ws.shards.get(shardId);
      if (shard && shard.status !== 0) {
        botLog('WARN', `Shard ${shardId} still disconnected on attempt ${attempt + 1}.`);
        attempt++;
        tryReconnect();
      } else {
        botLog('INFO', `Shard ${shardId} reconnected successfully.`);
      }
    }, interval);
  };

  tryReconnect();
});

client.ws.on('shardError', (error, shardId) => {
  botLog('ERROR', `Shard ${shardId} encountered an error: ${error.message}`);
});

client.on('guildCreate', async (guild) => {
  try {
    const rest = new REST({ version: '10' }).setToken(token);
    await require('./utils/commandCheck').sync(rest, Routes.applicationGuildCommands(clientId || client.user.id, guild.id),
      home.commandsFor(guild, client.commands.filter(c => c.data.name !== 'ping' && !c.dmOnly).map(c => c.data.toJSON())), { label: guild.name, key: guild.id });
  } catch (error) { botLog('ERROR', `Could not sync commands to new server: ${error.message}`); }
});

client.once(Events.ClientReady, async () => {
  botLog('INFO', `Logged in as ${client.user.tag}`);

  // The rotating status, its live numbers and its alerts live in utils/status.js; the bio in utils/bio.js.
  status.start(client);
  try { require('./utils/settingsAudit').attach(client); } catch { /* changes are still saved */ }
  // The small web page members come back to after approving Groovix (only with CLIENT_SECRET set).
  try { require('./utils/recovery').startServer(client); } catch (error) { botLog('WARN', `Recovery web page skipped: ${error.message}`); }
  bio.startTimer(client);

  // Instant commands: register per server (shows up right away), and clear old global copies so nothing appears twice.
  const rest = new REST({ version: '10' }).setToken(token);
  const appId = clientId || client.user.id;
  const commands = client.commands.filter(c => c.data.name !== 'ping' && !c.dmOnly).map(command => command.data.toJSON());
  // Keep /ping registered globally too: Discord only shows the green {/} badge on the bot's profile
  // when it has at least one global command. Everything else stays per-server for instant updates.
  const pingCmd = client.commands.get('ping');
  // Commands for a private chat with the bot (/appeal, for timed-out members) are global too: a server never lists them.
  const globalBody = [...(pingCmd ? [pingCmd.data.toJSON()] : []), ...client.commands.filter(c => c.dmOnly).map(c => c.data.toJSON())];
  // One bad command must not stop the others: utils/commandCheck.js leaves it out, names it here and sends the rest.
  try {
    const { sync } = require('./utils/commandCheck');
    const everywhere = await sync(rest, Routes.applicationCommands(appId), globalBody, { label: 'every server (global commands)', key: 'global' });
    if (!everywhere.ok) botLog('ERROR', "Check CLIENT_ID in .env matches your bot's Application ID.");
    for (const guild of client.guilds.cache.values()) {
      const out = await sync(rest, Routes.applicationGuildCommands(appId, guild.id), home.commandsFor(guild, commands), { label: guild.name, key: guild.id });
      if (!out.ok) continue;
      botLog('INFO', home.isHome(guild) ? `Synced ${out.sent + everywhere.sent} slash commands to ${guild.name}.` : `${guild.name} is not the home server: left alone (only /recovery is available there).`);
    }
  } catch (error) {
    botLog('ERROR', `Slash command sync failed: ${error.message}. Check CLIENT_ID in .env matches your bot's Application ID.`);
  }

  // Avatar check (redraws the ticket panel with the current avatar) and the automatic backup of saved counts.
  branding.onReady(client).catch(error => botLog('ERROR', `Avatar check failed: ${error.message}`));
  backup.start(client);

  // Post the "How to vouch" note straight away.
  const { getVouchChannel, refreshSticky } = require('./utils/vouches');
  for (const guild of home.guilds(client)) {
    const ch = getVouchChannel(guild);
    if (ch) refreshSticky(ch);
  }
});

// Stopping the bot (Stop button, restart, update): save everything first so no count is lost.
let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  botLog('INFO', `${signal} received. Saving data before stopping...`);
  flushIncidents();
  try { require('./utils/messageMemory').flush(); } catch { /* not fatal */ }
  try { require('./utils/levels').flush(); } catch { /* not fatal */ }
  if (client.isReady()) await Promise.race([backup.upload(client), new Promise(resolve => setTimeout(resolve, 4000))]).catch(() => {});
  await client.destroy().catch(() => {});
  instance.release();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Before logging in: bring over data saved by older versions, and if the saved files are missing altogether
// (new host, wiped disk), put them back from the backup the bot keeps in Discord.
backup.restoreIfNeeded(token).catch(error => botLog('WARN', `Backup check skipped: ${error.message}`))
  // A layout rebuilt in a spare server must not pull the settings away from the home server (utils/recovery.js).
  .then(() => { const R = require('./utils/recovery'); R.reload(); return R.settle(token); }).catch(() => null)
  .then(() => instance.claim({ log: text => botLog('WARN', text) })).catch(() => null)
  .then(() => { instance.watch(client, { log: text => botLog('ERROR', text) }); return client.login(token); }).catch((error) => {
  const text = String(error && error.message);
  if (/invalid token/i.test(text)) {
    botLog('ERROR', 'Discord rejected the bot token. Copy it again from the Developer Portal (Bot > Reset Token) into .env.');
  } else if (/disallowed intents/i.test(text)) {
    botLog('ERROR', 'Turn on Presence Intent, Server Members Intent and Message Content Intent in the Developer Portal (Bot page), then start again.');
  } else {
    botLog('ERROR', `Could not log in: ${text}`);
  }
  process.exit(1);
});
