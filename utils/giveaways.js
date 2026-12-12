// Giveaways (/giveaway). A giveaway is one message with an Enter button. The prize, the entries, the end time and
// the winners are saved in storage/giveaways.json, so a giveaway carries on after a restart or an update and
// still ends on time. The Giveaway ID is the ID of that message.
const crypto = require('crypto');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField } = require('discord.js');
const store = require('./store');
const { footer } = require('./branding');
const Mentions=require('./mentions');
const Colors=require('./colors');

const ACTIVE_COLOR = 0x5865f2; // blurple while it is running
const ENDED_COLOR = 0x2b2d31; // clear dark slate once it is over
const E = {
  gift: '<a:DWC:100000000000125000>',
  host: '<:pb_user:100000000000163000>',
  entries: '<:pb_users:100000000000164000>',
  trophy: '<a:Trophy:100000000000126000>',
  ended: '<a:midnight_time:100000000000165000>',
  tick: '<a:greentick:100000000000167000>',
};
const MIN_MS = 10 * 1000;
const MAX_MS = 60 * 86400000;
const MAX_WINNERS = 20;

const ids = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);
// Who may use /giveaway: Owner, Co-Owner, Admin, Moderator and the Giveaways role.
const roleIds = () => ids(process.env.GIVEAWAY_ROLE_IDS || '100000000000066000,100000000000084000,100000000000057000,100000000000098000,100000000000081000');
const giveawaysRoleId = () => (process.env.GIVEAWAYS_ROLE_ID || '100000000000081000').trim();
const logChannelId = () => (process.env.GIVEAWAY_LOG_CHANNEL_ID || '100000000000166000').trim();
function canManage(member) {
  if (!member) return false;
  if (member.id === member.guild?.ownerId) return true;
  if (member.permissions?.has(PermissionsBitField.Flags.Administrator)) return true;
  const allowed = roleIds();
  return member.roles.cache.some(r => allowed.includes(r.id));
}

// "30m", "2h", "1d 12h", "1w". A bare number is minutes. Returns milliseconds, or null when it can't be read.
function parseDuration(text) {
  const typed = String(text || '').trim().toLowerCase();
  if (!typed || /mo/.test(typed)) return null; // months are not understood: write days or weeks
  if (/^\d+(\.\d+)?$/.test(typed)) return Math.round(Number(typed) * 60000);
  const UNIT = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 7 * 86400000 };
  let total = 0; let rest = typed;
  for (const m of typed.matchAll(/(\d+(?:\.\d+)?)\s*(w|d|h|m|s)[a-z]*/g)) { total += Number(m[1]) * UNIT[m[2]]; rest = rest.replace(m[0], ''); }
  if (!total || rest.replace(/[\s,]|and/g, '')) return null;
  return Math.round(total);
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
function human(ms) {
  const parts = [];
  let left = Math.round(ms / 1000);
  for (const [word, size] of [['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]) {
    const n = Math.floor(left / size); left -= n * size;
    if (n) parts.push(plural(n, word));
  }
  return parts.slice(0, 2).join(' ') || '0 seconds';
}

// ---- saved state ----
let db = null;
function load() {
  if (db) return db;
  db = store.read('giveaways', () => ({})) || {};
  if (!db.giveaways || typeof db.giveaways !== 'object') db.giveaways = {};
  return db;
}
const save = () => { try { store.write('giveaways', load()); } catch { /* not fatal */ } };
const get = id => load().giveaways[String(id)] || null;
const list = (guildId, { active } = {}) => Object.values(load().giveaways)
  .filter(g => g.guildId === guildId && (active === undefined || !g.ended === active))
  .sort((a, b) => (active === false ? (b.endedAt || 0) - (a.endedAt || 0) : a.endsAt - b.endsAt));
const linkOf = g => `https://discord.com/channels/${g.guildId}/${g.channelId}/${g.id}`;
const stamp = (ms, style) => `<t:${Math.floor(ms / 1000)}:${style}>`;

// ---- the giveaway message ----
function embedFor(g) {
  const embed = new EmbedBuilder()
    .setFooter({ text: `${String(g.hostName || 'Host').slice(0, 100)} | Giveaways`, ...(g.hostAvatar ? { iconURL: g.hostAvatar } : {}) })
    .setTimestamp(g.createdAt);
  if (!g.ended) {
    return require('./branding').ownColor(embed, g.color).setColor(Colors.drawable(g.color ?? ACTIVE_COLOR)).setTitle(`${E.gift} **${g.prize}**`.slice(0, 256)).setDescription([
      `⏳ Ends: ${stamp(g.endsAt, 'R')} (${stamp(g.endsAt, 'f')})`,
      `${E.host} Hosted by: <@${g.hostId}>`,
      `${E.entries} Entries: **${g.entries.length}**`,
      g.roleId ? `${E.tick} Role Required: ${Mentions.role(g.roleId,g.guildId)}` : null,
      `${E.trophy} Winners: ${g.winners}`,
    ].filter(Boolean).join('\n'));
  }
  const winners = g.cancelled ? 'Cancelled, no winner was drawn' : g.winnerIds.length ? g.winnerIds.map(id => `<@${id}>`).join(', ') : 'No valid entrants';
  return embed.setColor(ENDED_COLOR).setTitle(`**GIVEAWAY ${g.cancelled ? 'CANCELLED' : 'ENDED'}** ${E.gift}`).setDescription([
    `Prize: **${g.prize}**`,
    `${E.trophy} ${g.winners === 1 ? "Winner" : "Winners"}: ${winners}`,
    `${E.host} Hosted by: <@${g.hostId}>`,
    `${E.entries} Total Entries: **${g.entries.length}**`,
    `${E.ended} ${g.cancelled ? 'Cancelled' : 'Ended'}: ${stamp(g.endedAt || Date.now(), 'R')}`,
  ].join('\n'));
}
function rowFor(g) {
  const button = new ButtonBuilder().setCustomId('gw:enter');
  if (g.ended) button.setLabel(g.cancelled ? 'Giveaway Cancelled' : 'Giveaway Ended').setStyle(ButtonStyle.Secondary).setDisabled(true);
  else button.setLabel(`Enter (${g.entries.length})`).setStyle(ButtonStyle.Primary);
  return new ActionRowBuilder().addComponents(button);
}
const render = g => ({ embeds: [embedFor(g)], components: [rowFor(g)] });

// The footer shows whoever started the giveaway: their server avatar and display name, as they are right now.
function hostLook(member, fallback = {}) {
  if (!member) return { hostName: fallback.hostName || 'Host', hostAvatar: fallback.hostAvatar || null };
  return { hostName: member.displayName || member.user?.username || 'Host', hostAvatar: member.displayAvatarURL({ size: 128 }) };
}
function refreshHost(guild, g) {
  const member = guild.members.cache.get(g.hostId);
  if (member) Object.assign(g, hostLook(member, g));
}
async function messageOf(client, g) {
  const channel = client.channels.cache.get(g.channelId);
  if (!channel) return null;
  return channel.messages.fetch(g.id).catch(() => null);
}
async function redraw(client, g) {
  const guild = client.guilds.cache.get(g.guildId);
  if (guild) refreshHost(guild, g);
  const message = await messageOf(client, g);
  if (message) await message.edit(render(g)).catch(() => {});
  return message;
}

// ---- log channel ----
async function log(guild, title, g, fields = [], color = ACTIVE_COLOR) {
  try {
    const ch = guild.channels.cache.get(logChannelId());
    if (!ch || !ch.isTextBased()) return;
    const embed = new EmbedBuilder().setColor(color).setTitle(title).setTimestamp().setFooter(footer(guild.client, 'Giveaway Logs'))
      .addFields([
        { name: 'Giveaway ID', value: `\`${g.id}\``, inline: true },
        { name: 'Prize', value: String(g.prize).slice(0, 1024), inline: true },
        { name: 'Giveaway', value: `<#${g.channelId}>\n[Jump to giveaway](${linkOf(g)})`, inline: true },
        ...fields.filter(f => f && f.value !== null && f.value !== undefined && String(f.value).length)
          .map(f => ({ name: f.name, value: String(f.value).slice(0, 1024), inline: f.inline ?? true })),
      ]);
    const actorField=fields.find(f=>/^(Edited by|Ended by|Rerolled by|Cancelled by)$/.test(f.name));
    const actor=actorField ? /<@!?(\d+)>/.exec(String(actorField.value))?.[1] || null : /started/i.test(title) ? g.startedBy||g.hostId : null;
    const logs = require('./serverlogs');
    const plain = logs.strip(title).replace(/\b[a-z]/g, c => c.toUpperCase());
    const prize = `**${String(g.prize).slice(0, 80)}**`;
    const verb = /started/i.test(title) ? 'started' : /ended/i.test(title) ? 'ended' : /rerolled/i.test(title) ? 'rerolled' : /cancelled/i.test(title) ? 'cancelled' : /edited/i.test(title) ? 'edited' : null;
    const timedOut = /ended/i.test(title) && !actor; // the timer ran out, so Groovix ended it
    const say = verb ? { did: `${verb} the giveaway ${prize}`, unknown: /cancelled/i.test(title) ? `The giveaway ${prize} was cancelled because its message was deleted. Discord did not say who deleted it.` : null } : null;
    await logs.sign(guild,embed,timedOut ? guild.client.user.id : actor,{group:'giveaways',kind:'Giveaway',type:plain,say});
    logs.sent(embed, await ch.send({ embeds: [embed], allowedMentions: { parse: [] } }));
  } catch { /* a failed log never stops a giveaway */ }
}

// Why the bot can't post a giveaway in a channel, or null when it can.
function cannotPost(guild, channel) {
  const P = PermissionsBitField.Flags;
  const perms = channel && channel.permissionsFor ? channel.permissionsFor(guild.members.me) : null;
  return perms && perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks]) ? null
    : `I can't post in <#${channel ? channel.id : '?'}>. I need View Channel, Send Messages and Embed Links there.`;
}
const liveText = g => `🎉 The giveaway for **${g.prize}** is live in <#${g.channelId}> and ends ${stamp(g.endsAt, 'R')}.\nGiveaway ID: \`${g.id}\`\n[Jump to giveaway](${linkOf(g)})`;

// ---- preview ----
// /giveaway preview shows the message privately first. Nothing is posted or saved until Publish is pressed, and the
// time only starts counting then. A preview waits 15 minutes (as long as Discord keeps a private reply usable).
const PREVIEW_MS = 15 * 60000;
const previews = new Map(); // key -> { guildId, channelId, userId, prize, durationMs, winners, roleId, expires }
function blank({ guild, channel, prize, durationMs, winners, host, roleId = null, color = null, startedBy = null }) {
  return {
    id: null, guildId: guild.id, channelId: channel.id, prize: String(prize).trim().slice(0, 200), winners: Math.min(MAX_WINNERS, Math.max(1, Math.floor(winners) || 1)),
    hostId: host.id, ...hostLook(host), color, startedBy:startedBy||host.id, roleId: roleId || null, createdAt: Date.now(), endsAt: Date.now() + durationMs,
    entries: [], ended: false, endedAt: null, cancelled: false, winnerIds: [], pastWinnerIds: [],
  };
}
function preview({ guild, channel, prize, durationMs, winners, host, roleId = null, color = null, startedBy = null }) {
  for (const [key, p] of previews) if (p.expires < Date.now()) previews.delete(key);
  const g = blank({ guild, channel, prize, durationMs, winners, host, roleId, color, startedBy });
  const key = crypto.randomBytes(6).toString('hex');
  previews.set(key, { guildId: guild.id, channelId: channel.id, userId:startedBy||host.id, hostId:host.id, color, prize: g.prize, durationMs, winners: g.winners, roleId: g.roleId, expires: Date.now() + PREVIEW_MS });
  return {
    key,
    payload: {
      content: `👀 **Preview.** Only you can see this and nothing has been posted yet.\nIt will go in <#${channel.id}> and run for **${human(durationMs)}** from the moment you press **Publish**.`,
      embeds: [embedFor(g)],
      components: [
        new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('gw:preview-enter').setLabel('Enter (0)').setStyle(ButtonStyle.Primary).setDisabled(true)),
        new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`gw:publish:${key}`).setLabel('Publish').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`gw:discard:${key}`).setLabel('Discard').setStyle(ButtonStyle.Secondary)),
      ],
      allowedMentions: { parse: [] },
    },
  };
}
// Hands a waiting preview over once: a second press of Publish finds nothing, so it can never post twice.
function takePreview(key) {
  const p = previews.get(key);
  previews.delete(key);
  return p && p.expires >= Date.now() ? p : null;
}

// ---- start ----
// data: guild, channel, prize, durationMs, winners, host (member), roleId
async function start({ guild, channel, prize, durationMs, winners, host, roleId = null, color = null, startedBy = null }) {
  const g = blank({ guild, channel, prize, durationMs, winners, host, roleId, color, startedBy });
  const message = await channel.send({ ...render(g), allowedMentions: { parse: [] } });
  g.id = message.id;
  load().giveaways[g.id] = g;
  // Finished giveaways are kept for rerolls and the record; only the newest 200 stay on disk.
  const done = Object.values(load().giveaways).filter(x => x.ended).sort((a, b) => (a.endedAt || 0) - (b.endedAt || 0));
  for (const old of done.slice(0, Math.max(0, done.length - 200))) delete load().giveaways[old.id];
  save();
  await log(guild, '🎉 Giveaway started', g, [
    { name: 'Hosted by', value: `<@${host.id}>` }, { name: 'Winners', value: g.winners }, { name: 'Ends', value: `${stamp(g.endsAt, 'R')}\n${stamp(g.endsAt, 'f')}` },
    { name: 'Role required', value: g.roleId ? Mentions.role(g.roleId,g.guildId) : 'None' },
  ]);
  return g;
}

// ---- entering ----
// Pressing Enter puts the member in; pressing it again takes them out. Returns 'entered', 'withdrawn', 'ended' or 'role'.
function toggleEntry(id, member) {
  const g = get(id);
  if (!g || g.ended || Date.now() >= g.endsAt) return 'ended';
  if (g.entries.includes(member.id)) { g.entries = g.entries.filter(x => x !== member.id); save(); return 'withdrawn'; }
  if (g.roleId && !member.roles.cache.has(g.roleId)) return 'role';
  g.entries.push(member.id); save();
  return 'entered';
}

// ---- drawing winners ----
function shuffle(items) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
// Winners are drawn at random from the people who entered, are still in the server and still hold the required role.
async function draw(guild, g, count, exclude = []) {
  const winners = [];
  for (const id of shuffle(g.entries.filter(x => !exclude.includes(x)))) {
    if (winners.length >= count) break;
    const member = guild.members.cache.get(id) || await guild.members.fetch(id).catch(() => null);
    if (!member || member.user?.bot) continue;
    if (g.roleId && !member.roles.cache.has(g.roleId)) continue;
    winners.push(id);
  }
  return winners;
}
const congrats = (g, winnerIds) => `Congratulations ${winnerIds.map(id => `<@${id}>`).join(', ')}! You won **${g.prize}**!`;
async function announce(message, g, winnerIds, emptyText) {
  if (!message) return;
  const content = winnerIds.length ? congrats(g, winnerIds) : emptyText;
  await message.channel.send({ content, reply: { messageReference: message.id, failIfNotExists: false }, allowedMentions: { users: winnerIds, repliedUser: false } }).catch(() => {});
}

// Ends a giveaway: winners are drawn, the message turns dark slate with the button switched off, the winners are
// pinged under it and the result is logged. `by` is who ended it early, or null when the time ran out.
const closing = new Set();
async function end(client, id, by = null) {
  const g = get(id);
  if (!g || g.ended || closing.has(g.id)) return null;
  closing.add(g.id);
  try {
    const guild = client.guilds.cache.get(g.guildId);
    if (!guild) return null;
    const winnerIds = await draw(guild, g, g.winners);
    Object.assign(g, { ended: true, endedAt: Date.now(), endedBy: by ? by.id : null, winnerIds, pastWinnerIds: [...new Set([...(g.pastWinnerIds || []), ...winnerIds])] });
    save();
    const message = await redraw(client, g);
    await announce(message, g, winnerIds, `Nobody could win **${g.prize}**: there were no valid entrants.`);
    await log(guild, '🏁 Giveaway ended', g, [
      { name: 'Winner(s)', value: winnerIds.length ? winnerIds.map(x => `<@${x}>`).join(', ') : 'No valid entrants' }, { name: 'Total entries', value: g.entries.length },
      { name: 'Ended by', value: by ? `<@${by.id}>` : 'Time ran out' }, { name: 'Hosted by', value: `<@${g.hostId}>` },
    ], ENDED_COLOR);
    return g;
  } finally { closing.delete(g.id); }
}

// Draws new winners for a finished giveaway. Nobody who already won it can win it again.
async function reroll(client, id, by, count) {
  const g = get(id);
  if (!g || !g.ended || g.cancelled) return null;
  const guild = client.guilds.cache.get(g.guildId);
  if (!guild) return null;
  const winnerIds = await draw(guild, g, Math.min(MAX_WINNERS, Math.max(1, Math.floor(count) || g.winners)), g.pastWinnerIds || g.winnerIds);
  if (!winnerIds.length) return { g, winnerIds };
  const before = g.winnerIds;
  Object.assign(g, { winnerIds, pastWinnerIds: [...new Set([...(g.pastWinnerIds || []), ...before, ...winnerIds])], rerolls: (g.rerolls || 0) + 1 });
  save();
  const message = await redraw(client, g);
  await announce(message, g, winnerIds, '');
  await log(guild, '🔁 Giveaway rerolled', g, [
    { name: 'New winner(s)', value: winnerIds.map(x => `<@${x}>`).join(', ') }, { name: 'Previous winner(s)', value: before.length ? before.map(x => `<@${x}>`).join(', ') : 'None' },
    { name: 'Rerolled by', value: `<@${by.id}>` },
  ]);
  return { g, winnerIds };
}

// Stops a running giveaway without drawing a winner.
async function cancel(client, id, by, reason = null) {
  const g = get(id);
  if (!g || g.ended) return null;
  Object.assign(g, { ended: true, cancelled: true, endedAt: Date.now(), endedBy: by ? by.id : null, winnerIds: [] });
  save();
  await redraw(client, g);
  const guild = client.guilds.cache.get(g.guildId);
  if (guild) await log(guild, '🛑 Giveaway cancelled', g, [
    { name: 'Cancelled by', value: by ? `<@${by.id}>` : 'Message deleted' }, { name: 'Entries at the time', value: g.entries.length }, { name: 'Reason', value: reason || 'None given', inline: false },
  ], 0xed4245);
  return g;
}

// Changes a running giveaway. patch: { prize, addMs, winners, roleId } (roleId null removes the requirement).
// Returns { g, changes } where changes is a list of plain sentences, or { error }.
async function edit(client, id, by, patch) {
  const g = get(id);
  if (!g) return { error: 'I can\'t find a giveaway with that ID.' };
  if (g.ended) return { error: 'That giveaway is already over, so it can\'t be changed. `/giveaway reroll` draws new winners.' };
  const changes = [];
  if (patch.prize !== undefined && patch.prize !== null && String(patch.prize).trim() && String(patch.prize).trim() !== g.prize) {
    const next = String(patch.prize).trim().slice(0, 200);
    changes.push(`Prize: ${g.prize} → ${next}`); g.prize = next;
  }
  if (patch.addMs) {
    const next = g.endsAt + patch.addMs;
    if (next - Date.now() < MIN_MS) return { error: 'That would end the giveaway straight away. Use `/giveaway end` to end it now.' };
    if (next - Date.now() > MAX_MS) return { error: 'A giveaway can run for 60 days at most.' };
    changes.push(`Time: ${patch.addMs > 0 ? 'added' : 'removed'} ${human(Math.abs(patch.addMs))}, now ends ${stamp(next, 'R')}`); g.endsAt = next;
  }
  if (patch.winners !== undefined && patch.winners !== null && Math.floor(patch.winners) !== g.winners) {
    const next = Math.min(MAX_WINNERS, Math.max(1, Math.floor(patch.winners)));
    changes.push(`Winners: ${g.winners} → ${next}`); g.winners = next;
  }
  if (patch.roleId !== undefined && (patch.roleId || null) !== (g.roleId || null)) {
    changes.push(`Role required: ${g.roleId ? Mentions.role(g.roleId,g.guildId) : 'none'} → ${patch.roleId ? Mentions.role(patch.roleId,g.guildId) : 'none'}`); g.roleId = patch.roleId || null;
  }
  if (patch.color !== undefined && patch.color !== null && patch.color !== g.color) { g.color=patch.color; changes.push('Colour changed'); }
  if (!changes.length) return { error: 'Nothing to change: pick at least one thing to edit (prize, time, winners or role).' };
  save();
  await redraw(client, g);
  const guild = client.guilds.cache.get(g.guildId);
  if (guild) await log(guild, '✏️ Giveaway edited', g, [{ name: 'Edited by', value: `<@${by.id}>` }, { name: 'What changed', value: changes.join('\n'), inline: false }], 0xfee75c);
  return { g, changes };
}

// Every 10 seconds and on start: end the giveaways whose time is up (also the ones that ran out while the bot was off).
async function sweep(client) {
  for (const g of Object.values(load().giveaways)) {
    if (g.ended || Date.now() < g.endsAt) continue;
    if (!client.guilds.cache.has(g.guildId)) continue;
    await end(client, g.id).catch(() => {});
  }
}
// Redraws every running giveaway (the host's name or avatar may have changed).
async function refreshAll(guild) {
  for (const g of list(guild.id, { active: true })) await redraw(guild.client, g);
  save();
}
// A giveaway whose message was deleted is closed quietly, so it is not listed as running for ever.
function forget(messageId) {
  const g = get(messageId);
  if (!g || g.ended) return false;
  Object.assign(g, { ended: true, cancelled: true, endedAt: Date.now(), winnerIds: [] }); save();
  return true;
}

module.exports = {
  E, ACTIVE_COLOR, ENDED_COLOR, MIN_MS, MAX_MS, MAX_WINNERS, roleIds, giveawaysRoleId, logChannelId, canManage, parseDuration, human,
  peekPreview:key=>previews.get(key), get, list, linkOf, embedFor, rowFor, render, cannotPost, liveText, preview, takePreview, PREVIEW_MS, start, toggleEntry, draw, congrats, end, reroll, cancel, edit, sweep, refreshAll, forget,
  _reset: () => { db = null; },
};
