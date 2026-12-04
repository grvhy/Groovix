// The pop-up forms of /rules edit, /rules add and /rules text: save the wording and redraw the rules message.
const { Events, PermissionsBitField } = require('discord.js');
const rules = require('../utils/rules');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isModalSubmit() || !interaction.customId.startsWith('rules:')) return;
    try {
      if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) { await interaction.reply({ content: 'Only admins can change the rules.', flags: 64 }); return; }
      const { apply } = require('../commands/rules');
      const [, kind, at] = interaction.customId.split(':');
      const text = id => interaction.fields.getTextInputValue(id).trim();
      const now = rules.current();
      await interaction.deferReply({ flags: 64 });
      if (kind === 'text') { await interaction.editReply(await apply(interaction, { ...now, intro: text('intro'), reminder: text('reminder') }, 'Introduction and reminder updated')); return; }
      const rule = { name: text('name'), value: text('value') };
      const list = [...now.rules];
      const index = Math.max(0, Math.min(Number(at) || 0, list.length));
      if (kind === 'edit') {
        if (!list[index]) { await interaction.editReply(`There is no rule ${index + 1} any more.`); return; }
        list[index] = rule;
      } else list.splice(index, 0, rule);
      await interaction.editReply(await apply(interaction, { ...now, rules: list }, `${kind === 'edit' ? `Rule ${index + 1} edited` : 'Rule added'}: ${rule.name.slice(0, 100)}`));
    } catch (error) {
      xeonLog('ERROR', `Rules form failed: ${error.message}`);
      if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That did not work. Please try again.', flags: 64 }).catch(() => {});
    }
  },
};
