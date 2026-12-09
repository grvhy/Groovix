// Formal warnings. Each warning is saved with who gave it, why and when (storage/warnings.json, part of the backup),
// posted in the security log through logModeration, and sent to the member privately when their messages are open.
// Reaching WARN_TIMEOUT_AT warnings (3 by default, 0 = off) times the member out for WARN_TIMEOUT_MINUTES (60).
const store = require('./store');
const { setting } = require('./protect');

const num = (name, fallback, min, max) => { const raw = setting(name).trim(); const n = Number(raw); return raw !== '' && Number.isFinite(n) && n >= min ? Math.min(n, max) : fallback; };
const timeoutAt = () => num('WARN_TIMEOUT_AT', 3, 0, 50);
const timeoutMinutes = () => num('WARN_TIMEOUT_MINUTES', 60, 1, 40320);
const KEEP = 50; // warnings kept per member

let db = null;
function load() {
  if (db) return db;
  let d = {};
  try { d = store.read('warnings', () => ({})) || {}; } catch { d = {}; }
  if (!d.guilds || typeof d.guilds !== 'object') d.guilds = {};
  d.nextId = Math.max(1, Number(d.nextId) || 1);
  db = d;
  return db;
}
const save = () => store.write('warnings', load());
function rows(guildId, userId) {
  const d = load();
  if (!d.guilds[guildId]) d.guilds[guildId] = {};
  if (!Array.isArray(d.guilds[guildId][userId])) d.guilds[guildId][userId] = [];
  return d.guilds[guildId][userId];
}

// Newest last.
const list = (guildId, userId) => [...rows(guildId, userId)];
function add(guildId, userId, { by, reason, at = Date.now() }) {
  const d = load();
  const warning = { id: d.nextId++, by: String(by), reason: String(reason || 'No reason given').slice(0, 500), at };
  const mine = rows(guildId, userId);
  mine.push(warning);
  if (mine.length > KEEP) mine.splice(0, mine.length - KEEP);
  save();
  return { warning, total: mine.length };
}
function remove(guildId, userId, id) {
  const mine = rows(guildId, userId);
  const index = mine.findIndex(w => w.id === Number(id));
  if (index === -1) return null;
  const [gone] = mine.splice(index, 1);
  save();
  return gone;
}
function clear(guildId, userId) {
  const mine = rows(guildId, userId);
  const n = mine.length;
  if (n) { mine.length = 0; save(); }
  return n;
}
// True when this many warnings means a timeout is due (on the limit, and on every warning after it).
const timeoutDue = total => timeoutAt() > 0 && total >= timeoutAt();
function reset() { db = null; }

module.exports = { list, add, remove, clear, timeoutAt, timeoutMinutes, timeoutDue, reset };
