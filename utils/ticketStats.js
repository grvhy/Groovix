// Ticket analytics: every ticket opened, closed, reopened and deleted, and every attempt by a hoster to act on a
// ticket of a service that is not theirs. Daily totals are kept for good; the detailed list keeps the newest 3,000.
// Saved in storage/ticketstats.json through utils/store.js. Nothing here may ever throw: a count that cannot be
// saved is skipped and the ticket action carries on.
const store = require('./store');

const KINDS = ['opened', 'closed', 'reopened', 'deleted', 'blocked'];
const MAX_EVENTS = 3000;
const DAY = 86400000;

function dayKey(when = Date.now()) {
  const zone = (process.env.FOOTER_TIMEZONE || '').trim() || 'Europe/London';
  const make = timeZone => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(when));
  try { return make(zone); } catch { return make('Europe/London'); }
}
function load() {
  const d = store.read('ticketstats', () => ({})) || {};
  if (!d.days || typeof d.days !== 'object') d.days = {};
  if (!Array.isArray(d.events)) d.events = [];
  return d;
}
function bump(d, at, type, kind, ms = null) {
  const key = dayKey(at);
  const day = d.days[key] || (d.days[key] = {});
  const row = day[type] || (day[type] = {});
  row[kind] = (row[kind] || 0) + 1;
  if (kind === 'closed' && Number.isFinite(ms) && ms >= 0) { row.closeMs = (row.closeMs || 0) + ms; row.closeN = (row.closeN || 0) + 1; }
}
// The first time: tickets saved before analytics existed are counted from their own dates, so the numbers do not start at zero.
function seed(d) {
  if (d.seeded) return false;
  try {
    const T = require('./tickets');
    const saved = T.load();
    const count = (t, gone) => {
      if (!t || !t.type || !t.createdAt) return;
      bump(d, t.createdAt, t.type, 'opened');
      if (t.closedAt) bump(d, t.closedAt, t.type, 'closed', t.closedAt - t.createdAt);
      if (gone) bump(d, t.closedAt || t.createdAt, t.type, 'deleted');
    };
    for (const t of Object.values(saved.tickets)) count(t, false);
    for (const t of saved.history) count(t, true);
  } catch { /* nothing saved yet */ }
  d.seeded = Date.now();
  return true;
}
// kind: opened | closed | reopened | deleted | blocked. details: { type, number, channelId, by, ownerId, action, reason, ms }
function record(kind, details = {}) {
  try {
    if (!KINDS.includes(kind) || !details.type) return false;
    const d = load();
    seed(d);
    const at = Date.now();
    bump(d, at, details.type, kind, details.ms);
    d.events.push({ at, kind, type: details.type, number: details.number ?? null, channelId: details.channelId || null, by: details.by || null,
      ownerId: details.ownerId || null, action: details.action || null, reason: details.reason || null, ms: Number.isFinite(details.ms) ? details.ms : null });
    if (d.events.length > MAX_EVENTS) d.events = d.events.slice(-MAX_EVENTS);
    store.write('ticketstats', d);
    return true;
  } catch { return false; }
}
// Totals for a period. days: 1 = today, 7, 30, or 0 for all time. service: a ticket type or 'all'.
function summary({ days = 0, service = 'all' } = {}) {
  const d = load();
  if (seed(d)) { try { store.write('ticketstats', d); } catch { /* counted again next time */ } }
  const from = days > 0 ? dayKey(Date.now() - (days - 1) * DAY) : '';
  const total = { opened: 0, closed: 0, reopened: 0, deleted: 0, blocked: 0, closeMs: 0, closeN: 0 };
  const byType = {};
  for (const [key, day] of Object.entries(d.days)) {
    if (key < from) continue;
    for (const [type, row] of Object.entries(day)) {
      if (service !== 'all' && type !== service) continue;
      const mine = byType[type] || (byType[type] = { opened: 0, closed: 0, reopened: 0, deleted: 0, blocked: 0, closeMs: 0, closeN: 0 });
      for (const k of Object.keys(total)) { const n = Number(row[k]) || 0; total[k] += n; mine[k] += n; }
    }
  }
  return { ...total, averageCloseMs: total.closeN ? Math.round(total.closeMs / total.closeN) : null, byType };
}
// Newest first.
function recent(kind, { limit = 15, service = 'all', days = 0 } = {}) {
  const since = days > 0 ? Date.now() - days * DAY : 0;
  return load().events.filter(e => e.kind === kind && e.at >= since && (service === 'all' || e.type === service)).slice(-limit).reverse();
}
const duration = (ms) => {
  if (!Number.isFinite(ms) || ms === null) return 'No data yet';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`;
};

module.exports = { KINDS, record, summary, recent, duration, dayKey };
