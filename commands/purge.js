// /purge: remove the newest messages in this channel, all of them or only one member's or only bots'.
// Discord only lets a bot bulk-delete messages newer than 14 days; older ones are left and counted in the reply.
// Staff only: Owner, Co-Owner, Admin and Moderator.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { modOnly } = require('../utils/access');
const { reasonOf, withReason, logModeration } = require('../utils/modlog');

const eph = { flags: 64 };
const data = new SlashCommandBuilder()
  .setName('purge')
  .setDescription('Remove the newest messages in this channel.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .setDMPermission(false)
  .addIntegerOption(o => o.setName('amount').setDescription('How many messages to remove (1 to 100)').setRequired(true).setMinValue(1).setMaxValue(100))
  .addUserOption(o => o.setName('user').setDescription('Only this member\'s messages'))
  .addBooleanOption(o => o.setName('bots_only').setDescription('Only messages sent by bots'));
withReason(data, 'removing these messages');

// The messages to remove: newest first, never pinned ones, at most `amount`.
function pick(messages, { amount, userId = null, botsOnly = false }) {
  return [...messages.values()]
    .filter(m => !m.pinned && (!userId || m.author?.id === userId) && (!botsOnly || m.author?.bot))
    .sort((a, b) => b.createdTimestamp - a.createdTimestamp).slice(0, amount);
}

module.exports = {
  data, pick,
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const channel = interaction.channel;
    const amount = interaction.options.getInteger('amount');
    const user = interaction.options.getUser('user');
    const botsOnly = interaction.options.getBoolean('bots_only') === true;
    const reason = reasonOf(interaction);
    if (!channel || !channel.bulkDelete) return interaction.reply({ content: 'I can only remove messages in a text channel.', ...eph });
    if (require('../utils/serverlogs').inLogs(channel)) return interaction.reply({ content: '**I do not purge the log channels.** They are the record of what happened.', ...eph });
    await interaction.deferReply(eph);
    const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!recent) return interaction.editReply('I could not read this channel. I need View Channel and Read Message History here.');
    const chosen = pick(recent, { amount, userId: user ? user.id : null, botsOnly });
    if (!chosen.length) return interaction.editReply('Nothing in the last 100 messages matches that.');
    let removed = 0;
    try { const gone = await channel.bulkDelete(chosen.map(m => m.id), true); removed = gone && typeof gone.size === 'number' ? gone.size : chosen.length; }
    catch (error) { return interaction.editReply(`I could not remove the messages (${error.message}). I need Manage Messages here.`); }
    const skipped = chosen.length - removed;
    const whose = user ? ` from <@${user.id}>` : botsOnly ? ' from bots' : '';
    await logModeration(interaction.guild, { action: 'wipe', title: 'Messages purged', color: 0xfee75c, target: user || undefined, moderator: interaction.user, reason,
      fields: [{ name: 'Channel', value: `<#${channel.id}>` }, { name: 'Removed', value: String(removed) }, ...(botsOnly ? [{ name: 'Filter', value: 'Bots only' }] : [])],
      say: `purged ${removed} message${removed === 1 ? '' : 's'}${whose} in <#${channel.id}>` });
    return interaction.editReply({ content: `**Removed ${removed} message${removed === 1 ? '' : 's'}**${whose}.${skipped ? `\n${skipped} could not be removed: Discord does not let me bulk-delete messages older than 14 days.` : ''}`, allowedMentions: { parse: [] } });
  },
};
