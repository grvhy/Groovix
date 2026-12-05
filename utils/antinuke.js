// Anti-nuke: watches the audit log for someone wrecking the server (mass channel/role deletes, mass bans or kicks,
// webhook spam, prunes, unknown bots being added, dangerous permissions handed to @everyone or to a role, admin
// roles handed out). The person or bot
// doing it is stopped straight away and deleted channels and roles are put back.
const { AuditLogEvent, EmbedBuilder, PermissionsBitField, ChannelType } = require('discord.js');
const { CFG, isTrusted } = require('./protect');
const { logIncident } = require('./incidents');
const { xeonLog } = require('./logger');

const P = PermissionsBitField.Flags;
const WATCHED = {
  [AuditLogEvent.ChannelDelete]: 'deleted a channel',
  [AuditLogEvent.ChannelCreate]: 'created a channel',
  [AuditLogEvent.RoleDelete]: 'deleted a role',
  [AuditLogEvent.RoleCreate]: 'created a role',
  [AuditLogEvent.MemberBanAdd]: 'banned a member',
  [AuditLogEvent.MemberKick]: 'kicked a member',
  [AuditLogEvent.WebhookCreate]: 'created a webhook',
  [AuditLogEvent.EmojiDelete]: 'deleted an emoji',
  [AuditLogEvent.StickerDelete]: 'deleted a sticker',
};
const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.BanMembers, P.KickMembers, P.MentionEveryone, P.ManageMessages, P.ModerateMembers];

const records = new Map(); // `${guildId}:${userId}` -> { hits: [{ t, what }], targets: Set, busy }
const deletedChannels = new Map(); // channelId -> { channel, t }
const deletedRoles = new Map(); // roleId -> { role, t }

setInterval(() => {
  const old = Date.now() - 10 * 60000;
  for (const [id, v] of deletedChannels) if (v.t < old) deletedChannels.delete(id);
  for (const [id, v] of deletedRoles) if (v.t < old) deletedRoles.delete(id);
  for (const [key, r] of records) if (!r.busy && (!r.hits.length || r.hits[r.hits.length - 1].t < old)) records.delete(key);
}, 60000).unref();

const rememberChannel = channel => { if (channel.guild) deletedChannels.set(channel.id, { channel, t: Date.now() }); };
const rememberRole = role => { if (!role.managed) deletedRoles.set(role.id, { role, t: Date.now() }); };

async function stopUser(guild, userId, why) {
  const reason = `Anti-nuke: ${why}`.slice(0, 500);
  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) {
    const banned = await guild.bans.create(userId, { reason }).then(() => true).catch(() => false);
    return banned ? { text: 'Banned (they had already left)', undo: { kind: 'ban' } } : { text: '⚠️ COULD NOT BAN: they left and I could not ban them' };
  }
  if (member.user.bot || CFG.nukeAction() === 'ban') {
    if (member.bannable && await member.ban({ reason }).then(() => true).catch(() => false)) return { text: 'Banned', undo: { kind: 'ban' } };
    if (member.kickable && await member.kick(reason).then(() => true).catch(() => false)) return { text: 'Kicked (could not ban)', undo: { kind: 'kick' } };
  }
  // Quarantine: take away every role, then time them out so they can do nothing until staff decide.
  const keep = member.roles.cache.filter(r => r.managed && r.id !== guild.id).map(r => r.id);
  const taken = member.roles.cache.filter(r => !r.managed && r.id !== guild.id).map(r => r.id); // given back by /incidents undo
  const stripped = await member.roles.set(keep, reason).then(() => true).catch(() => false);
  if (stripped) {
    const fresh = await guild.members.fetch({ user: userId, force: true }).catch(() => member);
    await fresh.timeout(28 * 86400000 - 60000, reason).catch(() => {});
    return { text: 'All roles removed and timed out (quarantined)', undo: { kind: 'quarantine', roles: taken } };
  }
  if (member.bannable && await member.ban({ reason }).then(() => true).catch(() => false)) return { text: 'Banned (could not remove their roles)', undo: { kind: 'ban' } };
  return { text: '⚠️ COULD NOT STOP THEM: their role is above mine. Move the Groovix Bot role to the very top of the role list.' };
}

async function restore(guild, targets) {
  const reason = 'Anti-nuke: putting back what was deleted';
  let channels = 0; let roles = 0;
  for (const id of targets) {
    const saved = deletedRoles.get(id);
    if (!saved) continue;
    deletedRoles.delete(id);
    const r = saved.role;
    await guild.roles.create({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions, reason })
      .then(() => roles++).catch(() => {});
  }
  const saved = targets.map(id => deletedChannels.get(id)).filter(Boolean).map(s => s.channel);
  const newParents = new Map();
  const remake = async (ch) => {
    deletedChannels.delete(ch.id);
    const parent = newParents.get(ch.parentId) || (guild.channels.cache.has(ch.parentId) ? ch.parentId : null);
    const made = await ch.clone({ parent, reason }).catch(() =>
      guild.channels.create({ name: ch.name, type: ch.type, parent, reason }).catch(() => null));
    if (made) { channels++; if (ch.type === ChannelType.GuildCategory) newParents.set(ch.id, made.id); }
  };
  for (const ch of saved.filter(c => c.type === ChannelType.GuildCategory)) await remake(ch);
  for (const ch of saved.filter(c => c.type !== ChannelType.GuildCategory)) await remake(ch);
  return { channels, roles };
}

async function trigger(guild, userId, record, headline) {
  if (record.busy) return;
  record.busy = true;
  try {
    const summary = Object.entries(record.hits.reduce((acc, h) => { acc[h.what] = (acc[h.what] || 0) + 1; return acc; }, {}))
      .map(([what, n]) => `${n}× ${what}`).join(', ');
    const stopped = await stopUser(guild, userId, headline);
    const outcome = stopped.text;
    xeonLog('WARN', `Anti-nuke triggered on ${userId}: ${headline}. ${outcome}`);
    try { require('./status').alarm(guild.id); } catch { /* a status never stops the protection */ }
    await new Promise(resolve => setTimeout(resolve, 2500)); // let the last delete events arrive
    const back = await restore(guild, [...record.targets]);
    const owner = guild.ownerId ? `<@${guild.ownerId}>` : '';
    const embed = new EmbedBuilder().setColor(0xed4245).setTitle('☢️ Anti-nuke triggered')
      .addFields(
        { name: 'Who', value: `<@${userId}> (${userId})` },
        { name: 'What happened', value: `${headline}${summary ? `\n${summary}` : ''}`.slice(0, 1000) },
        { name: 'Action taken', value: `${outcome}${stopped.undo && stopped.undo.kind !== 'kick' ? '\nA false alarm? The server owner can reverse this with `/incidents undo`.' : ''}` },
        { name: 'Put back', value: `${back.channels} channels, ${back.roles} roles${back.channels ? '\nRestored channels are new copies: old messages are gone and channel IDs in `.env` may need updating.' : ''}` })
      .setTimestamp();
    await logIncident(guild, 'nuke', embed, { userId, content: owner, allowedMentions: { users: guild.ownerId ? [guild.ownerId] : [] }, undo: stopped.undo, reason: headline });
  } finally {
    records.delete(`${guild.id}:${userId}`);
  }
}

async function onAuditEntry(entry, guild) {
  const userId = entry.executorId;
  if (!userId || isTrusted(guild, userId)) return;
  const key = `${guild.id}:${userId}`;
  const record = records.get(key) || { hits: [], targets: new Set(), busy: false };
  records.set(key, record);

  // An unknown bot was added by someone who is not trusted: remove it at once.
  if (entry.action === AuditLogEvent.BotAdd) {
    const bot = await guild.members.fetch(entry.targetId).catch(() => null);
    const kicked = bot && bot.kickable ? await bot.kick('Anti-nuke: bot added by someone who is not trusted').then(() => true).catch(() => false) : false;
    await logIncident(guild, 'nuke', new EmbedBuilder().setColor(0xed4245).setTitle('🤖 Bot add blocked')
      .setDescription(`<@${userId}> added the bot <@${entry.targetId}> (${entry.targetId}).\n${kicked ? 'I removed the bot.' : '⚠️ I could not remove it. Check it now.'}\n\nOnly the server owner and people in \`ANTINUKE_TRUSTED_IDS\` can add bots.`)
      .setTimestamp(), { userId });
    return;
  }

  // Dangerous permissions switched on for @everyone: undo it and stop the person.
  if (entry.action === AuditLogEvent.RoleUpdate && entry.targetId === guild.id) {
    const change = entry.changes.find(c => c.key === 'permissions');
    if (!change) return;
    const before = new PermissionsBitField(BigInt(change.old ?? 0));
    const after = new PermissionsBitField(BigInt(change.new ?? 0));
    if (!DANGEROUS.some(flag => after.has(flag, false) && !before.has(flag, false))) return;
    await guild.roles.everyone.setPermissions(before, 'Anti-nuke: undoing dangerous @everyone permissions').catch(() => {});
    record.hits.push({ t: Date.now(), what: 'gave @everyone dangerous permissions' });
    return trigger(guild, userId, record, 'Gave @everyone dangerous permissions (undone)');
  }

  // Dangerous permissions switched on for any other role, or a role that carries Administrator handed to a member:
  // the usual first move of a takeover. Each one counts towards the limit like a delete does.
  let extra = null;
  if (entry.action === AuditLogEvent.RoleUpdate) {
    const change = (entry.changes || []).find(c => c.key === 'permissions');
    if (change) {
      const before = new PermissionsBitField(BigInt(change.old ?? 0));
      const after = new PermissionsBitField(BigInt(change.new ?? 0));
      if (DANGEROUS.some(flag => after.has(flag, false) && !before.has(flag, false))) extra = 'gave a role dangerous permissions';
    }
  }
  if (entry.action === AuditLogEvent.MemberRoleUpdate) {
    const added = (entry.changes || []).filter(c => c.key === '$add').flatMap(c => (Array.isArray(c.new) ? c.new : [])).map(r => r && r.id);
    if (added.some(id => guild.roles.cache.get(id)?.permissions?.has?.(P.Administrator, false))) extra = 'gave a member an Administrator role';
  }

  if (entry.action === AuditLogEvent.MemberPrune) {
    record.hits.push({ t: Date.now(), what: 'pruned members' });
    return trigger(guild, userId, record, `Pruned ${entry.extra?.removed ?? 'many'} members at once`);
  }

  const what = extra || WATCHED[entry.action];
  if (!what) return;
  const now = Date.now();
  record.hits = record.hits.filter(h => now - h.t < CFG.nukeSeconds() * 1000);
  record.hits.push({ t: now, what });
  if (entry.targetId) record.targets.add(entry.targetId);
  const limit = CFG.nukeActions();
  if (limit > 0 && record.hits.length >= limit) {
    await trigger(guild, userId, record, `${record.hits.length} destructive actions in ${CFG.nukeSeconds()} seconds`);
  }
}

module.exports = { onAuditEntry, rememberChannel, rememberRole };
