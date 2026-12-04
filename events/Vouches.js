// Automatic vouches: only in VOUCH_CHANNEL_ID. Mentions anywhere else are ignored.
const { Events } = require('discord.js');
const { getVouchChannel, handleVouchMessage, refreshSticky } = require('../utils/vouches');

module.exports = {
  name: Events.MessageCreate,
  async execute(message, client) {
    if (!message.guild || !message.author) return;
    const vouchChannel = getVouchChannel(message.guild);
    if (!vouchChannel || message.channelId !== vouchChannel.id) return;
    if (message.author.id === client.user.id) return;
    if (message.author.bot || message.system) return refreshSticky(message.channel);
    await handleVouchMessage(message);
    refreshSticky(message.channel);
  },
};
