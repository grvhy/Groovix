// Same link check when someone edits a message to add a link.
const { Events } = require('discord.js');
const { check } = require('./LinkGuard');

module.exports = {
  name: Events.MessageUpdate,
  async execute(oldMessage, newMessage) {
    try {
      const msg = newMessage.partial ? await newMessage.fetch() : newMessage;
      if (oldMessage.content === msg.content && oldMessage.content !== undefined) return;
      await check(msg);
    } catch { /* message gone */ }
  },
};
