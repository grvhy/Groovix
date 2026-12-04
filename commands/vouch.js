const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getVouchChannel, isHoster, addVouch, vouchEmbed, refreshSticky } = require('../utils/vouches');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vouch')
    .setDescription('Vouch for a hoster (vouches channel only).')
    .setDMPermission(false)
    .addUserOption(o => o.setName('hoster').setDescription('The hoster you are vouching for').setRequired(true))
    .addStringOption(o => o.setName('message').setDescription('Optional message about your experience').setMaxLength(500)),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    const channel = getVouchChannel(interaction.guild);
    if (!channel) return interaction.reply({ content: 'No vouches channel found. Set VOUCH_CHANNEL_ID in .env, or name a channel with "vouch" in it.', ...eph });
    if (interaction.channelId !== channel.id) return interaction.reply({ content: `Please vouch in <#${channel.id}>.`, ...eph });
    const member = interaction.options.getMember('hoster');
    if (!member) return interaction.reply({ content: 'That person is not in this server.', ...eph });
    if (member.id === interaction.user.id) return interaction.reply({ content: "You can't vouch for yourself.", ...eph });
    if (!(await isHoster(member))) return interaction.reply({ content: 'You can only vouch for a hoster.', ...eph });
    const count = addVouch(member.id);
    await interaction.reply({ embeds: [vouchEmbed(interaction.user.id, member.id, count, interaction.options.getString('message'))], allowedMentions: { users: [member.id, interaction.user.id] } });
    refreshSticky(interaction.channel);
  },
};
