// Ticket Support channel. Three things happen when a member writes there:
//  1. A message that asks about help, a ticket, a reply or closing ("help", "support", "ticket #0012", "respond",
//     "close my ticket"...) is flagged with an answer that fits: where their ticket is, how to open one, or how
//     to close it.
//  2. Any other message gets one of the 50 lines in data/ticket-support-replies.json, used in turn.
//  3. Spamming the channel or the bot: the third message in 15 seconds is removed with a warning, and carrying on
//     gets an automatic timeout (10 minutes by default), written to the security log where /incidents undo can lift it.
// Staff and hosters are never answered, warned or timed out. A member gets one reply every
// TICKET_SUPPORT_REPLY_SECONDS (60 by default) however much they write.
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const T = require('../utils/tickets');
const { botLog } = require('../utils/logger');

const P = PermissionsBitField.Flags;
const num = (name, fallback, min, max) => { const raw = (process.env[name] || '').trim(); const n = Number(raw); return raw !== '' && Number.isFinite(n) && n >= min ? Math.min(n, max) : fallback; };
const channelId = () => (process.env.TICKET_SUPPORT_CHANNEL_ID || '100000000000041000').trim();
const enabled = () => (process.env.TICKET_SUPPORT_REPLIES || 'on').trim().toLowerCase() !== 'off';
const guardOn = () => (process.env.TICKET_SUPPORT_SPAM_GUARD || 'on').trim().toLowerCase() !== 'off';
const cooldownMs = () => num('TICKET_SUPPORT_REPLY_SECONDS', 60, 0, 3600) * 1000;
const warnAt = () => num('TICKET_SUPPORT_SPAM_WARN_MESSAGES', 3, 2, 20);       // messages in 15 seconds before the warning
const timeoutAt = () => Math.max(warnAt() + 1, num('TICKET_SUPPORT_SPAM_TIMEOUT_MESSAGES', 4, 3, 30)); // messages in 20 seconds before the timeout
const timeoutMinutes = () => num('TICKET_SUPPORT_SPAM_TIMEOUT_MINUTES', 10, 1, 40320);
const WARN_WINDOW = 15000; const TIMEOUT_WINDOW = 20000; const WARNED_FOR = 60000; const NOTICE_MS = 15000;
const FALLBACK = '**Have you created a ticket?** Head to {panel} and press the button for the service you need.';
const last = new Map();   // userId -> time of the last reply
const hits = new Map();   // userId -> [{ at, id }] their recent messages in the channel
const warned = new Map(); // userId -> time of their spam warning

// What a message is asking about: 'close', 'waiting', 'ticket', 'help' or null.
function topic(text) {
  const s = String(text || '').toLowerCase();
  if (/\bclos(e|ed|ing)\b/.test(s)) return 'close';
  if (/\b(respond|responds|responding|response|reply|replies|replied|answer|answers|waiting|wait|how long|anyone there|any ?one (here|online|around)|status|update)\b/.test(s)) return 'waiting';
  if (/\btickets?\b|#\s?\d{1,6}\b/.test(s)) return 'ticket';
  if (/\b(help|support|assist|assistance|staff|hoster|host)\b/.test(s)) return 'help';
  return null;
}
// The answer for that topic. `open` is the member's open ticket channel ID, if they have one.
function flagText(kind, open, panel) {
  if (kind === 'close') {
    return open
      ? `**Tickets can't be closed from this channel.** Open your ticket <#${open}> and press **Close** there, or ask the hoster inside the ticket to close it.`
      : `**You have no open ticket to close.** If you still need something, open one in <#${panel}>.`;
  }
  if (open) {
    return kind === 'waiting'
      ? `**Your ticket is <#${open}>.** Hosters answer tickets in order, so please write inside your ticket and wait there. Asking here does not move it up.`
      : `**You already have a ticket open: <#${open}>.** Write what you need inside it and a hoster will pick it up there.`;
  }
  return kind === 'ticket'
    ? `**I can't find an open ticket for you.** Open one in <#${panel}> by pressing the button for the service you need.`
    : `**Need help?** Open a ticket in <#${panel}> and press the button for the service you need. Hosters only deal with requests inside tickets.`;
}

const exempt = member => !!member && (member.permissions?.has?.(P.ManageMessages) || T.isStaff(member) || require('../utils/hosterIcons').isHoster(member));
const watched = message => !!message.guild && !!message.author && !message.author.bot && !message.system && !message.webhookId && message.channelId === channelId();

// Counts this message and says what to do about spam: 'timeout', 'warn' or null.
function judge(message, { now = Date.now() } = {}) {
  if (!guardOn() || !watched(message) || exempt(message.member)) return null;
  const id = message.author.id;
  const list = (hits.get(id) || []).filter(h => now - h.at < TIMEOUT_WINDOW);
  list.push({ at: now, id: message.id });
  hits.set(id, list);
  if (hits.size > 5000) for (const [key, rows] of hits) if (!rows.some(h => now - h.at < TIMEOUT_WINDOW)) hits.delete(key);
  const in15 = list.filter(h => now - h.at < WARN_WINDOW).length;
  const wasWarned = warned.has(id) && now - warned.get(id) < WARNED_FOR;
  if (list.length >= timeoutAt() || (wasWarned && in15 >= warnAt())) return 'timeout';
  if (in15 >= warnAt() && !wasWarned) { warned.set(id, now); return 'warn'; }
  return null;
}

// The reply for this member, or null when none is due.
function replyFor(message, { now = Date.now() } = {}) {
  if (!enabled() || !watched(message)) return null;
  if (exempt(message.member)) return null;
  if (last.has(message.author.id) && now - last.get(message.author.id) < cooldownMs()) return null;
  last.set(message.author.id, now);
  if (last.size > 5000) for (const [id, at] of last) if (now - at > cooldownMs()) last.delete(id);
  const open = T.openTicketOf(message.guild, message.author.id);
  const kind = topic(message.content);
  let text;
  if (kind) text = flagText(kind, open, T.CFG.panel());
  else {
    text = require('../utils/rotation').next('ticketSupport', 'ticket-support-replies', [FALLBACK]).replaceAll('{panel}', `<#${T.CFG.panel()}>`);
    if (open) text += `\n\n**Your open ticket:** <#${open}>`;
  }
  const embed = new EmbedBuilder().setColor(0x5865f2).setDescription(text);
  try { embed.setFooter(require('../utils/branding').footer(message.client, 'Ticket Support')).setTimestamp(); } catch { /* shown without a footer */ }
  return { embeds: [embed], allowedMentions: { repliedUser: true, parse: [] } };
}

function notice(message, text) {
  const embed = new EmbedBuilder().setColor(0xed4245).setDescription(text);
  try { embed.setFooter(require('../utils/branding').footer(message.client, 'Ticket Support')).setTimestamp(); } catch { /* shown without a footer */ }
  return message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } })
    .then((m) => { const t = setTimeout(() => m.delete().catch(() => {}), NOTICE_MS); if (t.unref) t.unref(); return m; }).catch(() => null);
}

// Warns or times out. Returns what was done: 'warn', 'timeout', 'failed' or null.
async function guard(message, verdict) {
  if (!verdict) return null;
  const id = message.author.id;
  if (verdict === 'warn') {
    await message.delete().catch(() => {});
    await notice(message, `<@${id}> **Please do not spam Ticket Support or the bot.** One message is enough. Carrying on gets an automatic **timeout**.`);
    return 'warn';
  }
  const minutes = timeoutMinutes();
  const mine = (hits.get(id) || []).map(h => h.id).filter(Boolean);
  hits.delete(id); warned.delete(id);
  if (mine.length > 1 && message.channel.bulkDelete) await message.channel.bulkDelete(mine, true).catch(() => message.delete().catch(() => {}));
  else await message.delete().catch(() => {});
  const member = message.member || await message.guild.members.fetch(id).catch(() => null);
  let done = false;
  if (member && member.moderatable !== false && typeof member.timeout === 'function') {
    try { await member.timeout(minutes * 60000, 'Spamming Ticket Support'); done = true; } catch { done = false; }
  }
  await notice(message, done
    ? `<@${id}> has been **timed out for ${minutes} minute${minutes === 1 ? '' : 's'}** for spamming Ticket Support.`
    : `<@${id}> **Stop spamming Ticket Support.** Your messages were removed.`);
  try {
    await require('../utils/incidents').logIncident(message.guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle('Ticket Support spam')
      .addFields(
        { name: 'User', value: `<@${id}> (${id})`, inline: true },
        { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
        { name: 'Reason', value: 'Kept messaging Ticket Support after a warning.' },
        { name: 'Action', value: done ? `Messages removed, timed out for ${minutes} minute${minutes === 1 ? '' : 's'}.` : 'Messages removed. I could not time this member out (check my role is above theirs and I have Timeout Members).' })
      .setTimestamp(), { action: done ? 'timeout' : 'wipe', userId: id, userTag: message.author.tag || null, reason: 'Spamming Ticket Support', ...(done ? { undo: { kind: 'timeout' } } : {}) });
  } catch { /* the timeout still happened */ }
  return done ? 'timeout' : 'failed';
}

module.exports = {
  name: Events.MessageCreate,
  channelId, replyFor, topic, flagText, judge, guard, NOTICE_MS,
  reset() { last.clear(); hits.clear(); warned.clear(); },
  async execute(message) {
    try {
      const verdict = judge(message);
      if (verdict) { await guard(message, verdict); return; }
      const payload = replyFor(message);
      if (!payload) return;
      await message.reply(payload).catch(() => message.channel.send(payload));
    } catch (error) { botLog('WARN', `Ticket Support reply skipped: ${error.message}`); }
  },
};
