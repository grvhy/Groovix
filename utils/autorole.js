// /autorole: roles for many members at once, and roles that last a set time.
//   bulk add / bulk remove   gives a role to, or takes it from, everyone in a target group
//   temp add                 gives a role and takes it away again after the duration
//   temp remove              takes a role away and gives it back after the duration
//   revoke                   ends a temp role early
// Temp roles are saved (storage/autorole.json, part of the backup), so they end on time after a restart.
// Safety: a role that carries a staff permission can never be handed out here, nor can a role above the bot's or
// the staff member's own; bulk never touches Member, Unverified or the level roles.
const { PermissionsBitField } = require('discord.js');
const store = require('./store');

const P = PermissionsBitField.Flags;
const env = (key, fallback = '') => (process.env[key] || fallback).trim();
const POWER = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.BanMembers, P.KickMembers, P.ModerateMembers,
  P.ManageMessages, P.MentionEveryone, P.ManageGuildExpressions, P.ManageNicknames, P.ManageThreads, P.ManageEvents, P.ViewAuditLog, P.MuteMembers, P.DeafenMembers, P.MoveMembers];
const MIN_MS = 60 * 1000;
const MAX_MS = 366 * 86400000;
const MAX_TRIES = 5;
const TARGETS = { everyone: 'Everyone', humans: 'Members (not bots)', bots: 'Bots', role: 'Everyone with a role', norole: 'Everyone without a role' };

let db = null;
function load() {
  if (db) return db;
  let d = {};
  try { d = store.read('autorole', () => ({})) || {}; } catch { d = {}; }
  if (!Array.isArray(d.temps)) d.temps = [];
  d.nextId = Math.max(1, Number(d.nextId) || 1);
  db = d;
  return db;
}
const save = () => { try { store.write('autorole', load()); } catch { /* kept in memory, saved on the next change */ } };
const reset = () => { db = null; };

// Why this role can't be used, or null when it can. bulk = the stricter rules for a mass change.
function refuse(guild, role, staffMember, { bulk = false, giving = true } = {}) {
  if (!role) return 'I could not find that role.';
  if (role.id === guild.id) return '`@everyone` is not a role that can be given or taken.';
  if (role.managed) return `**${role.name}** belongs to a bot or to Discord (boosters, integrations), so it can't be given or taken by hand.`;
  const me = guild.members.me;
  if (!me.permissions.has(P.ManageRoles)) return 'I need the **Manage Roles** permission.';
  if (me.roles.highest.comparePositionTo(role) <= 0) return `**${role.name}** is above my own role, so I can't give or take it. Drag my role above it in Server Settings ➔ Roles.`;
  if (staffMember && staffMember.id !== guild.ownerId && staffMember.roles?.highest && staffMember.roles.highest.comparePositionTo(role) <= 0) return `**${role.name}** is the same as or above your own highest role.`;
  if (giving && POWER.some(flag => role.permissions.has(flag))) return `**${role.name}** carries staff permissions. Staff roles are never handed out by \`/autorole\`: give them by hand in Server Settings.`;
  if (bulk) {
    if ([env('MEMBER_ROLE_ID', '100000000000042000'), env('UNVERIFIED_ROLE_ID', '100000000000059000')].includes(role.id)) return `**${role.name}** is handled by verification, so it is not changed in bulk.`;
    try { const L = require('./levels'); if (L.TIERS.some(t => { const r = L.roleFor(t, guild); return r && r.id === role.id; })) return `**${role.name}** is a level role. Level roles follow XP: use \`/leveladmin sync\`.`; } catch { /* levels are optional */ }
  }
  return null;
}

// Who a bulk change is for.
function pick(members, target, inRole) {
  const all = [...members.values()];
  if (target === 'humans') return all.filter(m => !m.user.bot);
  if (target === 'bots') return all.filter(m => m.user.bot);
  if (target === 'role') return all.filter(m => inRole && m.roles.cache.has(inRole.id));
  if (target === 'norole') return all.filter(m => inRole && !m.roles.cache.has(inRole.id));
  return all;
}
const targetText = (target, inRole) => (target === 'role' ? `everyone with <@&${inRole.id}>` : target === 'norole' ? `everyone without <@&${inRole.id}>` : target === 'humans' ? 'every member (not bots)' : target === 'bots' ? 'every bot' : 'everyone');

// One bulk job per server at a time. Runs in the background; progress is read with status().
const jobs = new Map(); // guildId -> { mode, roleId, total, done, failed, stop, by, startedAt, finished }
const status = guildId => jobs.get(guildId) || null;
const running = guildId => { const j = jobs.get(guildId); return !!j && !j.finished; };
function stop(guildId) { const j = jobs.get(guildId); if (!j || j.finished) return false; j.stop = true; return true; }
async function runBulk(guild, { mode, role, members, by, reason, onDone }) {
  const job = { mode, roleId: role.id, total: members.length, done: 0, failed: 0, skipped: 0, stop: false, by, startedAt: Date.now(), finished: false };
  jobs.set(guild.id, job);
  try {
    for (const member of members) {
      if (job.stop) break;
      const has = member.roles.cache.has(role.id);
      if ((mode === 'add') === has) { job.skipped += 1; continue; }
      try { if (mode === 'add') await member.roles.add(role.id, reason); else await member.roles.remove(role.id, reason); job.done += 1; }
      catch { job.failed += 1; }
    }
  } finally {
    job.finished = true; job.endedAt = Date.now();
    if (typeof onDone === 'function') { try { await onDone(job); } catch { /* the job itself is done */ } }
  }
  return job;
}

// ---- temp roles ----
const temps = guildId => load().temps.filter(t => t.guildId === guildId).sort((a, b) => a.endsAt - b.endsAt);
const find = (guildId, userId, roleId) => load().temps.filter(t => t.guildId === guildId && t.userId === userId && (!roleId || t.roleId === roleId));
function addTemp({ guildId, userId, roleId, mode, ms, by, reason }) {
  const d = load();
  // One timer per member and role: a new one replaces the old.
  d.temps = d.temps.filter(t => !(t.guildId === guildId && t.userId === userId && t.roleId === roleId));
  const temp = { id: d.nextId++, guildId, userId, roleId, mode, endsAt: Date.now() + ms, by: String(by), reason: String(reason || '').slice(0, 300), at: Date.now(), tries: 0 };
  d.temps.push(temp);
  save();
  return temp;
}
function drop(id) { const d = load(); const before = d.temps.length; d.temps = d.temps.filter(t => t.id !== id); if (d.temps.length !== before) save(); }
// Puts things back the way they were before the temp role: a temp-added role is taken, a temp-removed one given.
// Returns 'done', 'gone' (member or role no longer here), or 'failed'.
async function finish(guild, temp, why) {
  const role = guild.roles.cache.get(temp.roleId);
  if (!role) return 'gone';
  const member = guild.members.cache.get(temp.userId) || await guild.members.fetch(temp.userId).catch(() => null);
  if (!member) return 'gone';
  try {
    if (temp.mode === 'add') { if (member.roles.cache.has(role.id)) await member.roles.remove(role.id, why); }
    else if (!member.roles.cache.has(role.id)) await member.roles.add(role.id, why);
    return 'done';
  } catch { return 'failed'; }
}
// Ends every temp role whose time is up. Called on a timer and once on start. Returns what happened, for the log.
async function sweep(client, now = Date.now()) {
  const out = [];
  for (const temp of [...load().temps]) {
    if (temp.endsAt > now) continue;
    const guild = client.guilds.cache.get(temp.guildId);
    if (!guild) continue;
    const result = await finish(guild, temp, `Groovix: temp role ended (${temp.mode === 'add' ? 'given' : 'taken'} by ${temp.by})`);
    if (result === 'failed') {
      temp.tries = (temp.tries || 0) + 1;
      if (temp.tries < MAX_TRIES) { save(); continue; }
    }
    drop(temp.id);
    out.push({ temp, result });
    if (result !== 'gone') {
      try {
        await require('./modlog').logModeration(guild, { action: 'role', title: result === 'done' ? 'Temp role ended' : 'Temp role could not be ended', color: result === 'done' ? 0x5865f2 : 0xed4245,
          targetId: temp.userId, moderator: client.user, reason: result === 'done' ? 'The time ran out' : 'I could not change the role after 5 tries (check my role is above it)',
          fields: [{ name: 'Role', value: `<@&${temp.roleId}>` }, { name: 'Set by', value: `<@${temp.by}>` }],
          say: result === 'done' ? `${temp.mode === 'add' ? 'took' : 'gave back'} the temp role <@&${temp.roleId}> ${temp.mode === 'add' ? 'from' : 'to'} <@${temp.userId}> (time ran out)` : `could not end the temp role <@&${temp.roleId}> of <@${temp.userId}>` });
      } catch { /* the role change itself is done */ }
    }
  }
  return out;
}

// For /healthcheck: [{ level, text }].
function health(guild) {
  const out = [];
  const mine = temps(guild.id);
  const stuck = mine.filter(t => (t.tries || 0) > 0);
  const lost = mine.filter(t => !guild.roles.cache.has(t.roleId));
  if (!guild.members.me.permissions.has(P.ManageRoles)) out.push({ level: 'fail', text: '`/autorole` needs the **Manage Roles** permission.' });
  if (stuck.length) out.push({ level: 'warn', text: `${stuck.length} temp role(s) could not be ended yet (my role must be above the role). I keep trying.` });
  if (lost.length) out.push({ level: 'warn', text: `${lost.length} temp role(s) point at a role that no longer exists. \`/autorole revoke\` clears them.` });
  if (!out.length) out.push({ level: 'ok', text: mine.length ? `${mine.length} temp role(s) running, all on time.` : '`/autorole` is ready (no temp roles running).' });
  return out;
}

module.exports = { TARGETS, MIN_MS, MAX_MS, POWER, refuse, pick, targetText, runBulk, status, running, stop, temps, find, addTemp, drop, finish, sweep, health, reset, load };
