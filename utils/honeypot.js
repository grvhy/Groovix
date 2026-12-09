// Groovix Shield: the spam trap channel. Anyone (person or bot) who writes in it is banned for good on the spot,
// their message is removed, and the "Trapped" counter on the trap message goes up by one.
// The counter only counts bans made here, and it is saved in storage/honeypot.json.
const path = require('path');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, PermissionsBitField } = require('discord.js');
const store = require('./store');
const { isTrusted, removedByGuard, setting } = require('./protect');
const { logIncident } = require('./incidents');
const { avatar } = require('./branding');

const P = PermissionsBitField.Flags;
const SHIELD_FILE = 'groovix-shield.png';
const SHIELD_PATH = path.join(__dirname, '..', 'assets', SHIELD_FILE);
// The headline is the first line of the message text: Discord only draws "###" headings and custom emojis there.
const TITLE = '### Spam Trap! <a:exclaim:100000000000144000>';
// The owner's wording. "-#" is Discord's small text; the link is the only one in the message.
const SAFETY_URL = 'https://discord.com/safety';
const TEXT = 'This channel is a **trap for spammers**. If you post `here`, you will be automatically **BANNED**!\n\n' +
  '-# As a friendly reminder, if somebody messages you privately with any **suspicious links**, **NSFW Discord invites** or wishes to talk to you and you do not know them, **do not click any links** and **do not join suspicious servers**.\n' +
  `-# Not sure about a message? Read [Discord's safety tips](${SAFETY_URL}).`;
const FOOTER = 'Groovix | Trapper';

const channelId = () => (process.env.HONEYPOT_CHANNEL_ID || '100000000000102000').trim();
const isTrap = message => !!message.guild && message.channelId === channelId();

// The Groovix Shield emoji: set in Discord with /honeypot emoji (saved), or HONEYPOT_BUTTON_EMOJI in .env.
// Accepts <:Groovix_Shield:123...>, <a:name:123...> or just the ID.
function shieldEmoji() {
  const raw = (setting('HONEYPOT_BUTTON_EMOJI') || '').trim();
  const m = raw.match(/^<(a?):(\w{2,32}):(\d{15,22})>$/) || raw.match(/^()()(\d{15,22})$/);
  return m ? { id: m[3], name: m[2] || 'Groovix_Shield', animated: m[1] === 'a' } : null;
}

// The emoji on the "Trapped" button. Its own setting, so the picture on the message can stay as it is:
// /honeypot emoji place:Trapped button (saved), or HONEYPOT_TRAPPED_EMOJI in .env. Animated emojis work on buttons.
// "same" uses the picture's emoji on the button too.
const DEFAULT_TRAPPED = '<a:banned:100000000000068000>';
function buttonEmoji() {
  const saved = (setting('HONEYPOT_TRAPPED_EMOJI') || '').trim();
  const raw = saved.toLowerCase() === 'same' ? '' : (saved || DEFAULT_TRAPPED);
  const m = raw.match(/^<(a?):(\w{2,32}):(\d{15,22})>$/) || raw.match(/^()()(\d{15,22})$/);
  return m ? { id: m[3], name: m[2] || 'banned', animated: m[1] === 'a' } : shieldEmoji();
}

function load() {
  const d = store.read('honeypot', () => ({}));
  if (!d.counts || typeof d.counts !== 'object') d.counts = {};
  if (!d.panels || typeof d.panels !== 'object') d.panels = {};
  return d;
}
const trappedCount = guildId => Number(load().counts[guildId]) || 0;
function addTrapped(guildId) {
  const d = load();
  d.counts[guildId] = (Number(d.counts[guildId]) || 0) + 1;
  store.write('honeypot', d);
  return d.counts[guildId];
}

// The trap message. With no custom emoji yet, the shield picture that ships with the bot is used and the button shows 🛡️.
function panelPayload(client, guildId, { plainEmoji = false } = {}) {
  const emoji = plainEmoji ? null : shieldEmoji();
  const trapped = plainEmoji ? null : buttonEmoji();
  const embed = new EmbedBuilder().setColor(0xed4245).setDescription(`${TITLE}\n${TEXT}`)
    .setThumbnail(emoji ? `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'png'}?size=128` : `attachment://${SHIELD_FILE}`)
    .setFooter({ text: FOOTER, iconURL: avatar(client) });
  const button = new ButtonBuilder().setCustomId('hp:count').setLabel(`Trapped: ${trappedCount(guildId)}`)
    .setStyle(ButtonStyle.Secondary).setDisabled(true).setEmoji(trapped ? { id: trapped.id, name: trapped.name, animated: trapped.animated } : '🛡️');
  return {
    embeds: [embed],
    components: [new ActionRowBuilder().addComponents(button)],
    files: emoji ? [] : [new AttachmentBuilder(SHIELD_PATH, { name: SHIELD_FILE })],
    attachments: [],
  };
}

const isPanel = (m, client) => m.author.id === client.user.id &&
  m.components.some(row => (row.components || []).some(c => c.customId === 'hp:count'));

// The number a posted trap message shows on its "Trapped: N" button.
function shownCount(message) {
  for (const row of message.components || []) for (const c of row.components || []) {
    const found = c.customId === 'hp:count' && /Trapped:\s*(\d+)/.exec(c.label || '');
    if (found) return Number(found[1]);
  }
  return 0;
}

// Keeps exactly one up-to-date trap message in the spam trap channel. Returns a short note for staff.
// options: fresh (post a new one), onlyIfPosted (only redraw an existing one)
async function ensurePanel(guild, { fresh = false, onlyIfPosted = false } = {}) {
  const ch = guild.channels.cache.get(channelId());
  if (!ch || !ch.isTextBased()) return 'I could not find the spam trap channel. Check HONEYPOT_CHANNEL_ID.';
  const perms = ch.permissionsFor(guild.members.me);
  if (!perms || !perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.ManageMessages])) {
    return `I can't run the trap in <#${ch.id}>. Give me View Channel, Send Messages, Embed Links, Attach Files, Read Message History and Manage Messages there.`;
  }
  const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  const old = recent ? [...recent.filter(m => isPanel(m, guild.client)).values()] : [];
  if (onlyIfPosted && !old.length) return 'No spam trap message has been posted yet.';
  // The counter never goes backwards: if the saved number is lower than the one on the trap message
  // (the saved file was lost and there was no backup), carry on from the number on the message.
  const shown = Math.max(0, ...old.map(shownCount));
  if (shown > trappedCount(guild.id)) { const d = load(); d.counts[guild.id] = shown; store.write('honeypot', d); }
  // If Discord refuses the custom emoji (the bot must be in the server that owns it), fall back to 🛡️.
  const withFallback = async (send) => {
    try { await send(panelPayload(guild.client, guild.id)); return ''; }
    catch { await send(panelPayload(guild.client, guild.id, { plainEmoji: true })); return ' ⚠️ I could not use the custom shield emoji, so I used 🛡️ instead. Set it again with `/honeypot emoji`.'; }
  };
  let message; let note;
  if (!fresh && old.length) {
    message = old[0];
    note = await withFallback(payload => message.edit(payload)).catch(() => '');
    for (const extra of old.slice(1)) await extra.delete().catch(() => {});
  } else {
    for (const m of old) await m.delete().catch(() => {});
    note = await withFallback(async (payload) => { message = await ch.send(payload); });
  }
  if (message) { const d = load(); d.panels[guild.id] = message.id; store.write('honeypot', d); }
  const ban = guild.members.me.permissions.has(P.BanMembers) ? '' : ' ⚠️ I need the **Ban Members** permission or the trap can\'t ban anyone.';
  return `The spam trap message is in <#${ch.id}> (Trapped: ${trappedCount(guild.id)}).${note}${ban}`;
}

// Redraws the counter a moment after a ban, so a wave of bots doesn't edit the message hundreds of times.
const timers = new Map();
function refreshSoon(guild) {
  if (timers.has(guild.id)) return;
  const t = setTimeout(() => { timers.delete(guild.id); ensurePanel(guild).catch(() => {}); }, 2000);
  if (t.unref) t.unref();
  timers.set(guild.id, t);
}

const busy = new Set(); // people being banned right now, so five quick messages count as one

// Runs for every message. Returns true when the message was in the trap channel (and has been dealt with).
async function onMessage(message) {
  if (!isTrap(message) || !message.author) return false;
  const { guild, author } = message;
  if (author.id === guild.client.user.id) return true; // my own trap message
  await message.delete().catch(() => {});
  if (message.system) return true; // "pinned a message" notices and the like
  if (message.webhookId) {
    await logIncident(guild, 'honeypot', new EmbedBuilder().setColor(0xfee75c).setTitle('🛡️ Groovix Shield: webhook message removed')
      .setDescription(`A webhook (**${author.username}**) posted in <#${message.channelId}>. Webhooks can't be banned, so I only removed the message. Check Server Settings ➔ Integrations ➔ Webhooks.`)
      .setTimestamp(), { action: 'spam', reason: 'Webhook wrote in the spam trap channel' });
    return true;
  }
  // The owner, the operator and ANTINUKE_TRUSTED_IDS are never banned: their message is simply removed.
  if (isTrusted(guild, author.id) || busy.has(author.id)) return true;
  busy.add(author.id);
  try {
    const reason = 'Groovix Shield: wrote in the spam trap channel';
    const member = message.member || await guild.members.fetch(author.id).catch(() => null);
    removedByGuard.add(author.id); // no exit message for trapped accounts
    setTimeout(() => removedByGuard.delete(author.id), 10 * 60000).unref?.();
    const problem = member && !member.bannable ? 'their role is above mine' : null;
    // deleteMessageSeconds also clears what they posted anywhere else in the last hour.
    const error = problem || await guild.bans.create(author.id, { reason, deleteMessageSeconds: 3600 }).then(() => null).catch(e => e.message);
    const said = (message.content || '').slice(0, 900) || (message.attachments?.size ? `(${message.attachments.size} attachment${message.attachments.size === 1 ? '' : 's'}, no text)` : '(no text)');
    const fields = [
      { name: 'User', value: `<@${author.id}> (${author.tag})\n${author.id}`, inline: true },
      { name: 'Account', value: `${author.bot ? 'Bot' : 'Person'}, created <t:${Math.floor(author.createdTimestamp / 1000)}:R>`, inline: true },
      { name: 'Message', value: said, inline: false },
    ];
    if (error) {
      removedByGuard.delete(author.id);
      await logIncident(guild, 'honeypot', new EmbedBuilder().setColor(0xfee75c).setTitle('🛡️ Groovix Shield: could NOT ban')
        .addFields(...fields, { name: 'Why not', value: `${error}. Move the Groovix Bot role above theirs and make sure I have Ban Members.`, inline: false })
        .setThumbnail(author.displayAvatarURL({ size: 128 })).setTimestamp(),
      { userId: author.id, userTag: author.tag, action: 'spam', reason: `Wrote in the spam trap channel (ban failed: ${error})` });
      return true;
    }
    const total = addTrapped(guild.id);
    refreshSoon(guild);
    await require('./greetings').sendBanned(guild, author, 'Spam trap'); // shown in the exit channel
    await logIncident(guild, 'honeypot', new EmbedBuilder().setColor(0xed4245).setTitle('🛡️ Groovix Shield: trapped and banned')
      .addFields(...fields, { name: 'Action', value: 'Banned for good. Their messages from the last hour were removed.', inline: true }, { name: 'Trapped so far', value: String(total), inline: true })
      .setThumbnail(author.displayAvatarURL({ size: 128 })).setTimestamp(),
    { userId: author.id, userTag: author.tag, action: 'honeypot', reason: 'Wrote in the spam trap channel', undo: { kind: 'ban' } });
  } finally {
    setTimeout(() => busy.delete(author.id), 15000).unref?.();
  }
  return true;
}

module.exports = { channelId, isTrap, shieldEmoji, buttonEmoji, DEFAULT_TRAPPED, trappedCount, panelPayload, ensurePanel, onMessage, TITLE, TEXT, FOOTER };
