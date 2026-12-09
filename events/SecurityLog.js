// On start-up: make sure the security log channel exists in the Server Logs category.
const { Events } = require('discord.js');
const { securityChannel } = require('../utils/incidents');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    for (const guild of require('../utils/home').guilds(client)) {
      const ch = await securityChannel(guild).catch(() => null);
      botLog(ch ? 'INFO' : 'WARN', ch
        ? `[${guild.name}] Security log channel: #${ch.name}`
        : `[${guild.name}] Could not create the security log channel. I need Manage Channels and access to the Server Logs category.`);
    }
  },
};
