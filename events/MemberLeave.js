// Someone left: post a goodbye message (not for accounts the bot removed during a raid).
const { Events } = require('discord.js');
const { removedByGuard, raidActive } = require('../utils/protect');
const { sendExit } = require('../utils/greetings');

module.exports = {
  name: Events.GuildMemberRemove,
  async execute(member) {
    if (!member.user || member.user.bot) return;
    if (removedByGuard.has(member.id) || raidActive(member.guild.id)) return;
    await sendExit(member).catch(() => {});
  },
};
