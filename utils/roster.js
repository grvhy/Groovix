// Who has left the server. Leaderboards (vouches, XP, weekly, monthly, messages, reactions) leave these members
// out so an active member takes the place, but nothing they earned is deleted: when they join again they are back
// on the boards exactly where they were. Saved in storage/roster.json, part of the backup. Nothing here may throw.
const store = require('./store');

let db = null;
function load() {
  if (db) return db;
  let d = {};
  try { d = store.read('roster', () => ({})) || {}; } catch { d = {}; }
  if (!d.left || typeof d.left !== 'object') d.left = {};
  db = d;
  return db;
}
function save() { try { store.write('roster', load()); } catch { /* still right in memory */ } }
function leftIn(guildId) {
  const d = load();
  if (!d.left[guildId] || typeof d.left[guildId] !== 'object') d.left[guildId] = {};
  return d.left[guildId];
}

// True unless this member is known to have left. With no server given, nobody is hidden.
const here = (guildId, userId) => !guildId || !leftIn(guildId)[String(userId)];
function markLeft(guildId, userId, at = Date.now()) {
  const list = leftIn(guildId);
  if (list[userId]) return false;
  list[userId] = at;
  save();
  return true;
}
function markBack(guildId, userId) {
  const list = leftIn(guildId);
  if (!list[userId]) return false;
  delete list[userId];
  save();
  return true;
}
const leftCount = guildId => Object.keys(leftIn(guildId)).length;

// Everyone who has something on a leaderboard.
function tracked() {
  const ids = new Set();
  try { for (const id of require('./levels').memberIds()) ids.add(id); } catch { /* levels not in use */ }
  try { for (const [id] of require('./vouches').sortedCounts()) ids.add(id); } catch { /* no vouches yet */ }
  return ids;
}

// Start-up: compare the boards with the server's real member list. Only done when Discord handed over the full
// list: a partial list would hide members who are still here.
async function sync(guild) {
  try {
    if (guild.members.cache.size < guild.memberCount) await guild.members.fetch().catch(() => {});
    if (guild.members.cache.size < guild.memberCount) return 'Leaderboard members: I could not read the full member list, so nobody was hidden or put back this time.';
    const list = leftIn(guild.id);
    const ids = tracked();
    let hidden = 0; let back = 0;
    for (const id of ids) {
      if (!/^\d{15,22}$/.test(id)) continue; // a role that collects vouches, not a person
      const present = guild.members.cache.has(id);
      if (present && list[id]) { delete list[id]; back++; }
      if (!present && !list[id]) { list[id] = Date.now(); hidden++; }
    }
    for (const id of Object.keys(list)) if (!ids.has(id)) delete list[id]; // nothing on any board: no need to remember
    if (hidden || back) save();
    return hidden || back ? `Leaderboard members: ${hidden} member(s) who left are hidden from the boards, ${back} who came back are shown again. Their stats were kept.` : null;
  } catch { return null; }
}

function reset() { db = null; }

module.exports = { here, markLeft, markBack, leftCount, sync, reset };
