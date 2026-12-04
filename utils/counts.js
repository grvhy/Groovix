// /counts: compares what the bot has saved (vouch counts, ticket numbers) with what the server itself shows,
// and lets the owner or an admin correct the differences.
//  - Checking changes nothing.
//  - "Correct all" only ever raises a number. Lowering one must be picked by hand from the list.
//  - Every correction is saved in storage/counts.json with who did it and the numbers before and after,
//    so /counts undo can put the last one back and /counts history can show them.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, PermissionsBitField } = require('discord.js');
const store = require('./store');
const V = require('./vouches');
const T = require('./tickets');
const { footer } = require('./branding');
const { isTrusted } = require('./protect');

const FOOTER = 'Counts';
const KEEP = 50;
const MAX_LINES = 25;

// Who may check and correct: the server owner, the operator and trusted IDs, and anyone with Administrator.
function mayManage(guild, member) {
  if (!guild || !member) return false;
  return isTrusted(guild, member.id) || !!member.permissions?.has?.(PermissionsBitField.Flags.Administrator);
}

function load() {
  const d = store.read('counts', () => ({}));
  if (!Array.isArray(d.log)) d.log = [];
  return d;
}

const savedVouches = () => new Map(V.sortedCounts());
const rowId = row => `${row.kind}:${row.key}`;
const nameOf = (guild, row) => {
  if (row.kind === 'ticket') return row.label;
  if (String(row.key).startsWith('r')) return `@${guild.roles.cache.get(String(row.key).slice(1))?.name || row.key}`;
  const member = guild.members.cache?.get?.(row.key);
  return member ? `@${member.displayName || member.user?.username || row.key}` : `User ${row.key}`;
};
const mentionOf = row => (row.kind === 'ticket' ? `**${row.label}**` : V.mentionOf(row.key));
const num = (row, n) => (row.kind === 'ticket' ? `#${String(n).padStart(4, '0')}` : String(n));

// status: ok (same), low (saved is lower than the server), high (saved is higher), hand (set by hand with /setvouchcount)
function statusOf(saved, found, hand) {
  if (saved === found) return 'ok';
  if (hand !== null && hand === saved) return 'hand';
  return saved < found ? 'low' : 'high';
}

// Reads the server and returns { rows, scanned, vouchChannelId }. Changes nothing.
async function compare(guild) {
  const rows = [];
  const fromChannel = await V.countFromChannel(guild);
  if (fromChannel) {
    const saved = savedVouches();
    for (const key of new Set([...saved.keys(), ...fromChannel.counts.keys()])) {
      const row = { kind: 'vouch', key, saved: saved.get(key) || 0, found: fromChannel.counts.get(key) || 0 };
      row.status = statusOf(row.saved, row.found, V.setByHand(key));
      rows.push(row);
    }
    rows.sort((a, b) => b.found - a.found || a.key.localeCompare(b.key));
  }
  for (const t of await T.counterReport(guild)) {
    rows.push({ kind: 'ticket', key: t.typeKey, label: t.label, saved: t.saved, found: t.found, status: statusOf(t.saved, t.found, null) });
  }
  return { guildId: guild.id, rows, scanned: fromChannel ? fromChannel.scanned : 0, vouchChannelId: fromChannel ? fromChannel.channelId : null };
}
const mismatches = report => report.rows.filter(r => r.status === 'low' || r.status === 'high');
const tooLow = report => report.rows.filter(r => r.status === 'low');

function currentValue(guild, row) {
  return row.kind === 'ticket' ? T.getCounter(guild.id, row.key) : (savedVouches().get(row.key) || 0);
}
function setValue(guild, row, value) {
  if (row.kind === 'ticket') T.setCounter(guild.id, row.key, value);
  else V.setVouchCount(row.key, value, { byHand: false });
}

// Sets the chosen rows to the server's numbers and saves who did it. Returns the saved entry (or null when nothing changed).
function apply(guild, rows, by, reason = null) {
  const changes = [];
  for (const row of rows) {
    const from = currentValue(guild, row);
    if (from === row.found) continue;
    setValue(guild, row, row.found);
    changes.push({ kind: row.kind, key: row.key, label: row.label || null, from, to: row.found });
  }
  if (!changes.length) return null;
  const d = load();
  const entry = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, guildId: guild.id, at: Date.now(), by: by.id, byTag: by.tag || null, reason, changes, undoneAt: null, undoneBy: null };
  d.log.push(entry);
  if (d.log.length > KEEP) d.log = d.log.slice(-KEEP);
  store.write('counts', d);
  return entry;
}

// Puts the numbers of the last correction back. A number that has moved on since (a new vouch, a new ticket) is
// left alone, so nothing counted after the correction is lost. Returns { entry, restored, skipped } or null.
function undo(guild, by) {
  const d = load();
  const entry = [...d.log].reverse().find(e => e.guildId === guild.id && !e.undoneAt);
  if (!entry) return null;
  const restored = []; const skipped = [];
  for (const change of entry.changes) {
    if (currentValue(guild, change) !== change.to) { skipped.push(change); continue; }
    setValue(guild, change, change.from);
    restored.push(change);
  }
  entry.undoneAt = Date.now(); entry.undoneBy = by.id;
  store.write('counts', d);
  return { entry, restored, skipped };
}
const history = guildId => load().log.filter(e => e.guildId === guildId).reverse();

// ---- what staff see ----
const changeLine = c => `${mentionOf(c)}: ${num(c, c.from)} → **${num(c, c.to)}**`;
function capped(lines) {
  return lines.length > MAX_LINES ? [...lines.slice(0, MAX_LINES), `…and ${lines.length - MAX_LINES} more`] : lines;
}
function section(rows) {
  const same = rows.filter(r => r.status === 'ok').length;
  const lines = [];
  for (const r of rows.filter(x => x.status === 'low')) lines.push(`⬆️ ${mentionOf(r)}: saved **${num(r, r.saved)}**, server **${num(r, r.found)}**`);
  for (const r of rows.filter(x => x.status === 'high')) lines.push(`⬇️ ${mentionOf(r)}: saved **${num(r, r.saved)}**, server **${num(r, r.found)}**`);
  for (const r of rows.filter(x => x.status === 'hand')) lines.push(`✋ ${mentionOf(r)}: **${num(r, r.saved)}** set by hand (server shows ${num(r, r.found)})`);
  return [`✅ ${same} match${same === 1 ? 'es' : ''}`, ...capped(lines)].join('\n');
}
function reportPayload(client, report, id) {
  const wrong = mismatches(report); const low = tooLow(report);
  const vouches = report.rows.filter(r => r.kind === 'vouch'); const tickets = report.rows.filter(r => r.kind === 'ticket');
  const embed = new EmbedBuilder().setColor(wrong.length ? 0xfee75c : 0x57f287).setFooter(footer(client, FOOTER))
    .setDescription([
      '## Count check',
      wrong.length ? `**${wrong.length}** saved number${wrong.length === 1 ? ' does' : 's do'} not match the server. Nothing has been changed yet.` : 'Everything I have saved matches the server. Nothing to correct.',
    ].join('\n'))
    .addFields(
      { name: 'Vouches', value: report.vouchChannelId ? `<#${report.vouchChannelId}> • ${report.scanned} messages read\n${section(vouches)}`.slice(0, 1024) : 'I could not find the vouches channel, so vouches were not checked.' },
      { name: 'Ticket numbers', value: section(tickets).slice(0, 1024) },
    );
  if (wrong.length) {
    embed.addFields({ name: 'What the buttons do', value: [
      '⬆️ saved is **too low**: **Correct all** raises these to the server\'s number.',
      '⬇️ saved is **higher**: usually because old messages were deleted. These are only lowered if you pick them from the list.',
      'Every correction is logged and can be put back with `/counts undo`.',
    ].join('\n') });
  }
  const components = [];
  if (wrong.length) {
    const guild = client.guilds?.cache?.get?.(report.guildId);
    const options = wrong.slice(0, 25).map(r => ({
      label: `${guild ? nameOf(guild, r) : (r.label || r.key)}`.slice(0, 100),
      description: `${r.kind === 'ticket' ? 'Ticket number' : 'Vouches'}: ${num(r, r.saved)} → ${num(r, r.found)}${r.status === 'high' ? ' (lowers it)' : ''}`.slice(0, 100),
      value: rowId(r),
    }));
    components.push(new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder().setCustomId(`ct:pick:${id}`).setPlaceholder('Pick exactly which ones to correct').setMinValues(1).setMaxValues(options.length).addOptions(options)));
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ct:low:${id}`).setLabel(`Correct all too low (${low.length})`).setEmoji('⬆️').setStyle(ButtonStyle.Success).setDisabled(!low.length),
      new ButtonBuilder().setCustomId(`ct:keep:${id}`).setLabel('Keep saved numbers').setStyle(ButtonStyle.Secondary),
    ));
  }
  return { embeds: [embed], components };
}
function historyEmbed(client, entries) {
  const lines = entries.slice(0, 10).map((e) => {
    const head = `<t:${Math.floor(e.at / 1000)}:f> by <@${e.by}>${e.undoneAt ? ` • ↩️ put back by <@${e.undoneBy}>` : ''}`;
    return `${head}\n${capped(e.changes.map(changeLine)).slice(0, 6).join('\n')}${e.changes.length > 6 ? `\n…and ${e.changes.length - 6} more` : ''}`;
  });
  return new EmbedBuilder().setColor(0x5865f2).setFooter(footer(client, FOOTER))
    .setDescription(`## Count corrections\n${lines.length ? lines.join('\n\n') : 'No count has been corrected yet.'}`.slice(0, 4096));
}

// A report waits here until a button is pressed (15 minutes at most).
const pending = new Map();
function hold(report) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  pending.set(id, report);
  setTimeout(() => pending.delete(id), 15 * 60000).unref?.();
  return id;
}
function take(id) { const report = pending.get(id); pending.delete(id); return report || null; }

module.exports = { FOOTER, mayManage, compare, mismatches, tooLow, apply, undo, history, rowId, changeLine, reportPayload, historyEmbed, hold, take };
