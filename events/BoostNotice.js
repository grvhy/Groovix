// Discord's own "just boosted the server" notice. This also catches a second or third boost from the same person.
const { Events } = require('discord.js');
const { isBoostMessage, thank } = require('../utils/boosts');

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    if (!message.guild || !message.author || !isBoostMessage(message)) return;
    await thank(message.guild, message.author).catch(() => {});
  },
};
