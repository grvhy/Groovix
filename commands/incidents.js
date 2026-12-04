// /incidents: review the server log (moderation actions with reasons, Groovix Shield traps, anti-raid, anti-spam,
// anti-nuke, mass actions, settings changes). The review panel filters by user, action and date,
// and "Export PDF" sends the full, unfiltered audit report.
const {
  SlashCommandBuilder, PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, UserSelectMenuBuilder, AttachmentBuilder,
} = require('discord.js');
const axios = require('axios');
const { TYPES, ACTIONS, actionOf, listIncidents, getIncident, securityChannel, flush } = require('../utils/incidents');
const { buildAuditPdf } = require('../utils/auditPdf');
const { avatarPng } = require('../utils/branding');
const { trappedCount } = require('../utils/honeypot');
const { xeonLog } = require('../utils/logger');
const { canUndo, undoIncident } = require('../utils/undo');
const { isTrusted } = require('../utils/protect');
const { withReason } = require('../utils/modlog');

const PER_PAGE = 10;
const DAY = 86400000;
const COLORS = { raid: 0xed4245, spam: 0xfee75c, nuke: 0xed4245, honeypot: 0xed4245, action: 0xfee75c, mod: 0xeb459e, settings: 0x5865f2 };
const PERIODS = { all: ['All time', 0], '24h': ['Last 24 hours', DAY], '7d': ['Last 7 days', 7 * DAY], '30d': ['Last 30 days', 30 * DAY], '90d': ['Last 90 days', 90 * DAY] };
const cut = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const eph = { flags: 64 };

// "2026-12-03" or "03/12/2026" -> time in milliseconds (start of that day, UTC), or null when it isn't a date.
function parseDate(text) {
  const s = String(text || '').trim();
  let y; let mo; let d;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const uk = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/);
  if (iso) [, y, mo, d] = iso; else if (uk) [, d, mo, y] = uk; else return null;
  const t = Date.UTC(Number(y), Number(mo) - 1, Number(d));
  const date = new Date(t);
  return date.getUTCDate() === Number(d) && date.getUTCMonth() === Number(mo) - 1 ? t : null;
}

function detailEmbed(item) {
  const embed = new EmbedBuilder().setColor(COLORS[item.type] || 0x5865f2)
    .setTitle(cut(`#${item.id} • ${item.title}`, 250))
    .setFooter({ text: `${TYPES[item.type]?.label || 'Incident'} • ${ACTIONS[actionOf(item)].label}` }).setTimestamp(item.t);
  const lines = [];
  if (item.userId) lines.push(`**User:** <@${item.userId}>${item.userTag ? ` (${item.userTag})` : ''} • ${item.userId}`);
  if (item.by) lines.push(`**By:** <@${item.by}>${item.byTag ? ` (${item.byTag})` : ''} • ${item.by}`);
  if (item.reason) lines.push(`**Reason:** ${item.reason}`);
  lines.push(`**When:** <t:${Math.floor(item.t / 1000)}:F> (<t:${Math.floor(item.t / 1000)}:R>)`);
  if (item.undone) lines.push(`**Undone:** by <@${item.undone.by}> <t:${Math.floor(item.undone.t / 1000)}:R>${item.undone.reason ? ` — ${item.undone.reason}` : ''}`);
  else if (canUndo(item)) lines.push(`**Undo:** \`/incidents undo id:${item.id}\` reverses this action.`);
  if (item.text) lines.push('', item.text);
  embed.setDescription(cut(lines.join('\n'), 4000));
  for (const f of (item.fields || []).filter(x => !['User', 'By', 'Reason'].includes(x.name)).slice(0, 20)) embed.addFields({ name: cut(f.name, 250), value: cut(f.value || '-', 1000) });
  return embed;
}

// state: { userId, action, type, period, from, to, page }
function query(guildId, state) {
  const span = PERIODS[state.period]?.[1] || 0;
  return listIncidents(guildId, {
    type: state.type || undefined, userId: state.userId || undefined, action: state.action || undefined,
    from: state.period === 'custom' ? state.from : (span ? Date.now() - span : undefined),
    to: state.period === 'custom' && state.to ? state.to + DAY - 1 : undefined,
  });
}
function filterText(state) {
  const day = t => new Date(t).toISOString().slice(0, 10);
  const when = state.period === 'custom'
    ? `${state.from ? day(state.from) : 'the start'} to ${state.to ? day(state.to) : 'today'}`
    : PERIODS[state.period || 'all'][0];
  return [
    `**User:** ${state.userId ? `<@${state.userId}>` : 'Everyone'}`,
    `**Action:** ${state.action ? ACTIONS[state.action].label : 'All actions'}${state.type ? ` (${TYPES[state.type].label} only)` : ''}`,
    `**Date:** ${when}`,
  ].join(' • ');
}

function panel(guildId, state) {
  const items = query(guildId, state);
  const pages = Math.max(1, Math.ceil(items.length / PER_PAGE));
  state.page = Math.min(Math.max(0, state.page || 0), pages - 1);
  const slice = items.slice(state.page * PER_PAGE, (state.page + 1) * PER_PAGE);
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('🛡️ Incident review')
    .setDescription(`${filterText(state)}\n\n${slice.length
      ? slice.map(i => `\`#${i.id}\` ${TYPES[i.type]?.emoji || '•'} <t:${Math.floor(i.t / 1000)}:R> — **${ACTIONS[actionOf(i)].label}**${i.userId ? ` — <@${i.userId}>` : ''}${i.by ? ` by <@${i.by}>` : ''}${i.undone ? ' ↩️ undone' : ''}${i.reason ? `\n-# ${cut(i.reason, 90)}` : ''}`).join('\n')
      : 'No incidents match these filters.'}`)
    .setFooter({ text: `${items.length} incident${items.length === 1 ? '' : 's'} • Page ${state.page + 1} of ${pages} • Export PDF always contains everything` });

  const userMenu = new UserSelectMenuBuilder().setCustomId('inc_user').setPlaceholder('Filter by user (the person, or the staff member who did it)').setMinValues(0).setMaxValues(1);
  if (state.userId) userMenu.setDefaultUsers(state.userId);
  const components = [
    new ActionRowBuilder().addComponents(userMenu),
    new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('inc_action').setPlaceholder('Filter by moderation action')
      .addOptions({ label: 'All actions', value: 'all', default: !state.action },
        ...Object.entries(ACTIONS).map(([value, a]) => ({ label: a.label, value, default: state.action === value })))),
    new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('inc_period').setPlaceholder('Filter by date')
      .addOptions(...Object.entries(PERIODS).map(([value, [label]]) => ({ label, value, default: (state.period || 'all') === value })),
        ...(state.period === 'custom' ? [{ label: 'The dates typed in the command', value: 'custom', default: true }] : []))),
  ];
  if (slice.length) {
    components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('inc_view').setPlaceholder('Open an incident for the full details')
      .addOptions(slice.map(i => ({ label: cut(`#${i.id} ${i.title}`, 100), description: cut(`${ACTIONS[actionOf(i)].label} • ${new Date(i.t).toUTCString()}`, 100), value: String(i.id) })))));
  }
  components.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('inc_prev').setLabel('Newer').setStyle(ButtonStyle.Secondary).setDisabled(state.page === 0),
    new ButtonBuilder().setCustomId('inc_next').setLabel('Older').setStyle(ButtonStyle.Secondary).setDisabled(state.page >= pages - 1),
    new ButtonBuilder().setCustomId('inc_clear').setLabel('Clear filters').setStyle(ButtonStyle.Secondary)
      .setDisabled(!state.userId && !state.action && !state.type && (state.period || 'all') === 'all'),
    new ButtonBuilder().setCustomId('inc_pdf').setLabel('Export PDF').setEmoji('📄').setStyle(ButtonStyle.Primary)));
  return { embeds: [embed], components };
}

// The full report: every incident for this server, nothing filtered. Returns a file ready to send.
async function exportPdf(guild) {
  flush();
  const client = guild.client;
  const avatar = await axios.get(avatarPng(client, 256), { responseType: 'arraybuffer', timeout: 10000 })
    .then(r => Buffer.from(r.data)).catch(() => null);
  const incidents = listIncidents(guild.id);
  const { buffer, pages } = await buildAuditPdf({
    serverName: (process.env.REPORT_SERVER_NAME || '').trim() || 'Old Gen / Next Gen Services',
    guildId: guild.id, incidents, avatar, trapped: trappedCount(guild.id),
    names: {
      user: id => guild.members.cache.get(id)?.user.tag || client.users.cache.get(id)?.tag || null,
      role: id => guild.roles.cache.get(id)?.name || null,
      channel: id => guild.channels.cache.get(id)?.name || null,
    },
  });
  const name = `groovix-security-audit-${new Date().toISOString().slice(0, 10)}.pdf`;
  return { file: new AttachmentBuilder(buffer, { name }), name, count: incidents.length, pages: pages.length, size: buffer.length };
}
async function sendPdf(interaction) {
  await interaction.deferReply(eph);
  try {
    const out = await exportPdf(interaction.guild);
    if (out.size > 9.5 * 1024 * 1024) return interaction.editReply('The report is too big for Discord to send (over 10 MB).');
    return interaction.editReply({ content: `📄 **${out.name}** — all ${out.count} incident${out.count === 1 ? '' : 's'}, no filters.`, files: [out.file] });
  } catch (error) {
    xeonLog('ERROR', `PDF export failed: ${error.message}`);
    return interaction.editReply('I could not build the PDF. The error is in the bot console.');
  }
}

const actionChoices = Object.entries(ACTIONS).map(([value, a]) => ({ name: a.label, value }));

module.exports = {
  detailEmbed, parseDate, panel, exportPdf,
  data: new SlashCommandBuilder()
    .setName('incidents')
    .setDescription('Review the server log: moderation actions, spam trap bans and security incidents.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('review').setDescription('Open the review panel: filter by user, moderation action and date.')
      .addUserOption(o => o.setName('user').setDescription('Only incidents about (or done by) this person'))
      .addStringOption(o => o.setName('action').setDescription('Only this moderation action').addChoices(...actionChoices))
      .addStringOption(o => o.setName('from').setDescription('From this date, e.g. 2026-12-01').setMaxLength(10))
      .addStringOption(o => o.setName('to').setDescription('Up to and including this date, e.g. 2026-12-31').setMaxLength(10)))
    .addSubcommand(s => s.setName('list').setDescription('Show recent incidents, newest first.')
      .addStringOption(o => o.setName('type').setDescription('Only this kind of incident')
        .addChoices(...Object.entries(TYPES).map(([value, t]) => ({ name: t.label, value }))))
      .addUserOption(o => o.setName('user').setDescription('Only incidents about (or done by) this person')))
    .addSubcommand(s => s.setName('view').setDescription('Show everything recorded for one incident.')
      .addIntegerOption(o => o.setName('id').setDescription('The incident number').setRequired(true).setMinValue(1)))
    .addSubcommand(s => withReason(s.setName('undo').setDescription('Reverse a protective action: unban, remove the timeout or give roles back (Administrators only).')
      .addIntegerOption(o => o.setName('id').setDescription('The incident number (shown in the security log and the review panel)').setRequired(true).setMinValue(1)), 'undoing this'))
    .addSubcommand(s => s.setName('stats').setDescription('Count incidents by kind for the last day, week and overall.'))
    .addSubcommand(s => s.setName('export').setDescription('Send the full audit report as a PDF (every incident, no filters).')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;

    if (sub === 'view') {
      const item = getIncident(guild.id, interaction.options.getInteger('id'));
      return interaction.reply(item ? { embeds: [detailEmbed(item)], ...eph } : { content: 'There is no incident with that number.', ...eph });
    }

    if (sub === 'export') return sendPdf(interaction);

    if (sub === 'undo') {
      const item = getIncident(guild.id, interaction.options.getInteger('id'));
      const owner = interaction.user.id === guild.ownerId;
      if (!owner && !interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
        return interaction.reply({ content: 'Only Administrators can undo a protective action.', ...eph });
      }
      // Someone stopped by anti-nuke gets their roles back only on the word of the owner or a trusted person.
      if (item && item.type === 'nuke' && !isTrusted(guild, interaction.user.id)) {
        return interaction.reply({ content: 'Anti-nuke actions can only be undone by the server owner or a trusted person (`/antinuke status` shows who that is).', ...eph });
      }
      await interaction.deferReply(eph);
      const result = await undoIncident(guild, item, interaction.user, interaction.options.getString('reason'));
      return interaction.editReply({ content: result.message, allowedMentions: { parse: [] } });
    }

    if (sub === 'stats') {
      const all = listIncidents(guild.id);
      const now = Date.now();
      const count = (type, ms) => all.filter(i => i.type === type && (!ms || now - i.t < ms)).length;
      const ch = await securityChannel(guild);
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('🛡️ Security incident totals')
        .setDescription(Object.entries(TYPES).map(([type, t]) =>
          `${t.emoji} **${t.label}:** ${count(type, DAY)} today • ${count(type, 7 * DAY)} this week • ${count(type)} in total`).join('\n') +
          `\n\nLog channel: ${ch ? `<#${ch.id}>` : '⚠️ not found. I need Manage Channels to create it.'}`);
      return interaction.reply({ embeds: [embed], ...eph });
    }

    // review and list both open the panel.
    const state = { userId: interaction.options.getUser('user')?.id || null, action: null, type: null, period: 'all', from: null, to: null, page: 0 };
    if (sub === 'list') state.type = interaction.options.getString('type') || null;
    else {
      state.action = interaction.options.getString('action') || null;
      const fromText = interaction.options.getString('from'); const toText = interaction.options.getString('to');
      state.from = fromText ? parseDate(fromText) : null;
      state.to = toText ? parseDate(toText) : null;
      if ((fromText && state.from === null) || (toText && state.to === null)) {
        return interaction.reply({ content: 'Write dates as year-month-day, for example `2026-12-01`.', ...eph });
      }
      if (state.from !== null && state.to !== null && state.to < state.from) return interaction.reply({ content: 'The "to" date is before the "from" date.', ...eph });
      if (state.from !== null || state.to !== null) state.period = 'custom';
    }

    await interaction.reply({ ...panel(guild.id, state), ...eph });
    const message = await interaction.fetchReply();
    const collector = message.createMessageComponentCollector({ time: 15 * 60000 });
    collector.on('collect', async (i) => {
      try {
        if (i.customId === 'inc_view') {
          const item = getIncident(guild.id, i.values[0]);
          return await i.reply(item ? { embeds: [detailEmbed(item)], ...eph } : { content: 'That incident is no longer saved.', ...eph });
        }
        if (i.customId === 'inc_pdf') return await sendPdf(i);
        if (i.customId === 'inc_user') { state.userId = i.values[0] || null; state.page = 0; }
        else if (i.customId === 'inc_action') { state.action = i.values[0] === 'all' ? null : i.values[0]; state.page = 0; }
        else if (i.customId === 'inc_period') { state.period = i.values[0]; state.page = 0; }
        else if (i.customId === 'inc_clear') Object.assign(state, { userId: null, action: null, type: null, period: 'all', from: null, to: null, page: 0 });
        else if (i.customId === 'inc_next') state.page++;
        else if (i.customId === 'inc_prev') state.page--;
        await i.update(panel(guild.id, state));
      } catch (error) { xeonLog('ERROR', `/incidents panel failed: ${error.message}`); }
    });
    collector.on('end', () => { interaction.editReply({ components: [] }).catch(() => {}); });
  },
};
