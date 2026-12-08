// The Confirm and Cancel buttons under a /autorole bulk preview.
const { Events } = require('discord.js');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('ar:')) return;
    try { await require('../commands/autorole').button(interaction); }
    catch (error) {
      try { botLog('ERROR', `Auto role button failed: ${error.message}`); } catch { /* logging never stops the bot */ }
      if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That did not work. Run the command again.', flags: 64 }).catch(() => {});
    }
  },
};
