// Someone joined: raid check first, then the Unverified role and the welcome message.
const { Events } = require('discord.js');
const { checkJoin } = require('../utils/protect');
const { giveUnverified } = require('../utils/verify');
const { sendWelcome } = require('../utils/greetings');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(member) {
    try {
      if (await checkJoin(member)) return; // removed by anti-raid: no role, no welcome
      await giveUnverified(member);
      if (!member.user.bot) await sendWelcome(member);
    } catch (error) { xeonLog('ERROR', `Join handling failed: ${error.message}`); }
  },
};
