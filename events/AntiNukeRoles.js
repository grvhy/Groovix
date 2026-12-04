// Remembers deleted roles for a few minutes so anti-nuke can put them back.
const { Events } = require('discord.js');
const { rememberRole } = require('../utils/antinuke');

module.exports = { name: Events.GuildRoleDelete, execute(role) { rememberRole(role); } };
