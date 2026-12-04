// Shared helpers for /detect and the dodgy link catcher.
const { EmbedBuilder, ChannelType, PermissionsBitField } = require('discord.js');
const { cleanReason, auditReason, logModeration } = require('./modlog');

const NEW_ACCOUNT_DAYS = Number(process.env.DETECT_NEW_ACCOUNT_DAYS) || 7;
const flagged = new Map(); // userId -> reason (people caught posting dodgy links since the bot started)

function flagUser(id, reason) { flagged.set(id, reason); }

function reasonsFor(member) {
  const r = [];
  if (member.user.bot) r.push('Bot account');
  const days = (Date.now() - member.user.createdTimestamp) / 86400000;
  if (days < NEW_ACCOUNT_DAYS) r.push(`New account (${Math.floor(days)}d old)`);
  if (!member.user.avatar) r.push('No profile picture');
  if (flagged.has(member.id)) r.push(flagged.get(member.id));
  return r;
}

function logChannel(guild) {
  const id = (process.env.DETECT_LOG_CHANNEL_ID || process.env.TICKET_LOG_CHANNEL_ID || '').trim();
  const ch = id && guild.channels.cache.get(id);
  return ch && ch.isTextBased() ? ch : null;
}

async function sendLog(guild, embed) {
  const ch = logChannel(guild);
  if (ch) await ch.send({ embeds: [embed] }).catch(() => {});
}

// Deletes every recent message (with its pictures, videos and files) a user sent in any channel the bot can read.
async function wipeMessages(guild, userId) {
  let deleted = 0;
  const P = PermissionsBitField.Flags;
  const me = guild.members.me;
  const channels = guild.channels.cache.filter(c =>
    [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice].includes(c.type) &&
    c.permissionsFor(me)?.has([P.ViewChannel, P.ReadMessageHistory, P.ManageMessages]));
  const twoWeeks = Date.now() - 13.5 * 86400000;
  for (const ch of channels.values()) {
    try {
      let before;
      for (let page = 0; page < 5; page++) {
        const batch = await ch.messages.fetch({ limit: 100, before });
        if (!batch.size) break;
        before = batch.last().id;
        const mine = batch.filter(m => m.author.id === userId);
        const recent = mine.filter(m => m.createdTimestamp > twoWeeks);
        if (recent.size > 1) deleted += (await ch.bulkDelete(recent, true)).size;
        else if (recent.size === 1) { await recent.first().delete().catch(() => {}); deleted++; }
        for (const m of mine.filter(m => m.createdTimestamp <= twoWeeks).values()) {
          await m.delete().then(() => deleted++).catch(() => {});
        }
      }
    } catch { /* skip channels we can't read */ }
  }
  return deleted;
}

const ACTIONS = { kick: 'Kick', ban: 'Ban', banwipe: 'Ban + wipe messages', wipe: 'Wipe messages only' };

const LOGGED_AS = { kick: 'kick', ban: 'ban', banwipe: 'ban', wipe: 'wipe' };

async function runAction(guild, action, userId, moderator, why) {
  const given = cleanReason(why);
  const reason = auditReason(moderator, given, '/detect');
  const member = await guild.members.fetch(userId).catch(() => null);
  if (member && action !== 'wipe' && !(action === 'kick' ? member.kickable : member.bannable)) return `<@${userId}>: I can't ${action === 'kick' ? 'kick' : 'ban'} them (their role is above mine).`;
  let wiped = 0;
  if (action === 'wipe' || action === 'banwipe') wiped = await wipeMessages(guild, userId);
  if (action === 'kick') { if (!member) return `<@${userId}>: not in the server.`; await member.kick(reason); }
  if (action === 'ban' || action === 'banwipe') await guild.members.ban(userId, { reason, deleteMessageSeconds: action === 'banwipe' ? 604800 : 0 });
  flagged.delete(userId);
  await logModeration(guild, {
    action: LOGGED_AS[action], emoji: '🛡️', title: `Detect: ${ACTIONS[action]}`, color: action === 'wipe' ? 0xfee75c : 0xed4245,
    target: member?.user, targetId: userId, moderator, reason: given,
    fields: wiped ? [{ name: 'Messages deleted', value: String(wiped) }] : [],
  });
  return `<@${userId}>: ${ACTIONS[action]} done${wiped ? ` (${wiped} messages deleted)` : ''}.`;
}

module.exports = { flagUser, reasonsFor, sendLog, logChannel, wipeMessages, runAction, ACTIONS };
