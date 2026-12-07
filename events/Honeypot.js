// Groovix Shield: bans anyone who writes in the spam trap channel.
const { Events } = require('discord.js');
const { onMessage } = require('../utils/honeypot');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    await onMessage(message).catch(error => botLog('ERROR', `Spam trap failed: ${error.message}`));
  },
};
