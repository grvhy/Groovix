// /warn: a formal warning. Saved, posted in the security log, and sent to the member privately when possible.
// The warning that reaches WARN_TIMEOUT_AT (3 by default) also times the member out.
// Staff only: Owner, Co-Owner, Admin and Moderator.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const W = require('../utils/warnings');
const { modOnly } = require('../utils/access');
const { blocked, logModeration, auditReason } = require('../utils/modlog');
const { footer } = require('../utils/branding');

const eph = { flags: 64 };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Give a member a formal warning.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
    .setDMPermission(false)
    .addUserOption(o => o.setName('user').setDescription('The member to warn').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('What the warning is for. Saved, logged and sent to the member').setRequired(true).setMaxLength(500)),

  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const guild = interaction.guild;
    const user = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason').trim().slice(0, 500) || 'No reason given';
    if (user.bot) return interaction.reply({ content: 'Bots can\'t be warned.', ...eph });
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) return interaction.reply({ content: `${user.tag || user.username} is not in this server.`, ...eph });
    const stop = blocked(interaction, member, 'warn');
    if (stop) return interaction.reply({ content: stop.replace('timed out', 'warned'), ...eph });
    await interaction.deferReply(eph);

    const { warning, total } = W.add(guild.id, user.id, { by: interaction.user.id, reason });
    const limit = W.timeoutAt();
    const minutes = W.timeoutMinutes();
    let timedOut = false;
    if (W.timeoutDue(total) && member.moderatable !== false && typeof member.timeout === 'function') {
      timedOut = await member.timeout(minutes * 60000, auditReason(interaction.user, reason, `Warning ${total}`)).then(() => true).catch(() => false);
    }
    const dm = new EmbedBuilder().setColor(0xfee75c).setTitle('You Have Been Warned')
      .setDescription(`**Server:** ${guild.name}\n**Reason:** ${reason}\n**Warnings on your record:** ${total}${timedOut ? `\n**You have been timed out for ${minutes} minute${minutes === 1 ? '' : 's'}.**` : limit > 0 && total < limit ? `\n-# A timeout follows at ${limit} warnings.` : ''}`);
    try { dm.setFooter(footer(interaction.client, 'Warning')).setTimestamp(); } catch { /* shown without a footer */ }
    const told = await Promise.resolve().then(() => user.send({ embeds: [dm] })).then(() => true).catch(() => false);

    await logModeration(guild, { action: 'warn', title: 'Member warned', color: 0xfee75c, target: user, moderator: interaction.user, reason,
      fields: [{ name: 'Warning ID', value: `\`${warning.id}\`` }, { name: 'Warnings now', value: String(total) }, { name: 'Told privately', value: told ? 'Yes' : 'No (private messages closed)' },
        ...(timedOut ? [{ name: 'Timeout', value: `${minutes} minute${minutes === 1 ? '' : 's'} (reached ${limit} warnings)` }] : [])],
      ...(timedOut ? { undo: { kind: 'timeout' } } : {}) });
    return interaction.editReply({ content: [`**Warned <@${user.id}>.** That is warning **${total}** on their record (ID \`${warning.id}\`).`, `**Reason:** ${reason}`,
      told ? 'They were told in a private message.' : 'I could not message them privately (their private messages are closed).',
      timedOut ? `**Timed out for ${minutes} minute${minutes === 1 ? '' : 's'}** for reaching ${limit} warnings.` : ''].filter(Boolean).join('\n'), allowedMentions: { parse: [] } });
  },
};
