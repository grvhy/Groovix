// Picture check in every channel members can chat in (General, PS Chat, Trickshotting, Links, Socials, Memes and
// Ticket Support; see utils/memeGuard.js). An explicit picture is removed and the member alone is warned.
// Keep posting and it goes up a step each time inside 30 days: warning, timeout (1 hour), long timeout (1 day), ban.
// A picture the model is very sure about starts one step higher. Owner, Co-Owner, Admin and Moderator are skipped.
// Every removal is logged in Threat Defence and a timeout or ban can be undone with /incidents undo.
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const Guard = require('../utils/memeGuard');
const Threats = require('../utils/threats');
const { logIncident } = require('../utils/incidents');
const { botLog } = require('../utils/logger');
const { isMod } = require('../utils/access');

async function check(message, deps = {}) {
  if (Guard.mode() === 'off' || !message.guild || !message.author || message.author.bot || message.webhookId) return null;
  if (!Guard.channelIds().includes(message.channelId)) return null;
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return null;
  if (isMod(member, message.guild)) return null;
  const P = PermissionsBitField.Flags;
  if (member.permissions.has(P.ManageMessages) || member.permissions.has(P.Administrator)) return null;
  const found = await Guard.inspect(message, deps);
  if (!found) return null;

  const removed = await message.delete().then(() => true).catch(() => false);
  const count = Threats.strike(member.id, 'nsfw');
  const step = count + (found.severe ? 1 : 0); // 1 warning, 2 timeout, 3 long timeout, then ban
  const banAt = Threats.nsfwBanAfter();
  let banned = false; let timedOut = false; let minutes = 0;
  if (banAt > 0 && step >= banAt) banned = await Threats.banFor(message.guild, member, `Server Defence: explicit pictures (caught ${count} times)`);
  if (!banned && step >= 2) {
    minutes = step >= 3 ? Threats.nsfwLongMinutes() : Guard.timeoutMinutes();
    timedOut = await Threats.timeoutFor(member, minutes, 'Server Defence: explicit picture');
  }
  const length = Threats.length(minutes);
  const did = banned ? ' and you have been **banned**' : timedOut ? ` and you have been timed out for **${length}**` : '';
  const next = banned ? '' : timedOut ? '\n-# Post another one and the timeout gets longer, then it is a ban.' : '\n-# This is your warning. Post another one and you will be timed out.';
  const how = banned ? 'none' : await Threats.tell(message, member,
    `<@${member.id}> **That picture is not allowed in ${message.guild.name}.** It was removed${did}.${next}\n-# Explicit or highly inappropriate pictures are never allowed. If this was a mistake, open a ticket and staff will look at it.`, 'Server Defence');
  const action = banned ? `Picture removed and member banned (caught ${count} times in ${Threats.strikeDays()} days).`
    : timedOut ? `Picture removed, timed out for ${length}.`
      : step >= 2 ? 'Picture removed. I could not time this member out (their role is above mine).' : 'Picture removed. First warning, no timeout.';
  await logIncident(message.guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle(banned ? 'Explicit picture removed, member banned' : timedOut ? 'Explicit picture removed, member timed out' : 'Explicit picture removed')
    .addFields(
      { name: 'User', value: `<@${member.id}> (${member.id})`, inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Reason', value: `${found.reason}${found.severe ? ' (severe)' : ''}` },
      { name: 'Action', value: `${action}${banned ? '' : ` ${Threats.told(how)}`}` },
      { name: 'Strikes', value: `**${count}** in ${Threats.strikeDays()} days`, inline: true })
    .setTimestamp(), { outcomes: [ ...(removed ? [{ type: 'removed', detail: `Picture message ${message.id} in channel ${message.channelId}` }] : []), ...(how !== 'none' ? [{ type: 'warning' }] : []), ...(banned ? [{ type: 'ban' }] : timedOut ? [{ type: 'timeout', detail: length }] : []) ], userId: member.id, userTag: member.user?.tag, reason: found.reason, ...(banned ? { action: 'ban', undo: { kind: 'ban' } } : timedOut ? { action: 'timeout', undo: { kind: 'timeout' } } : {}) });
  return { ...found, count, step, banned, timedOut, minutes };
}

module.exports = {
  name: Events.MessageCreate,
  check,
  async execute(message) {
    try { await check(message); } catch (error) { botLog('WARN', `Picture check skipped: ${error.message}`); }
  },
};
