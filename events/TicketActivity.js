// Records the last message time in each open ticket so the inactivity timers know when to act.
const { Events } = require('discord.js');
const T = require('../utils/tickets');

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    if (!message.guild || message.author.bot) return;
    const t = T.getTicket(message.channelId);
    if (!t || t.closed) return;
    T.updateTicket(message.channelId, { lastActivity: Date.now(), reminded: false });
  },
};
