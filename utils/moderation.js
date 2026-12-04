// Shared code for /timeout and /mute (the same thing in Discord), and /untimeout and /unmute.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { reasonOf, auditReason, withReason, blocked, logModeration } = require('./modlog');
const { xeonLog } = require('./logger');

const DURATIONS = [
  ['60 seconds', 60], ['5 minutes', 300], ['10 minutes', 600], ['1 hour', 3600], ['6 hours', 21600],
  ['1 day', 86400], ['1 week', 604800], ['28 days (longest Discord allows)', 2419000],
];
const eph = { flags: 64 };

function timeoutCommand(name, description) {
  const word = name === 'mute' ? 'muted' : 'timed out';
  const data = new SlashCommandBuilder().setName(name).setDescription(description)
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers).setDMPermission(false)
    .addUserOption(o => o.setName('target').setDescription(`The user to ${name}`).setRequired(true))
    .addStringOption(o => o.setName('duration').setDescription('How long for').setRequired(true)
      .addChoices(...DURATIONS.map(([label, seconds]) => ({ name: label, value: String(seconds) }))));
  withReason(data, name === 'mute' ? 'muting them' : 'timing them out');
  return {
    data,
    async execute(interaction) {
      if (!interaction.guild) return interaction.reply({ content: 'This command can only be used in a server.', ...eph });
      const target = interaction.options.getUser('target');
      const seconds = parseInt(interaction.options.getString('duration'), 10);
      const label = (DURATIONS.find(d => d[1] === seconds) || [`${seconds} seconds`])[0].replace(/ \(.*/, '');
      const reason = reasonOf(interaction);
      try {
        const member = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (!member) return interaction.reply({ content: `${target.tag} is not in this server.`, ...eph });
        const stop = blocked(interaction, member, 'time out');
        if (stop) return interaction.reply({ content: stop, ...eph });
        if (!member.moderatable) return interaction.reply({ content: `I can't time out ${target.tag}: their role is above mine, or they are an administrator.`, ...eph });
        await member.timeout(seconds * 1000, auditReason(interaction.user, reason));
        await interaction.reply({ content: `⏳ ${target.tag} has been ${word} for ${label}.\n**Reason:** ${reason}`, ...eph });
        await logModeration(interaction.guild, {
          action: 'timeout', emoji: '⏳', title: name === 'mute' ? 'Member muted' : 'Member timed out', color: 0xfee75c,
          target, moderator: interaction.user, reason, fields: [{ name: 'Length', value: label }],
        });
      } catch (error) {
        xeonLog('error', `Failed to ${name} ${target.tag}: ${error.message}`);
        const msg = { content: `Failed to ${name} ${target.tag}: ${error.message}`, ...eph };
        await (interaction.replied ? interaction.followUp(msg) : interaction.reply(msg)).catch(() => {});
      }
    },
  };
}

function untimeoutCommand(name, description) {
  const data = new SlashCommandBuilder().setName(name).setDescription(description)
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ModerateMembers).setDMPermission(false)
    .addUserOption(o => o.setName('target').setDescription('The user').setRequired(true));
  withReason(data, name === 'unmute' ? 'unmuting them' : 'removing the timeout');
  return {
    data,
    async execute(interaction) {
      if (!interaction.guild) return interaction.reply({ content: 'This command can only be used in a server.', ...eph });
      const target = interaction.options.getUser('target');
      const reason = reasonOf(interaction);
      try {
        const member = await interaction.guild.members.fetch(target.id).catch(() => null);
        if (!member) return interaction.reply({ content: `${target.tag} is not in this server.`, ...eph });
        if (!member.isCommunicationDisabled()) return interaction.reply({ content: `${target.tag} is not timed out.`, ...eph });
        if (!member.moderatable) return interaction.reply({ content: `I can't change ${target.tag}'s timeout: their role is above mine.`, ...eph });
        await member.timeout(null, auditReason(interaction.user, reason));
        await interaction.reply({ content: `✅ ${target.tag} can talk again.\n**Reason:** ${reason}`, ...eph });
        await logModeration(interaction.guild, {
          action: 'untimeout', emoji: '✅', title: name === 'unmute' ? 'Member unmuted' : 'Timeout removed', color: 0x57f287,
          target, moderator: interaction.user, reason,
        });
      } catch (error) {
        xeonLog('error', `Failed to ${name} ${target.tag}: ${error.message}`);
        const msg = { content: `Failed to ${name} ${target.tag}: ${error.message}`, ...eph };
        await (interaction.replied ? interaction.followUp(msg) : interaction.reply(msg)).catch(() => {});
      }
    },
  };
}

module.exports = { timeoutCommand, untimeoutCommand, DURATIONS };
