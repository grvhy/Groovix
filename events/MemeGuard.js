// Memes channel: a pornographic picture is removed, the member is timed out and warned (see utils/memeGuard.js).
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const Guard = require('../utils/memeGuard');
const { logIncident } = require('../utils/incidents');
const { botLog } = require('../utils/logger');

const WARNING_MS = 30000;

async function check(message, deps = {}) {
  if (Guard.mode() === 'off' || !message.guild || !message.author || message.author.bot || message.webhookId) return null;
  if (!Guard.channelIds().includes(message.channelId)) return null;
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return null;
  const P = PermissionsBitField.Flags;
  if (member.permissions.has(P.ManageMessages) || member.permissions.has(P.Administrator)) return null;
  const found = await Guard.inspect(message, deps);
  if (!found) return null;

  await message.delete().catch(() => {});
  const minutes = Guard.timeoutMinutes();
  let timedOut = false;
  if (minutes > 0 && member.moderatable) timedOut = await member.timeout(minutes * 60000, 'Memes: explicit picture').then(() => true).catch(() => false);
  const length = minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const text = `<@${member.id}> **That picture is not allowed here.** It was removed${timedOut ? ` and you have been timed out for **${length}**` : ''}. **You have been warned.**`;
  const warning = new EmbedBuilder().setColor(0xed4245).setDescription(text);
  try { warning.setFooter(require('../utils/branding').footer(message.client, 'Memes')).setTimestamp(); } catch { /* shown without a footer */ }
  await message.channel.send({ embeds: [warning], allowedMentions: { parse: [] } })
    .then((m) => { const t = setTimeout(() => m.delete().catch(() => {}), WARNING_MS); if (t.unref) t.unref(); }).catch(() => {});
  await member.send({ embeds: [new EmbedBuilder().setColor(0xed4245).setTitle('Warning')
    .setDescription(`**Your picture in ${message.guild.name} was removed.** Explicit or highly inappropriate pictures are not allowed in the memes channel.${timedOut ? `\nYou have been timed out for **${length}**.` : ''}\nIf you think this was a mistake, open a ticket and staff will look at it.`)] }).catch(() => {});
  await logIncident(message.guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle(timedOut ? 'Member timed out' : 'Picture removed')
    .addFields(
      { name: 'User', value: `<@${member.id}> (${member.id})`, inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Reason', value: found.reason },
      { name: 'Action', value: timedOut ? `Picture removed, timed out for ${length}, warned.` : `Picture removed and warned.${minutes > 0 ? ' I could not time this member out.' : ''}` })
    .setTimestamp(), { userId: member.id, userTag: member.user?.tag, reason: found.reason, ...(timedOut ? { action: 'timeout', undo: { kind: 'timeout' } } : {}) });
  return found;
}

module.exports = {
  name: Events.MessageCreate,
  check,
  async execute(message) {
    try { await check(message); } catch (error) { botLog('WARN', `Memes picture check skipped: ${error.message}`); }
  },
};
