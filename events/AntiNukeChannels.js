// Remembers deleted channels for a few minutes so anti-nuke can put them back.
const { Events } = require('discord.js');
const { rememberChannel } = require('../utils/antinuke');

module.exports = { name: Events.ChannelDelete, execute(channel) { rememberChannel(channel); } };
