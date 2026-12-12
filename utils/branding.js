// One place for the bot's look. Every embed footer and the PDF report read the avatar from here at the moment
// they are made, so a new avatar is picked up everywhere without touching the code. Messages the bot already
// posted and keeps (verify panel, ticket panel, spam trap, invite, level roadmap, leaderboard, self roles, notices, webhook messages, update posts, "How To Vouch" note) are redrawn when the avatar changes.
const store = require('./store');

const avatar = (client, size) => client.user.displayAvatarURL(size ? { size } : undefined);
// A still PNG for places that can't show WebP or GIF (the PDF report).
const avatarPng = (client, size = 256) => client.user.displayAvatarURL({ extension: 'png', forceStatic: true, size });
const footer = (client, label) => ({ text: `Groovix | ${label}`, iconURL: avatar(client) });

// Footer time. Discord draws its own "•" between a footer and the embed time on computers, and that mark can't
// be changed, so the time is written into the footer itself: "Groovix | Welcome | 04/12/2026 14:57".
// Done in one place, on every embed as it is sent, so every message that has a footer and a time gets it.
const TIME_TAIL = / \| \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/;
function footerTime(when) {
  const date = new Date(when);
  if (Number.isNaN(date.getTime())) return null;
  const format = timeZone => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(p => [p.type, p.value]));
    return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
  };
  try { return format((process.env.FOOTER_TIMEZONE || '').trim() || 'Europe/London'); } catch { /* unknown time zone name */ }
  try { return format('Europe/London'); } catch { return null; }
}
// Takes an embed as Discord would receive it and returns it with the time moved into the footer.
function withFooterTime(json) {
  try {
    if (!json || !json.footer || !json.footer.text || !json.timestamp) return json;
    const time = footerTime(json.timestamp);
    if (!time) return json;
    const { timestamp, ...rest } = json;
    return { ...rest, footer: { ...json.footer, text: `${String(json.footer.text).replace(TIME_TAIL, '')} | ${time}`.slice(0, 2048) } };
  } catch { return json; }
}
// One colour for every embed: purple (EMBED_COLOR in .env changes it). It is applied as each embed is sent, so no
// feature can drift from it. The only exception is a colour somebody picked in a command (/poll, /giveaway,
// /webhook, /embedcreator): those embeds are marked with ownColor and keep the picked colour.
const PURPLE = 0x9b59b6;
const OLD_DEFAULT = 0x5865f2; // saved by older versions when no colour was picked
function brandColor() {
  const m = /^#?([0-9a-f]{6})$/i.exec((process.env.EMBED_COLOR || '').trim());
  return m ? parseInt(m[1], 16) : PURPLE;
}
const KEEP = Symbol.for('groovix.ownColor');
// Marks an embed as carrying a picked colour. A missing colour, or the old built-in default, is not a pick.
function ownColor(embed, color) { if (embed && color !== null && color !== undefined && color !== OLD_DEFAULT) embed[KEEP] = true; return embed; }
// A colour typed or chosen in a command. Blurple is nudged by one step (invisible) so it is told apart from the old default.
const picked = color => (color === OLD_DEFAULT ? OLD_DEFAULT + 1 : color);
const PATCHED = Symbol.for('groovix.footerTime');
function installFooterTime() {
  const { EmbedBuilder } = require('discord.js');
  if (EmbedBuilder.prototype[PATCHED]) return;
  const original = EmbedBuilder.prototype.toJSON;
  EmbedBuilder.prototype.toJSON = function toJSON(...args) {
    const json = withFooterTime(original.apply(this, args));
    try { if (json && !this[KEEP]) json.color = brandColor(); } catch { /* the embed is sent as it is */ }
    return json;
  };
  EmbedBuilder.prototype[PATCHED] = true;
}
installFooterTime();

async function refreshAll(client) {
  const notes = [];
  for (const guild of require('./home').guilds(client)) {
    const run = async (label, job) => { try { await job(); notes.push(label); } catch { /* skip what can't be reached */ } };
    await run('verification message', () => require('./verify').ensurePanel(guild));
    await run('spam trap message', () => require('./honeypot').ensurePanel(guild, { onlyIfPosted: true }));
    await run('ticket panel', () => require('./tickets').refreshPanels(guild));
    await run('invite message', () => require('./invite').ensurePanel(guild, { onlyIfPosted: true }));
    await run('rules message', () => require('./rules').ensurePanel(guild, { onlyIfPosted: true }));
    await run('open polls', () => require('./polls').refreshAll(guild));
    await run('running giveaways', () => require('./giveaways').refreshAll(guild));
    await run('level roadmap', () => require('./levelPanels').ensureRoadmap(guild, { onlyIfPosted: true }));
    await run('leaderboard', () => require('./levelPanels').ensureLeaderboard(guild, { onlyIfPosted: true }));
    await run('hoster role message',()=>require('./hosterIcons').ensurePanel(guild,{onlyIfPosted:true}));
    await run('self role messages', () => require('./selfroles').ensurePanels(guild, { onlyIfPosted: true }));
    await run('notices', () => require('./notices').ensureAll(guild, { onlyIfPosted: true }));
    await run('webhook messages', () => require('./webhooks').refreshAll(guild));
    await run('update posts', () => require('./updates').sync(guild, { redraw: true }));
    await run('vouch note', async () => {
      const V = require('./vouches');
      const ch = V.getVouchChannel(guild);
      if (ch) V.refreshSticky(ch);
    });
  }
  return notes;
}

// Person-owned messages use the creator's current display name and avatar; old records keep the saved look.
function look(person, fallback = {}) {
  if (!person) return fallback;
  const user = person.user || person;
  let avatar = fallback.avatar;
  try { avatar = person.displayAvatarURL({ size: 128 }); } catch { /* retain saved avatar */ }
  return { name: person.displayName || user.globalName || user.username || fallback.name, avatar };
}
function personFooter(person, label, client) {
  return person && person.name ? { text: `${person.name} | ${label}`, ...(person.avatar ? { iconURL: person.avatar } : {}) } : footer(client, label);
}
const currentAvatar = client => client.user.avatar || 'default';

// Start-up: remember the avatar and redraw the ticket panel (the other kept messages are redrawn on every start anyway).
async function onReady(client) {
  const saved = store.read('branding', () => ({}));
  if (saved.avatar !== currentAvatar(client)) store.write('branding', { ...saved, avatar: currentAvatar(client), changedAt: Date.now() });
  for (const guild of require('./home').guilds(client)) await require('./tickets').refreshPanels(guild).catch(() => 0);
}

// While running: Discord tells the bot when its own profile changes. A new avatar redraws every kept message.
async function onProfileChange(client) {
  const saved = store.read('branding', () => ({}));
  if (saved.avatar === currentAvatar(client)) return false;
  store.write('branding', { ...saved, avatar: currentAvatar(client), changedAt: Date.now() });
  await refreshAll(client);
  try { require('./logger').botLog('INFO', 'New bot avatar detected: every kept message was redrawn.'); } catch { /* no logger */ }
  return true;
}

module.exports = { brandColor, ownColor, picked, PURPLE, look, personFooter, avatar, avatarPng, footer, footerTime, withFooterTime, refreshAll, onReady, onProfileChange };
