// Keeps an eye on verification being done by something other than Groovix.
//  - Another bot gives the Member role (or takes Unverified away): counted per bot and logged in #member-logs,
//    so /healthcheck can say which bot is verifying people instead of Groovix.
//  - Another bot has its own message with buttons in the verify channel: found on start and reported.
//  - A member left holding Member AND Unverified (the other bot only gave one role) would stay locked out of
//    the server, so Unverified is taken off them.
// Saved in storage/verifywatch.json through utils/store.js.
const { AuditLogEvent } = require('discord.js');
const store = require('./store');
const { CFG } = require('./protect');

const STORE = 'verifywatch';
const LOG_EVERY_MS = 6 * 3600000;
const lastLogged = new Map();

const load = () => { const s = store.read(STORE, () => ({})); return { bots: (s && s.bots) || {}, panels: (s && s.panels) || [] }; };
const save = data => { try { store.write(STORE, data); } catch { /* reported by the health check */ } };

const ids = list => (Array.isArray(list) ? list.map(r => r && r.id).filter(Boolean) : []);
// One audit log entry. Returns what was recorded, or null when it has nothing to do with verification.
async function onAudit(entry, guild) {
  if (!entry || !guild || entry.action !== AuditLogEvent.MemberRoleUpdate) return null;
  const by = entry.executorId;
  if (!by || by === guild.client.user.id) return null;
  const added = (entry.changes || []).filter(c => c.key === '$add').flatMap(c => ids(c.new));
  const removed = (entry.changes || []).filter(c => c.key === '$remove').flatMap(c => ids(c.new));
  const gave = added.includes(CFG.memberRole());
  const took = removed.includes(CFG.unverifiedRole());
  if (!gave && !took) return null;
  const user = guild.members.cache.get(by)?.user || guild.client.users.cache.get(by) || await guild.client.users.fetch(by).catch(() => null);
  if (!user || !user.bot) return null; // staff verifying somebody by hand is fine
  const data = load();
  const row = data.bots[by] || { name: user.username, gave: 0, took: 0, first: Date.now() };
  row.name = user.username; row.last = Date.now();
  if (gave) row.gave++;
  if (took) row.took++;
  data.bots[by] = row;
  save(data);
  if (Date.now() - (lastLogged.get(by) || 0) > LOG_EVERY_MS) {
    lastLogged.set(by, Date.now());
    try {
      const logs = require('./serverlogs');
      const text = `<@${by}> (**${user.username}**) ${gave ? 'gave the Member role to' : 'took the Unverified role from'} <@${entry.targetId}>.\nGroovix did not verify this member: another bot is doing the verifying. Run \`/healthcheck\` for what to do.`;
      await logs.post(guild, 'members', 'Verification', logs.entry(0xf1c40f, 'Another bot verified a member', text));
    } catch { /* logging must never stop the bot */ }
  }
  return { botId: by, gave, took };
}

// A member holding both roles sees nothing but the verify channel although they are verified: drop Unverified.
async function tidy(member) {
  if (!member || member.user?.bot) return false;
  if (!member.roles.cache.has(CFG.memberRole()) || !member.roles.cache.has(CFG.unverifiedRole())) return false;
  try { await member.roles.remove(CFG.unverifiedRole(), 'Already has the Member role'); return true; } catch { return false; }
}

// Looks at the verify channel as it is right now: other bots' messages with buttons or menus. What was saved
// before is replaced, so a message that has been deleted, or a bot that has been kicked, stops being reported.
// Messages written by people are never counted, whatever they say. Runs on start and before every /healthcheck.
async function scan(guild) {
  const ch = guild.channels.cache.get(CFG.verifyChannel());
  const data = load();
  if (!ch || !ch.isTextBased?.()) return null;
  const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  if (!recent) return null; // can't look: keep what was known rather than guess
  const here = id => guild.members.cache.has(id);
  data.panels = [...recent.values()].filter(m => m.author?.bot && !m.webhookId && m.author.id !== guild.client.user.id && (m.components || []).length > 0 && here(m.author.id))
    .map(m => ({ botId: m.author.id, name: m.author.username, messageId: m.id, channelId: ch.id }));
  // A bot that has left the server can't verify anybody: its record is dropped.
  for (const id of Object.keys(data.bots)) if (!here(id) && !(await guild.members.fetch(id).catch(() => null))) delete data.bots[id];
  save(data);
  return data.panels.length ? `Verification: ${[...new Set(data.panels.map(p => p.name))].join(', ')} also has a message with buttons in the verify channel.` : null;
}

// For /healthcheck: [level, text] pairs. Call scan(guild) first so this is about the server as it is now.
function report(guild) {
  const data = load();
  const out = [];
  const recent = Object.entries(data.bots).filter(([id, row]) => guild.members.cache.has(id) && Date.now() - (row.last || 0) < 30 * 86400000);
  for (const [id, row] of recent) {
    out.push(['warn', `Another bot, **${row.name}** (<@${id}>), gave the Member role ${row.gave} time(s) and took Unverified away ${row.took} time(s), last <t:${Math.floor(row.last / 1000)}:R>. It is verifying people instead of Groovix. Switch its verification off, or take Manage Roles away from it.`]);
  }
  const panels = data.panels.filter(p => guild.channels.cache.has(p.channelId) && guild.members.cache.has(p.botId));
  for (const name of new Set(panels.map(p => p.name))) out.push(['warn', `**${name}** has its own message with buttons in the verify channel, so new members may be pressing that instead of Groovix's Verify button. Delete that message.`]);
  if (!out.length) out.push(['ok', 'No other bot is verifying members: every Member role in the last 30 days came from Groovix or from staff.']);
  return out;
}

module.exports = { STORE, onAudit, tidy, scan, report };
