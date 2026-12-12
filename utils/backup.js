// A second copy of everything the bot must remember, kept in Discord itself.
// The bot posts its saved files (vouch counts, ticket numbers, Trapped count, incidents, settings) through its
// "Groovix Backup" webhook as one message in a
// private #groovix-backup channel inside the Server Logs category, and refreshes it when something changes.
// If the storage folder is ever missing (new host, wiped disk, fresh install), the files are put back from that
// message before the bot logs in. Existing files are never overwritten. Switch off with DISCORD_BACKUP=off in .env.
const { REST, Routes, ChannelType, PermissionsBitField, AttachmentBuilder } = require('discord.js');
const axios = require('axios');
const store = require('./store');
const { botLog } = require('./logger');

const P = PermissionsBitField.Flags;
const CHANNEL_NAME = 'groovix-backup';
const MARK = '**Groovix Backup**';
// Older backups began differently (a disk emoji before v1.6.3, a small "b" before v1.6.4); they are still read and tidied.
const OLD_MARKS = ['**Groovix backup**', '💾 Groovix backup'];
// The headline of each saved file, listed in the backup message so it is clear what the backup holds.
const HEADLINES = {
  vouches: 'Vouch Counts', tickets: 'Ticket Numbers and Open Tickets', honeypot: 'Spam Trap Trapped Count', incidents: 'Security Incidents',
  settings: 'Protection and Bot Settings', greetings: 'Welcome and Exit Rotation', branding: 'Branding and Kept Messages', webhooks: 'Webhook Messages',
  updates: 'Updates Feed', counts: 'Count Corrections', polls: 'Polls and Votes', serverlogs: 'Server Log Channels', rules: 'Rules Message',
  giveaways: 'Giveaways and Entries', emojis: 'Emoji Copies', levels: 'Levels, XP, Messages and Reactions', selfroles: 'Self Roles', notices: 'Notices',
  verifywatch: 'Verification Watch', snapshot: 'Server Layout Snapshot', recoverymap: 'Server Recovery Map', logcounters: 'Log Event Counters',
  roster: 'Leaderboard Members Who Left', warnings: 'Member Warnings', lockdown: 'Locked Channels', autorole: 'Temp Roles', threats: 'Server Defence Strikes', settingsaudit: 'Settings Audit Log', appeals: 'Timeout Appeals', ticketstats: 'Ticket Analytics',
};
const headline = name => HEADLINES[name] || String(name).replace(/^./, c => c.toUpperCase());
// The text of the backup message: the mark, the time, then one line per saved file in it.
function describe(names, at = Date.now()) {
  const list = names.map(n => `- **${headline(n)}**`).join('\n');
  return `${MARK} | <t:${Math.floor(at / 1000)}:F>\n**Included in this backup (${names.length}):**\n${list}\n-# I use this to put everything back if my files are ever lost. Please don't delete it.`.slice(0, 2000);
}
const marked = text => [MARK, ...OLD_MARKS].some(m => String(text || '').startsWith(m));
const HOOK_NAME = 'Groovix Backup'; // backups are posted through a webhook with this name
// A backup counts as the bot's own when the bot wrote it, or when it came through a webhook the bot owns.
const mine = (message, botId, hookIds = null) => (message.author?.id === botId || (message.applicationId || message.application_id) === botId
  || !!((message.webhookId || message.webhook_id) && hookIds && hookIds.has(message.webhookId || message.webhook_id)));
const EVERY = 2 * 60000; // check for changes every 2 minutes (a backup is only posted when something changed)
const KEEP = 3; // backup messages kept in the channel
const MAX_BYTES = 9 * 1024 * 1024;
// Discord allows 10 files on a message. The first 9 saved files are attached one by one (so older versions and
// the backup check still find vouches.json and tickets.json); every file after that travels together in this one.
const MAX_FILES = 10;
const BUNDLE = 'groovix-more.json';
// Splits the saved files into the attachments of one backup message: [{ name, text }], never more than 10.
function pack(saved) {
  if (saved.length <= MAX_FILES) return saved.map(f => ({ name: `${f.name}.json`, text: f.text }));
  const single = saved.slice(0, MAX_FILES - 1).map(f => ({ name: `${f.name}.json`, text: f.text }));
  const rest = Object.fromEntries(saved.slice(MAX_FILES - 1).map(f => [f.name, f.text]));
  return [...single, { name: BUNDLE, text: JSON.stringify({ bundle: 1, files: rest }) }];
}
// The saved files inside one attachment of a backup message: [[name, text]].
function unpack(filename, text) {
  const body = typeof text === 'string' ? text : JSON.stringify(text);
  if (filename !== BUNDLE) return [[String(filename).replace(/\.json$/, ''), body]];
  try {
    const data = JSON.parse(body);
    return Object.entries((data && data.files) || {}).filter(([, value]) => typeof value === 'string');
  } catch { return []; }
}

const enabled = () => (process.env.DISCORD_BACKUP || 'on').trim().toLowerCase() !== 'off';
const fixedId = () => (process.env.BACKUP_CHANNEL_ID || '').trim();
const logsCategory = () => (process.env.SERVER_LOGS_CATEGORY_ID || '100000000000064000').trim();

// Runs before login. Returns the names of the files that were put back.
// `rest` and `download` can be swapped in tests.
async function restoreIfNeeded(token, { rest, download } = {}) {
  store.migrateLegacy();
  if (!enabled() || store.hasStarted()) { store.markStarted(); return []; }
  const missing = store.NAMES.filter(name => !store.exists(name));
  if (!missing.length) { store.markStarted(); return []; }

  const api = rest || new REST({ version: '10' }).setToken(token);
  const get = download || (url => axios.get(url, { responseType: 'text', transformResponse: x => x, timeout: 20000 }).then(r => r.data));
  const me = await api.get(Routes.user());
  const guilds = await api.get(Routes.userGuilds());
  const restored = [];
  for (const g of guilds) {
    const channels = await api.get(Routes.guildChannels(g.id)).catch(() => []);
    const ch = channels.find(c => c.id === fixedId()) || channels.find(c => c.type === ChannelType.GuildText && c.name === CHANNEL_NAME);
    if (!ch) continue;
    const messages = await api.get(Routes.channelMessages(ch.id), { query: new URLSearchParams({ limit: '25' }) }).catch(() => []);
    const hooks = await api.get(Routes.channelWebhooks(ch.id)).catch(() => []);
    const hookIds = new Set((Array.isArray(hooks) ? hooks : []).filter(w => w.application_id === me.id || w.user?.id === me.id).map(w => w.id));
    const newest = messages.find(m => mine(m, me.id, hookIds) && marked(m.content) && m.attachments.length);
    if (!newest) continue;
    for (const file of newest.attachments) {
      const single = String(file.filename).replace(/\.json$/, '');
      if (file.filename !== BUNDLE && (!missing.includes(single) || store.exists(single))) continue;
      const text = await get(file.url).catch(() => null);
      if (!text) continue;
      for (const [name, body] of unpack(file.filename, text)) {
        if (missing.includes(name) && !store.exists(name) && store.restore(name, body)) restored.push(name);
      }
    }
    if (restored.length) break;
  }
  store.markStarted();
  if (restored.length) botLog('INFO', `Saved data was missing, so I put it back from the Discord backup: ${restored.join(', ')}.`);
  return restored;
}

const creating = new Map();
async function backupChannel(guild) {
  const byId = fixedId() && guild.channels.cache.get(fixedId());
  if (byId && byId.isTextBased()) return byId;
  const found = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === CHANNEL_NAME);
  if (found) return found;
  if (creating.has(guild.id)) return creating.get(guild.id);
  const category = guild.channels.cache.get(logsCategory());
  const job = guild.channels.create({
    name: CHANNEL_NAME,
    type: ChannelType.GuildText,
    parent: category && category.type === ChannelType.GuildCategory ? category.id : null,
    topic: 'Automatic backup of Groovix vouch counts, ticket numbers and logs. Do not delete these messages.',
    permissionOverwrites: [
      { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
      { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.AttachFiles, P.ReadMessageHistory, P.ManageMessages, P.ManageWebhooks] },
    ],
    reason: 'Groovix data backup',
  }).catch(() => null);
  creating.set(guild.id, job);
  try { return await job; } finally { creating.delete(guild.id); }
}

const homeGuild = client => client.guilds.cache.get(require('./home').homeId(client)) || client.guilds.cache.find(g => g.channels.cache.has(logsCategory())) || client.guilds.cache.first() || null;

// Posts a fresh backup when something changed (or when `force` is set). Returns true when a backup was posted.
async function upload(client, force = false) {
  if (!enabled()) return false;
  const names = store.takeChanged();
  if (!names.length && !force) return false;
  try {
    const guild = homeGuild(client);
    const ch = guild ? await backupChannel(guild) : null;
    if (!ch) throw new Error('no backup channel (I need Manage Channels, or set BACKUP_CHANNEL_ID)');
    const saved = []; let bytes = 0;
    for (const f of store.rawFiles()) {
      const size = Buffer.byteLength(f.text);
      if (bytes + size > MAX_BYTES) { botLog('WARN', `Discord backup: ${f.name}.json is too big to fit in the backup message and was left out.`); continue; }
      bytes += size;
      saved.push(f);
    }
    const files = pack(saved).map(f => new AttachmentBuilder(Buffer.from(f.text, 'utf8'), { name: f.name }));
    if (!files.length) return false;
    const payload = {
      content: describe(saved.map(f => f.name)),
      files,
    };
    // Posted through the "Groovix Backup" webhook. Without Manage Webhooks the bot posts it itself, so a backup is never missed.
    const W = require('./webhooks');
    let sent = null;
    if (!W.cantUse(ch)) sent = await W.sendAs(ch, { name: HOOK_NAME }, payload).then(r => r.message).catch(() => null);
    if (!sent) sent = await ch.send(payload);
    const hookIds = sent.webhookId ? new Set([sent.webhookId]) : null;
    const recent = await ch.messages.fetch({ limit: 30 }).catch(() => null);
    if (recent) {
      const old = [...recent.filter(m => mine(m, client.user.id, hookIds) && m.id !== sent.id && marked(m.content)).values()]
        .sort((a, b) => b.createdTimestamp - a.createdTimestamp);
      for (const m of old.slice(KEEP - 1)) await m.delete().catch(() => {});
    }
    return true;
  } catch (error) {
    store.markChanged(names);
    botLog('WARN', `Discord backup not posted: ${error.message}`);
    return false;
  }
}

let timer = null;
function start(client) {
  if (!enabled() || timer) return;
  setTimeout(() => upload(client, true), 60000).unref?.(); // one fresh copy a minute after every start
  timer = setInterval(() => upload(client), EVERY);
  if (timer.unref) timer.unref();
}

module.exports = { restoreIfNeeded, upload, start, backupChannel, mine, pack, unpack, describe, headline, HEADLINES, CHANNEL_NAME, MARK, OLD_MARKS, marked, HOOK_NAME, BUNDLE };
