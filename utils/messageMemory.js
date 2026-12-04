// Message memory. Discord tells a bot that a message was deleted, never what it said. So the bot keeps its own
// copy of what members write (who, where, when, the text and the file names) in storage/messages.json, and the
// deleted-message log reads it from there. The copy survives restarts and updates. On start the bot also reads the
// newest messages of every channel it can see, so messages sent while it was off, or before it was added, are
// known too. A message that was already deleted before the bot ever saw it can't be recovered by anyone.
//
// This file is never sent to the Discord backup channel (it is not in the store's NAMES list): members' messages
// stay on the host. Old entries are dropped after MESSAGE_MEMORY_DAYS, and the oldest go first when the total
// passes MESSAGE_MEMORY_MAX. Nothing here may throw.
const { PermissionsBitField } = require('discord.js');
const store = require('./store');

const P = PermissionsBitField.Flags;
const NAME = 'messages';
const SAVE_AFTER_MS = 20000;

const number = (key, fallback, min, max) => { const n = parseInt(process.env[key], 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
const enabled = () => !/^(off|false|no|0)$/i.test((process.env.MESSAGE_MEMORY || 'on').trim());
const maxKept = () => number('MESSAGE_MEMORY_MAX', 15000, 100, 200000);
const maxAgeMs = () => number('MESSAGE_MEMORY_DAYS', 30, 1, 365) * 86400000;
const perChannel = () => number('MESSAGE_MEMORY_BACKFILL', 300, 0, 1000);

let memory = null; // Map: message id -> { c: channel, a: author id, n: author name, t: sent at, x: text, f: file names }
let dirty = false;
let timer = null;

function all() {
  if (memory) return memory;
  memory = new Map();
  try {
    const saved = store.read(NAME, () => ({ messages: {} }));
    for (const [id, m] of Object.entries((saved && saved.messages) || {})) if (m && m.c && m.t) memory.set(id, m);
  } catch { /* start empty */ }
  return memory;
}
function trim() {
  const m = all();
  const oldest = Date.now() - maxAgeMs();
  for (const [id, entry] of m) if (entry.t < oldest) { m.delete(id); dirty = true; }
  const over = m.size - maxKept();
  if (over > 0) {
    const byAge = [...m.entries()].sort((a, b) => a[1].t - b[1].t);
    for (const [id] of byAge.slice(0, over)) m.delete(id);
    dirty = true;
  }
}
// Writes the copy to disk now. Called a few seconds after a change, and when the bot stops.
function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!dirty || !memory) return;
  try {
    trim();
    store.writeQuiet(NAME, { messages: Object.fromEntries(memory) });
    dirty = false;
  } catch { /* disk full or read-only: keep it in memory and try again on the next change */ }
}
function touch() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(flush, SAVE_AFTER_MS);
  if (timer.unref) timer.unref();
}

// Discord's own notices ("X pinned a message to this channel", "X joined", "X just boosted"...) are messages
// with no text of their own. This says in words what such a notice was, or returns null for a normal message.
const NOTICES = {
  1: 'added someone to the group', 2: 'removed someone from the group', 3: 'started a call', 4: 'changed the channel name', 5: 'changed the channel icon',
  6: 'pinned a message to this channel', 7: 'joined the server (Discord\'s welcome notice)', 8: 'just boosted the server', 9: 'just boosted the server (Level 1 reached)',
  10: 'just boosted the server (Level 2 reached)', 11: 'just boosted the server (Level 3 reached)', 12: 'followed an announcement channel into this channel',
  14: 'server discovery notice', 15: 'server discovery notice', 16: 'server discovery notice', 17: 'server discovery notice',
  18: 'started a thread', 21: 'thread starter message', 22: 'server setup tip', 24: 'AutoMod blocked or flagged a message', 25: 'bought a role subscription',
  27: 'started a Stage', 28: 'ended a Stage', 29: 'became a Stage speaker', 31: 'changed the Stage topic', 32: 'server subscription notice',
  36: 'raid alert switched on', 37: 'raid alert switched off', 38: 'raid reported', 39: 'false alarm reported', 44: 'purchase notice', 46: 'poll result',
};
function systemNote(message) {
  try {
    if (!message || !message.system) return null;
    const who = (message.author && (message.author.username || message.author.tag)) || 'Someone';
    const what = NOTICES[message.type];
    return what ? `${message.type === 6 ? '📌 ' : ''}${who} ${what}` : `A Discord system notice from ${who}`;
  } catch { return null; }
}

const inLogs = channel => { try { return require('./serverlogs').inLogs(channel); } catch { return false; } };
// What is worth keeping from one message. Bots (and webhooks) are left out: their deletes are not logged.
function shape(message) {
  if (!message || !message.id || !message.guildId || !message.author || message.author.bot) return null;
  if (message.system) {
    const note = systemNote(message);
    if (!note) return null;
    const notice = { c: message.channelId, a: message.author.id, n: message.author.tag || message.author.username || 'unknown', t: message.createdTimestamp || Date.now(), x: '', s: note };
    if (message.reference && message.reference.messageId) notice.r = message.reference.messageId;
    return notice;
  }
  const files = message.attachments && message.attachments.size ? [...message.attachments.values()].map(a => String(a.name || 'file')).slice(0, 10) : [];
  const text = String(message.content || '').slice(0, 4000);
  const extra = [];
  if (message.stickers && message.stickers.size) extra.push(...[...message.stickers.values()].map(s => `sticker: ${s.name}`));
  if (message.poll && message.poll.question) extra.push(`poll: ${message.poll.question.text || ''}`);
  if (!text && !files.length && !extra.length) return null;
  const entry = { c: message.channelId, a: message.author.id, n: message.author.tag || message.author.username || 'unknown', t: message.createdTimestamp || Date.now(), x: text };
  if (files.length) entry.f = files;
  if (extra.length) entry.e = extra;
  return entry;
}
// Keeps (or refreshes, after an edit) one message. Returns true when it was kept.
function remember(message) {
  try {
    if (!enabled() || !message || inLogs(message.channel)) return false;
    const entry = shape(message);
    if (!entry) return false;
    const m = all();
    const old = m.get(message.id);
    if (old && old.x === entry.x && String(old.f) === String(entry.f)) return true;
    m.set(message.id, entry);
    touch();
    if (m.size > maxKept() * 1.1) trim();
    return true;
  } catch { return false; }
}
// The saved copy of a message, or null: { channelId, authorId, authorName, sentAt, text, files, extra }.
function recall(id) {
  try {
    const m = all().get(String(id));
    return m ? { channelId: m.c, authorId: m.a, authorName: m.n, sentAt: m.t, text: m.x || '', files: m.f || [], extra: m.e || [], notice: m.s || null, about: m.r || null } : null;
  } catch { return null; }
}
function forget(id) {
  try { if (all().delete(String(id))) touch(); } catch { /* nothing to forget */ }
}
const size = () => { try { return all().size; } catch { return 0; } };

// Start-up: read the newest messages of every channel the bot can see. A channel whose newest message is
// already known is skipped, so a normal restart costs almost nothing. Returns a note for the log.
async function backfill(guild) {
  if (!enabled()) return 'Message memory is switched off (MESSAGE_MEMORY=off).';
  const want = perChannel();
  if (!want) return `Message memory: ${size().toLocaleString('en-US')} message(s) remembered. Reading old messages on start is off.`;
  const me = guild.members.me;
  const oldest = Date.now() - maxAgeMs();
  let channels = 0; let added = 0; let skipped = 0;
  for (const channel of guild.channels.cache.values()) {
    try {
      if (!channel.isTextBased || !channel.isTextBased() || !channel.messages || inLogs(channel)) continue;
      const can = me && channel.permissionsFor(me);
      if (!can || !can.has(P.ViewChannel) || !can.has(P.ReadMessageHistory)) continue;
      if (channel.lastMessageId && all().has(channel.lastMessageId)) { skipped++; continue; }
      let before; let left = want;
      while (left > 0) {
        const batch = await channel.messages.fetch({ limit: Math.min(100, left), ...(before ? { before } : {}), cache: false });
        if (!batch.size) break;
        let known = 0;
        for (const message of batch.values()) {
          if (message.createdTimestamp < oldest) continue;
          if (all().has(message.id)) known++;
          else if (remember(message)) added++;
        }
        left -= batch.size;
        before = batch.last().id;
        // Stop at the first page that reaches messages already known, or the age limit.
        if (batch.size < 100 || known > 0 || batch.last().createdTimestamp < oldest) break;
      }
      channels++;
    } catch { /* a channel that can't be read is skipped */ }
  }
  flush();
  return `Message memory: ${size().toLocaleString('en-US')} message(s) remembered${added ? `, ${added.toLocaleString('en-US')} read from ${channels} channel(s) just now` : ''}${skipped ? `, ${skipped} channel(s) already up to date` : ''}.`;
}

process.on('exit', flush);

module.exports = { NAME, enabled, systemNote, remember, recall, forget, size, backfill, flush, maxKept, perChannel };
