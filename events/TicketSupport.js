// Ticket Support channel: when a member writes there, the bot replies with a short pointer towards their ticket
// (one of the 50 lines in data/ticket-support-replies.json, used in turn). Staff and hosters are not answered,
// and a member gets one reply every TICKET_SUPPORT_REPLY_SECONDS (60 by default) however much they write.
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const T = require('../utils/tickets');
const { botLog } = require('../utils/logger');

const channelId = () => (process.env.TICKET_SUPPORT_CHANNEL_ID || '100000000000041000').trim();
const enabled = () => (process.env.TICKET_SUPPORT_REPLIES || 'on').trim().toLowerCase() !== 'off';
const cooldownMs = () => { const raw = (process.env.TICKET_SUPPORT_REPLY_SECONDS || '').trim(); const n = Number(raw); return (raw !== '' && Number.isFinite(n) && n >= 0 ? Math.min(n, 3600) : 60) * 1000; };
const FALLBACK = '**Have you created a ticket?** Head to {panel} and press the button for the service you need.';
const last = new Map(); // userId -> time of the last reply

// The reply for this member, or null when none is due.
function replyFor(message, { now = Date.now() } = {}) {
  if (!enabled() || !message.guild || !message.author || message.author.bot || message.system || message.webhookId) return null;
  if (message.channelId !== channelId()) return null;
  const member = message.member;
  const P = PermissionsBitField.Flags;
  if (member && (member.permissions?.has?.(P.ManageMessages) || T.isStaff(member) || require('../utils/hosterIcons').isHoster(member))) return null;
  if (last.has(message.author.id) && now - last.get(message.author.id) < cooldownMs()) return null;
  last.set(message.author.id, now);
  if (last.size > 5000) for (const [id, at] of last) if (now - at > cooldownMs()) last.delete(id);
  let text = require('../utils/rotation').next('ticketSupport', 'ticket-support-replies', [FALLBACK]).replaceAll('{panel}', `<#${T.CFG.panel()}>`);
  const open = T.openTicketOf(message.guild, message.author.id);
  if (open) text += `\n\n**Your open ticket:** <#${open}>`;
  const embed = new EmbedBuilder().setColor(0x5865f2).setDescription(text);
  try { embed.setFooter(require('../utils/branding').footer(message.client, 'Ticket Support')).setTimestamp(); } catch { /* shown without a footer */ }
  return { embeds: [embed], allowedMentions: { repliedUser: true, parse: [] } };
}

module.exports = {
  name: Events.MessageCreate,
  channelId, replyFor,
  reset() { last.clear(); },
  async execute(message) {
    try {
      const payload = replyFor(message);
      if (!payload) return;
      await message.reply(payload).catch(() => message.channel.send(payload));
    } catch (error) { botLog('WARN', `Ticket Support reply skipped: ${error.message}`); }
  },
};
