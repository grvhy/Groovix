// Webhook messages made with /webhook create and changed with /webhook edit, plus the shared helper every
// other feature uses to post through a webhook (the Groovix-Updates feed).
// What was posted is saved in storage/webhooks.json so it can be edited later and redrawn when the bot's
// avatar changes. Webhook tokens are never saved: the bot asks Discord for its own webhook each time.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, PermissionsBitField } = require('discord.js');
const store = require('./store');
const { footer, avatarPng } = require('./branding');

const P = PermissionsBitField.Flags;
const FOOTER = 'Webhooks';
const DEFAULT_NAME = 'Groovix';
const DEFAULT_COLOR = 0x5865f2;
const KEEP = 500;
const IMAGE_FILE = 'image.png';

// Colours staff can type by name. Anything else must be a hex code such as #7b61ff.
const COLORS = {
  blurple: 0x5865f2, purple: 0x7b61ff, blue: 0x3498db, cyan: 0x1abc9c, green: 0x57f287, yellow: 0xfee75c, gold: 0xf1c40f,
  orange: 0xe67e22, red: 0xed4245, pink: 0xeb459e, white: 0xffffff, grey: 0x95a5a6, gray: 0x95a5a6, slate: 0x334155, black: 0x111214,
};
// Returns a number, or null when the text is not a colour.
function parseColor(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (!raw) return null;
  if (COLORS[raw] !== undefined) return COLORS[raw];
  const hex = raw.replace(/^#|^0x/, '');
  if (/^[0-9a-f]{6}$/.test(hex)) return parseInt(hex, 16);
  if (/^[0-9a-f]{3}$/.test(hex)) return parseInt(hex.split('').map(c => c + c).join(''), 16);
  return null;
}

// Lets staff type :emoji_name: in the pop-up form (there is no emoji picker in it). Names are matched against
// this server's emojis first, then every emoji the bot can see. Full <:name:id> emojis are left as they are.
function resolveEmojis(text, guild) {
  return String(text || '').replace(/(<a?)?:(\w{2,32}):(\d{15,22}>)?/g, (whole, open, name, close) => {
    if (open || close) return whole;
    const emoji = guild.emojis?.cache?.find(e => e.name === name) || guild.client.emojis?.cache?.find(e => e.name === name)
      || guild.emojis?.cache?.find(e => e.name.toLowerCase() === name.toLowerCase());
    return emoji ? `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>` : whole;
  });
}

function load() {
  const d = store.read('webhooks', () => ({}));
  if (!Array.isArray(d.messages)) d.messages = [];
  return d;
}
const list = guildId => load().messages.filter(m => m.guildId === guildId).sort((a, b) => b.updatedAt - a.updatedAt);
const find = (guildId, messageId) => load().messages.find(m => m.guildId === guildId && m.messageId === messageId) || null;
function remember(record) {
  const d = load();
  d.messages = d.messages.filter(m => m.messageId !== record.messageId);
  d.messages.push(record);
  if (d.messages.length > KEEP) d.messages = d.messages.slice(-KEEP);
  store.write('webhooks', d);
}
function forget(messageId) {
  const d = load();
  const before = d.messages.length;
  d.messages = d.messages.filter(m => m.messageId !== messageId);
  if (d.messages.length !== before) store.write('webhooks', d);
}
// Accepts a message link or a plain message ID.
const messageIdFrom = text => (String(text || '').trim().match(/(\d{15,22})\s*$/) || [])[1] || null;

// Why the bot can't use webhooks in this channel, or null when it can.
function cantUse(channel) {
  if (!channel || !channel.isTextBased?.() || typeof channel.fetchWebhooks !== 'function') return 'Pick a normal text channel.';
  const perms = channel.permissionsFor(channel.guild.members.me);
  if (!perms || !perms.has([P.ViewChannel, P.ManageWebhooks])) return `I need **View Channel** and **Manage Webhooks** in <#${channel.id}>.`;
  return null;
}

// The bot keeps one webhook of its own per channel and reuses it, so a channel never fills up with webhooks.
async function ownHook(channel) {
  const hooks = await channel.fetchWebhooks();
  const mine = hooks.find(h => h.owner?.id === channel.client.user.id && h.token);
  return mine || channel.createWebhook({ name: DEFAULT_NAME, avatar: avatarPng(channel.client), reason: 'Groovix webhook messages' });
}

// Posts through the bot's webhook in a channel under any name and picture.
// `avatar` is a picture (link or file data); without one the bot's current avatar is used.
async function sendAs(channel, { name = DEFAULT_NAME, avatar = null }, payload) {
  let hook = await ownHook(channel);
  const picture = avatar || avatarPng(channel.client);
  hook = await hook.edit({ name: String(name).slice(0, 80), avatar: picture, reason: 'Groovix webhook message' }).catch(() => hook);
  const message = await hook.send({ ...payload, allowedMentions: payload.allowedMentions || { parse: [] } });
  const avatarURL = hook.avatar ? `https://cdn.discordapp.com/avatars/${hook.id}/${hook.avatar}.png?size=256` : null;
  return { message, hook, avatarURL };
}

// What staff chose in the command is kept here until they publish or cancel (15 minutes at most).
const pending = new Map();
function hold(data, id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`) {
  pending.set(id, data);
  setTimeout(() => { if (pending.get(id) === data) pending.delete(id); }, 15 * 60000).unref?.();
  return id;
}
const get = id => pending.get(id) || null;
function take(id) { const data = pending.get(id); pending.delete(id); return data || null; }

// ---- /webhook messages ----
function linkOf(text) {
  const url = String(text || '').trim();
  return /^https?:\/\/\S+\.\S+$/i.test(url) ? url : null;
}

// record: { headline, text, color, image (true when a picture is attached), buttonLabel, buttonUrl, pingRoleId }
function buildPayload(client, record) {
  const embed = new EmbedBuilder().setColor(record.color ?? DEFAULT_COLOR).setFooter(footer(client, FOOTER));
  // The headline is drawn as a heading inside the text, because Discord shows custom emojis there but not always in titles.
  const head = record.headline ? `## ${record.headline}` : '';
  const body = [head, record.text || ''].filter(Boolean).join('\n').slice(0, 4096);
  if (body) embed.setDescription(body);
  if (record.image) embed.setImage(`attachment://${IMAGE_FILE}`);
  const components = [];
  if (record.buttonLabel && linkOf(record.buttonUrl)) {
    components.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(String(record.buttonLabel).slice(0, 80)).setURL(linkOf(record.buttonUrl))));
  }
  return { embeds: [embed], components };
}

// :emoji_name: left in the text because no emoji with that name was found (times such as 12:30:45 are not emojis).
function unknownEmojis(...texts) {
  const names = new Set();
  for (const text of texts) {
    for (const m of String(text || '').matchAll(/(<a?)?:(\w{2,32}):(\d{15,22}>)?/g)) {
      if (!m[1] && !m[3] && /[a-z]/i.test(m[2])) names.add(`:${m[2]}:`);
    }
  }
  return [...names];
}

// The preview shown before anything is published: who it posts as (name and avatar), where, the colour, any
// problem worth knowing, then the message exactly as it will look, with Publish / Edit text / Cancel under it.
// draft: { mode, channelId, name, avatarUrl, color, imageUrl, keepsImage, pingRoleId, reposts, headline, text, buttonLabel, buttonUrl }
function previewPayload(client, draft, id) {
  const color = draft.color ?? DEFAULT_COLOR;
  const hex = `#${color.toString(16).padStart(6, '0')}`;
  const lines = [
    `**Preview.** Nothing is ${draft.mode === 'edit' ? 'changed' : 'posted'} until you press **Publish**.`,
    `**Channel:** <#${draft.channelId}>`,
    `**Posts as:** ${draft.name} (name and avatar shown above)`,
    `**Colour:** \`${hex}\``,
  ];
  if (draft.pingRoleId) lines.push(`**Pings:** <@&${draft.pingRoleId}>`);
  if (draft.keepsImage && !draft.imageUrl) lines.push('**Picture:** the current one stays');
  if (draft.reposts) lines.push('⚠️ The name or avatar changes, so the message is posted again and the old one removed.');
  const unknown = unknownEmojis(draft.headline, draft.text);
  if (unknown.length) lines.push(`⚠️ I couldn't find ${unknown.length === 1 ? 'this emoji' : 'these emojis'}: ${unknown.map(n => `\`${n}\``).join(', ')}. ${unknown.length === 1 ? 'It' : 'They'} will show as plain text.`);
  if (draft.buttonUrl && !draft.buttonLabel) lines.push('⚠️ The button link has no button text, so no button is added.');
  const info = new EmbedBuilder().setColor(color).setDescription(lines.join('\n'))
    .setAuthor({ name: String(draft.name).slice(0, 80), iconURL: draft.avatarUrl || avatarPng(client) });
  const real = buildPayload(client, { ...draft, image: false });
  if (draft.imageUrl) real.embeds[0].setImage(draft.imageUrl);
  const controls = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`whp:publish:${id}`).setLabel('Publish').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`whp:edit:${id}`).setLabel('Edit text').setEmoji('✏️').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`whp:cancel:${id}`).setLabel('Cancel').setEmoji('✖️').setStyle(ButtonStyle.Danger),
  );
  return { content: '', embeds: [info, real.embeds[0]], components: [...real.components, controls] };
}

// Posts a new webhook message and saves it. `imageData` is the picture file (a Buffer) or null.
async function post(channel, record, { avatar = null, imageData = null, by = null } = {}) {
  const payload = buildPayload(channel.client, { ...record, image: !!imageData });
  if (imageData) payload.files = [new AttachmentBuilder(imageData, { name: IMAGE_FILE })];
  if (record.pingRoleId) { payload.content = `<@&${record.pingRoleId}>`; payload.allowedMentions = { roles: [record.pingRoleId] }; }
  const { message, hook, avatarURL } = await sendAs(channel, { name: record.name, avatar: avatar || record.avatarURL || null }, payload);
  const saved = {
    ...record, image: !!imageData, guildId: channel.guild.id, channelId: channel.id, webhookId: hook.id, messageId: message.id,
    avatarURL: avatar || record.avatarURL ? avatarURL : null, // null = follows the bot's avatar
    createdBy: record.createdBy || by, createdAt: record.createdAt || Date.now(), updatedAt: Date.now(),
    botAvatar: channel.client.user.avatar || 'default',
  };
  remember(saved);
  return saved;
}

// Changes a posted message in place (headline, text, colour, picture, button).
async function update(guild, record, changes, { imageData = null } = {}) {
  const channel = guild.channels.cache.get(record.channelId);
  if (!channel) throw new Error('the channel no longer exists');
  const next = { ...record, ...changes, image: imageData ? true : record.image };
  const payload = buildPayload(guild.client, next);
  if (imageData) { payload.files = [new AttachmentBuilder(imageData, { name: IMAGE_FILE })]; payload.attachments = []; }
  const hook = await guild.client.fetchWebhook(record.webhookId);
  await hook.editMessage(record.messageId, payload);
  next.updatedAt = Date.now();
  next.botAvatar = guild.client.user.avatar || 'default';
  remember(next);
  return next;
}

async function remove(guild, record) {
  const hook = await guild.client.fetchWebhook(record.webhookId).catch(() => null);
  if (hook) await hook.deleteMessage(record.messageId).catch(() => {});
  forget(record.messageId);
}

// Called when the bot's avatar changes: every saved webhook message gets the new avatar in its footer.
// With onlyStale (used on start-up) only messages drawn with an older avatar are touched.
async function refreshAll(guild, { onlyStale = false } = {}) {
  let done = 0;
  const now = guild.client.user.avatar || 'default';
  for (const record of list(guild.id)) {
    if (onlyStale && record.botAvatar === now) continue;
    try {
      const hook = await guild.client.fetchWebhook(record.webhookId);
      await hook.editMessage(record.messageId, { embeds: buildPayload(guild.client, record).embeds });
      remember({ ...record, botAvatar: now });
      done++;
    } catch (error) {
      if (error?.code === 10008 || error?.code === 10015) forget(record.messageId); // message or webhook was deleted
    }
  }
  return done;
}

module.exports = {
  FOOTER, DEFAULT_NAME, DEFAULT_COLOR, COLORS, IMAGE_FILE, parseColor, resolveEmojis, list, find, messageIdFrom, cantUse, ownHook, sendAs,
  buildPayload, previewPayload, unknownEmojis, post, update, remove, refreshAll, linkOf, hold, get, take,
};
