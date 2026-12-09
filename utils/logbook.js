// The log book. Two things live here:
//  1. Counters: every kind of log entry has its own number, per log channel ("Timeout Event #004" in the security
//     log, "/ban Event #012" in the command log). Saved in storage/logcounters.json and part of the backup, so a
//     restart, an update or a lost host never restarts or skips a number.
//  2. The journal: one short line per entry (type, command, who did it, who it was about, when, where the message
//     is) so /logs search can filter by event type, command, user and time range. Kept on the host only.
// Nothing here may throw: a log that can't be numbered is still posted.
const store = require('./store');

const KEEP = 20000; // newest journal lines kept
const COUNTERS = 'logcounters';
const JOURNAL = 'logjournal';

// What an incident's action is called in the footer.
const ACTION_TYPES = {
  honeypot: 'Spam Trap', ban: 'Ban', kick: 'Kick', timeout: 'Timeout', untimeout: 'Untimeout', unban: 'Unban',
  blacklist: 'Blacklist', unblacklist: 'Unblacklist', wipe: 'Message Wipe', mass: 'Mass Action', raid: 'Anti-Raid',
  spam: 'Spam', nuke: 'Anti-Nuke', settings: 'Settings', undo: 'Undo', warn: 'Warning', lock: 'Lockdown', unlock: 'Unlock', role: 'Role',
};
// The name of the log channel each group is shown as in /logs.
const GROUP_LABELS = {
  security: 'Security Logs', members: 'Member Logs', roles: 'Role Logs', messages: 'Message Logs', channels: 'Channel Logs',
  voice: 'Voice Logs', server: 'Server Logs', commands: 'Command Logs', tickets: 'Ticket Logs', giveaways: 'Giveaway Logs', health: 'Health Check',
};

// Works out the event type of one entry from where it goes and what it says.
function typeFor({ group, kind, title, action, command } = {}) {
  if (command) return `/${String(command).replace(/^\/+/, '')}`;
  const t = String(title || '');
  if (group === 'security') {
    if (/link/i.test(t)) return 'Link';
    if (/webhook/i.test(t) && action !== 'honeypot') return 'Webhook';
    if (ACTION_TYPES[action]) return ACTION_TYPES[action];
    return kind || 'Security';
  }
  if (/timeout removed|untimed|timeout lifted/i.test(t)) return 'Untimeout';
  if (/timed out/i.test(t)) return 'Timeout';
  if (/unbanned/i.test(t)) return 'Unban';
  if (/banned/i.test(t)) return 'Ban';
  if (/kicked/i.test(t)) return 'Kick';
  if (group === 'members') {
    if (/joined|left/i.test(t)) return 'Member';
    if (/nickname|avatar|profile|username|display name|banner|bio|status/i.test(t)) return 'Profile';
  }
  return kind || 'Log';
}

let counters = null;
let journal = null;
let counterTimer = null;
let journalTimer = null;

function loadCounters() {
  if (counters) return counters;
  let d = {};
  try { d = store.read(COUNTERS, () => ({})) || {}; } catch { d = {}; }
  if (!d.counts || typeof d.counts !== 'object') d.counts = {};
  counters = d;
  return counters;
}
// First run of v1.6.3: the security incidents saved by earlier versions are added to the journal, with the event
// number they were posted with, so /logs search covers them too.
function seed(d) {
  d.seeded = true;
  try {
    const incidents = require('./incidents');
    const saved = store.read('incidents', () => ({})) || {};
    const plain = text => String(text || '').replace(/[^\x20-\x7E]/g, '').trim();
    const old = (Array.isArray(saved.items) ? saved.items : []).filter(i => !i.event).map((i) => {
      const item = { i: 0, t: i.t, g: i.guildId, grp: 'security', type: typeFor({ group: 'security', title: plain(i.title), action: incidents.actionOf(i) }), n: Number(i.id) || 0, title: plain(i.title).slice(0, 120), inc: Number(i.id) || 0 };
      if (i.by) item.by = String(i.by);
      if (i.userId && i.userId !== i.by) item.users = [String(i.userId)];
      return item;
    });
    if (!old.length) return;
    d.items = [...old, ...d.items].sort((a, b) => a.t - b.t).slice(-KEEP);
    d.items.forEach((item, index) => { item.i = index + 1; });
    d.nextId = d.items.length + 1;
    d.dirty = true;
  } catch { /* the journal simply starts empty */ }
}
function loadJournal() {
  if (journal) return journal;
  let d = {};
  try { d = store.read(JOURNAL, () => ({})) || {}; } catch { d = {}; }
  if (!Array.isArray(d.items)) d.items = [];
  d.nextId = Math.max(Number(d.nextId) || 1, ...d.items.slice(-50).map(i => (Number(i.i) || 0) + 1));
  journal = d;
  if (!d.seeded) seed(d);
  return journal;
}
function flush() {
  clearTimeout(counterTimer); counterTimer = null;
  clearTimeout(journalTimer); journalTimer = null;
  try { if (counters && counters.dirty) { delete counters.dirty; store.write(COUNTERS, counters); } } catch { /* not fatal */ }
  try { if (journal && journal.dirty) { delete journal.dirty; store.writeQuiet(JOURNAL, journal); } } catch { /* not fatal */ }
}
function later(which) {
  const run = () => { try { flush(); } catch { /* not fatal */ } };
  if (which === 'c' && !counterTimer) { counterTimer = setTimeout(run, 1000); if (counterTimer.unref) counterTimer.unref(); }
  if (which === 'j' && !journalTimer) { journalTimer = setTimeout(run, 3000); if (journalTimer.unref) journalTimer.unref(); }
}
process.on('exit', flush);

const keyOf = (group, type) => `${group || 'log'}:${type}`;

// The next number for this kind of entry in this log. Starts at 1 and never goes back.
function next(group, type) {
  try {
    const d = loadCounters();
    const key = keyOf(group, type);
    const n = (Number(d.counts[key]) || 0) + 1;
    d.counts[key] = n;
    d.dirty = true;
    later('c');
    return n;
  } catch { return 0; }
}
const current = (group, type) => Number(loadCounters().counts[keyOf(group, type)]) || 0;
// Every counter, as [{ group, type, count }], biggest first inside each group.
function totals() {
  return Object.entries(loadCounters().counts).filter(([key]) => !key.endsWith(`:${ALL}`))
    .map(([key, count]) => { const at = key.indexOf(':'); return { group: key.slice(0, at), type: key.slice(at + 1), count: Number(count) || 0 }; })
    .sort((a, b) => a.group.localeCompare(b.group) || b.count - a.count || a.type.localeCompare(b.type));
}

const label = (type, n) => `${type} Event #${String(n).padStart(3, '0')}`;

// The number shown in the footer: one running count for each log channel ("Ticket Events #012").
// The first time it is used it starts from the entries that log has already counted, so it never restarts at 1.
const CHANNEL_NAMES = {
  security: 'Security', members: 'Member', roles: 'Role', messages: 'Message', channels: 'Channel', voice: 'Voice',
  server: 'Server', commands: 'Command', tickets: 'Ticket', giveaways: 'Giveaway', health: 'Health Check',
};
const ALL = '*';
function nextIn(group) {
  try {
    const d = loadCounters();
    const key = keyOf(group, ALL);
    if (d.counts[key] === undefined) {
      // Called after the entry's own counter has moved on, so that one is taken off again.
      const already = Object.entries(d.counts).filter(([k]) => k.startsWith(`${group || 'log'}:`)).reduce((sum, [, v]) => sum + (Number(v) || 0), 0);
      d.counts[key] = Math.max(0, already - 1);
    }
    const n = (Number(d.counts[key]) || 0) + 1;
    d.counts[key] = n;
    d.dirty = true;
    later('c');
    return n;
  } catch { return 0; }
}
const currentIn = group => Number(loadCounters().counts[keyOf(group, ALL)]) || 0;
const channelName = group => CHANNEL_NAMES[group] || 'Log';
const channelLabel = (group, n) => `${channelName(group)} Events #${String(n).padStart(3, '0')}`;

// Adds one line to the journal and returns it. `users` are the people the entry is about.
function record({ guildId, group, type, n, cn = null, command = null, by = null, users = [], title = '', incident = null, reason = null, actorKnown = false, botActor = false, t = Date.now() }) {
  try {
    const d = loadJournal();
    const item = { i: d.nextId++, t, g: guildId, grp: group || 'log', type, n, title: String(title || '').slice(0, 120) };
    if (reason) item.reason = String(reason).slice(0, 500);
    item.actorKnown = actorKnown;
    item.botActor = botActor;
    if (command) item.cmd = String(command).replace(/^\/+/, '');
    if (by) item.by = String(by);
    const about = [...new Set((users || []).map(String).filter(id => /^\d{5,20}$/.test(id) && id !== String(by)))].slice(0, 8);
    if (about.length) item.users = about;
    if (incident) item.inc = Number(incident);
    if (cn) item.cn = Number(cn);
    d.items.push(item);
    if (d.items.length > KEEP) d.items.splice(0, d.items.length - KEEP);
    d.dirty = true;
    later('j');
    return item;
  } catch { return null; }
}
// Remembers where an entry was posted, so a search result can link to the message.
function sent(item, message) {
  try {
    if (!item || !message) return;
    item.ch = message.channelId || message.channel?.id || null;
    item.msg = message.id || null;
    loadJournal().dirty = true;
    later('j');
  } catch { /* the entry is still listed without a link */ }
}

// Newest first. Every filter is optional:
//   type     event type, e.g. "Timeout" (case does not matter)
//   command  a slash command name, with or without the "/"
//   userId   the person who did it or the person it was about
//   group    one log (security, members, commands...)
//   from/to  times in milliseconds
function search(guildId, { type, command, userId, group, from, to } = {}) {
  const wantType = type ? String(type).trim().toLowerCase() : '';
  const wantCmd = command ? String(command).trim().replace(/^\/+/, '').split(/\s+/)[0].toLowerCase() : '';
  return loadJournal().items.filter(i => i.g === guildId
    && (!wantType || String(i.type).toLowerCase() === wantType)
    && (!wantCmd || String(i.cmd || '').toLowerCase() === wantCmd)
    && (!userId || i.by === userId || (i.users || []).includes(userId))
    && (!group || i.grp === group)
    && (!from || i.t >= from) && (!to || i.t <= to)).sort((a, b) => b.i - a.i);
}
// The event types and commands seen so far, for the suggestions in /logs search.
function known(guildId) {
  const types = new Set(); const commands = new Set();
  for (const { type } of totals()) { if (type.startsWith('/')) commands.add(type.slice(1)); else types.add(type); }
  for (const i of loadJournal().items) { if (i.g !== guildId) continue; if (i.cmd) commands.add(i.cmd); else types.add(i.type); }
  return { types: [...types].sort(), commands: [...commands].sort() };
}

// Reads "today", "yesterday", "7d", "24h", "2026-12-01", "01/12/2026" and either date with a time ("01/12/2026 18:30").
// UK dates and UK time. Returns milliseconds, or null when it can't be read. `end` moves a bare date to its last second.
function parseWhen(text, { end = false, now = Date.now() } = {}) {
  const s = String(text || '').trim().toLowerCase();
  if (!s) return null;
  const rel = /^(\d{1,4})\s*(m|min|mins|minutes?|h|hrs?|hours?|d|days?|w|weeks?)(\s*ago)?$/.exec(s);
  if (rel) {
    const unit = rel[2][0] === 'm' ? 60000 : rel[2][0] === 'h' ? 3600000 : rel[2][0] === 'd' ? 86400000 : 604800000;
    return now - Number(rel[1]) * unit;
  }
  const tz = process.env.LOG_TIMEZONE || 'Europe/London';
  const parts = ms => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .formatToParts(new Date(ms)).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
  // The moment a wall-clock time happens in the server's timezone.
  const at = (y, mo, d, h, mi, sec) => {
    const guess = Date.UTC(y, mo - 1, d, h, mi, sec);
    const p = parts(guess);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
    return guess - (shown - guess);
  };
  let y; let mo; let d; let rest = '';
  if (s === 'now') return now;
  if (s === 'today' || s === 'yesterday') {
    const p = parts(s === 'today' ? now : now - 86400000);
    y = p.year; mo = p.month; d = p.day;
  } else {
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/.exec(s);
    const uk = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(.*)$/.exec(s);
    if (iso) { y = Number(iso[1]); mo = Number(iso[2]); d = Number(iso[3]); rest = iso[4]; }
    else if (uk) { d = Number(uk[1]); mo = Number(uk[2]); y = Number(uk[3]); rest = uk[4]; }
    else return null;
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  rest = rest.trim().replace(/^[t,]\s*/, '');
  if (!rest) return end ? at(y, mo, d, 23, 59, 59) : at(y, mo, d, 0, 0, 0);
  const time = /^(\d{1,2})[:.](\d{2})$/.exec(rest);
  if (!time || Number(time[1]) > 23 || Number(time[2]) > 59) return null;
  return at(y, mo, d, Number(time[1]), Number(time[2]), end ? 59 : 0);
}

// For tests: forget what is in memory so the files are read again.
function reset() { flush(); counters = null; journal = null; }

module.exports = { ACTION_TYPES, GROUP_LABELS, CHANNEL_NAMES, KEEP, typeFor, next, current, nextIn, currentIn, channelName, channelLabel, totals, label, record, sent, search, known, parseWhen, flush, reset };
