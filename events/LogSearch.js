// Previous / Next under a /logs search result.
const { Events } = require('discord.js');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('logs:') || !interaction.guild) return;
    try { await require('../commands/logs').button(interaction); }
    catch (error) { botLog('ERROR', `Log search button failed: ${error.message}`); }
  },
};
