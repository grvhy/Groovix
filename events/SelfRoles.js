// The buttons under the self role messages: press to get the role, press again to give it back.
const { Events, MessageFlags } = require('discord.js');
const SelfRoles = require('../utils/selfroles');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('sr:') || !interaction.guild) return;
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const text = await SelfRoles.toggle(interaction.member, interaction.customId.split(':')[2]);
      await interaction.editReply({ content: text, allowedMentions: { parse: [] } });
    } catch (error) {
      xeonLog('ERROR', `Self role button failed: ${error.message}`);
      await interaction.editReply({ content: 'That did not work. Please try again.' }).catch(() => {});
    }
  },
};
