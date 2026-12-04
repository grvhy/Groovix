// On start-up: make sure the verification message is in the verify channel.
const { Events } = require('discord.js');
const { ensurePanel } = require('../utils/verify');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    for (const guild of client.guilds.cache.values()) {
      const note = await ensurePanel(guild).catch(error => `Could not post the verification message: ${error.message}`);
      xeonLog('INFO', `[${guild.name}] ${note}`);
    }
  },
};
