// Server boosts: a thank-you message in the booster channel, and only there.
const { EmbedBuilder, MessageType } = require('discord.js');
const { footer } = require('./branding');

const COLOR = 0xf47fff; // Discord's boost pink
const channelId = () => (process.env.BOOSTER_CHANNEL_ID || '100000000000130000').trim();
const BOOST_TYPES = new Set([MessageType.GuildBoost, MessageType.GuildBoostTier1, MessageType.GuildBoostTier2, MessageType.GuildBoostTier3]);
const isBoostMessage = message => BOOST_TYPES.has(message.type);

function thanksPayload(client, user) {
  const embed = new EmbedBuilder().setColor(COLOR)
    .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
    .setDescription(`**Thank you for boosting the server, <@${user.id}>!** 💎`)
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setFooter(footer(client, 'Boosters'))
    .setTimestamp();
  return { content: `<@${user.id}>`, embeds: [embed], allowedMentions: { users: [user.id] } };
}

// Discord can report one boost twice (the member change and its own "just boosted" notice), so one thank-you per person per minute.
const recent = new Map();
async function thank(guild, user) {
  if (!user || user.bot) return false;
  const key = `${guild.id}:${user.id}`;
  if (Date.now() - (recent.get(key) || 0) < 60000) return false;
  recent.set(key, Date.now());
  const ch = guild.channels.cache.get(channelId());
  if (!ch || !ch.isTextBased()) return false;
  return ch.send(thanksPayload(guild.client, user)).then(() => true).catch(() => false);
}

// A member who had no boost and now has one.
const startedBoosting = (oldMember, newMember) => !oldMember.premiumSinceTimestamp && !!newMember.premiumSinceTimestamp;

module.exports = { channelId, isBoostMessage, thanksPayload, thank, startedBoosting };
