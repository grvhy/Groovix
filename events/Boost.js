// Someone started boosting the server: thank them in the booster channel.
const { Events } = require('discord.js');
const { startedBoosting, thank } = require('../utils/boosts');

module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(oldMember, newMember) {
    if (startedBoosting(oldMember, newMember)) await thank(newMember.guild, newMember.user).catch(() => {});
  },
};
