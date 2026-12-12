// /webhook: post a clean, branded message through a webhook, and change it later.
//   /webhook create  pick the channel, name, colour, avatar and picture (a file or a link, GIFs included), the headline emoji, the
//                    button colour and button emoji, then type the headline and message in a pop-up form
//                    a preview comes first: Publish, Edit text or Cancel
//   /webhook edit    pick one of the saved messages and change it
//   /webhook delete  remove one
// Every message ends with the bot's avatar and "Groovix | Webhooks".
const { SlashCommandBuilder, PermissionsBitField, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ChannelType } = require('discord.js');
const W = require('../utils/webhooks');
const { logModeration } = require('../utils/modlog');

const eph = { flags: 64 };
const { hold } = W;

const isPicture = file => !file || String(file.contentType || '').startsWith('image/');
const short = (text, n) => { const s = String(text || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

function form(id, title, record = {}) {
  const input = (key, label, style, value, { required = false, max, placeholder } = {}) => {
    const field = new TextInputBuilder().setCustomId(key).setLabel(label).setStyle(style).setRequired(required).setMaxLength(max);
    if (placeholder) field.setPlaceholder(placeholder);
    if (value) field.setValue(String(value).slice(0, max));
    return new ActionRowBuilder().addComponents(field);
  };
  return new ModalBuilder().setCustomId(id).setTitle(title).addComponents(
    input('headline', 'Headline', TextInputStyle.Short, record.headline, { max: 200, placeholder: 'e.g. :OGServices_Logo: New services available' }),
    input('text', 'Message', TextInputStyle.Paragraph, record.text, { required: true, max: 3800, placeholder: 'Bold with **text**. Custom emojis: type :emoji_name:' }),
    input('buttonLabel', 'Button text (optional)', TextInputStyle.Short, record.buttonLabel, { max: 80, placeholder: 'e.g. Open a ticket' }),
    input('buttonUrl', 'Button link (optional)', TextInputStyle.Short, record.buttonUrl, { max: 400, placeholder: 'https://...' }),
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('webhook')
    .setDescription('Post and edit clean webhook messages.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageWebhooks)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('create').setDescription('Post a new webhook message. A form opens, then a preview before anything is posted.')
      .addChannelOption(o => o.setName('channel').setDescription('Where to post it').setRequired(true)
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption(o => o.setName('name').setDescription('Name shown on the message (default: Groovix)').setMaxLength(80))
      .addStringOption(o => o.setName('color').setDescription('Colour name (purple, red, gold...) or a hex code such as #7b61ff').setMaxLength(20).setAutocomplete(true))
      .addAttachmentOption(o => o.setName('avatar').setDescription('Picture or GIF file shown next to the name (default: the Groovix avatar)'))
      .addStringOption(o => o.setName('avatar_link').setDescription('Or paste a link to a picture or GIF (Tenor and Giphy links work)').setMaxLength(400))
      .addAttachmentOption(o => o.setName('image').setDescription('Large picture or GIF file shown under the text'))
      .addStringOption(o => o.setName('image_link').setDescription('Or paste a link to a picture or GIF for under the text').setMaxLength(400))
      .addStringOption(o => o.setName('headline_emoji').setDescription('Emoji in front of the headline: pick it with the emoji button, any server').setMaxLength(120))
      .addStringOption(o => o.setName('button_color').setDescription('Colour of the button (the button text and link go in the form)').addChoices(...W.BUTTON_CHOICES))
      .addStringOption(o => o.setName('button_emoji').setDescription('Emoji on the button: pick it with the emoji button, any server').setMaxLength(80))
      .addRoleOption(o => o.setName('ping').setDescription('Role to ping with the message')))
    .addSubcommand(s => s.setName('edit').setDescription('Change a webhook message you posted with /webhook create. You see a preview first.')
      .addStringOption(o => o.setName('message').setDescription('Pick the message, or paste its link or ID').setRequired(true).setAutocomplete(true))
      .addStringOption(o => o.setName('color').setDescription('New colour name or hex code').setMaxLength(20).setAutocomplete(true))
      .addStringOption(o => o.setName('name').setDescription('New name (the message is posted again, Discord can\'t rename a sent one)').setMaxLength(80))
      .addAttachmentOption(o => o.setName('avatar').setDescription('New avatar file, picture or GIF (the message is posted again)'))
      .addStringOption(o => o.setName('avatar_link').setDescription('Or a link to the new avatar picture or GIF').setMaxLength(400))
      .addAttachmentOption(o => o.setName('image').setDescription('New large picture or GIF file'))
      .addStringOption(o => o.setName('image_link').setDescription('Or a link to the new large picture or GIF').setMaxLength(400))
      .addStringOption(o => o.setName('button_color').setDescription('New colour of the button').addChoices(...W.BUTTON_CHOICES))
      .addStringOption(o => o.setName('button_emoji').setDescription('New emoji on the button: pick it with the emoji button, any server').setMaxLength(80)))
    .addSubcommand(s => s.setName('delete').setDescription('Delete a webhook message you posted with /webhook create.')
      .addStringOption(o => o.setName('message').setDescription('Pick the message, or paste its link or ID').setRequired(true).setAutocomplete(true))
      .addStringOption(o => o.setName('reason').setDescription('Why? Saved and posted in the server logs').setMaxLength(500))),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    const typed = String(focused.value || '').toLowerCase();
    if (focused.name==='color') return interaction.respond(W.colorChoices(focused.value));
    const rows = W.list(interaction.guildId)
      .map((m) => {
        const channel = interaction.guild.channels.cache.get(m.channelId);
        return { name: short(`#${channel ? channel.name : 'deleted-channel'} • ${m.headline || m.text}`, 95), value: m.messageId };
      })
      .filter(r => r.name.toLowerCase().includes(typed) || r.value.includes(typed)).slice(0, 25);
    return interaction.respond(rows);
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const colorText = interaction.options.getString('color');
    const color = colorText ? require('../utils/branding').picked(W.parseColor(colorText)) : null;
    if (colorText && color === null) {
      return interaction.reply({ content: `I don't know the colour \`${colorText}\`. Use a name (${W.COLORS.map(([name])=>name).join(', ')}) or a hex code such as \`#7b61ff\`.`, ...eph });
    }
    const avatar = interaction.options.getAttachment('avatar');
    const image = interaction.options.getAttachment('image');
    if (!isPicture(avatar) || !isPicture(image)) return interaction.reply({ content: 'The avatar and the image must be picture files (PNG, JPG, GIF or WebP).', ...eph });
    const text = name => { const v = interaction.options.getString(name); return v ? v.trim() : null; };
    const avatarLink = avatar ? null : text('avatar_link');
    const imageLink = image ? null : text('image_link');
    for (const [label, link] of [['avatar_link', avatarLink], ['image_link', imageLink]]) {
      if (link && !W.safeLink(link)) return interaction.reply({ content: `\`${label}\` must be a full link starting with \`https://\`. To use a file from your device, attach it under **${label.replace('_link', '')}** instead.`, ...eph });
    }
    // Links, emojis and the button colour: picture links are read and emojis from other servers are copied after the form is sent.
    const extras = { avatarLink, imageLink, buttonStyle: text('button_color'), buttonEmoji: text('button_emoji'), headlineEmoji: sub === 'create' ? text('headline_emoji') : null };

    if (sub === 'create') {
      const channel = interaction.options.getChannel('channel');
      const problem = W.cantUse(guild.channels.cache.get(channel.id));
      if (problem) return interaction.reply({ content: problem, ...eph });
      const creator=require('../utils/branding').look(interaction.member||interaction.user);
      const id = hold({ mode: 'create', chosen: { createdBy:interaction.user.id,creatorName:creator.name,creatorAvatar:creator.avatar,
        channelId: channel.id, name: interaction.options.getString('name') || W.DEFAULT_NAME, color: color ?? W.DEFAULT_COLOR,
        avatarUrl: avatar?.url || null, imageUrl: image?.url || null, pingRoleId: interaction.options.getRole('ping')?.id || null, ...extras,
      } });
      return interaction.showModal(form(`wh:create:${id}`, 'New webhook message'));
    }

    const messageId = W.messageIdFrom(interaction.options.getString('message'));
    const record = messageId ? W.find(guild.id, messageId) : null;
    if (!record) {
      return interaction.reply({ content: 'I can only change messages posted with `/webhook create`. Pick one from the list that appears when you fill in **message**.', ...eph });
    }

    if (sub === 'delete') {
      await interaction.deferReply(eph);
      await W.remove(guild, record);
      await logModeration(guild, {
        action: 'settings', type: 'settings', title: 'Webhook message deleted', color: 0x95a5a6, moderator: interaction.user,
        reason: interaction.options.getString('reason'),
        fields: [{ name: 'Channel', value: `<#${record.channelId}>` }, { name: 'Headline', value: short(record.headline || record.text, 200) || '(none)' }],
      });
      return interaction.editReply('Webhook message deleted.');
    }

    const id = hold({ mode: 'edit', chosen: {
      messageId: record.messageId, color, name: interaction.options.getString('name'),
      avatarUrl: avatar?.url || null, imageUrl: image?.url || null, ...extras,
    } });
    return interaction.showModal(form(`wh:edit:${id}`, 'Edit webhook message', record));
  },

  form,
};
