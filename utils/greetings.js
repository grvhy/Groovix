// Welcome and exit messages (display name in the line, mention and username under it, the person's own avatar in
// the footer). The wording lives in data/welcome-messages.json and data/exit-messages.json.
// Messages are used in order, one per person, and start again from the top when the list runs out.
const fs = require('fs');
const path = require('path');
const { EmbedBuilder } = require('discord.js');
const { CFG } = require('./protect');
const store = require('./store');
const { avatar } = require('./branding');

const DATA = path.join(__dirname, '..', 'data');
const FALLBACK = { welcome: ['{username} just joined the server!'], exit: ['{username} has left the server. Goodbye!'] };

function list(kind) {
  try {
    const items = JSON.parse(fs.readFileSync(path.join(DATA, `${kind}-messages.json`), 'utf8'));
    const clean = Array.isArray(items) ? items.filter(s => typeof s === 'string' && s.trim()) : [];
    return clean.length ? clean : FALLBACK[kind];
  } catch { return FALLBACK[kind]; }
}

// Where each list is up to. Kept in memory as well as on disk, so the messages keep changing
// even when the place can't be saved or read back.
const place = {};

// Picks the next message in the list and remembers the place, even after a restart.
// With no saved place (first start, or a host that lost the file) it starts somewhere random,
// so a bot that restarts often doesn't keep posting the first line.
function next(kind) {
  const items = list(kind);
  if (!Number.isInteger(place[kind])) {
    let saved;
    try { saved = store.read('greetings', () => ({}))[kind]; } catch { /* start somewhere random */ }
    place[kind] = Number.isInteger(saved) && saved >= 0 ? saved : Math.floor(Math.random() * items.length);
  }
  const index = place[kind] % items.length;
  place[kind] = (index + 1) % items.length;
  try {
    const state = store.read('greetings', () => ({}));
    store.write('greetings', { ...(state && typeof state === 'object' ? state : {}), [kind]: place[kind] });
  } catch { /* not fatal: the place is still kept in memory */ }
  return items[index];
}

// A line holds one blank, {username} ({user} is the older spelling), and it is filled with the person's display
// name in bold. Under the line comes who that is: their mention, a "|" and their username in a code box.
//   **groov** just landed!
//   @groovhy | `groovhy`
// The mention sits inside an embed, so nobody is pinged by it.
const fill = (text, name) => text.replaceAll('{username}', name).replaceAll('{user}', name);
const plain = value => String(value || '').replace(/([\\*_~`|>])/g, '\\$1');
const boxed = value => String(value || '').replace(/`/g, '');
// The name people see in this server: nickname, then profile display name, then username.
const displayName = (member, user) => String(member.displayName || user.globalName || user.displayName || user.username || 'Someone');
const who = user => `${user.id ? `<@${user.id}> | ` : ''}\`${boxed(user.username)}\``;
// Footer: the person's own avatar and display name, then the area. The time is added after it as on every footer.
const personFooter = (user, name, label) => ({ text: `${name} | ${label}`, iconURL: user.displayAvatarURL() });

function channelFor(guild, id) {
  const ch = guild.channels.cache.get(id);
  return ch && ch.isTextBased() ? ch : null;
}

function card(kind, member, user) {
  const name = displayName(member, user);
  const text = fill(next(kind), `**${plain(name)}**`);
  return new EmbedBuilder().setColor(kind === 'welcome' ? 0x57f287 : 0xed4245)
    .setDescription(`${text}\n${who(user)}`)
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setFooter(personFooter(user, name, kind === 'welcome' ? 'Welcome' : 'Exit'))
    .setTimestamp();
}

async function sendWelcome(member) {
  const ch = channelFor(member.guild, CFG.welcomeChannel());
  if (!ch || !member.user) return;
  await ch.send({ embeds: [card('welcome', member, member.user)], allowedMentions: { parse: [] } }).catch(() => {});
}

async function sendExit(member) {
  const ch = channelFor(member.guild, CFG.exitChannel());
  const user = member.user;
  if (!ch || !user) return;
  await ch.send({ embeds: [card('exit', member, user)], allowedMentions: { parse: [] } }).catch(() => {});
}

// Posted in the exit channel when the bot bans someone (the spam trap), in place of the usual exit message.
// Never throws: a missing channel or a failed send must not stop the ban from being logged.
async function sendBanned(guild, user, reason) {
  try {
    const ch = channelFor(guild, CFG.exitChannel());
    if (!ch || !user) return false;
    const embed = new EmbedBuilder().setColor(0x992d22)
      .setAuthor({ name: user.username, iconURL: user.displayAvatarURL() })
      .setDescription(`🚫 **${user.username}** has been banned.\n**Reason:** ${reason}`)
      .setThumbnail(user.displayAvatarURL({ size: 256 }))
      .setFooter({ text: 'Groovix | Banned', iconURL: avatar(guild.client) })
      .setTimestamp();
    await ch.send({ embeds: [embed] });
    return true;
  } catch { return false; }
}

module.exports = { sendWelcome, sendExit, sendBanned, next, list, fill, card, displayName };
