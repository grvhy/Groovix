// Verify button and the quick human check.
const { Events } = require('discord.js');
const { handleButton } = require('../utils/verify');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('vf:') || !interaction.inCachedGuild()) return;
    try { await handleButton(interaction); }
    catch (error) {
      botLog('ERROR', `Verification failed: ${error.message}`);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: 'Something went wrong. Please press Verify again.', flags: 64 }).catch(() => {});
      }
    }
  },
};
