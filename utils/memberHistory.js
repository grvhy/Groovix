// Review retained records, not a second database or a copy of deleted message content.
const incidents = require('./incidents');
const warnings = require('./warnings');
const logbook = require('./logbook');
const TYPES = ['warning', 'removed', 'timeout', 'ban', 'kick', 'untimeout', 'unban'];
const field = (i, name) => (i.fields || []).find(f => f.name === name)?.value || '';
function outcomes(i) {
  if (Array.isArray(i.outcomes)) return i.outcomes;
  // Older releases recorded combined actions in the Action/Timeout fields.
  const out = [];
  const action = incidents.actionOf(i);
  const actions = { warn: 'warning', timeout: 'timeout', ban: 'ban', honeypot: 'ban', kick: 'kick', untimeout: 'untimeout', unban: 'unban' };
  if (actions[action]) out.push({ type: actions[action] });
  const detail = field(i, 'Action');
  if (/removed/i.test(i.title || '') && /(?:message|picture|link|scam|spam)/i.test(i.title || '') && /removed/i.test(detail)) out.push({ type: 'removed' });
  if (action === 'warn' && field(i, 'Timeout')) out.push({ type: 'timeout', detail: field(i, 'Timeout') });
  if (/Warned in a private message|warning shown|First warning/i.test(detail) && action !== 'warn') out.push({ type: 'warning' });
  return out;
}
function list(guildId, userId, { type, from, to } = {}) {
  const rows = [];
  const recordedWarnings = new Set();
  const saved = incidents.listIncidents(guildId).filter(i => i.userId === userId);
  for (const i of saved) {
    const id = /\d+/.exec(field(i, 'Warning ID'))?.[0];
    if (id) recordedWarnings.add(Number(id));
    for (const result of outcomes(i)) {
      if (!TYPES.includes(result.type)) continue;
      rows.push({ id: `incident-${i.id}-${result.type}`, type: result.type, at: i.t, by: i.by || i.historyBy || null,
        reason: i.reason || field(i, 'Reason') || 'Reason not recorded',
        detail: result.detail || field(i, 'Action') || i.title,
        incident: i.id, undone: i.undone || null });
    }
  }
  for (const w of warnings.list(guildId, userId)) {
    if (!recordedWarnings.has(w.id)) rows.push({ id: `warning-${w.id}`, type: 'warning', at: w.at, by: w.by, reason: w.reason, detail: `Warning ID ${w.id}` });
  }
  const journalTypes = { Timeout: 'timeout', Ban: 'ban', Kick: 'kick', Untimeout: 'untimeout', Unban: 'unban' };
  for (const i of logbook.search(guildId, { userId, group: 'members' })) {
    const eventType = journalTypes[i.type];
    if (!eventType || !(i.users || []).includes(userId)) continue;
    // Discord echoes bot actions into member logs; the incident remains the authoritative combined record.
    if (rows.some(r => r.type === eventType && Math.abs(r.at - i.t) < 15000 && (i.by === r.by || i.botActor === true))) continue;
    rows.push({ id: `log-${i.i}`, type: eventType, at: i.t, by: i.actorKnown === true ? i.by : null,
      reason: i.reason || 'Discord did not provide a reason', detail: i.title });
  }
  return rows.filter(r => (!type || r.type === type) && (from === undefined || r.at >= from) && (to === undefined || r.at <= to))
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
module.exports = { TYPES, outcomes, list };
