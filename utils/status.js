// The bot's status: the line shown under its name. It changes every 15 seconds.
// The wording lives in data/status-messages.json, in four lists:
//   witty     shown as a plain line
//   watching  shown with "👀 Watching" in front
//   stats     plain lines with a live number; a line is skipped while its number is 0
//   live      shown with the purple LIVE dot when STATUS_STREAM_URL is set, otherwise with "👀 Watching" in front
// Every line is a Custom Status, so it always sits in the speech bubble over the avatar. Discord's own "Watching"
// activity is not used: it takes the bubble away for as long as it is up, which looked like the status cutting out.
// and three alerts that take over when something is happening: raid, giveaway (one ends within the hour) and
// tickets (more open tickets than STATUS_TICKET_RUSH).
// Words in {curly brackets} are filled in live: {server} {members} {trapped} {ticketcount} {vouchcount}
// {activegiveaways} {boostcount}. Nothing here may throw: a status is never worth a crash.
const path = require('path');
const { ActivityType } = require('discord.js');

const KINDS = ['witty', 'watching', 'stats', 'live'];
const DEFAULTS = {
  witty: ['Looking after {members} members in {server}'],
  watching: [], stats: [], live: [],
  alerts: {
    raid: '🚨 RAID MODE ACTIVE — Gates locked in {server}',
    giveaway: '⏳ Giveaway ending soon in {server} — click to enter!',
    tickets: '🔥 Busy rush! Hosters clearing {ticketcount} tickets',
  },
};
// The order the lists take turns in.
const ORDER = ['witty', 'witty', 'stats', 'witty', 'watching', 'witty', 'live', 'witty', 'stats', 'witty', 'watching', 'witty'];
const TICK_MS = 15000;
const WATCHING = '👀 Watching'; // written in front of the watching lines, inside the bubble
const ALARM_MINUTES = 10; // how long the raid line stays up after anti-nuke stops someone
const ENDING_SOON_MS = 3600000;

function loadConfig() {
  let raw = null;
  try { raw = require(path.join(__dirname, '../data/status-messages.json')); } catch { /* use the defaults */ }
  const out = { alerts: { ...DEFAULTS.alerts } };
  if (Array.isArray(raw)) raw = { witty: raw }; // the list format used up to v1.5.6
  for (const kind of KINDS) {
    const list = raw && Array.isArray(raw[kind]) ? raw[kind].map(String).filter(s => s.trim()) : [];
    out[kind] = list.length ? list : DEFAULTS[kind];
  }
  if (raw && raw.alerts && typeof raw.alerts === 'object') {
    for (const key of Object.keys(DEFAULTS.alerts)) if (raw.alerts[key]) out.alerts[key] = String(raw.alerts[key]);
  }
  return out;
}
// Every rotating line in one list (used by the tests and by older code).
function loadMessages() { const c = loadConfig(); return KINDS.flatMap(kind => c[kind]); }

// The server the numbers are about: GUILD_ID when set, otherwise the server that holds the channels named in .env
// (the bot may also sit in an emoji server), otherwise the first one.
function pickGuild(client) {
  const id = (process.env.GUILD_ID || '').trim();
  const guilds = client.guilds.cache;
  if (id && guilds.get(id)) return guilds.get(id);
  if (guilds.size > 1) {
    const ids = Object.entries(process.env).filter(([key, value]) => /_ID$/.test(key) && /^\d{17,20}$/.test(String(value).trim())).map(([, value]) => String(value).trim());
    let best = null; let most = 0;
    for (const guild of guilds.values()) {
      let hits = 0;
      try { hits = ids.filter(x => guild.channels.cache.has(x)).length; } catch { hits = 0; }
      if (hits > most) { best = guild; most = hits; }
    }
    if (best) return best;
  }
  return guilds.first() || null;
}

// Discord statuses don't support **bold**, so these words are swapped for bold-looking letters.
const BOLD_WORDS = [/old gen services/gi];
function toBold(text) {
  return [...text].map(ch => {
    const c = ch.codePointAt(0);
    if (c >= 65 && c <= 90) return String.fromCodePoint(0x1D5D4 + c - 65);
    if (c >= 97 && c <= 122) return String.fromCodePoint(0x1D5EE + c - 97);
    if (c >= 48 && c <= 57) return String.fromCodePoint(0x1D7EC + c - 48);
    return ch;
  }).join('');
}

// ---- live numbers ----
const safe = (job, fallback = 0) => { try { const v = job(); return Number.isFinite(v) ? v : fallback; } catch { return fallback; } };
function openTickets(guild) {
  const d = require('./tickets').load();
  return Object.entries(d.tickets || {}).filter(([channelId, t]) => !t.closed && (t.guildId ? t.guildId === guild.id : guild.channels.cache.has(channelId))).length;
}
function ticketsHandled(guild) {
  const T = require('./tickets');
  return Object.keys(T.TYPES).reduce((sum, type) => sum + T.getCounter(guild.id, type), 0);
}
function numbers(guild) {
  if (!guild) return { server: 'the server', members: 0, trapped: 0, ticketcount: 0, vouchcount: 0, activegiveaways: 0, boostcount: 0, tickets: 0 };
  return {
    server: guild.name || 'the server',
    members: Math.max(0, safe(() => guild.memberCount)),
    trapped: safe(() => require('./honeypot').trappedCount(guild.id)),
    ticketcount: safe(() => openTickets(guild)),
    tickets: safe(() => ticketsHandled(guild)),
    vouchcount: safe(() => require('./vouches').sortedCounts().reduce((sum, [, n]) => sum + n, 0)),
    activegiveaways: safe(() => require('./giveaways').list(guild.id, { active: true }).length),
    boostcount: safe(() => guild.premiumSubscriptionCount || 0),
  };
}

const PLACEHOLDER = /\{(server|members?|trapped|ticketcount|vouchcount|activegiveaways|boostcount)\}/gi;
const keyOf = name => (name.toLowerCase() === 'member' ? 'members' : name.toLowerCase());
function fill(template, n) {
  return String(template).replace(PLACEHOLDER, (_, name) => {
    const value = n[keyOf(name)];
    return typeof value === 'number' ? value.toLocaleString('en-US') : String(value);
  });
}
// A line about a number that is 0 right now ("0 active giveaways") is left out. The member count never hides a line.
function hasZero(template, n) {
  return [...String(template).matchAll(PLACEHOLDER)].some(([, name]) => !['server', 'members'].includes(keyOf(name)) && !n[keyOf(name)]);
}
function formatStatus(template, guild, n = numbers(guild)) {
  const bolded = BOLD_WORDS.reduce((t, re) => t.replace(re, m => toBold(m)), fill(template, n));
  return [...bolded].slice(0, 128).join(''); // Discord's limit for a status line
}

// ---- what is happening right now ----
const alarms = new Map(); // guildId -> time the raid line stays up until (set by anti-nuke)
const streamUrl = () => {
  const url = (process.env.STATUS_STREAM_URL || '').trim();
  return /^https:\/\/(www\.)?(twitch\.tv|youtube\.com)\/\S+$/i.test(url) ? url : '';
};
const rushLimit = () => { const n = parseInt(process.env.STATUS_TICKET_RUSH, 10); return Number.isFinite(n) && n > 0 ? n : 10; };
function alertsFor(guild, n, now = Date.now()) {
  if (!guild) return { hold: null, soft: [] };
  const raid = safe(() => (require('./protect').raidActive(guild.id) ? 1 : 0)) || (alarms.get(guild.id) || 0) > now;
  const soft = [];
  const ending = safe(() => require('./giveaways').list(guild.id, { active: true }).filter(g => g.endsAt > now && g.endsAt - now <= ENDING_SOON_MS).length);
  if (ending) soft.push('giveaway');
  if (n.ticketcount >= rushLimit()) soft.push('tickets');
  return { hold: raid ? 'raid' : null, soft };
}

// The activity for one tick of the rotation. `turn` counts up by one every 15 seconds.
// The raid line holds for as long as the raid lasts; the other two alerts take every second turn.
function pick(turn, guild, config = loadConfig(), now = Date.now()) {
  const n = numbers(guild);
  const custom = text => ({ kind: 'custom', activity: { name: 'Custom Status', state: formatStatus(text, guild, n), type: ActivityType.Custom } });
  const alerts = alertsFor(guild, n, now);
  if (alerts.hold) return { ...custom(config.alerts[alerts.hold]), alert: alerts.hold };
  if (alerts.soft.length && turn % 2 === 0) {
    const which = alerts.soft[Math.floor(turn / 2) % alerts.soft.length];
    return { ...custom(config.alerts[which]), alert: which };
  }
  const step = alerts.soft.length ? Math.floor(turn / 2) : turn;
  // A list with nothing to show right now (every number line is at 0) gives its turns to the witty lines.
  const usable = Object.fromEntries(KINDS.map(k => [k, config[k].filter(line => !hasZero(line, n))]));
  if (!usable.witty.length) usable.witty = DEFAULTS.witty;
  const order = ORDER.map(k => (usable[k].length ? k : 'witty'));
  const kind = order[step % order.length];
  const lines = usable[kind];
  const nth = Math.floor(step / order.length) * order.filter(k => k === kind).length + order.slice(0, step % order.length).filter(k => k === kind).length;
  const line = lines[nth % lines.length];
  const watching = () => ({ ...custom(`${WATCHING} ${line}`), kind: 'watching' });
  if (kind === 'watching') return watching();
  if (kind === 'live') {
    const url = streamUrl();
    return url ? { kind: 'live', activity: { name: formatStatus(line, guild, n), type: ActivityType.Streaming, url } } : watching();
  }
  return custom(line);
}

// ---- the rotation ----
let running = null; // { client, turn, timer, lastShown, pending }
function show() {
  if (!running) return;
  try {
    const { activity } = pick(running.turn, pickGuild(running.client));
    running.client.user.setPresence({ status: 'dnd', activities: [activity] });
    running.lastShown = Date.now();
  } catch (error) {
    try { require('./logger').xeonLog('WARN', `Status not updated: ${error.message}`); } catch { /* not fatal */ }
  }
}
// Shows the right line straight away (a raid started, someone joined). Asked for many times in a few seconds, as in
// a raid, it still only tells Discord once every 5 seconds.
function refresh() {
  if (!running || running.pending) return;
  const wait = Math.max(0, 5000 - (Date.now() - running.lastShown));
  if (!wait) { show(); return; }
  running.pending = setTimeout(() => { running.pending = null; show(); }, wait);
  if (running.pending.unref) running.pending.unref();
}
// Anti-nuke calls this when it stops someone: the raid line goes up at once and stays for 10 minutes.
function alarm(guildId, minutes = ALARM_MINUTES) {
  alarms.set(guildId, Date.now() + minutes * 60000);
  refresh();
}
function start(client) {
  if (running) clearInterval(running.timer);
  running = { client, turn: 0, lastShown: 0, pending: null, timer: null };
  show();
  running.timer = setInterval(() => { running.turn++; show(); }, TICK_MS);
  client.on('guildMemberAdd', refresh);
  client.on('guildMemberRemove', refresh);
}

module.exports = { loadConfig, loadMessages, pickGuild, formatStatus, toBold, numbers, alertsFor, pick, start, refresh, alarm, streamUrl, rushLimit, ORDER, KINDS };
