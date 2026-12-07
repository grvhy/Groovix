// The buttons under the Hoster Roles message: a hoster picks the Stealth Server they own, or clears their picks.
const { Events, MessageFlags } = require('discord.js');
const Hosters = require('../utils/hosterIcons');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('hr:') || !interaction.guild) return;
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const text = await Hosters.toggle(interaction.member, interaction.customId.slice(3));
      await interaction.editReply({ content: text, allowedMentions: { parse: [] } });
    } catch (error) {
      botLog('ERROR', `Hoster role button failed: ${error.message}`);
      await interaction.editReply({ content: 'That did not work. Please try again.' }).catch(() => {});
    }
  },
};
