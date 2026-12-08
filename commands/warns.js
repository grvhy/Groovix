// /warns: read a member's warnings, take one off, or clear them all. Removals are logged with a reason.
// Staff only: Owner, Co-Owner, Admin and Moderator.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const W = require('../utils/warnings');
const { modOnly } = require('../utils/access');
const { reasonOf, withReason, logModeration } = require('../utils/modlog');
const { footer } = require('../utils/branding');

const eph = { flags: 64 };
const data = new SlashCommandBuilder()
  .setName('warns')
  .setDescription('See or remove a member\'s warnings.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .setDMPermission(false)
  .addSubcommand(s => s.setName('list').setDescription('Show a member\'s warnings.')
    .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true)))
  .addSubcommand(s => withReason(s.setName('remove').setDescription('Take one warning off a member\'s record.')
    .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true))
    .addIntegerOption(o => o.setName('id').setDescription('The warning ID shown in /warns list').setRequired(true).setMinValue(1)), 'removing it'))
  .addSubcommand(s => withReason(s.setName('clear').setDescription('Remove every warning from a member\'s record.')
    .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true)), 'clearing them'));

module.exports = {
  data,
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const user = interaction.options.getUser('user');

    if (sub === 'list') {
      const rows = W.list(guild.id, user.id);
      const embed = new EmbedBuilder().setColor(0xfee75c).setTitle('Warnings')
        .setDescription(rows.length
          ? `**Member:** <@${user.id}>\n**Total:** ${rows.length}\n\n${rows.slice(-15).reverse().map(w => `**ID \`${w.id}\`** | <t:${Math.floor(w.at / 1000)}:f> | by <@${w.by}>\n${w.reason}`).join('\n\n')}${rows.length > 15 ? `\n\n-# Showing the newest 15 of ${rows.length}.` : ''}`.slice(0, 4000)
          : `<@${user.id}> has no warnings.`);
      try { embed.setFooter(footer(interaction.client, 'Warnings')).setTimestamp(); } catch { /* shown without a footer */ }
      return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] }, ...eph });
    }

    const reason = reasonOf(interaction);
    if (sub === 'remove') {
      const gone = W.remove(guild.id, user.id, interaction.options.getInteger('id'));
      if (!gone) return interaction.reply({ content: `<@${user.id}> has no warning with that ID. Check \`/warns list\`.`, allowedMentions: { parse: [] }, ...eph });
      await interaction.reply({ content: `**Removed warning \`${gone.id}\`** from <@${user.id}>. They now have ${W.list(guild.id, user.id).length}.`, allowedMentions: { parse: [] }, ...eph });
      return logModeration(guild, { action: 'settings', type: 'settings', title: 'Warning removed', color: 0x57f287, target: user, moderator: interaction.user, reason,
        fields: [{ name: 'Warning ID', value: `\`${gone.id}\`` }, { name: 'It was for', value: gone.reason }], say: `removed a warning from <@${user.id}>` });
    }
    const n = W.clear(guild.id, user.id);
    if (!n) return interaction.reply({ content: `<@${user.id}> has no warnings to clear.`, allowedMentions: { parse: [] }, ...eph });
    await interaction.reply({ content: `**Cleared ${n} warning${n === 1 ? '' : 's'}** from <@${user.id}>.`, allowedMentions: { parse: [] }, ...eph });
    return logModeration(guild, { action: 'settings', type: 'settings', title: 'Warnings cleared', color: 0x57f287, target: user, moderator: interaction.user, reason,
      fields: [{ name: 'Warnings removed', value: String(n) }], say: `cleared ${n} warning${n === 1 ? '' : 's'} from <@${user.id}>` });
  },
};
