// Staff-only review, including members who have left or been banned.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const H = require('../utils/memberHistory');
const { modOnly } = require('../utils/access');
const { footer } = require('../utils/branding');
const { parseWhen } = require('../utils/logbook');
const views = new Map();
const SIZE = 5;
const eph = { flags: 64 };
const LABELS = { warning: 'Warning', removed: 'Removed message', timeout: 'Timeout', ban: 'Ban', kick: 'Kick', untimeout: 'Timeout removed', unban: 'Unban' };
function page(interaction, filters, pageNo) {
  const rows = H.list(interaction.guild.id, filters.userId, filters);
  const pages = Math.max(1, Math.ceil(rows.length / SIZE));
  const at = Math.min(Math.max(0, pageNo), pages - 1);
  const summary = `**Member:** <@${filters.userId}> | **Events:** ${rows.length} | **Page:** ${at + 1}/${pages}`;
  const lines = rows.slice(at * SIZE, at * SIZE + SIZE).map(r => {
    const who = r.by ? `<@${r.by}>` : 'Actor not recorded';
    const detail = String(r.detail || '').slice(0, 180);
    return `**${LABELS[r.type]}** | <t:${Math.floor(r.at / 1000)}:F>\n**By:** ${who}\n**Reason:** ${r.reason.slice(0, 350)}${detail ? `\n${detail}` : ''}${r.incident ? `\n-# Incident ID: ${r.incident}${r.undone ? ' — undone' : ''}` : ''}`;
  });
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Member moderation history')
    .setDescription(`${summary}\n\n${lines.length ? lines.join('\n\n') : 'No retained records match.'}\n\n-# Retained bot records only; older or unobserved events may be unavailable.`)
    .setFooter(footer(interaction.client, 'Moderation History')).setTimestamp();
  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('modhistory:prev').setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
    new ButtonBuilder().setCustomId('modhistory:next').setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(at >= pages - 1));
  return { at, payload: { embeds: [embed], components: pages > 1 ? [buttons] : [], allowedMentions: { parse: [] } } };
}
module.exports = {
  data: new SlashCommandBuilder().setName('modhistory').setDescription('Review a member’s warnings, removed messages, timeouts and bans.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages).setDMPermission(false)
    .addUserOption(o => o.setName('user').setDescription('Member or former member').setRequired(true))
    .addStringOption(o => o.setName('event').setDescription('Filter by action').addChoices(...H.TYPES.map(value => ({ name: LABELS[value], value }))))
    .addStringOption(o => o.setName('from').setDescription('Start: today, 7d, 24h or 09/12/2026 12:00'))
    .addStringOption(o => o.setName('to').setDescription('End: same formats as from')),
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused !== null) return interaction.reply({ content: refused, ...eph });
    const user = interaction.options.getUser('user');
    if (user === null) return interaction.reply({ content: 'Choose a member.', ...eph });
    const filters = { userId: user.id };
    const type = interaction.options.getString('event');
    if (type !== null) filters.type = type;
    for (const key of ['from', 'to']) {
      const raw = interaction.options.getString(key);
      if (raw === null) continue;
      const parsed = parseWhen(raw, { end: key === 'to' });
      if (parsed === null) return interaction.reply({ content: `I could not read the ${key} time. Use today, 7d, 24h or a date and time.`, ...eph });
      filters[key] = parsed;
    }
    if (filters.from !== undefined && filters.to !== undefined && filters.from > filters.to) return interaction.reply({ content: 'The start must be before the end.', ...eph });
    await interaction.deferReply(eph);
    const first = page(interaction, filters, 0);
    const reply = await interaction.editReply(first.payload);
    if (reply?.id) views.set(reply.id, { filters, at: first.at, by: interaction.user.id, until: Date.now() + 600000 });
    for (const [id, v] of views) { if (v.until < Date.now()) views.delete(id); }
  },
  async button(interaction) {
    const refused = modOnly(interaction);
    if (refused !== null) return interaction.reply({ content: refused, ...eph });
    const v = views.get(interaction.message?.id);
    if (!v || v.until < Date.now() || v.by !== interaction.user.id) return interaction.reply({ content: 'This review has closed. Run /modhistory again.', ...eph });
    const next = page(interaction, v.filters, v.at + (interaction.customId === 'modhistory:next' ? 1 : -1));
    v.at = next.at;
    return interaction.update(next.payload);
  },
  page,
};
