// /webhook create and /webhook edit after the pop-up form is sent: a private preview is shown first, and the
// message is only posted or changed when staff press Publish. Edit text opens the form again; Cancel drops it.
const { Events } = require('discord.js');
const axios = require('axios');
const W = require('../utils/webhooks');
const { form } = require('../commands/webhook');
const { logModeration } = require('../utils/modlog');
const { botLog } = require('../utils/logger');

const MAX_BYTES = 8 * 1024 * 1024;
const eph = { flags: 64 };
const TOO_OLD = 'That preview is too old. Please run the command again.';
// Pictures are fetched straight away and re-uploaded, because the links Discord gives for uploads stop working after a while.
async function download(url) {
  if (!url) return null;
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 20000, maxContentLength: MAX_BYTES });
  return Buffer.from(res.data);
}
const hasColor = chosen => chosen.color !== null && chosen.color !== undefined;
// A picture that will be posted must really be a picture: a web page or a broken link is refused with a clear reason.
async function picture(url, what) {
  if (!url) return null;
  let data;
  try { data = await download(url); } catch (error) { throw new Error(`the ${what} could not be downloaded (${error.message})`); }
  if (!W.pictureKind(data)) throw new Error(`the ${what} is not a PNG, JPG, GIF or WebP picture`);
  return data;
}
// Done once, after the form is sent: pasted picture links are turned into picture files' links, and emojis picked
// from another server are copied into the bot's own collection so they can be drawn (utils/emojis.js).
async function prepare(guild, held) {
  const { chosen } = held;
  if (held.prepared) return;
  held.prepared = true; held.notes = [];
  for (const [key, link, what] of [['avatarUrl', chosen.avatarLink, 'avatar'], ['imageUrl', chosen.imageLink, 'picture']]) {
    if (!link || chosen[key]) continue;
    const found = await W.pictureLink(link);
    if (found) chosen[key] = found; else held.notes.push(`I found no picture or GIF at the ${what} link, so it is left out. Use a link that ends in .png, .jpg, .gif or .webp, or attach the file.`);
  }
  const Emojis = require('../utils/emojis');
  for (const key of ['buttonEmoji', 'headlineEmoji']) {
    if (chosen[key]) chosen[key] = (await Emojis.resolveForSend(chosen[key], guild)).text;
  }
}
// The button colour and emoji: what was picked in the command, otherwise what the message already has.
const buttonLook = (chosen, record = {}) => ({
  buttonStyle: chosen.buttonStyle ? (chosen.buttonStyle === 'link' ? null : chosen.buttonStyle) : (record.buttonStyle || null),
  buttonEmoji: chosen.buttonEmoji || record.buttonEmoji || null,
});

// The picture already on a posted message (its link), or null.
async function currentImage(guild, record) {
  if (!record.image) return null;
  const hook = await guild.client.fetchWebhook(record.webhookId).catch(() => null);
  const old = hook ? await hook.fetchMessage(record.messageId).catch(() => null) : null;
  return old?.attachments?.first?.()?.url || null;
}

// Everything the preview needs, worked out from what was chosen in the command and typed in the form.
async function draftOf(guild, held) {
  const { chosen, typed, mode } = held;
  if (mode === 'create') {
    return { mode, ...typed, ...buttonLook(chosen), notes: held.notes, guildId:guild.id,createdBy:chosen.createdBy,creatorName:chosen.creatorName,creatorAvatar:chosen.creatorAvatar, channelId: chosen.channelId, name: chosen.name, color: chosen.color, avatarUrl: chosen.avatarUrl, imageUrl: chosen.imageUrl, pingRoleId: chosen.pingRoleId };
  }
  const record = W.find(guild.id, chosen.messageId);
  if (!record) return null;
  if (held.oldImageUrl === undefined) held.oldImageUrl = chosen.imageUrl ? null : await currentImage(guild, record);
  return {
    mode, ...typed, ...buttonLook(chosen, record), notes: held.notes, guildId:guild.id,createdBy:record.createdBy,creatorName:record.creatorName,creatorAvatar:record.creatorAvatar,createdAt:record.createdAt, channelId: record.channelId, name: chosen.name || record.name, color: hasColor(chosen) ? chosen.color : record.color,
    avatarUrl: chosen.avatarUrl || record.avatarURL || null, imageUrl: chosen.imageUrl || held.oldImageUrl,
    keepsImage: !!record.image, reposts: !!(chosen.name || chosen.avatarUrl),
  };
}

// Posts or changes the message for real. Returns the text shown to staff afterwards.
async function publish(interaction, held) {
  const { chosen, typed, mode } = held;
  const guild = interaction.guild;
  const [avatar, imageData] = await Promise.all([picture(chosen.avatarUrl, 'avatar'), picture(chosen.imageUrl, 'picture')]);
  let saved; let what;

  if (mode === 'create') {
    const channel = guild.channels.cache.get(chosen.channelId);
    const problem = W.cantUse(channel);
    if (problem) return problem;
    saved = await W.post(channel, { ...typed, ...buttonLook(chosen), createdBy:chosen.createdBy,creatorName:chosen.creatorName,creatorAvatar:chosen.creatorAvatar, name: chosen.name, color: chosen.color, pingRoleId: chosen.pingRoleId }, { avatar, imageData, by: interaction.user.id });
    what = 'posted';
  } else {
    const record = W.find(guild.id, chosen.messageId);
    if (!record) return 'That message is no longer saved.';
    const changes = { ...typed, ...buttonLook(chosen, record), ...(hasColor(chosen) ? { color: chosen.color } : {}) };
    if (chosen.name || avatar) {
      // Discord can't change the name or avatar of a sent message, so it is posted again and the old one removed.
      const channel = guild.channels.cache.get(record.channelId);
      const problem = W.cantUse(channel);
      if (problem) return problem;
      const oldUrl = imageData ? null : await currentImage(guild, record);
      const keptImage = imageData || (oldUrl ? await download(oldUrl) : null);
      saved = await W.post(channel, { ...record, ...changes, name: chosen.name || record.name, pingRoleId: null }, { avatar, imageData: keptImage, by: interaction.user.id });
      await W.remove(guild, record);
      what = 'posted again with the new look';
    } else {
      saved = await W.update(guild, record, changes, { imageData });
      what = 'updated';
    }
  }

  await logModeration(guild, {
    action: 'settings', type: 'settings', title: `Webhook message ${mode === 'create' ? 'posted' : 'edited'}`, color: 0x5865f2,
    moderator: interaction.user, reason: `/webhook ${mode}`,
    fields: [
      { name: 'Channel', value: `<#${saved.channelId}>` }, { name: 'Posted as', value: saved.name },
      { name: 'Headline', value: (saved.headline || '(none)').slice(0, 200), inline: false },
    ],
  });
  const link = `https://discord.com/channels/${guild.id}/${saved.channelId}/${saved.messageId}`;
  return `✅ Webhook message ${what}: ${link}\nChange it any time with \`/webhook edit\`.`;
}

async function onForm(interaction) {
  const [, mode, id] = interaction.customId.split(':');
  const held = W.get(id);
  if (!held) return interaction.reply({ content: TOO_OLD, ...eph });
  const guild = interaction.guild;
  const value = key => interaction.fields.getTextInputValue(key).trim();
  const typed = {
    headline: value('headline'),
    text: value('text'),
    buttonLabel: value('buttonLabel') || null,
    buttonUrl: value('buttonUrl') || null,
  };
  if (typed.buttonLabel && !W.linkOf(typed.buttonUrl)) {
    const again = held.typed ? 'Press **Edit text** on the preview to fix it.' : 'Run the command again.';
    if (!held.typed) W.take(id);
    return interaction.reply({ content: `The button needs a full link starting with \`https://\`. Nothing was posted. ${again}`, ...eph });
  }
  held.mode = mode; held.typed = typed;
  // Sent from the Edit text button: the preview is redrawn in place. Otherwise a new private preview is shown.
  const redraw = typeof interaction.isFromMessage === 'function' && interaction.isFromMessage();
  if (redraw) await interaction.deferUpdate(); else await interaction.deferReply(eph);
  try {
    // Typed text: :name: becomes the emoji, and an emoji from another server is copied so it can be shown.
    const Emojis = require('../utils/emojis');
    await prepare(guild, held);
    typed.headline = (await Emojis.resolveForSend(typed.headline, guild)).text;
    typed.text = (await Emojis.resolveForSend(typed.text, guild)).text;
    // The headline emoji is put in front once; after that it is part of the headline and can be edited in the form.
    if (held.chosen.headlineEmoji) { typed.headline = `${held.chosen.headlineEmoji} ${typed.headline}`.trim(); held.chosen.headlineEmoji = null; }
    const draft = await draftOf(guild, held);
    if (!draft) { W.take(id); return interaction.editReply({ content: 'That message is no longer saved.', embeds: [], components: [] }); }
    return interaction.editReply(W.previewPayload(guild.client, draft, id));
  } catch (error) {
    botLog('ERROR', `Webhook preview failed: ${error.message}`);
    return interaction.editReply({ content: `I couldn't draw the preview: ${error.message}. Nothing was posted.`, embeds: [], components: [] }).catch(() => {});
  }
}

async function onButton(interaction) {
  const [, action, id] = interaction.customId.split(':');
  if (action === 'edit') {
    const held = W.get(id);
    if (!held) return interaction.update({ content: TOO_OLD, embeds: [], components: [] });
    return interaction.showModal(form(`wh:${held.mode}:${id}`, held.mode === 'create' ? 'New webhook message' : 'Edit webhook message', held.typed));
  }
  const held = W.take(id);
  if (!held) return interaction.update({ content: TOO_OLD, embeds: [], components: [] });
  if (action === 'cancel') {
    return interaction.update({ content: `Cancelled. Nothing was ${held.mode === 'edit' ? 'changed' : 'posted'}.`, embeds: [], components: [] });
  }
  await interaction.deferUpdate();
  try {
    return await interaction.editReply({ content: await publish(interaction, held), embeds: [], components: [] });
  } catch (error) {
    botLog('ERROR', `Webhook message failed: ${error.message}`);
    W.hold(held, id); // keep the preview usable so Publish can be pressed again
    return interaction.followUp({ content: `I couldn't do that: ${error.message}. Check that I have **Manage Webhooks** in that channel, then press **Publish** again.`, ...eph }).catch(() => {});
  }
}

// A coloured button on a posted webhook message: the person who pressed it gets the link, privately.
async function onOpen(interaction) {
  const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
  const record = interaction.message ? W.find(interaction.guildId, interaction.message.id) : null;
  const url = record ? W.linkOf(record.buttonUrl) : null;
  if (!url) return interaction.reply({ content: record ? 'This button has no link any more.' : 'This is only the preview. The button works once the message is published.', ...eph });
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(String(record.buttonLabel || 'Open').slice(0, 80)).setURL(url));
  return interaction.reply({ content: `**${String(record.buttonLabel || 'Open').slice(0, 80)}**`, components: [row], ...eph });
}

module.exports = {
  onOpen, picture, prepare,
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.inCachedGuild()) return;
    if (interaction.isModalSubmit() && interaction.customId.startsWith('wh:')) return onForm(interaction);
    if (interaction.isButton() && interaction.customId.startsWith('whp:')) return onButton(interaction);
    if (interaction.isButton() && interaction.customId === W.OPEN_ID) return onOpen(interaction);
  },
};
