/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*
* Use this shit carefully.
* It has the capacity to kick thousands of members as fast as Discord API will allow.
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const { xeonLog } = require('../utils/logger');
const { reasonOf, auditReason, logModeration } = require('../utils/modlog');
const { removedByGuard } = require('../utils/protect');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('kickrole')
    .setDescription('Kick all members with a specific role.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
    .setDMPermission(false)
    .addRoleOption(option =>
      option.setName('role')
        .setDescription('The role whose members should be kicked')
        .setRequired(true))
    .addStringOption(option =>
      option.setName('reason')
        .setDescription('Why are you kicking them? Saved and posted in the server logs')
        .setMaxLength(500)),

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64,
      });
    }
    
    const role = interaction.options.getRole('role');
    const reason = reasonOf(interaction);
    await interaction.deferReply({ flags: 64 });
    await interaction.guild.members.fetch();

    const membersWithRole = interaction.guild.members.cache.filter(member => member.roles.cache.has(role.id));

    if (membersWithRole.size === 0) {
      return interaction.editReply({ content: `No members found with the role ${role.name}.` });
    }

    let kickedCount = 0;
    let failedCount = 0;
    const kickedMembers = [];

    for (const member of membersWithRole.values()) {
      try {
        if (member.kickable) {
          removedByGuard.add(member.id); // no exit message for people removed in bulk
          setTimeout(() => removedByGuard.delete(member.id), 10 * 60000).unref?.();
          await member.kick(auditReason(interaction.user, reason, '/kickrole'));
          kickedCount++;
          kickedMembers.push(member.user.tag);
        } else {
          failedCount++;
          xeonLog('info', `/kickrole skipped ${member.user.tag}: their role is above mine, or they own the server.`);
        }
      } catch (err) {
        failedCount++;
        xeonLog('error', `Could not kick ${member.user.tag}: ${err.message}`);
      }
    }

    const embed = new EmbedBuilder()
      .setTitle(`Kicked Members with Role: ${role.name}`)
      .setDescription((kickedMembers.length > 0 ? kickedMembers.join('\n') : 'No members were kicked.').slice(0, 3900))
      .addFields({ name: 'Reason', value: reason })
      .setColor('Red')
      .setFooter({ text: `Kicked by ${interaction.user.tag}` })
      .setTimestamp();

    if (kickedCount > 0) {
      await logModeration(interaction.guild, {
        type: 'mod', action: 'mass', emoji: '👢', title: `/kickrole: ${kickedCount} kicked`, moderator: interaction.user, reason,
        fields: [{ name: 'Role', value: `${role.name} (${role.id})` }, { name: 'Could not kick', value: String(failedCount) }],
      });
    }

    await interaction.editReply({
      content: `Successfully kicked ${kickedCount} members with the role ${role.name}.${failedCount > 0 ? ` Failed to kick ${failedCount} members.` : ''}`,
      embeds: [embed],
      flags: 64,
    });
  },
};
