// Self roles: members pick their own region, platform and ping roles, and can switch XP off, by pressing a
// button. One message per kind of role, in the self roles channel. The wording and the role names are in
// data/self-roles.json; which role and emoji each button uses can be changed from Discord with /selfroles set.
// A button never hands out a role that carries staff permissions, whatever it is pointed at.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } = require('discord.js');
const store = require('./store');
const { footer } = require('./branding');

const P = PermissionsBitField.Flags;
const CONFIG = require('../data/self-roles.json');
const STORE = 'selfroles';
const FOOTER = 'Groovix | Self Roles';
const COLOR = 0x5865f2;
const DANGEROUS = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.KickMembers, P.BanMembers, P.ManageMessages, P.ModerateMembers,
  P.ManageWebhooks, P.MentionEveryone, P.ManageNicknames, P.ManageGuildExpressions, P.ViewAuditLog, P.ManageThreads, P.ManageEvents, P.MuteMembers, P.DeafenMembers, P.MoveMembers];

const channelId = () => (process.env.SELF_ROLES_CHANNEL_ID || '100000000000044000').trim();
const saved = () => { const d = store.read(STORE, () => ({})); return { map: {}, ...(d && typeof d === 'object' ? d : {}) }; };
const OPTIONS = CONFIG.groups.flatMap(g => g.options.map(o => ({ ...o, group: g.key })));
const option = key => OPTIONS.find(o => o.key === key) || null;

function roleOf(opt, guild) {
  const chosen = saved().map[opt.key]?.roleId;
  if (opt.exempt && !chosen) { const role = require('./levels').exemptRole(guild); if (role) return role; }
  return (chosen && guild.roles.cache.get(chosen)) || guild.roles.cache.find(r => r.name.toLowerCase() === opt.role.toLowerCase()) || null;
}
// Why a role can't be handed out by a button, or null when it can.
function unsafe(guild, role) {
  if (role.id === guild.id || role.managed) return 'it is managed by Discord or another bot';
  if (DANGEROUS.some(flag => role.permissions.has(flag))) return 'it carries staff permissions';
  const me = guild.members.me;
  if (!me || me.roles.highest.comparePositionTo(role) <= 0) return 'it sits above my own role';
  return null;
}
function emojiOf(opt, guild) {
  const usable = require('./levels').usableEmoji;
  const chosen = saved().map[opt.key]?.emoji;
  if (chosen) return usable(guild, chosen, opt.emoji);
  for (const name of opt.emojiNames || []) {
    const hit = guild.emojis.cache.find(e => e.name.toLowerCase() === name.toLowerCase() && e.available !== false);
    if (hit) return `<${hit.animated ? 'a' : ''}:${hit.name}:${hit.id}>`;
  }
  const plain = /^<a?:\w+:\d+>$/.test(opt.emoji) ? '🚫' : opt.emoji;
  return usable(guild, opt.emoji, plain);
}

// One message for one kind of role, or null when none of its roles exist on this server.
function groupPayload(guild, group) {
  const ready = group.options.map(o => ({ o, role: roleOf(o, guild) })).filter(x => x.role && !unsafe(guild, x.role));
  if (!ready.length) return null;
  const lines = ready.map(({ o, role }) => `> ${emojiOf(o, guild)} - <@&${role.id}>`);
  const embed = new EmbedBuilder().setColor(COLOR)
    .setTitle(CONFIG.title)
    .setDescription(`${lines.join('\n')}\n\n**${group.question}**\n*${group.hint}*`)
    .setFooter(footer(guild.client, 'Self Roles'));
  const row = new ActionRowBuilder().addComponents(ready.slice(0, 5).map(({ o, role }) => new ButtonBuilder()
    .setCustomId(`sr:${group.key}:${o.key}`).setLabel(role.name.slice(0, 80)).setStyle(ButtonStyle.Secondary).setEmoji(emojiOf(o, guild))));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}
const groupOf = (message) => { const id = message.components?.[0]?.components?.[0]?.customId || ''; return id.startsWith('sr:') ? id.split(':')[1] : null; };

// Roles from data/self-roles.json this server does not have. With create = true they are made (no permissions).
async function missingRoles(guild, { create = false } = {}) {
  const missing = OPTIONS.filter(o => !roleOf(o, guild));
  const made = [];
  if (create) {
    for (const o of missing) {
      try { await guild.roles.create({ name: o.role, permissions: [], mentionable: false, reason: 'Groovix self role' }); made.push(o.role); } catch { /* listed as still missing */ }
    }
  }
  return { missing: missing.filter(o => !made.includes(o.role)).map(o => o.role), made };
}

// Keeps one message per kind of role in the self roles channel, in order. Returns a short note.
async function ensurePanels(guild, { fresh = false, onlyIfPosted = false } = {}) {
  const ch = guild.channels.cache.get(channelId());
  if (!ch || !ch.isTextBased?.()) return 'I could not find the self roles channel. Check SELF_ROLES_CHANNEL_ID.';
  const perms = ch.permissionsFor(guild.members.me);
  if (!perms || !perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) return `I can't post in <#${ch.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there.`;
  const recent = await ch.messages.fetch({ limit: 100 }).catch(() => null);
  const mine = recent ? [...recent.filter(m => m.author.id === guild.client.user.id && m.embeds[0]?.footer?.text === FOOTER && groupOf(m)).values()] : [];
  if (onlyIfPosted && !mine.length) return 'No self role messages have been posted yet.';
  if (fresh) { for (const m of mine) await m.delete().catch(() => {}); mine.length = 0; }
  let posted = 0; let refreshed = 0; const skipped = [];
  for (const group of CONFIG.groups) {
    const payload = groupPayload(guild, group);
    const old = mine.filter(m => groupOf(m) === group.key);
    if (!payload) { skipped.push(group.key); continue; }
    if (old.length) { await old[0].edit(payload); refreshed++; for (const extra of old.slice(1)) await extra.delete().catch(() => {}); }
    else if (!onlyIfPosted) { await ch.send(payload); posted++; }
  }
  const parts = [];
  if (posted) parts.push(`${posted} posted`);
  if (refreshed) parts.push(`${refreshed} refreshed`);
  if (skipped.length) parts.push(`${skipped.length} left out because none of their roles exist (${skipped.join(', ')})`);
  return `Self roles in <#${ch.id}>: ${parts.join(', ') || 'nothing to post'}.`;
}

// Start-up: the messages are posted by themselves the first time only; after that they are just kept up to date,
// so a message an admin deleted on purpose does not come back.
async function ensureOnStart(guild) {
  const data = saved();
  if (data.autoPosted) return ensurePanels(guild, { onlyIfPosted: true });
  const note = await ensurePanels(guild);
  if (/\d+ (posted|refreshed)/.test(note)) { const now = saved(); now.autoPosted = true; store.write(STORE, now); }
  return note;
}

// A member pressed a button: give the role, or take it away if they already have it. Returns the reply text.
async function toggle(member, key) {
  const opt = option(key);
  const guild = member.guild;
  const role = opt ? roleOf(opt, guild) : null;
  if (!opt || !role) return 'That role no longer exists. Ask an admin to run `/selfroles post`.';
  const why = unsafe(guild, role);
  if (why) return `I can't hand out <@&${role.id}> because ${why}.`;
  const has = member.roles.cache.has(role.id);
  if (opt.exempt) {
    const Levels = require('./levels');
    const out = !Levels.isOut(member);
    await Levels.setOut(member, out);
    if (out && !member.roles.cache.has(role.id)) await member.roles.add(role.id, 'Self role').catch(() => {});
    if (!out && member.roles.cache.has(role.id)) await member.roles.remove(role.id, 'Self role').catch(() => {});
    return out ? `🚫 You now have <@&${role.id}>: XP and levels are switched off for you. Press the button again to switch them back on.`
      : `✅ <@&${role.id}> removed: you are earning XP and levelling up again.`;
  }
  try {
    if (has) { await member.roles.remove(role.id, 'Self role'); return `Removed <@&${role.id}>.`; }
    await member.roles.add(role.id, 'Self role');
    return `Added <@&${role.id}>.`;
  } catch (error) { return `I could not change <@&${role.id}>: ${error.message}`; }
}

// /selfroles set: point a button at a role (and optionally an emoji) of your choice.
function setOption(guild, key, role, emoji) {
  const opt = option(key);
  if (!opt) return { error: 'I don\'t know that self role.' };
  const why = unsafe(guild, role);
  if (why) return { error: `<@&${role.id}> can't be a self role because ${why}.` };
  const data = saved();
  data.map[key] = { roleId: role.id, ...(emoji ? { emoji } : data.map[key]?.emoji ? { emoji: data.map[key].emoji } : {}) };
  store.write(STORE, data);
  return { option: opt };
}

module.exports = { FOOTER, CONFIG, OPTIONS, channelId, option, roleOf, unsafe, emojiOf, groupPayload, missingRoles, ensurePanels, ensureOnStart, toggle, setOption };
