// The messages the level system keeps: the roadmap (with the banner inside the embed and the opt-out button
// under it), the leaderboard, and the card /rank shows. All footers come from utils/branding.js, so a new bot
// avatar reaches them, and the kept ones are redrawn by refreshAll.
const path = require('path');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, AttachmentBuilder, PermissionsBitField } = require('discord.js');
const { footer } = require('./branding');
const L = require('./levels');

const P = PermissionsBitField.Flags;
const COLOR = 0x5865f2;
const ROADMAP_FOOTER = 'Groovix | XP & Level Roadmap';
const BOARD_FOOTER = 'Groovix | Leaderboards';
// The message posted by older versions ended "Groovix | Leaderboard": found by that so it is edited, not posted twice.
const BOARD_FOOTER_FIND = 'Groovix | Leaderboard';
const BANNER = 'groovix-level-roadmap.png';
const BANNER_FILE = path.join(__dirname, '..', 'assets', 'level-roadmap.png');
const NO_XP = () => (process.env.LEVEL_OPTOUT_EMOJI || '<:No_XP:100000000000131000>').trim();
const PAGE = 10;
const MAX_PAGES = 10;
const n = value => Number(value).toLocaleString('en-US');
const mult = value => `x${Number(value).toFixed(2).replace(/0$/, '')}`;

// ---- roadmap ----
function roadmapPayload(guild) {
  const lines = L.TIERS.map((tier) => {
    const role = L.roleFor(tier, guild);
    const emoji = L.emojiFor(tier, guild);
    return `${emoji ? `${emoji} ` : ''}${role ? `<@&${role.id}>` : `**${L.roleName(tier)}**`} · ${n(L.xpFor(tier.level))} XP\ngives you ${tier.phrase} name colour.\nno special permissions.`;
  });
  const roadmap = new EmbedBuilder().setColor(COLOR)
    .setTitle('Level Roadmap')
    .setDescription(`Chat to earn XP. Every 5 levels your name colour upgrades, from dull Slate to glowing Prismatic.\n\n${lines.join('\n\n')}`)
    .setImage(`attachment://${BANNER}`);
  const levels = guild.channels.cache.get(L.channelId());
  const how = new EmbedBuilder().setColor(COLOR)
    .setTitle('How XP works')
    .setDescription([
      `Every message you send earns **${L.xpMin()}–${L.xpMax()} XP**, once every ${Math.round(L.cooldownMs() / 1000)} seconds: text, photos, emojis, stickers and GIFs all count.`,
      `💎 **Server boosters** earn **${mult(L.boostWeekday())} XP** on weekdays and **${mult(L.boostWeekend())} XP** at weekends.`,
      'Press **My Level** below to see your level, and use `/levelslb` for the leaderboards.',
      '',
      `if you don't want to receive notifications you can **mute** ${levels ? `<#${levels.id}>` : 'the levels channel'} or you can **opt-out** with the button below to stop receiving levels.`,
    ].join('\n'))
    .setFooter(footer(guild.client, 'XP & Level Roadmap'));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('lv:opt').setLabel('Opt-Out / Opt-In').setStyle(ButtonStyle.Secondary).setEmoji(L.usableEmoji(guild, NO_XP(), '🚫')),
    new ButtonBuilder().setCustomId('lv:rank').setLabel('My Level').setStyle(ButtonStyle.Primary).setEmoji('📈'),
  );
  return { embeds: [roadmap, how], components: [row], files: [new AttachmentBuilder(BANNER_FILE, { name: BANNER })] };
}

// Finds the bot's own kept message in a channel by the footer of its last embed.
async function findKept(ch, label) {
  const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  if (!recent) return [];
  return [...recent.filter(m => m.author.id === ch.client.user.id && String(m.embeds.at(-1)?.footer?.text || '').startsWith(label)).values()];
}
function cannotPost(guild, ch, extra = []) {
  const perms = ch.permissionsFor(guild.members.me);
  const need = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory, ...extra];
  return !perms || !perms.has(need);
}

// Keeps exactly one up-to-date roadmap message in the roadmap channel. Returns a short note.
async function ensureRoadmap(guild, { fresh = false, onlyIfPosted = false } = {}) {
  const ch = guild.channels.cache.get(L.roadmapChannelId());
  if (!ch || !ch.isTextBased?.()) return 'I could not find the roadmap channel. Check LEVELS_ROADMAP_CHANNEL_ID.';
  if (cannotPost(guild, ch, [P.AttachFiles])) return `I can't post in <#${ch.id}>. Give me View Channel, Send Messages, Embed Links, Attach Files and Read Message History there.`;
  const old = await findKept(ch, ROADMAP_FOOTER);
  if (onlyIfPosted && !old.length) return 'No roadmap message has been posted yet.';
  const payload = roadmapPayload(guild);
  if (!fresh && old.length) {
    // The banner is sent again so a new version of the picture replaces the old one.
    await old[0].edit({ ...payload, attachments: [] });
    for (const extra of old.slice(1)) await extra.delete().catch(() => {});
    return `The roadmap is already in <#${ch.id}> (refreshed).`;
  }
  for (const m of old) await m.delete().catch(() => {});
  await ch.send(payload);
  return `Roadmap posted in <#${ch.id}>.`;
}

// ---- leaderboard ----
// Private answers (a board picked from the kept message, /levelslb, My Level) close by themselves so nothing piles up.
const closeAfterMs = () => { const n = Number((process.env.LEVELS_PRIVATE_CLOSE_SECONDS || '').trim()); return (Number.isFinite(n) && n >= 1 ? Math.min(n, 840) : 120) * 1000; };
const closingNote = () => { const s = Math.round(closeAfterMs() / 1000); return `-# Only you can see this. It closes by itself after ${s >= 120 ? `${Math.round(s / 60)} minutes` : s === 60 ? '1 minute' : `${s} seconds`}.`; };
const closers = new Map(); // message id -> timer
// Deletes a private answer later. Using it again (another board, next page) starts the wait again.
function closeLater(interaction, messageId = null) {
  const key = messageId && messageId !== '@original' ? messageId : (!messageId && interaction.message?.id) || interaction.id;
  if (closers.has(key)) clearTimeout(closers.get(key));
  const timer = setTimeout(() => {
    closers.delete(key);
    Promise.resolve().then(() => (messageId ? interaction.deleteReply(messageId) : interaction.deleteReply())).catch(() => { /* already dismissed, or Discord's 15 minutes ran out */ });
  }, closeAfterMs());
  if (timer.unref) timer.unref();
  closers.set(key, timer);
}
const MEDALS = ['🥇', '🥈', '🥉'];
function boardLines(rows, type, start) {
  return rows.map((r, i) => {
    const place = start + i;
    const head = MEDALS[place] ? `${MEDALS[place]} **#${place + 1}**` : `**#${place + 1}**`;
    const tail = type === 'xp' ? `Level **${r.level}** • ${n(r.xp)} XP` : type === 'msgs' ? `**${n(r.value)}** messages • Level ${r.level}` : type === 'reacts' ? `**${n(r.value)}** reactions • Level ${r.level}` : `**${n(r.value)}** XP • Level ${r.level}`;
    return `${head} • <@${r.id}> • ${tail}`;
  });
}
function boardMenu(customId, type) {
  return new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder('View another leaderboard')
    .addOptions(Object.entries(L.BOARDS).map(([value, label]) => ({ label, value, default: value === type }))));
}
// kept = the message that stays in the leaderboard channel: it always shows Overall XP, Reactions and Messages, and its menu
// answers privately (hidden = a private answer, which says when it closes by itself).
function leaderboardPayload(guild, { type = 'xp', page = 0, kept = false, hidden = false } = {}) {
  const kind = L.BOARDS[type] ? type : 'xp';
  const all = L.board(kind, { guild }).slice(0, PAGE * MAX_PAGES);
  const pages = Math.max(1, Math.ceil(all.length / PAGE));
  const at = Math.min(Math.max(0, page), pages - 1);
  const rows = all.slice(at * PAGE, at * PAGE + PAGE);
  const embed = new EmbedBuilder().setColor(COLOR)
    .setTitle(guild.name)
    .setDescription(`-# ${L.BOARDS[kind]}${pages > 1 ? ` · page ${at + 1} of ${pages}` : ''}\n${rows.length ? boardLines(rows, kind, at * PAGE).join('\n') : 'Nobody is on this leaderboard yet. Start chatting to earn XP!'}`);
  const embeds = [embed];
  // The kept message shows three boards at once: Overall XP, who has sent the most reactions, and the top 10 by messages.
  if (kept) {
    const top = L.board('reacts', { guild }).slice(0, PAGE);
    embeds.push(new EmbedBuilder().setColor(COLOR)
      .setDescription(`-# ${L.BOARDS.reacts}\n${top.length ? boardLines(top, 'reacts', 0).join('\n') : 'Nobody has reacted yet. Add a reaction to a message to get on this board!'}`));
    const chat = L.board('msgs', { guild }).slice(0, PAGE);
    embeds.push(new EmbedBuilder().setColor(COLOR)
      .setDescription(`-# ${L.BOARDS.msgs}\n${chat.length ? boardLines(chat, 'msgs', 0).join('\n') : 'Nobody has sent a message yet. Say hello to get on this board!'}`));
  }
  embeds.at(-1).setFooter(footer(guild.client, 'Leaderboards')).setTimestamp();
  const components = [boardMenu(kept ? 'lvp:board' : 'lv:board', kind)];
  if (kept) components.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('lv:rank').setLabel('My Level').setStyle(ButtonStyle.Primary).setEmoji('📈')));
  else if (pages > 1) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`lv:pg:${kind}:${at - 1}:p`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(at === 0),
      new ButtonBuilder().setCustomId(`lv:pg:${kind}:${at + 1}:n`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(at >= pages - 1),
    ));
  }
  return { ...(hidden ? { content: closingNote() } : {}), embeds, components, allowedMentions: { parse: [] } };
}
async function ensureLeaderboard(guild, { fresh = false, onlyIfPosted = false } = {}) {
  const ch = guild.channels.cache.get(L.leaderboardChannelId());
  if (!ch || !ch.isTextBased?.()) return 'I could not find the leaderboard channel. Check LEVELS_LEADERBOARD_CHANNEL_ID.';
  if (cannotPost(guild, ch)) return `I can't post in <#${ch.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there.`;
  const old = (await findKept(ch, BOARD_FOOTER_FIND)).filter(m => m.components.some(row => row.components.some(c => c.customId === 'lvp:board')));
  if (onlyIfPosted && !old.length) return 'No leaderboard message has been posted yet.';
  const payload = leaderboardPayload(guild, { kept: true });
  if (!fresh && old.length) {
    await old[0].edit(payload);
    for (const extra of old.slice(1)) await extra.delete().catch(() => {});
    return `The leaderboard is already in <#${ch.id}> (refreshed).`;
  }
  for (const m of old) await m.delete().catch(() => {});
  await ch.send(payload);
  return `Leaderboard posted in <#${ch.id}>.`;
}

// ---- /rank ----
function bar(done, total, width = 12) {
  const filled = total > 0 ? Math.max(0, Math.min(width, Math.round((done / total) * width))) : width;
  return `${'▰'.repeat(filled)}${'▱'.repeat(width - filled)}`;
}
function rankPayload(guild, member) {
  const p = L.profile(member.id);
  const out = L.isOut(member);
  const rank = L.rankOf(member.id, guild);
  const tierRole = p.tier ? L.roleFor(p.tier, guild) : null;
  const top = p.level >= L.MAX_LEVEL;
  const lines = [
    `**Level ${p.level}**${rank ? ` • Rank **#${rank}**` : ''} • ${n(p.xp)} XP • ${n(p.msgs)} messages${p.reacts ? ` • ${n(p.reacts)} reactions` : ''}`,
    top ? `${bar(1, 1)} Max level reached` : `${bar(p.into, p.need)} ${n(p.into)} / ${n(p.need)} XP to Level ${p.level + 1}`,
    p.tier ? `Name colour: ${L.emojiFor(p.tier, guild)} ${tierRole ? `<@&${tierRole.id}>` : `**${p.tier.name}**`}`.replace(/ {2,}/g, ' ') : 'Name colour: none yet',
  ];
  if (p.next) lines.push(`Next colour: **${p.next.name}** at Level ${p.next.level} (${n(Math.max(0, L.xpFor(p.next.level) - p.xp))} XP to go)`);
  if (L.isBooster(member)) lines.push(`💎 Booster bonus: **${mult(L.multiplier(member))} XP** right now`);
  if (out) lines.push('🚫 Opted out: no XP is being earned. Use `/levels opt in` to start again.');
  const user = member.user || member;
  const embed = new EmbedBuilder().setColor(p.tier ? parseInt(p.tier.color.slice(1), 16) : COLOR)
    .setAuthor({ name: member.displayName || user.username, iconURL: user.displayAvatarURL() })
    .setDescription(lines.join('\n'))
    .setFooter(footer(guild.client, 'Levels'));
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

module.exports = { ROADMAP_FOOTER, BOARD_FOOTER, BANNER, roadmapPayload, ensureRoadmap, leaderboardPayload, ensureLeaderboard, rankPayload, bar, closeLater, closingNote, closeAfterMs };
