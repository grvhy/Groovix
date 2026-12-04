// When the bot's avatar is changed, redraw every message the bot keeps (verification, spam trap, ticket panel, vouch note).
// New embeds and PDF reports always use the current avatar, so nothing in the code needs editing.
const { Events } = require('discord.js');
const { onProfileChange } = require('../utils/branding');

module.exports = {
  name: Events.UserUpdate,
  async execute(oldUser, newUser, client) {
    if (newUser.id !== client.user.id) return;
    await onProfileChange(client).catch(() => {});
  },
};
