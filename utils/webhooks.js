// Webhook messages made with /webhook create and changed with /webhook edit, plus the shared helper every
// other feature uses to post through a webhook (the Groovix-Updates feed).
// What was posted is saved in storage/webhooks.json so it can be edited later and redrawn when the bot's
// avatar changes. Webhook tokens are never saved: the bot asks Discord for its own webhook each time.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, PermissionsBitField } = require('discord.js');
const store = require('./store');
const { footer, avatarPng, look, personFooter } = require('./branding');

const P = PermissionsBitField.Flags;
const FOOTER = 'Webhooks';
const DEFAULT_NAME = 'Groovix';
const DEFAULT_COLOR = 0x5865f2;
const KEEP = 500;
const IMAGE_FILE = 'image.png';
// Button colours. Discord draws a button that opens a link in grey only, so a coloured button is a normal button:
// pressing it shows the link privately to the person who pressed it.
const BUTTON_STYLES = { blue: ButtonStyle.Primary, grey: ButtonStyle.Secondary, green: ButtonStyle.Success, red: ButtonStyle.Danger };
const BUTTON_CHOICES = [
  { name: 'Blue', value: 'blue' }, { name: 'Green', value: 'green' }, { name: 'Red', value: 'red' }, { name: 'Grey', value: 'grey' },
  { name: 'Link button (grey, opens the link straight away)', value: 'link' },
];
const OPEN_ID = 'whb:open';
// The kind of picture a file really is, read from its first bytes (a GIF must stay a GIF or it stops moving).
function pictureKind(data) {
  if (!data || data.length < 12) return null;
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'png';
  if (data[0] === 0xff && data[1] === 0xd8) return 'jpg';
  if (data.slice(0, 3).toString('latin1') === 'GIF') return 'gif';
  if (data.slice(0, 4).toString('latin1') === 'RIFF' && data.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
const imageFileFor = data => `image.${pictureKind(data) || 'png'}`;
// A button emoji from what was typed or picked: a custom emoji code, or one ordinary emoji. null when it is neither.
function buttonEmoji(text) {
  const value = String(text || '').trim();
  if (!value) return null;
  const custom = /^<(a?):(\w{2,32}):(\d{15,22})>/.exec(value);
  if (custom) return { id: custom[3], name: custom[2], animated: custom[1] === 'a' };
  const plain = /^(?:\p{Regional_Indicator}{2}|[\p{Extended_Pictographic}](?:\uFE0F|\u200D[\p{Extended_Pictographic}]|[\u{1F3FB}-\u{1F3FF}])*)/u.exec(value);
  return plain ? { name: plain[0] } : null;
}
// A full https link that does not point at the host itself or a private network.
function safeLink(text) {
  let url;
  try { url = new URL(String(text || '').trim()); } catch { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.includes(':') || !host.includes('.')) return null;
  return url.toString();
}
// Turns a pasted link into a picture link. A direct picture or GIF link is used as it is; a page from the GIF
// picker (Tenor, Giphy) or any other page is read for the picture it shows. Returns null when there is none.
async function pictureLink(text, fetchPage = null) {
  const url = safeLink(text);
  if (!url) return null;
  if (/\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(new URL(url).pathname + new URL(url).search)) return url;
  try {
    const get = fetchPage || (async (link) => (await require('axios').get(link, { timeout: 8000, maxContentLength: 1024 * 1024, responseType: 'text', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GroovixBot)' } })).data);
    const html = String(await get(url) || '');
    const meta = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i.exec(html)
      || /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html);
    return meta ? safeLink(meta[1].replace(/&amp;/g, '&')) : null;
  } catch { return null; }
}

const {COLORS,parseColor,colorChoices,drawable}=require('./colors');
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
  const avatarURL = hook.avatar ? `https://cdn.discordapp.com/avatars/${hook.id}/${hook.avatar}.${String(hook.avatar).startsWith('a_') ? 'gif' : 'png'}?size=256` : null;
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
function creatorOf(client, record) {
  const member=client.guilds?.cache?.get(record.guildId)?.members?.cache?.get(record.createdBy);
  return look(member,{name:record.creatorName,avatar:record.creatorAvatar});
}
function buildPayload(client, record, { preview = false } = {}) {
  const embed = require('./branding').ownColor(new EmbedBuilder(), record.color).setColor(drawable(record.color ?? DEFAULT_COLOR)).setFooter(personFooter(creatorOf(client,record),FOOTER,client)).setTimestamp(record.createdAt||Date.now());
  // The headline is drawn as a heading inside the text, because Discord shows custom emojis there but not always in titles.
  const head = record.headline ? `## ${record.headline}` : '';
  const body = [head, record.text || ''].filter(Boolean).join('\n').slice(0, 4096);
  if (body) embed.setDescription(body);
  if (record.image) embed.setImage(`attachment://${record.imageFile || IMAGE_FILE}`);
  const components = [];
  if (record.buttonLabel && linkOf(record.buttonUrl)) {
    const style = BUTTON_STYLES[record.buttonStyle];
    const button = new ButtonBuilder().setLabel(String(record.buttonLabel).slice(0, 80));
    // A colour was chosen: a normal button that hands the link to whoever presses it. Otherwise Discord's grey link button.
    if (style) button.setStyle(style).setCustomId(OPEN_ID).setDisabled(preview); else button.setStyle(ButtonStyle.Link).setURL(linkOf(record.buttonUrl));
    const emoji = buttonEmoji(record.buttonEmoji);
    if (emoji) button.setEmoji(emoji);
    components.push(new ActionRowBuilder().addComponents(button));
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
  if (draft.pingRoleId) lines.push(`**Pings:** ${require('./mentions').role(draft.pingRoleId,draft.guildId)}`);
  if (draft.keepsImage && !draft.imageUrl) lines.push('**Picture:** the current one stays');
  if (draft.reposts) lines.push('⚠️ The name or avatar changes, so the message is posted again and the old one removed.');
  const unknown = unknownEmojis(draft.headline, draft.text);
  if (unknown.length) lines.push(`⚠️ I couldn't find ${unknown.length === 1 ? 'this emoji' : 'these emojis'}: ${unknown.map(n => `\`${n}\``).join(', ')}. ${unknown.length === 1 ? 'It' : 'They'} will show as plain text.`);
  if (draft.buttonUrl && !draft.buttonLabel) lines.push('⚠️ The button link has no button text, so no button is added.');
  if (draft.buttonLabel && BUTTON_STYLES[draft.buttonStyle]) lines.push(`**Button:** ${draft.buttonStyle}. Pressing it shows the link privately to that person (Discord only draws link buttons in grey).`);
  if (draft.buttonEmoji && !buttonEmoji(draft.buttonEmoji)) lines.push('⚠️ I could not read the button emoji, so the button has none.');
  for (const note of draft.notes || []) lines.push(`⚠️ ${note}`);
  const info = require('./branding').ownColor(new EmbedBuilder(), draft.color).setColor(color).setDescription(lines.join('\n'))
    .setAuthor({ name: String(draft.name).slice(0, 80), iconURL: draft.avatarUrl || avatarPng(client) });
  const real = buildPayload(client, { ...draft, image: false }, { preview: true });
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
  record={...record, guildId:channel.guild.id,createdBy:record.createdBy||by,createdAt:record.createdAt||Date.now()};
  const creator=creatorOf(channel.client,record); record.creatorName=creator.name; record.creatorAvatar=creator.avatar;
  if (imageData) record.imageFile = imageFileFor(imageData);
  const payload = buildPayload(channel.client, { ...record, image: !!imageData });
  if (imageData) payload.files = [new AttachmentBuilder(imageData, { name: record.imageFile })];
  if (record.pingRoleId) Object.assign(payload,require('./mentions').ping(record.pingRoleId,channel.guild.id));
  const { message, hook, avatarURL } = await sendAs(channel, { name: record.name, avatar: avatar || record.avatarURL || null }, payload);
  const saved = {
    ...record, image: !!imageData, guildId: channel.guild.id, channelId: channel.id, webhookId: hook.id, messageId: message.id,
    avatarURL: avatar || record.avatarURL ? avatarURL : null, // null = follows the bot's avatar
    createdBy: record.createdBy || by, createdAt: record.createdAt || Date.now(), updatedAt: Date.now(),
    botAvatar: channel.client.user.avatar || 'default', footerStyle:2,
  };
  remember(saved);
  return saved;
}

// Changes a posted message in place (headline, text, colour, picture, button).
async function update(guild, record, changes, { imageData = null } = {}) {
  const channel = guild.channels.cache.get(record.channelId);
  if (!channel) throw new Error('the channel no longer exists');
  const next = { ...record, ...changes, image: imageData ? true : record.image, ...(imageData ? { imageFile: imageFileFor(imageData) } : {}) };
  const payload = buildPayload(guild.client, next);
  if (imageData) { payload.files = [new AttachmentBuilder(imageData, { name: next.imageFile })]; payload.attachments = []; }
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
    if (onlyStale && record.botAvatar === now && record.footerStyle===2) continue;
    try {
      const hook = await guild.client.fetchWebhook(record.webhookId);
      const drawn = buildPayload(guild.client, record);
      await hook.editMessage(record.messageId, { embeds: drawn.embeds, components: drawn.components });
      remember({ ...record, botAvatar: now,footerStyle:2 });
      done++;
    } catch (error) {
      if (error?.code === 10008 || error?.code === 10015) forget(record.messageId); // message or webhook was deleted
    }
  }
  return done;
}

module.exports = {
  FOOTER, DEFAULT_NAME, DEFAULT_COLOR, COLORS, colorChoices, IMAGE_FILE, parseColor, resolveEmojis, list, find, messageIdFrom, cantUse, ownHook, sendAs,
  buildPayload, previewPayload, unknownEmojis, BUTTON_STYLES, BUTTON_CHOICES, OPEN_ID, pictureKind, imageFileFor, buttonEmoji, safeLink, pictureLink, post, update, remove, refreshAll, linkOf, hold, get, take,
};
