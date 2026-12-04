/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { xeonLog } = require('../utils/logger');
const { reasonOf, auditReason, withReason, blocked, logModeration } = require('../utils/modlog');

const data = new SlashCommandBuilder()
  .setName('ban')
  .setDescription('Ban a user from the server.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.BanMembers)
  .setDMPermission(false)
  .addUserOption(option =>
    option.setName('target')
      .setDescription('The user to ban')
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
withReason(data, 'banning them');

module.exports = {
  data,

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64
      });
    }

    const target = interaction.options.getUser('target');
    const days = interaction.options.getInteger('days') || 0;
    const reason = reasonOf(interaction);

    try {
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      const stop = blocked(interaction, member, 'ban');
      if (stop) return interaction.reply({ content: stop, flags: 64 });
      if (member && !member.bannable) return interaction.reply({ content: `I can't ban ${target.tag}: their role is above mine.`, flags: 64 });
      await interaction.guild.members.ban(target.id, { deleteMessageSeconds: days * 86400, reason: auditReason(interaction.user, reason) });
      await interaction.reply({ content: `🔨 ${target.tag} has been banned.\n**Reason:** ${reason}`, flags: 64 });

      xeonLog('info', `${target.tag} was banned by ${interaction.user.tag} for ${days} days of message deletion. Reason: ${reason}`);
      await logModeration(interaction.guild, {
        action: 'ban', emoji: '🔨', title: 'Member banned', target, moderator: interaction.user, reason,
        fields: [{ name: 'Messages deleted', value: days ? `Last ${days} day${days === 1 ? '' : 's'}` : 'None' }],
      });
    } catch (error) {
      xeonLog('error', `Failed to ban ${target.tag}: ${error.message}`);
      const msg = { content: `Failed to ban ${target.tag}: ${error.message}`, flags: 64 };
      await (interaction.replied ? interaction.followUp(msg) : interaction.reply(msg)).catch(() => {});
    }
  },
};
