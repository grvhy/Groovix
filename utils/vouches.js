// Vouch counts and sticky note for the vouches channel. Counts are saved in storage/vouches.json
// (see utils/store.js), so they survive restarts, crashes and bot updates.
const { EmbedBuilder } = require('discord.js');
const store = require('./store');
const { avatar } = require('./branding');

function load() {
  const d = store.read('vouches', () => ({ counts: {}, stickyId: null }));
  if (!d.counts || typeof d.counts !== 'object') d.counts = {};
  if (!d.cursors || typeof d.cursors !== 'object') d.cursors = {}; // channelId -> newest message already looked at
  return d;
}
function save(d) { store.write('vouches', d); }

// Accepts IDs written any way: 123, "123", <@&123>, and several separated by commas.
function hosterRoleIds() {
  return (process.env.HOSTER_ROLE_ID || '').match(/\d{15,22}/g) || [];
}
// Checks live roles from Discord (not just memory), then falls back to any role named "Hoster".
async function isHoster(member) {
  if (!member || member.user?.bot) return false;
  const fresh = await member.guild.members.fetch({ user: member.id, force: true }).catch(() => member);
  const ids = hosterRoleIds();
  if (ids.some(id => fresh.roles.cache.has(id))) return true;
  if (fresh.roles.cache.some(r => /hoster/i.test(r.name))) return true;
  if (ids.length === 0 && !fresh.guild.roles.cache.some(r => /hoster/i.test(r.name))) return true;
  return false;
}

// Roles that collect vouches when @mentioned (e.g. Seller). Saved as "r<roleId>".
function vouchRoleIds() {
  return (process.env.VOUCH_ROLE_IDS || '').match(/\d{15,22}/g) || [];
}
const mentionOf = key => String(key).startsWith('r') ? `<@&${String(key).slice(1)}>` : `<@${key}>`;

function addVouch(hosterId) {
  const d = load();
  d.counts[hosterId] = (Number(d.counts[hosterId]) || 0) + 1;
  save(d);
  return d.counts[hosterId];
}

// Sets a hoster's count directly and returns the previous count.
// A count typed in by staff is remembered as "set by hand", so /counts check does not call it a mistake.
function setVouchCount(hosterId, count, { byHand = true } = {}) {
  const d = load();
  if (!d.counts) d.counts = {};
  if (!d.manual || typeof d.manual !== 'object') d.manual = {};
  const old = Number(d.counts[hosterId]) || 0;
  d.counts[hosterId] = Math.max(0, Math.floor(Number(count) || 0));
  if (byHand) d.manual[hosterId] = d.counts[hosterId]; else delete d.manual[hosterId];
  save(d);
  return old;
}
// The count staff typed in for this hoster, or null when it was never set by hand.
function setByHand(hosterId) {
  const n = (load().manual || {})[hosterId];
  return n === undefined ? null : Number(n);
}

function vouchEmbed(voucherId, hosterId, count) {
  return new EmbedBuilder()
    .setColor(0x7b61ff)
    .setDescription(`${mentionOf(hosterId)} now has **${count}** vouch${count === 1 ? '' : 'es'}! Thanks <@${voucherId}> for the vouch! ❤️`);
}

const STICKY_FOOTER = 'Groovix | StickyNote';
const stickyEmbed = client => new EmbedBuilder()
  .setColor(0x5865f2)
  .setDescription(
    '<a:pin:100000000000129000> **How To Vouch!**\n\n' +
    '@mention your hoster and leave a review.\n' +
    '`@alpha.xex 10/10 services`'
  )
  .setFooter({ text: STICKY_FOOTER, iconURL: avatar(client) });
const isSticky = m => m.embeds[0]?.footer?.text === STICKY_FOOTER || m.embeds[0]?.title === '📌 How to vouch'; // also the pre-1.3.0 note

function getVouchChannel(guild) {
  if (!guild) return null;
  const id = (process.env.VOUCH_CHANNEL_ID || '').trim();
  const byId = id && guild.channels.cache.get(id);
  if (byId && byId.isTextBased()) return byId;
  return guild.channels.cache.find(c => c.isTextBased() && !c.isThread() && /vouch/i.test(c.name)) || null;
}

const timers = new Map();
// Removes every old "How to vouch" note the bot posted (looks at the last 100 messages),
// so only one note is ever left, even after restarts or a reset data file.
async function clearOldStickies(channel) {
  const me = channel.client.user.id;
  const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  if (!recent) return;
  const old = recent.filter(m => m.author.id === me && isSticky(m));
  for (const m of old.values()) await m.delete().catch(() => {});
}
function refreshSticky(channel) {
  clearTimeout(timers.get(channel.id));
  timers.set(channel.id, setTimeout(async () => {
    await clearOldStickies(channel);
    const msg = await channel.send({ embeds: [stickyEmbed(channel.client)] }).catch(() => null);
    if (msg) { const n = load(); n.stickyId = msg.id; save(n); }
  }, 3000));
}

// Returns [ [hosterId, count], ... ] highest first, skipping anything that isn't a real number.
// With a server ID, hosters who have left that server are left out (their count is kept for when they return).
function sortedCounts(guildId = null) {
  const d = load();
  const Roster = require('./roster');
  return Object.entries(d.counts || {})
    .map(([id, n]) => [id, Number(n) || 0])
    .filter(([id, n]) => n > 0 && Roster.here(guildId, id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// ---- counting without help ----
// Every message in the vouches channel goes through here, live or while catching up after a restart.
// Returns how many vouches the message added.
async function handleVouchMessage(message, { reply = true } = {}) {
  const hosters = new Map();
  const guild = message.guild;
  const userIds = [...new Set((String(message.content || '').match(/<@!?(\d{15,22})>/g) || []).map(s => s.match(/\d+/)[0]))];
  for (const id of userIds) {
    if (id === message.author.id) continue; // no self-vouches
    const member = message.mentions?.members?.get?.(id) || await guild.members.fetch(id).catch(() => null);
    if (member && await isHoster(member)) hosters.set(id, member);
  }
  const roleIds = vouchRoleIds();
  for (const id of new Set((String(message.content || '').match(/<@&(\d{15,22})>/g) || []).map(s => s.match(/\d+/)[0]))) {
    if (roleIds.includes(id)) hosters.set('r' + id, { id: 'r' + id });
  }
  for (const [key, m] of hosters) {
    const count = addVouch(key);
    if (reply) {
      await message.reply({ embeds: [vouchEmbed(message.author.id, key, count)], allowedMentions: { users: [message.author.id, ...(m.user ? [key] : [])], roles: [], repliedUser: false } }).catch(() => {});
    }
  }
  setCursor(message.channelId, message.id);
  return hosters.size;
}

const newer = (a, b) => (BigInt(a) > BigInt(b) ? a : b);
function setCursor(channelId, messageId) {
  const d = load();
  const now = d.cursors[channelId];
  if (now && newer(now, messageId) === now) return;
  d.cursors[channelId] = messageId; save(d);
}

// What one of my own "now has N vouches" replies says: { key, count } or null.
function readReply(message) {
  const m = String(message.embeds?.[0]?.description || '').match(/^<@(&?)(\d{15,22})> now has \*\*(\d+)\*\* vouch/);
  return m ? { key: (m[1] ? 'r' : '') + m[2], count: Number(m[3]) } : null;
}

async function fetchHistory(channel, { after = null, max = 20000 } = {}) {
  const all = []; let before;
  while (all.length < max) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch || batch.size === 0) break;
    let done = false;
    for (const m of batch.values()) {
      if (after && newer(after, m.id) === after) { done = true; continue; }
      all.push(m);
    }
    before = batch.last().id;
    if (done || batch.size < 100) break;
  }
  return all.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1)); // oldest first
}

// Runs on every start, so the counts are right without anyone touching a command:
//  - Vouches posted while the bot was off are counted and answered, exactly as if it had been on.
//  - If the saved counts are gone altogether, they are rebuilt from the channel: my newest "now has N vouches"
//    reply for each hoster is their count, plus any vouch for them that was never answered.
// Returns { mode: 'caught-up' | 'rebuilt' | 'none', added, scanned }.
async function syncFromChannel(guild) {
  const channel = getVouchChannel(guild);
  if (!channel) return { mode: 'none', added: 0, scanned: 0 };
  const me = guild.client.user.id;
  const d = load();
  const empty = Object.keys(d.counts).length === 0;
  const cursor = d.cursors[channel.id] || null;

  if (!empty && cursor) {
    const missed = await fetchHistory(channel, { after: cursor, max: 2000 });
    const answered = new Set(missed.filter(m => m.author.id === me && m.reference?.messageId).map(m => m.reference.messageId));
    let added = 0;
    for (const m of missed) {
      if (m.author.bot || m.system || answered.has(m.id)) { setCursor(channel.id, m.id); continue; }
      added += await handleVouchMessage(m);
    }
    if (added) refreshSticky(channel);
    return { mode: 'caught-up', added, scanned: missed.length };
  }

  const history = await fetchHistory(channel);
  if (!history.length) return { mode: 'none', added: 0, scanned: 0 };

  if (!empty) {
    // Counts are saved but this version has never looked at the channel: only pick up what was missed since my last reply.
    const answered = new Set();
    let from = -1;
    history.forEach((m, i) => {
      if (m.author.id !== me || !readReply(m)) return;
      from = i;
      if (m.reference?.messageId) answered.add(m.reference.messageId);
    });
    let added = 0;
    for (const m of history.slice(from + 1)) {
      if (m.author.bot || m.system || answered.has(m.id)) continue;
      added += await handleVouchMessage(m);
    }
    setCursor(channel.id, history[history.length - 1].id);
    if (added) refreshSticky(channel);
    return { mode: 'caught-up', added, scanned: history.length };
  }

  // Nothing saved at all: rebuild.
  const totals = await tally(guild, history);
  const fresh = load();
  let added = 0;
  for (const [key, total] of totals) { fresh.counts[key] = total; added += total; }
  fresh.cursors[channel.id] = history[history.length - 1].id;
  save(fresh);
  return { mode: 'rebuilt', added, scanned: history.length };
}

// What the vouches channel itself says each count should be: my newest "now has N vouches" reply for each hoster,
// plus every vouch for them after it that was never answered. Returns Map(hoster -> count). Changes nothing.
async function tally(guild, history) {
  const me = guild.client.user.id;
  const lastReplyAt = new Map(); // hoster -> index of my newest reply about them
  const base = new Map();
  const answered = new Set();
  history.forEach((m, i) => {
    if (m.author.id !== me) return;
    const r = readReply(m);
    if (!r) return;
    base.set(r.key, r.count); lastReplyAt.set(r.key, i);
    if (m.reference?.messageId) answered.add(m.reference.messageId);
  });
  const extra = new Map();
  const roleIds = vouchRoleIds();
  const hosterCache = new Map();
  const hosterCheck = async (id) => {
    if (!hosterCache.has(id)) {
      const member = await guild.members.fetch(id).catch(() => null);
      hosterCache.set(id, !!member && await isHoster(member));
    }
    return hosterCache.get(id);
  };
  for (let i = 0; i < history.length; i++) {
    const m = history[i];
    if (m.author.bot || m.system || answered.has(m.id)) continue;
    const keys = new Set();
    for (const s of String(m.content || '').match(/<@!?(\d{15,22})>/g) || []) {
      const id = s.match(/\d+/)[0];
      if (id !== m.author.id && (base.has(id) || await hosterCheck(id))) keys.add(id);
    }
    for (const s of String(m.content || '').match(/<@&(\d{15,22})>/g) || []) {
      const id = s.match(/\d+/)[0];
      if (roleIds.includes(id)) keys.add('r' + id);
    }
    for (const key of keys) {
      if (lastReplyAt.has(key) && i < lastReplyAt.get(key)) continue; // already inside my last reply's number
      extra.set(key, (extra.get(key) || 0) + 1);
    }
  }
  const totals = new Map();
  for (const key of new Set([...base.keys(), ...extra.keys()])) {
    const total = (base.get(key) || 0) + (extra.get(key) || 0);
    if (total > 0) totals.set(key, total);
  }
  return totals;
}

// Reads the whole vouches channel and returns { counts: Map, scanned }, or null when there is no vouches channel.
async function countFromChannel(guild) {
  const channel = getVouchChannel(guild);
  if (!channel) return null;
  const history = await fetchHistory(channel);
  return { counts: await tally(guild, history), scanned: history.length, channelId: channel.id };
}

module.exports = { vouchRoleIds, mentionOf, getVouchChannel, isHoster, addVouch, setVouchCount, vouchEmbed, refreshSticky, sortedCounts, stickyEmbed, handleVouchMessage, syncFromChannel, readReply, countFromChannel, setByHand };
