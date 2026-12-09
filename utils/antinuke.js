// Anti-nuke: watches the audit log for someone wrecking the server (mass channel/role deletes, mass bans or kicks,
// webhook spam, prunes, unknown bots being added, dangerous permissions handed to @everyone or to a role, admin
// roles handed out). The person or bot
// doing it is stopped straight away and deleted channels and roles are put back.
const { AuditLogEvent, EmbedBuilder, PermissionsBitField, ChannelType } = require('discord.js');
const { CFG, isTrusted } = require('./protect');
const { logIncident } = require('./incidents');
const { botLog } = require('./logger');

const P = PermissionsBitField.Flags;
const WATCHED = {
  [AuditLogEvent.ChannelDelete]: 'deleted a channel',
  [AuditLogEvent.ChannelCreate]: 'created a channel',
  [AuditLogEvent.RoleDelete]: 'deleted a role',
  [AuditLogEvent.RoleCreate]: 'created a role',
  [AuditLogEvent.MemberBanAdd]: 'banned a member',
  [AuditLogEvent.MemberKick]: 'kicked a member',
  [AuditLogEvent.WebhookCreate]: 'created a webhook',
  [AuditLogEvent.WebhookDelete]: 'deleted a webhook',
  [AuditLogEvent.EmojiDelete]: 'deleted an emoji',
  [AuditLogEvent.StickerDelete]: 'deleted a sticker',
};
// Defacing: renames and permission changes. Each counts as an edit, against the higher ANTINUKE_EDIT_LIMIT.
// A permission change on one channel counts as half, because syncing a category changes many channels at once.
const EDITS = {
  [AuditLogEvent.ChannelUpdate]: 'changed a channel',
  [AuditLogEvent.ChannelOverwriteCreate]: 'changed channel permissions',
  [AuditLogEvent.ChannelOverwriteUpdate]: 'changed channel permissions',
  [AuditLogEvent.ChannelOverwriteDelete]: 'changed channel permissions',
  [AuditLogEvent.RoleUpdate]: 'changed a role',
  [AuditLogEvent.InviteDelete]: 'deleted an invite',
  [AuditLogEvent.EmojiUpdate]: 'renamed an emoji',
  [AuditLogEvent.GuildUpdate]: 'changed the server settings',
};
const HALF = new Set([AuditLogEvent.ChannelOverwriteCreate, AuditLogEvent.ChannelOverwriteUpdate, AuditLogEvent.ChannelOverwriteDelete]);
// The parts of the server's identity that are put back: audit log key -> how to restore the old value.
const IDENTITY = {
  name: (guild, old, reason) => (old ? guild.setName(old, reason) : null),
  icon_hash: (guild, old, reason) => guild.setIcon(old ? `https://cdn.discordapp.com/icons/${guild.id}/${old}.png?size=1024` : null, reason),
  banner_hash: (guild, old, reason) => guild.setBanner(old ? `https://cdn.discordapp.com/banners/${guild.id}/${old}.png?size=1024` : null, reason),
  splash_hash: (guild, old, reason) => guild.setSplash(old ? `https://cdn.discordapp.com/splashes/${guild.id}/${old}.png?size=1024` : null, reason),
  verification_level: (guild, old, reason) => guild.setVerificationLevel(old ?? 0, reason),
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
    // Renames and server name, icon or banner changes are put back to what they were before the first change.
    let reverted = 0;
    for (const undo of [...(record.reverts || new Map()).values()]) {
      try { if (await undo()) reverted++; } catch { /* carry on with the rest */ }
    }
    botLog('WARN', `Anti-nuke triggered on ${userId}: ${headline}. ${outcome}`);
    try { require('./status').alarm(guild.id); } catch { /* a status never stops the protection */ }
    await new Promise(resolve => setTimeout(resolve, 2500)); // let the last delete events arrive
    const back = await restore(guild, [...record.targets]);
    const owner = guild.ownerId ? `<@${guild.ownerId}>` : '';
    const embed = new EmbedBuilder().setColor(0xed4245).setTitle('Anti-nuke triggered')
      .addFields(
        { name: 'Who', value: `<@${userId}> (${userId})` },
        { name: 'What happened', value: `${headline}${summary ? `\n${summary}` : ''}`.slice(0, 1000) },
        { name: 'Action taken', value: `${outcome}${stopped.undo && stopped.undo.kind !== 'kick' ? '\nA false alarm? The server owner can reverse this with `/incidents undo`.' : ''}` },
        { name: 'Put back', value: `${back.channels} channels, ${back.roles} roles${reverted ? `, ${reverted} name or setting change${reverted === 1 ? '' : 's'}` : ''}${back.channels ? '\nRestored channels are new copies: old messages are gone and channel IDs in `.env` may need updating.' : ''}` })
      .setTimestamp();
    await logIncident(guild, 'nuke', embed, { userId, content: owner, allowedMentions: { users: guild.ownerId ? [guild.ownerId] : [] }, undo: stopped.undo, reason: headline });
  } finally {
    records.delete(`${guild.id}:${userId}`);
  }
}

const EMOJI_WORK = new Set([AuditLogEvent.EmojiCreate, AuditLogEvent.EmojiUpdate, AuditLogEvent.EmojiDelete, AuditLogEvent.StickerCreate, AuditLogEvent.StickerUpdate, AuditLogEvent.StickerDelete]);
const emojiRoles = () => { const raw = process.env.EMOJI_MANAGER_ROLE_IDS; return (raw === undefined ? '100000000000097000' : raw).split(',').map(s => s.trim()).filter(Boolean); };
async function emojiManager(guild, userId) {
  const roles = emojiRoles();
  if (!roles.length) return false;
  const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
  return !!member && roles.some(id => (member.roles?.cache ? member.roles.cache.has(id) : false));
}
async function onAuditEntry(entry, guild) {
  const userId = entry.executorId;
  if (!userId || isTrusted(guild, userId)) return;
  // The emoji manager role (the emoji.gg bot): adding, copying, renaming, deleting and backing up emojis and
  // stickers is its job, so that work is never counted. Anything else it does is watched like anyone else's.
  if (EMOJI_WORK.has(entry.action) && await emojiManager(guild, userId)) return;
  const key = `${guild.id}:${userId}`;
  const record = records.get(key) || { hits: [], targets: new Set(), reverts: new Map(), identity: [], busy: false };
  records.set(key, record);

  // An unknown bot was added by someone who is not trusted: remove it at once.
  if (entry.action === AuditLogEvent.BotAdd) {
    const bot = await guild.members.fetch(entry.targetId).catch(() => null);
    const why = 'Anti-nuke: bot added by someone who is not trusted';
    // Banned, so it cannot simply be invited again; kicked when a ban is not possible.
    const banned = bot && bot.bannable ? await bot.ban({ reason: why }).then(() => true).catch(() => false) : false;
    const kicked = !banned && bot && bot.kickable ? await bot.kick(why).then(() => true).catch(() => false) : false;
    // Whoever let it in is stopped as well: a stolen staff account is the usual way a rogue bot gets added.
    const stopped = CFG.botAddAction() === 'quarantine' ? await stopUser(guild, userId, 'added an unknown bot') : null;
    try { require('./status').alarm(guild.id); } catch { /* a status never stops the protection */ }
    await logIncident(guild, 'nuke', new EmbedBuilder().setColor(0xed4245).setTitle('Bot add blocked')
      .setDescription(`<@${userId}> added the bot <@${entry.targetId}> (${entry.targetId}).\n${banned ? 'I banned the bot.' : kicked ? 'I removed the bot.' : '⚠️ I could not remove it. Check it now.'}${stopped ? `\n**Action on the person who added it:** ${stopped.text}${stopped.undo && stopped.undo.kind !== 'kick' ? '\nA false alarm? The server owner can reverse this with `/incidents undo`.' : ''}` : ''}\n\nOnly the server owner and people in \`ANTINUKE_TRUSTED_IDS\` can add bots.`)
      .setTimestamp(), { userId, undo: stopped ? stopped.undo : undefined, reason: 'Added an unknown bot', content: guild.ownerId ? `<@${guild.ownerId}>` : undefined, allowedMentions: { users: guild.ownerId ? [guild.ownerId] : [] } });
    records.delete(key);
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

  const now = Date.now();
  const windowMs = CFG.nukeSeconds() * 1000;
  const reason = 'Anti-nuke: putting back what was changed';
  const changes = entry.changes || [];

  // The server's own name, icon, banner or verification level: remembered so it can be put back, and stopped on
  // the second change inside the window.
  if (entry.action === AuditLogEvent.GuildUpdate) {
    const touched = changes.filter(c => IDENTITY[c.key]);
    if (touched.length) {
      for (const c of touched) if (!record.reverts.has(`guild:${c.key}`)) record.reverts.set(`guild:${c.key}`, async () => { await IDENTITY[c.key](guild, c.old ?? null, reason); return true; });
      record.identity = record.identity.filter(t => now - t < windowMs);
      record.identity.push(now);
      const identityLimit = CFG.nukeIdentity();
      if (identityLimit > 0 && record.identity.length >= identityLimit) {
        record.hits.push({ t: now, what: 'changed the server name, icon or banner', edit: true, w: 1 });
        return trigger(guild, userId, record, `Changed the server's name, icon or banner ${record.identity.length} times in ${CFG.nukeSeconds()} seconds (put back)`);
      }
    }
  }
  // A rename is remembered so the old name can be put back if this turns out to be an attack.
  const renamed = changes.find(c => c.key === 'name' && c.old && c.old !== c.new);
  if (renamed && entry.targetId && !record.reverts.has(`name:${entry.targetId}`)) {
    if (entry.action === AuditLogEvent.ChannelUpdate) record.reverts.set(`name:${entry.targetId}`, async () => { const ch = guild.channels.cache.get(entry.targetId); if (!ch) return false; await ch.setName(renamed.old, reason); return true; });
    if (entry.action === AuditLogEvent.RoleUpdate) record.reverts.set(`name:${entry.targetId}`, async () => { const role = guild.roles.cache.get(entry.targetId); if (!role) return false; await role.setName(renamed.old, reason); return true; });
  }

  const destructive = extra || WATCHED[entry.action];
  const what = destructive || EDITS[entry.action];
  if (!what) return;
  record.hits = record.hits.filter(h => now - h.t < windowMs);
  record.hits.push({ t: now, what, edit: !destructive, w: !destructive && HALF.has(entry.action) ? 0.5 : 1 });
  if (destructive && entry.targetId) record.targets.add(entry.targetId);
  const limit = CFG.nukeActions();
  const editLimit = CFG.nukeEdits();
  const serious = record.hits.filter(h => !h.edit).length;
  const weight = record.hits.reduce((sum, h) => sum + (h.w || 1), 0);
  if (limit > 0 && serious >= limit) {
    await trigger(guild, userId, record, `${serious} destructive actions in ${CFG.nukeSeconds()} seconds`);
  } else if (editLimit > 0 && weight >= editLimit) {
    await trigger(guild, userId, record, `${record.hits.length} channel, role and server changes in ${CFG.nukeSeconds()} seconds`);
  }
}

module.exports = { emojiManager, emojiRoles, EMOJI_WORK, onAuditEntry, rememberChannel, rememberRole, WATCHED, EDITS, IDENTITY };
