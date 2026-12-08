// Someone joined: if they were here before, they are back on the leaderboards where they left off.
const { Events } = require('discord.js');

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(member) {
    try {
      if (!member.guild || member.user?.bot) return;
      if (require('../utils/roster').markBack(member.guild.id, member.id)) require('../utils/levels').markBoardDirty();
    } catch { /* the boards are put right on the next start */ }
  },
};
