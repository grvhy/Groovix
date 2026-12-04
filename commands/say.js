/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { resolveForSend } = require('../utils/emojis');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('say')
    .setDescription('Send a message as the bot to a specified channel.')
    .setDMPermission(false)
    .addStringOption(option =>
      option.setName('text')
        .setDescription('The message to send. Custom emojis work: pick one, or type its name like :OGServices_Logo:')
        .setRequired(true)
    )
    .addChannelOption(option =>
      option.setName('channel')
        .setDescription('The channel where the message should be sent. (Optional)')
        .setRequired(false)
    ),
  
  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64,
      });
    }

    if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      return interaction.reply({
        content: 'You do not have the required permission to use this command.',
        flags: 64,
      });
    }

    const targetChannel = interaction.options.getChannel('channel') || interaction.channel;

    if (!targetChannel || !targetChannel.isTextBased()) {
      return interaction.reply({
        content: 'Please select a valid text channel.',
        flags: 64,
      });
    }

    const botMember = await interaction.guild.members.fetchMe();
    if (!targetChannel.permissionsFor(botMember).has(PermissionsBitField.Flags.SendMessages)) {
      return interaction.reply({
        content: 'I do not have permission to send messages in that channel.',
        flags: 64,
      });
    }

    // Copying an emoji from another server can take a few seconds, so Discord is told to wait first.
    await interaction.deferReply({ flags: 64 });
    // :name: becomes the real emoji (this server's emojis, any server I am in, or my own emoji collection).
    // An emoji picked from a server I am not in is copied into my collection first.
    const { text, missing, unknown, adopted } = await resolveForSend(interaction.options.getString('text'), interaction.guild);

    try {
      await targetChannel.send({
        content: text,
        allowedMentions: { parse: ['users', 'roles'] }
      });
      
      await interaction.editReply({
        content: `Message sent to ${targetChannel}.${missing.length ? `\n-# I could not find ${missing.map(n => `\`:${n}:\``).join(', ')}. A typed name only works for an emoji in this server, in another server I am a member of, or in my own collection. Pick it from the emoji list instead and I can copy it.` : ''}${adopted.length ? `\n-# ${adopted.map(n => `\`:${n}:\``).join(', ')} is from a server I am not in, so I used my own copy of it.` : ''}${unknown.length ? `\n-# ${unknown.map(n => `\`:${n}:\``).join(', ')} is from a server I am not in and I could not copy it (the picture could not be downloaded, or my emoji collection is full), so Discord shows it as text.` : ''}`,
      });
    } catch (error) {
      return interaction.editReply({
        content: `Error sending message: ${error.message}`,
      }).catch(() => {});
    }
  }
};
