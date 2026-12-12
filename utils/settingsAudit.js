// Settings audit log: who changed a protection setting, when, and its value before and after.
// Kept in storage/settingsaudit.json (backed up with everything else) and read with /security audit.
// Written by /security set|reset, /antiraid set|reset, /antinuke set|reset and by the bot's own one-time changes.
const store = require('./store');
const STORE = 'settingsaudit';
const KEEP = 1000;
const PAGE = 8;

function load() {
  const d = store.read(STORE, () => ({ n: 0, entries: [] })) || {};
  if (!Array.isArray(d.entries)) d.entries = [];
  if (!Number.isInteger(d.n)) d.n = d.entries.length;
  return d;
}
// change: { guildId, by (user ID, or null for the bot itself), byName, area, key, label, before, after, reason }
// Returns the saved entry, or null when nothing changed. Never throws: a failed note must not undo the change.
function record(change) {
  try {
    if (String(change.before) === String(change.after)) return null;
    const d = load();
    d.n += 1;
    const entry = {
      n: d.n, at: Date.now(), guildId: change.guildId || null, by: change.by || null, byName: change.byName || (change.by ? null : 'Groovix'),
      area: change.area || 'Protection', key: String(change.key), label: change.label || String(change.key),
      before: String(change.before), after: String(change.after), reason: change.reason ? String(change.reason).slice(0, 500) : null,
    };
    d.entries.push(entry);
    if (d.entries.length > KEEP) d.entries = d.entries.slice(-KEEP);
    store.write(STORE, d);
    announce(entry);
    return entry;
  } catch { return null; }
}
// Each change is also posted in Groovix Security Logs (GROOVIX_LOG_CHANNEL_ID), once the bot is logged in.
let client = null;
function attach(c) { client = c; }
function announce(entry) {
  try {
    if (!client || !entry.guildId) return;
    const guild = client.guilds.cache.get(entry.guildId);
    const ch = guild && require('./health').reportChannel(guild);
    if (!ch) return;
    const { EmbedBuilder } = require('discord.js');
    const embed = new EmbedBuilder().setTitle('Protection setting changed').setDescription(line(entry)).setFooter(require('./branding').footer(client, 'Settings Audit')).setTimestamp(entry.at);
    Promise.resolve(ch.send({ embeds: [embed], allowedMentions: { parse: [] } })).catch(() => {});
  } catch { /* the change is saved either way */ }
}
// Newest first. filter: { guildId, key, by, area }
function list(filter = {}) {
  return load().entries.filter(e => (!filter.guildId || !e.guildId || e.guildId === filter.guildId)
    && (!filter.key || e.key === filter.key) && (!filter.by || e.by === filter.by) && (!filter.area || e.area === filter.area))
    .sort((a, b) => b.n - a.n);
}
function page(filter = {}, number = 1) {
  const rows = list(filter);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(Math.max(1, number || 1), pages);
  return { rows: rows.slice((at - 1) * PAGE, at * PAGE), page: at, pages, total: rows.length };
}
const line = e => [
  `**#${e.n} | ${e.label}**`,
  `\`${e.before}\` → \`${e.after}\``,
  `${e.by ? `<@${e.by}>` : `**${e.byName || 'Groovix'}**`} | <t:${Math.floor(e.at / 1000)}:f> | ${e.area}`,
  e.reason ? `-# Reason: ${e.reason}` : null,
].filter(Boolean).join('\n');
module.exports = { attach, announce, record, list, page, line, PAGE };
