// Moderation actions done by staff (timeout, mute, kick, ban, unban, ticket blacklist...). Each one is saved
// with the reason the staff member gave and posted in the server logs (#security-log).
const { EmbedBuilder } = require('discord.js');
const { logIncident } = require('./incidents');

const NO_REASON = 'No reason given';
const cleanReason = text => String(text || '').trim().slice(0, 500) || NO_REASON;
// The reason typed into a command's "reason" option.
const reasonOf = interaction => cleanReason(interaction.options.getString('reason'));
// What Discord's own audit log shows.
const auditReason = (moderator, reason, what) => `${what ? `${what}: ` : ''}${cleanReason(reason)} (by ${moderator.tag})`.slice(0, 500);
// Adds the same "reason" option to any command.
const withReason = (builder, what) => builder.addStringOption(o =>
  o.setName('reason').setDescription(`Why are you ${what}? Saved and posted in the server logs`).setMaxLength(500));

// Why this staff member may not act on this member, or null when they may.
function blocked(interaction, member, verb) {
  const guild = interaction.guild;
  if (!member) return null;
  if (member.id === interaction.user.id) return `You can't ${verb} yourself.`;
  if (member.id === interaction.client.user.id) return `I can't ${verb} myself.`;
  if (member.id === guild.ownerId) return `The server owner can't be ${verb === 'ban' ? 'banned' : verb === 'kick' ? 'kicked' : 'timed out'}.`;
  const mod = interaction.member;
  if (interaction.user.id !== guild.ownerId && mod?.roles?.highest && member.roles.highest.position >= mod.roles.highest.position) {
    return `You can't ${verb} someone whose highest role is the same as or above yours.`;
  }
  return null;
}

// options: action (see ACTIONS in utils/incidents.js), title, emoji, color, target (user) or targetId, moderator (user),
//          reason, fields (extra embed fields), type ('action' or 'mod' for mass actions)
async function logModeration(guild, options) {
  const { action, title, emoji = '🔨', color = 0xed4245, target, moderator, fields = [] } = options;
  const targetId = target?.id || options.targetId || null;
  const reason = cleanReason(options.reason);
  const embed = new EmbedBuilder().setColor(color).setTitle(title).setTimestamp();
  if (targetId) embed.addFields({ name: 'User', value: `<@${targetId}>${target?.tag ? ` (${target.tag})` : ''}\n\`${targetId}\``, inline: true });
  embed.addFields({ name: 'By', value: `<@${moderator.id}>${moderator.tag ? ` (${moderator.tag})` : ''}`, inline: true });
  for (const f of fields) embed.addFields({ name: f.name, value: String(f.value).slice(0, 1000), inline: f.inline ?? true });
  embed.addFields({ name: 'Reason', value: reason, inline: false });
  if (target?.displayAvatarURL) embed.setThumbnail(target.displayAvatarURL({ size: 128 }));
  return logIncident(guild, options.type || 'action', embed, {
    action, userId: targetId, userTag: target?.tag || null, by: moderator.id, byTag: moderator.tag || null, reason,
    ...(options.say ? { say: options.say } : {}), ...(options.undo ? { undo: options.undo } : {}),
  });
}

module.exports = { NO_REASON, cleanReason, reasonOf, auditReason, withReason, blocked, logModeration };
