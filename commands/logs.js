// /logs: search and review everything Groovix has logged.
//   /logs search    filter by event type, slash command, user and time range; page through the results
//   /logs counters  how many of each kind of entry every log has had
// Each kind of entry counts on its own (utils/logbook.js), so "Timeout Event #004" is the fourth timeout.
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const logbook = require('../utils/logbook');
const { footer } = require('../utils/branding');

const PER_PAGE = 10;
const OPEN_MS = 10 * 60 * 1000;
const eph = { flags: 64 };
const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const GROUPS = Object.entries(logbook.GROUP_LABELS);
const views = new Map(); // reply message id -> { filters, page, by, until }

function describe(f) {
  const parts = [];
  if (f.type) parts.push(`**Type:** ${f.type}`);
  if (f.command) parts.push(`**Command:** /${String(f.command).replace(/^\/+/, '')}`);
  if (f.userId) parts.push(`**User:** <@${f.userId}>`);
  if (f.group) parts.push(`**Log:** ${logbook.GROUP_LABELS[f.group] || f.group}`);
  if (f.from) parts.push(`**From:** <t:${Math.floor(f.from / 1000)}:f>`);
  if (f.to) parts.push(`**To:** <t:${Math.floor(f.to / 1000)}:f>`);
  return parts.length ? parts.join(' | ') : '**Everything logged**';
}
function line(guildId, i) {
  const where = i.ch && i.msg ? ` [Open](https://discord.com/channels/${guildId}/${i.ch}/${i.msg})` : '';
  const who = i.by ? ` by <@${i.by}>` : '';
  const about = (i.users || []).length ? ` about ${i.users.slice(0, 3).map(id => `<@${id}>`).join(' ')}` : '';
  const title = i.title && i.title.toLowerCase() !== String(i.type).toLowerCase() ? ` ${cut(i.title, 60)}` : '';
  const incident = i.inc ? ` (incident \`${i.inc}\`)` : '';
  const head = i.cn ? `**${logbook.channelLabel(i.grp, i.cn)}** | ${logbook.label(i.type, i.n)}` : `**${logbook.label(i.type, i.n)}**`;
  return `${head}${title}${incident}\n<t:${Math.floor(i.t / 1000)}:f>${who}${about}${where}`;
}
function page(interaction, filters, pageNo) {
  const found = logbook.search(interaction.guild.id, filters);
  const pages = Math.max(1, Math.ceil(found.length / PER_PAGE));
  const at = Math.min(Math.max(0, pageNo), pages - 1);
  const rows = found.slice(at * PER_PAGE, at * PER_PAGE + PER_PAGE);
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Log search')
    .setDescription(cut(`${describe(filters)}\n**Found:** ${found.length.toLocaleString('en-GB')} | **Page:** ${at + 1} of ${pages}\n\n${rows.length ? rows.map(i => line(interaction.guild.id, i)).join('\n\n') : 'Nothing logged matches these filters.'}`, 4000))
    .setFooter(footer(interaction.client, 'Logs')).setTimestamp();
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('logs:prev').setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
    new ButtonBuilder().setCustomId('logs:next').setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(at >= pages - 1));
  return { payload: { embeds: [embed], components: pages > 1 ? [row] : [], allowedMentions: { parse: [] } }, at, total: found.length };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('logs')
    .setDescription('Search and review logged events.')
    .setDMPermission(false)
    .addSubcommand(s => s.setName('search').setDescription('Find logged events by type, command, user and time.')
      .addStringOption(o => o.setName('type').setDescription('Event type, for example Timeout, Ban, Link, Profile').setAutocomplete(true))
      .addStringOption(o => o.setName('command').setDescription('A slash command, for example ban or giveaway').setAutocomplete(true))
      .addUserOption(o => o.setName('user').setDescription('Who did it, or who it was about'))
      .addStringOption(o => o.setName('from').setDescription('Start: today, yesterday, 7d, 24h, 01/12/2026 or 01/12/2026 18:30'))
      .addStringOption(o => o.setName('to').setDescription('End: same formats as from'))
      .addStringOption(o => o.setName('log').setDescription('Only one log').addChoices(...GROUPS.map(([value, name]) => ({ name, value })))))
    .addSubcommand(s => s.setName('counters').setDescription('Show the count of every kind of logged event.')),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    const known = logbook.known(interaction.guild.id);
    const pool = focused.name === 'command' ? known.commands : known.types;
    const typed = String(focused.value || '').toLowerCase().replace(/^\/+/, '');
    return interaction.respond(pool.filter(v => v.toLowerCase().includes(typed)).slice(0, 25).map(v => ({ name: focused.name === 'command' ? `/${v}` : v, value: v })));
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'counters') {
      const totals = logbook.totals();
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Log counters').setFooter(footer(interaction.client, 'Logs')).setTimestamp();
      if (!totals.length) embed.setDescription('Nothing has been counted yet. Every kind of log entry gets its own counter the first time it happens.');
      const byGroup = new Map();
      for (const t of totals) { if (!byGroup.has(t.group)) byGroup.set(t.group, []); byGroup.get(t.group).push(t); }
      for (const [group, rows] of [...byGroup].slice(0, 25)) {
        embed.addFields({ name: `${logbook.GROUP_LABELS[group] || group}${logbook.currentIn(group) ? ` | ${logbook.channelLabel(group, logbook.currentIn(group))}` : ''}`, value: cut(rows.map(r => `**${r.type}:** ${r.count.toLocaleString('en-GB')}`).join('\n'), 1024) });
      }
      return interaction.reply({ embeds: [embed], ...eph });
    }
    const filters = {};
    const type = interaction.options.getString('type'); if (type) filters.type = type.trim();
    const command = interaction.options.getString('command'); if (command) filters.command = command.trim();
    const user = interaction.options.getUser('user'); if (user) filters.userId = user.id;
    const group = interaction.options.getString('log'); if (group) filters.group = group;
    for (const key of ['from', 'to']) {
      const raw = interaction.options.getString(key);
      if (!raw) continue;
      const when = logbook.parseWhen(raw, { end: key === 'to' });
      if (when === null) return interaction.reply({ content: `**I could not read the \`${key}\` time.** Use \`today\`, \`yesterday\`, \`7d\`, \`24h\`, \`01/12/2026\` or \`01/12/2026 18:30\`.`, ...eph });
      filters[key] = when;
    }
    if (filters.from && filters.to && filters.from > filters.to) return interaction.reply({ content: '**The start is after the end.** Swap `from` and `to`.', ...eph });
    const first = page(interaction, filters, 0);
    await interaction.reply({ ...first.payload, ...eph });
    const reply = await interaction.fetchReply().catch(() => null);
    if (reply?.id) {
      views.set(reply.id, { filters, page: first.at, by: interaction.user.id, until: Date.now() + OPEN_MS });
      for (const [id, v] of views) if (v.until < Date.now()) views.delete(id);
    }
    return first;
  },

  // Previous / Next under a search result.
  async button(interaction) {
    const view = views.get(interaction.message?.id);
    if (!view || view.until < Date.now() || view.by !== interaction.user.id) {
      return interaction.reply({ content: 'This search has closed. Run `/logs search` again.', ...eph });
    }
    view.page += interaction.customId === 'logs:next' ? 1 : -1;
    const next = page(interaction, view.filters, view.page);
    view.page = next.at;
    return interaction.update(next.payload);
  },
};
