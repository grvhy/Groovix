// On start-up: make sure the spam trap message (with the live "Trapped" count) is in the spam trap channel.
const { Events } = require('discord.js');
const { ensurePanel, channelId } = require('../utils/honeypot');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    for (const guild of require('../utils/home').guilds(client)) {
      if (!guild.channels.cache.has(channelId())) continue;
      const note = await ensurePanel(guild).catch(error => `Could not post the spam trap message: ${error.message}`);
      botLog('INFO', `[${guild.name}] ${note}`);
    }
  },
};
