// The server invite message: one clean message kept in the invite channel.
const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const { footer } = require('./branding');

const P = PermissionsBitField.Flags;
const FOOTER = 'Groovix | Invite';
const COLOR = 0x5865f2;
const channelId = () => (process.env.INVITE_CHANNEL_ID || '100000000000073000').trim();
// Upgrade the previous server link even when the host keeps its existing .env.
const inviteUrl = () => {
  const configured = (process.env.INVITE_URL || 'https://discord.gg/xb360').trim();
  return configured === 'https://discord.gg/oldgenservices' ? 'https://discord.gg/xb360' : configured;
};
const inviteEmoji = () => (process.env.INVITE_EMOJI || '<a:OGServices_Logo:100000000000061000>').trim();

// The link is shown twice on purpose: once to tap, once in a box that is easy to copy.
function panelPayload(client) {
  const embed = new EmbedBuilder().setColor(COLOR)
    .setDescription(`${inviteUrl()} ${inviteEmoji()}\n\n\`${inviteUrl()}\``)
    .setFooter(footer(client, 'Invite'));
  return { embeds: [embed] };
}
const isPanel = (m, client) => m.author.id === client.user.id && m.embeds[0]?.footer?.text === FOOTER;

// Keeps exactly one up-to-date invite message in the invite channel. Returns a short note.
async function ensurePanel(guild, { fresh = false, onlyIfPosted = false } = {}) {
  const ch = guild.channels.cache.get(channelId());
  if (!ch || !ch.isTextBased()) return 'I could not find the invite channel. Check INVITE_CHANNEL_ID.';
  const perms = ch.permissionsFor(guild.members.me);
  if (!perms || !perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) {
    return `I can't post in <#${ch.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there.`;
  }
  const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  const old = recent ? [...recent.filter(m => isPanel(m, guild.client)).values()] : [];
  if (onlyIfPosted && !old.length) return 'No invite message has been posted yet.';
  if (!fresh && old.length) {
    await old[0].edit(panelPayload(guild.client));
    for (const extra of old.slice(1)) await extra.delete().catch(() => {});
    return `The invite message is already in <#${ch.id}> (refreshed).`;
  }
  for (const m of old) await m.delete().catch(() => {});
  await ch.send(panelPayload(guild.client));
  return `Invite message posted in <#${ch.id}>.`;
}

module.exports = { FOOTER, channelId, inviteUrl, panelPayload, ensurePanel };
