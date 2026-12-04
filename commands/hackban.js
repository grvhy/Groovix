/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { xeonLog } = require('../utils/logger');
const { reasonOf, auditReason, withReason, logModeration } = require('../utils/modlog');

const data = new SlashCommandBuilder()
  .setName('hackban')
  .setDescription('Ban a user by ID who is not in the server.')
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
  .addStringOption(option =>
    option.setName('user_id')
      .setDescription('The ID of the user to ban')
      .setRequired(true))
  .addIntegerOption(option =>
    option.setName('days')
      .setDescription('Number of days of messages to delete (0-7)')
      .setRequired(false)
      .addChoices(
        { name: '0 days', value: 0 },
        { name: '1 day', value: 1 },
        { name: '2 days', value: 2 },
        { name: '3 days', value: 3 },
        { name: '4 days', value: 4 },
        { name: '5 days', value: 5 },
        { name: '6 days', value: 6 },
        { name: '7 days', value: 7 }
      ));
withReason(data, 'banning this ID');

module.exports = {
  data,

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64,
      });
    }

    const userId = (interaction.options.getString('user_id').match(/\d{15,22}/) || [''])[0];
    const days = interaction.options.getInteger('days') || 0;
    const reason = reasonOf(interaction);
    if (!userId) return interaction.reply({ content: 'That is not a user ID. Right-click the user ➔ Copy User ID.', flags: 64 });
    if (userId === interaction.user.id || userId === interaction.client.user.id || userId === interaction.guild.ownerId) {
      return interaction.reply({ content: "That ID can't be banned (it is you, me or the server owner).", flags: 64 });
    }

    try {
      await interaction.guild.members.ban(userId, { deleteMessageSeconds: days * 86400, reason: auditReason(interaction.user, reason, 'Hackban') });

      const banDuration = days === 0 ? 'permanent ban' : `permanent ban, ${days} day(s) of messages deleted`;

      await interaction.reply({ content: `🔨 User with ID ${userId} has been banned (${banDuration}).\n**Reason:** ${reason}`, flags: 64 });

      xeonLog('info', `User with ID ${userId} was hackbanned by ${interaction.user.tag}. Reason: ${reason}`);
      const user = await interaction.client.users.fetch(userId).catch(() => null);
      await logModeration(interaction.guild, {
        action: 'ban', emoji: '🔨', title: 'User banned by ID', target: user, targetId: userId, moderator: interaction.user, reason,
        fields: [{ name: 'Messages deleted', value: days ? `Last ${days} day${days === 1 ? '' : 's'}` : 'None' }],
      });
    } catch (error) {
      xeonLog('error', `Failed to hackban user ID ${userId}: ${error.message}`);
      const msg = { content: `Failed to ban user with ID ${userId}: ${error.message}`, flags: 64 };
      await (interaction.replied ? interaction.followUp(msg) : interaction.reply(msg)).catch(() => {});
    }
  },
};
