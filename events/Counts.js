// The buttons and the list under /counts check: correct the chosen numbers, log it, and post a fresh backup.
const { Events } = require('discord.js');
const C = require('../utils/counts');
const { logModeration } = require('../utils/modlog');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.inCachedGuild() || !(interaction.isButton() || interaction.isStringSelectMenu())) return;
    if (!interaction.customId.startsWith('ct:')) return;
    const [, action, id] = interaction.customId.split(':');
    const guild = interaction.guild;
    if (!C.mayManage(guild, interaction.member)) {
      return interaction.reply({ content: 'Only the server owner and admins can correct the counts.', flags: 64 });
    }
    const report = C.take(id);
    if (!report) return interaction.update({ content: 'That check is too old. Run `/counts check` again.', embeds: [], components: [] });
    if (action === 'keep') return interaction.update({ content: 'Kept the saved numbers. Nothing was changed.', embeds: [], components: [] });

    const rows = action === 'pick' ? C.mismatches(report).filter(r => interaction.values.includes(C.rowId(r))) : C.tooLow(report);
    await interaction.deferUpdate();
    const entry = C.apply(guild, rows, interaction.user, report.reason || null);
    if (!entry) return interaction.editReply({ content: 'Those numbers already match the server. Nothing was changed.', embeds: [], components: [] });
    const lines = entry.changes.map(C.changeLine);
    await logModeration(guild, {
      action: 'settings', type: 'settings', title: 'Counts corrected', emoji: '🧮', color: 0xfee75c, moderator: interaction.user, reason: report.reason,
      fields: [{ name: `Corrected (${lines.length})`, value: lines.join('\n').slice(0, 1000), inline: false }],
    });
    await require('../utils/backup').upload(interaction.client, true).catch(() => false);
    return interaction.editReply({
      content: `🧮 Corrected ${lines.length} number(s):\n${lines.slice(0, 20).join('\n')}${lines.length > 20 ? `\n…and ${lines.length - 20} more` : ''}\nPut them back with \`/counts undo\`.`.slice(0, 2000),
      embeds: [], components: [],
    });
  },
};
