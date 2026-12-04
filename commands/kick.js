/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { xeonLog } = require('../utils/logger');
const { reasonOf, auditReason, withReason, blocked, logModeration } = require('../utils/modlog');

const data = new SlashCommandBuilder()
  .setName('kick')
  .setDescription('Kick a user from the server.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.KickMembers)
  .setDMPermission(false)
  .addUserOption(option =>
    option.setName('target')
      .setDescription('The user to kick')
      .setRequired(true));
withReason(data, 'kicking them');

module.exports = {
  data,

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64,
      });
    }

    const target = interaction.options.getUser('target');
    const reason = reasonOf(interaction);

    try {
      const member = await interaction.guild.members.fetch(target.id).catch(() => null);
      if (!member) return interaction.reply({ content: `${target.tag} is not in this server.`, flags: 64 });
      const stop = blocked(interaction, member, 'kick');
      if (stop) return interaction.reply({ content: stop, flags: 64 });
      if (!member.kickable) return interaction.reply({ content: `I can't kick ${target.tag}: their role is above mine.`, flags: 64 });
      await member.kick(auditReason(interaction.user, reason));
      await interaction.reply({ content: `👢 ${target.tag} has been kicked.\n**Reason:** ${reason}`, flags: 64 });
      await logModeration(interaction.guild, { action: 'kick', emoji: '👢', title: 'Member kicked', color: 0xfee75c, target, moderator: interaction.user, reason });
    } catch (error) {
      xeonLog('error', `Failed to kick ${target.tag}: ${error.message}`);
      const msg = { content: `Failed to kick ${target.tag}: ${error.message}`, flags: 64 };
      await (interaction.replied ? interaction.followUp(msg) : interaction.reply(msg)).catch(() => {});
    }
  },
};
