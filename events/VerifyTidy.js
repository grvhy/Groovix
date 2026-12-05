// A verified member who still carries Unverified (another bot gave Member but left it on) is let in properly.
const { Events } = require('discord.js');
const { tidy } = require('../utils/verifyWatch');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(oldMember, newMember) {
    try { await tidy(newMember); } catch (error) { xeonLog('WARN', `Verification tidy-up skipped: ${error.message}`); }
  },
};
