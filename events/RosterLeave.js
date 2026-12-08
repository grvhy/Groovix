// Someone left: hide them from the leaderboards. Everything they earned is kept for when they come back.
const { Events } = require('discord.js');

module.exports = {
  name: Events.GuildMemberRemove,
  async execute(member) {
    try {
      if (!member.guild || member.user?.bot) return;
      if (require('../utils/roster').markLeft(member.guild.id, member.id)) require('../utils/levels').markBoardDirty();
    } catch { /* the boards are put right on the next start */ }
  },
};
