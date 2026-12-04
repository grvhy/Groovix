// On start-up: connect the server logs (members, roles, messages, channels, voice, server changes, commands).
// The log channels themselves are created by the start-up steps in StartupSync.js.
const { Events } = require('discord.js');
const { attach } = require('../utils/serverlogs');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    const n = attach(client);
    if (n) xeonLog('INFO', `Server logs are watching ${n} kinds of activity.`);
  },
};
