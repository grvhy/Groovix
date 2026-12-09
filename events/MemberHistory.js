const { Events } = require('discord.js');
const { botLog } = require('../utils/logger');
module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('modhistory:') || !interaction.guild) return;
    try { await require('../commands/modhistory').button(interaction); }
    catch (error) { botLog('ERROR', `Member history button failed: ${error.message}`); }
  },
};
