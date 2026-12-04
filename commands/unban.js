/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { xeonLog } = require('../utils/logger');
const { reasonOf, auditReason, logModeration } = require('../utils/modlog');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Unban a user from the server.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.BanMembers)
    .setDMPermission(false)
    .addStringOption(option =>
      option.setName('user_id')
        .setDescription('The ID of the user to unban')
        .setRequired(true))
    .addStringOption(option =>
      option.setName('reason')
        .setDescription('Why are you unbanning them? Saved and posted in the server logs')
        .setMaxLength(500)
        .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64,
      });
    }

    const userId = (interaction.options.getString('user_id').match(/\d{15,22}/) || [''])[0];
    const reason = reasonOf(interaction);
    if (!userId) return interaction.reply({ content: 'That is not a user ID. Right-click the user ➔ Copy User ID.', flags: 64 });

    try {
      const user = await interaction.guild.members.unban(userId, auditReason(interaction.user, reason, 'Unban'));
      await interaction.reply({ content: `✅ User with ID ${userId} has been unbanned.\n**Reason:** ${reason}`, flags: 64 });

      xeonLog('info', `User with ID ${userId} was unbanned by ${interaction.user.tag}. Reason: ${reason}`);
      await logModeration(interaction.guild, { action: 'unban', emoji: '✅', title: 'User unbanned', color: 0x57f287, target: user, targetId: userId, moderator: interaction.user, reason });
    } catch (error) {
      xeonLog('error', `Failed to unban user with ID ${userId}: ${error.message}`);
      const msg = { content: `Failed to unban user with ID ${userId}: ${error.message}`, flags: 64 };
      await (interaction.replied ? interaction.followUp(msg) : interaction.reply(msg)).catch(() => {});
    }
  },
};
