// Welcome and exit messages. The wording lives in data/welcome-messages.json and data/exit-messages.json.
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

// The only thing a message may contain is the person's username. {user} is the older spelling.
const fill = (text, name) => text.replaceAll('{username}', name).replaceAll('{user}', name);

function channelFor(guild, id) {
  const ch = guild.channels.cache.get(id);
  return ch && ch.isTextBased() ? ch : null;
}

async function sendWelcome(member) {
  const ch = channelFor(member.guild, CFG.welcomeChannel());
  if (!ch) return;
  const name = member.user.username;
  const text = fill(next('welcome'), name);
  const embed = new EmbedBuilder().setColor(0x57f287)
    .setAuthor({ name, iconURL: member.user.displayAvatarURL() })
    .setDescription(`**${text}**`)
    .setThumbnail(member.user.displayAvatarURL({ size: 256 }))
    .setFooter({ text: 'Groovix | Welcome', iconURL: avatar(member.client) })
    .setTimestamp();
  await ch.send({ embeds: [embed] }).catch(() => {});
}

async function sendExit(member) {
  const ch = channelFor(member.guild, CFG.exitChannel());
  const user = member.user;
  if (!ch || !user) return;
  const name = user.username;
  const text = fill(next('exit'), `**${name}**`);
  const embed = new EmbedBuilder().setColor(0xed4245)
    .setAuthor({ name, iconURL: user.displayAvatarURL() })
    .setDescription(text)
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setFooter({ text: 'Groovix | Exit', iconURL: avatar(member.client) })
    .setTimestamp();
  await ch.send({ embeds: [embed] }).catch(() => {});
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

module.exports = { sendWelcome, sendExit, sendBanned, next, list, fill };
