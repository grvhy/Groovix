// Anti-spam: message floods, the same message over and over, and mass pings.
// The sender is timed out and their recent messages are removed. Staff are skipped.
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const { CFG, startRaid, raidActive } = require('../utils/protect');
const { flagUser } = require('../utils/detect');
const { logIncident } = require('../utils/incidents');
const { isTrap } = require('../utils/honeypot');

const P = PermissionsBitField.Flags;
const recent = new Map(); // userId -> [{ id, channelId, t, text }]
const cooling = new Map(); // userId -> time until which we ignore them (already dealt with)
const offenders = new Map(); // guildId -> [{ id, t }] used to spot many spammers at once

setInterval(() => {
  const now = Date.now();
  for (const [id, list] of recent) if (!list.length || now - list[list.length - 1].t > 60000) recent.delete(id);
  for (const [id, until] of cooling) if (until < now) cooling.delete(id);
}, 60000).unref();

function findProblem(message, list) {
  const now = Date.now();
  const mentions = message.mentions.users.size + message.mentions.roles.size;
  if (CFG.spamMentions() > 0 && mentions >= CFG.spamMentions()) return `Mass ping (${mentions} mentions in one message)`;
  const burst = list.filter(m => now - m.t < CFG.spamSeconds() * 1000).length;
  if (CFG.spamMessages() > 0 && burst >= CFG.spamMessages()) return `Message flood (${burst} messages in ${CFG.spamSeconds()}s)`;
  // Pings spread over several short messages, and repeated @everyone / @here (which a member can type even when
  // Discord does not let it notify anybody).
  const pinged = list.filter(m => now - m.t < 10000).reduce((sum, m) => sum + (m.mentions || 0), 0);
  if (CFG.spamMentionBurst() > 0 && pinged >= CFG.spamMentionBurst()) return `Mention flood (${pinged} mentions in 10s)`;
  const everyone = list.filter(m => m.everyone && now - m.t < 30000).length;
  if (CFG.spamEveryone() > 0 && everyone >= CFG.spamEveryone()) return `Repeated @everyone / @here pings (${everyone} in 30s)`;
  const text = list[list.length - 1].text;
  if (CFG.spamRepeats() > 0 && text) {
    const same = list.filter(m => m.text === text && now - m.t < 30000).length;
    if (same >= CFG.spamRepeats()) return `Same message sent ${same} times`;
  }
  return null;
}

async function check(message) {
  if (!message.guild || !message.author || message.author.bot || message.system) return;
  if (isTrap(message)) return; // the spam trap deals with its own channel
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return;
  if (require('../utils/access').isMod(member, message.guild) || member.permissions.has(P.ManageMessages) || member.permissions.has(P.Administrator)) return;
  const now = Date.now();
  const strict = raidActive(message.guild.id);

  const list = (recent.get(member.id) || []).filter(m => now - m.t < 30000);
  list.push({ id: message.id, channelId: message.channelId, t: now, text: (message.content || '').trim().toLowerCase().slice(0, 300),
    mentions: (message.mentions?.users?.size || 0) + (message.mentions?.roles?.size || 0), everyone: /@(everyone|here)\b/.test(message.content || '') });
  recent.set(member.id, list);

  if ((cooling.get(member.id) || 0) > now) { await message.delete().catch(() => {}); return; }
  const problem = findProblem(message, list);
  if (!problem) return;
  cooling.set(member.id, now + 15000);
  recent.delete(member.id);

  // Remove what they just sent, channel by channel.
  const byChannel = new Map();
  for (const m of list) byChannel.set(m.channelId, [...(byChannel.get(m.channelId) || []), m.id]);
  for (const [channelId, messageIds] of byChannel) {
    const ch = message.guild.channels.cache.get(channelId);
    if (!ch) continue;
    if (messageIds.length > 1 && ch.bulkDelete) await ch.bulkDelete(messageIds, true).catch(() => {});
    else await ch.messages.delete(messageIds[0]).catch(() => {});
  }

  const minutes = strict ? Math.max(60, CFG.spamTimeoutMinutes()) : CFG.spamTimeoutMinutes();
  let timedOut = false;
  if (member.moderatable && minutes > 0) timedOut = await member.timeout(minutes * 60000, `Anti-spam: ${problem}`).then(() => true).catch(() => false);
  flagUser(member.id, 'Caught spamming');
  await message.channel.send({ content: `<@${member.id}> slow down.${timedOut ? ` You have been timed out for ${minutes} minutes.` : ''}`, allowedMentions: { users: [member.id] } })
    .then(m => setTimeout(() => m.delete().catch(() => {}), 10000)).catch(() => {});
  await logIncident(message.guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle('Spam stopped')
    .addFields(
      { name: 'User', value: `<@${member.id}> (${member.id})`, inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Reason', value: problem },
      { name: 'Last message', value: (message.content || '(no text)').slice(0, 1000) },
      { name: 'Timeout', value: timedOut ? `${minutes} minutes` : 'Could not time out (role above mine)' })
    .setTimestamp(), { userId: member.id, userTag: member.user.tag, reason: problem, undo: timedOut ? { kind: 'timeout' } : undefined });

  // Several different people spamming at the same time is a raid.
  const wave = (offenders.get(message.guild.id) || []).filter(o => now - o.t < 60000 && o.id !== member.id);
  wave.push({ id: member.id, t: now });
  offenders.set(message.guild.id, wave);
  if (wave.length >= 4 && !strict) await startRaid(message.guild, `**${wave.length} different accounts were caught spamming within a minute.**`);
}

module.exports = {
  name: Events.MessageCreate,
  async execute(message) { await check(message).catch(() => {}); },
};
