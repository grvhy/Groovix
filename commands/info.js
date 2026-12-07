// /info: a short card about the bot.
const { SlashCommandBuilder, EmbedBuilder, version: djsVersion } = require('discord.js');
const { botLog } = require('../utils/logger');
const { footer } = require('../utils/branding');
const { version } = require('../package.json');

module.exports = {
  data: new SlashCommandBuilder().setName('info').setDescription('Displays information about the bot.').setDMPermission(false),
  async execute(interaction) {
    const client = interaction.client;
    const stamp = date => (date ? `<t:${Math.floor(date.getTime() / 1000)}:F>` : 'Unknown');
    const me = interaction.guild?.members?.cache?.get(client.user.id);
    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle('Groovix Info')
      .setDescription('Groovix runs tickets, vouches, verification, levels, giveaways, polls, server logs and protection for this server.\nMade by groovhy.')
      .addFields(
        { name: 'Version', value: `\`v${version}\``, inline: true },
        { name: 'Command Count', value: `\`${client.commands?.size ?? 0}\``, inline: true },
        { name: 'Node.js', value: `\`${process.version}\``, inline: true },
        { name: 'discord.js', value: `\`${djsVersion}\``, inline: true },
        { name: 'First Online Date', value: stamp(client.user.createdAt), inline: false },
        { name: 'Server Join Date', value: stamp(me?.joinedAt || null), inline: false },
      )
      .setThumbnail(client.user.displayAvatarURL({ size: 256 }));
    try { embed.setFooter(footer(client, 'Info')); } catch { /* the card still shows without a footer */ }
    try {
      await interaction.reply({ embeds: [embed] });
    } catch (error) {
      botLog('error', `Error in info command: ${error.message}`);
    }
  },
};
