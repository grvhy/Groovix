// Emergency lockdown. Locking a channel stops members sending messages there; unlocking puts every permission back
// exactly as it was. What each channel looked like before is saved (storage/lockdown.json, part of the backup), so
// an unlock after a restart is still exact. Staff with their own allow on the channel, and Administrators, can
// still write. Nothing is changed for the log, verification, ticket or spam trap channels on a server-wide lock.
const { ChannelType, PermissionsBitField } = require('discord.js');
const store = require('./store');

const P = PermissionsBitField.Flags;
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum, ChannelType.GuildMedia];
const env = (key, fallback = '') => (process.env[key] || fallback).trim();

let db = null;
function load() {
  if (db) return db;
  let d = {};
  try { d = store.read('lockdown', () => ({})) || {}; } catch { d = {}; }
  if (!d.channels || typeof d.channels !== 'object') d.channels = {};
  db = d;
  return db;
}
const save = () => store.write('lockdown', load());
const isLocked = channelId => !!load().channels[channelId];
const lockedIn = guild => Object.keys(load().channels).filter(id => guild.channels.cache.has(id));

// The roles members write through: @everyone, and the Member role when the server gates chat behind it.
function targets(guild) {
  const ids = [guild.roles.everyone.id];
  const member = env('MEMBER_ROLE_ID', '100000000000038000');
  if (member && guild.roles.cache.has(member)) ids.push(member);
  return ids;
}
// 'allow', 'deny' or null: what the channel says about sending messages for this role right now.
function stateOf(channel, roleId) {
  const o = channel.permissionOverwrites?.cache?.get(roleId);
  if (!o) return null;
  if (o.allow.has(P.SendMessages)) return 'allow';
  if (o.deny.has(P.SendMessages)) return 'deny';
  return null;
}
const lockable = channel => !!channel && TEXT.includes(channel.type) && !!channel.permissionOverwrites;

async function lock(channel, { by = null, reason = 'Lockdown' } = {}) {
  if (!lockable(channel)) return { ok: false, why: 'That is not a text channel I can lock.' };
  if (isLocked(channel.id)) return { ok: false, why: 'already' };
  const guild = channel.guild;
  const before = {};
  for (const id of targets(guild)) before[id] = stateOf(channel, id);
  const note = `Lockdown: ${reason}`.slice(0, 500);
  try {
    // The bot keeps its own way in, so it can still post the notice and unlock later.
    await channel.permissionOverwrites.edit(guild.members.me.id, { SendMessages: true, ViewChannel: true }, { reason: note });
    for (const id of targets(guild)) await channel.permissionOverwrites.edit(id, { SendMessages: false, SendMessagesInThreads: false, CreatePublicThreads: false }, { reason: note });
  } catch (error) { return { ok: false, why: `I could not change the permissions (${error.message}). I need Manage Channels and Manage Roles there.` }; }
  load().channels[channel.id] = { before, by, at: Date.now(), reason };
  save();
  return { ok: true };
}
async function unlock(channel, { reason = 'Lockdown lifted' } = {}) {
  if (!lockable(channel)) return { ok: false, why: 'That is not a text channel I can unlock.' };
  const saved = load().channels[channel.id];
  const guild = channel.guild;
  const note = `Unlock: ${reason}`.slice(0, 500);
  const value = state => (state === 'allow' ? true : state === 'deny' ? false : null);
  try {
    for (const id of targets(guild)) {
      const was = saved ? saved.before[id] ?? null : null;
      await channel.permissionOverwrites.edit(id, { SendMessages: value(was), SendMessagesInThreads: null, CreatePublicThreads: null }, { reason: note });
    }
  } catch (error) { return { ok: false, why: `I could not change the permissions (${error.message}). I need Manage Channels and Manage Roles there.` }; }
  if (saved) { delete load().channels[channel.id]; save(); }
  return { ok: true, wasLocked: !!saved };
}

// Every channel a server-wide lock covers: text channels members can write in, minus the ones the bot runs.
function serverChannels(guild) {
  const skipCategories = new Set([env('SERVER_LOGS_CATEGORY_ID', '100000000000054000'), env('VERIFY_CATEGORY_ID', '100000000000051000'), env('TICKET_CATEGORY_ID')].filter(Boolean));
  const skipChannels = new Set([env('HONEYPOT_CHANNEL_ID', '100000000000093000'), env('VERIFY_CHANNEL_ID', '100000000000053000'), env('BACKUP_CHANNEL_ID')].filter(Boolean));
  let tickets = null;
  try { tickets = require('./tickets'); } catch { /* no ticket data */ }
  return [...guild.channels.cache.values()].filter((ch) => {
    if (!lockable(ch) || skipChannels.has(ch.id) || skipCategories.has(ch.parentId)) return false;
    try { if (tickets && tickets.getTicket(ch.id)) return false; } catch { /* not a ticket */ }
    return targets(guild).some((id) => { const perms = ch.permissionsFor(id); return !!perms && perms.has(P.ViewChannel) && perms.has(P.SendMessages); });
  });
}

function reset() { db = null; }

module.exports = { lock, unlock, isLocked, lockedIn, serverChannels, lockable, targets, stateOf, reset };
