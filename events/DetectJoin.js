// Alert staff when a bot or suspicious account joins.
const { Events, EmbedBuilder } = require('discord.js');
const { reasonsFor, sendLog } = require('../utils/detect');
const { raidActive } = require('../utils/protect');

module.exports = {
  name: Events.GuildMemberAdd,
  async execute(member) {
    if (raidActive(member.guild.id)) return; // raid mode handles these, no alert flood
    const r = reasonsFor(member);
    if (!r.length) return;
    await sendLog(member.guild, new EmbedBuilder().setColor(0xfee75c).setTitle('⚠️ Suspicious account joined')
      .setDescription(`<@${member.id}> (${member.user.tag})\n${r.join(', ')}`)
      .setThumbnail(member.user.displayAvatarURL()).setFooter({ text: 'Use /detect user to deal with them.' }).setTimestamp());
  },
};
