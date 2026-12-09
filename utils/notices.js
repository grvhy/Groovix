// Notices: messages the bot posts once and then keeps (wording in data/notice-texts.json).
//  - xbox:  the Xbox Enforcement Notice, inside its thread in the services channel. Footer "Groovix | Notice".
//  - vouch: the "leave a vouch" update, in the server's updates channel. Footer "Groovix | Updates".
// Each one is posted the first time the bot starts with it, without a ping (the user asked for the Update Pings
// mention to go). After that it is only ever edited (new avatar, new wording in an update); an edit also takes an
// old ping line off. Only `/notice post ping:True` pings, and only when an admin picks it. A notice
// somebody deleted is not posted again by itself: /notice post does that.
// Which message is which is saved in storage/notices.json through utils/store.js, so it is part of the backup.
const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const { footer } = require('./branding');
const store = require('./store');

const P = PermissionsBitField.Flags;
const STORE = 'notices';
const COLOR = 0x5865f2;
const DEFS = require('../data/notice-texts.json').notices;
const env = (key, fallback = '') => (process.env[key] || fallback).trim();

const servicesChannelId = () => env('XBOX_NOTICE_CHANNEL_ID', '100000000000101000');
const threadId = () => env('XBOX_NOTICE_THREAD_ID', '100000000000169000');
const announceChannelId = () => env('SERVER_UPDATES_CHANNEL_ID', '100000000000064000');
const pingRoleId = () => env('NOTICE_PING_ROLE_ID', '100000000000065000');
const enabled = () => env('NOTICES', 'on').toLowerCase() !== 'off';
// Where each notice lives.
const threatChannelId = () => env('THREAT_DEFENCE_CHANNEL_ID', '100000000000171000');
const targetId = key => (key === 'xbox' ? threadId() : key === 'threat' ? threatChannelId() : announceChannelId());
// The footer label. Threat Defence carries the running count of logged attempts: "Groovix | Server Defence #012".
function areaOf(def) {
  if (def.key !== 'threat') return def.area;
  let count = 0;
  try { count = require('./logbook').currentIn('defence'); } catch { count = 0; }
  return `${def.area} #${String(count).padStart(3, '0')}`;
}
const list = () => DEFS.map(d => ({ key: d.key, name: d.name, area: d.area, channelId: targetId(d.key) }));
const find = key => DEFS.find(d => d.key === key) || null;

function fill(text, guild) {
  const values = {
    guild: guild.id, ping:pingRoleId(),
    services: servicesChannelId(),
    tickets: env('TICKET_PANEL_CHANNEL_ID', '100000000000045000'),
    vouches: env('VOUCH_CHANNEL_ID', '100000000000046000'),
    hoster: env('OLD_GEN_HOSTER_ROLE_ID', '100000000000043000'),
    logo: env('NOTICE_LOGO_EMOJI', '<a:OGS_Logo:100000000000079000>'),
    trap: env('HONEYPOT_CHANNEL_ID', '100000000000102000'),
  };
  return String(text).replace(/\{(\w+)\}/g, (whole, name) => (values[name] !== undefined ? values[name] : whole));
}

const saved = () => { const s = store.read(STORE, () => ({})); return s && typeof s === 'object' && s.posted && typeof s.posted === 'object' ? s : { posted: {} }; };
const remember = (key, entry) => { const s = saved(); if (entry) s.posted[key] = entry; else delete s.posted[key]; store.write(STORE, s); };

// The message as it is sent. `at` is when the notice was first posted, so an edit keeps its date.
async function payload(guild, key, { at = Date.now() } = {}) {
  const def = find(key);
  const embeds = [];
  for (const part of def.embeds) {
    let text = fill(part.lines.join('\n'), guild);
    try { text = (await require('./emojis').resolveForSend(text, guild)).text; } catch { /* post it as written */ }
    const embed = new EmbedBuilder().setColor(COLOR).setDescription(text.slice(0, 4096));
    if (part.title) embed.setTitle(part.title);
    embeds.push(embed);
  }
  embeds.at(-1).setFooter(footer(guild.client, areaOf(def))).setTimestamp(at);
  const role = guild.roles.cache.get(pingRoleId());
  return { content: role ? `<@&${role.id}>` : '', embeds, roleId: role ? role.id : null };
}

async function channelFor(guild, key) {
  const id = targetId(key);
  if (!id) return null;
  return guild.channels.cache.get(id) || await guild.channels.fetch(id).catch(() => null);
}
function lacking(guild, ch) {
  const perms = ch.permissionsFor(guild.members.me);
  const need = [P.ViewChannel, ch.isThread?.() ? P.SendMessagesInThreads : P.SendMessages, P.EmbedLinks, P.ReadMessageHistory];
  return !perms || !perms.has(need);
}
const label = def => `Groovix | ${def.area}`;
// The bot's own copy of a notice: the saved message, or the newest one in the channel with the notice's footer.
async function existing(guild, ch, def) {
  const entry = saved().posted[def.key];
  if (entry && entry.channelId === ch.id && entry.messageId) {
    const message = await ch.messages.fetch(entry.messageId).catch(() => null);
    if (message) return { message, entry };
    return { message: null, entry };
  }
  const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  const message = recent ? recent.find(m => m.author.id === guild.client.user.id && !m.webhookId && String(m.embeds.at(-1)?.footer?.text || '').startsWith(label(def)) && (!def.match || String(m.embeds[0]?.description || '').includes(def.match))) || null : null;
  return { message, entry: null };
}

// Posts a notice or brings it up to date. Returns a short note.
//  fresh:        delete the old one and post it again (pings the notice role only when ping is true)
//  onlyIfPosted: never post, only redraw (used when the avatar changes)
//  auto:         start-up: post when it has never been posted, redraw when it is there, leave a deleted one alone
async function ensure(guild, key, { fresh = false, onlyIfPosted = false, auto = false, ping = false } = {}) {
  const def = find(key);
  if (!def) return `There is no notice called "${key}".`;
  const ch = await channelFor(guild, key);
  if (!ch || !ch.isTextBased?.()) return `${def.name}: I could not find ${key === 'xbox' ? 'the thread. Check XBOX_NOTICE_THREAD_ID' : key === 'threat' ? 'the channel. Check THREAT_DEFENCE_CHANNEL_ID' : 'the channel. Check SERVER_UPDATES_CHANNEL_ID'}.`;
  if (lacking(guild, ch)) return `${def.name}: I can't post in <#${ch.id}>. Give me View Channel, ${ch.isThread?.() ? 'Send Messages in Threads' : 'Send Messages'}, Embed Links and Read Message History there.`;
  if (ch.isThread?.() && ch.archived) { try { await ch.setArchived(false, 'Groovix notice'); } catch { /* sending re-opens a thread that is not locked */ } }
  const { message, entry } = await existing(guild, ch, def);
  if (!message && (onlyIfPosted || (auto && entry))) return onlyIfPosted ? `${def.name} has not been posted yet.` : `${def.name} was deleted from <#${ch.id}>, so I left it. \`/notice post\` posts it again.`;
  if (message && !fresh) {
    const at = (entry && entry.at) || message.createdTimestamp || Date.now();
    const p = await payload(guild, key, { at });
    await message.edit({ content: '', embeds: p.embeds, allowedMentions: { parse: [] } });
    if (!entry) remember(key, { channelId: ch.id, messageId: message.id, at });
    return `${def.name} is already in <#${ch.id}> (refreshed).`;
  }
  if (message) await message.delete().catch(() => {});
  const at = Date.now();
  const p = await payload(guild, key, { at });
  const sent = await ch.send({ content: ping ? p.content : '', embeds: p.embeds, allowedMentions: ping && p.roleId ? { roles: [p.roleId] } : { parse: [] } });
  remember(key, { channelId: ch.id, messageId: sent.id, at });
  return `${def.name} posted in <#${ch.id}>.`;
}

// Start-up and avatar changes: every notice, one after the other.
async function ensureAll(guild, options = {}) {
  if (!enabled()) return ['Notices are switched off (NOTICES=off).'];
  const notes = [];
  for (const def of DEFS) notes.push(await ensure(guild, def.key, options).catch(error => `${def.name}: ${error.message}`));
  return notes;
}

module.exports = { threatChannelId, areaOf, DEFS, STORE, enabled, list, find, fill, payload, ensure, ensureAll, servicesChannelId, threadId, announceChannelId, pingRoleId, targetId };
