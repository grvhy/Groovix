// /poll create, /poll end, /poll results, /poll list. Staff only (Manage Messages).
const { SlashCommandBuilder, PermissionsBitField, ChannelType, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const axios = require('axios');
const Polls = require('../utils/polls');
const { footer, look } = require('../utils/branding');
const Mentions = require('../utils/mentions');

const eph = { flags: 64 };
const MAX_IMAGE = 8 * 1024 * 1024;

const data = new SlashCommandBuilder()
  .setName('poll')
  .setDescription('Create and manage polls')
  .setDMPermission(false)
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .addSubcommand((s) => {
    s.setName('create').setDescription('Post a poll with a button for each answer')
      .addStringOption(o => o.setName('question').setDescription('What are you asking?').setRequired(true).setMaxLength(240))
      .addStringOption(o => o.setName('option1').setDescription('First answer').setRequired(true).setMaxLength(80))
      .addStringOption(o => o.setName('option2').setDescription('Second answer').setRequired(true).setMaxLength(80));
    for (let i = 1; i <= 7; i++) {
      if (i > 2) s.addStringOption(o => o.setName(`option${i}`).setDescription(`Answer ${i} (optional)`).setMaxLength(80));
      s.addStringOption(o => o.setName(`emoji${i}`).setDescription(`Emoji for answer ${i}, shown on the left (optional)`).setMaxLength(60));
    }
    return s
      .addStringOption(o => o.setName('schedule').setDescription('Pick when to post, or type DD/MM/YYYY HH:MM (UK time; default now)').setMaxLength(40).setAutocomplete(true))
      .addStringOption(o => o.setName('duration').setDescription('How long the poll stays open (default: no time limit)').addChoices(...Polls.DURATIONS.map(([name, value]) => ({ name, value }))))
      .addBooleanOption(o => o.setName('multiple').setDescription('Let people pick more than one answer (default: no)'))
      .addBooleanOption(o => o.setName('anonymous').setDescription('Hide who voted for what (default: no)'))
      .addBooleanOption(o => o.setName('hide-results').setDescription('Only show the results once the poll has closed (default: no)'))
      .addRoleOption(o => o.setName('voters').setDescription('Only members with this role can vote'))
      .addRoleOption(o => o.setName('ping').setDescription('Role to ping when the poll is posted'))
      .addChannelOption(o => o.setName('channel').setDescription('Where to post it (default: this channel)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addAttachmentOption(o => o.setName('image').setDescription('Picture shown under the poll'))
      .addStringOption(o => o.setName('colour').setDescription('Pick a colour from the list, or type your own hex code like #5865F2').setMaxLength(20).setAutocomplete(true));
  })
  .addSubcommand(s => s.setName('end').setDescription('Close a poll now and announce the result')
    .addIntegerOption(o => o.setName('id').setDescription('Poll number (shown at the bottom of the poll)').setRequired(true).setMinValue(1).setAutocomplete(true)))
  .addSubcommand(s => s.setName('results').setDescription('Show the full results of a poll, privately')
    .addIntegerOption(o => o.setName('id').setDescription('Poll number (shown at the bottom of the poll)').setRequired(true).setMinValue(1).setAutocomplete(true)))
  .addSubcommand(s => s.setName('list').setDescription('List the polls that are open right now'));

async function create(interaction) {
  const o = interaction.options;
  const channel = o.getChannel('channel') || interaction.channel;
  const me = interaction.guild.members.me;
  const perms = channel.permissionsFor(me);
  if (!perms || !perms.has([PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.EmbedLinks])) {
    return interaction.reply({ content: `I can't post in <#${channel.id}>. I need View Channel, Send Messages and Embed Links there.`, ...eph });
  }
  const options = [];
  for (let i = 1; i <= 7; i++) { const v = (o.getString(`option${i}`) || '').trim(); if (v) options.push(v.slice(0, 80)); }
  const unique = [...new Set(options.map(x => x.toLowerCase()))];
  if (options.length < 2) return interaction.reply({ content: 'A poll needs at least two answers.', ...eph });
  if (unique.length !== options.length) return interaction.reply({ content: 'Two of the answers are the same. Each answer has to be different.', ...eph });
  const colourText = o.getString('colour');
  const colour = colourText ? require('../utils/branding').picked(Polls.parseColor(colourText)) : Polls.DEFAULT_COLOR;
  if (colour === null) return interaction.reply({ content: 'I don\'t know that colour. Pick one from the list, or type a hex code with six characters like `#5865F2`.', ...eph });

  const postAt = Polls.parseWhen(o.getString('schedule'));
  if (postAt === null) return interaction.reply({content:'Pick a scheduled time or type a future date as DD/MM/YYYY HH:MM (within 60 days).',...eph});
  await interaction.deferReply(eph);
  const emojis=[];
  for (let i=1;i<=7;i++) {
    const answer=(o.getString(`option${i}`)||'').trim(), typed=(o.getString(`emoji${i}`)||'').trim();
    if (!answer && typed) return interaction.editReply({content:`Emoji ${i} needs answer ${i} too.`});
    if (!answer) continue;
    let emoji=null;
    if (typed) {
      emoji=Polls.cleanEmoji((await require('../utils/emojis').resolveForSend(typed,interaction.guild)).text);
      if (emoji===null) return interaction.editReply({content:`Emoji ${i} must be one emoji, not text.`});
    }
    emojis.push(emoji);
  }
  const creator=look(interaction.member || interaction.user);
  const length = Polls.durationMs(o.getString('duration') || 'none');
  const ping = o.getRole('ping');
  const poll = Polls.create({
    guildId: interaction.guildId, channelId: channel.id, question: o.getString('question'), options, multiple: o.getBoolean('multiple'),
    anonymous: o.getBoolean('anonymous'), hideResults: o.getBoolean('hide-results'), roleId: o.getRole('voters')?.id || null, color: colour,
    emojis, creatorName:creator.name, creatorAvatar:creator.avatar, postAt:postAt||null, durationMs:length, pingRoleId:ping?.id||null, createdBy: interaction.user.id, endsAt: length ? Date.now() + length : null,
  });

  // The picture is uploaded with the poll, so it does not disappear when the command's own copy expires.
  const files = [];
  const image = o.getAttachment('image');
  if (image && /^image\//.test(image.contentType || '') && image.size <= MAX_IMAGE) {
    try {
      const res = await axios.get(image.url, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: MAX_IMAGE });
      const name = `poll-${poll.id}.${(/\.(png|jpe?g|gif|webp)$/i.exec(image.name || '') || ['', 'png'])[1].toLowerCase()}`;
      files.push(new AttachmentBuilder(Buffer.from(res.data), { name }));
      Polls.update(poll.id, { image: `attachment://${name}` });
    } catch { /* the poll is posted without the picture */ }
  }
  if (postAt) {
    if (files.length) Polls.keepImage(poll.id,{name:files[0].name,data:Buffer.from(files[0].attachment).toString('base64')});
    return interaction.editReply({content:`Poll #${poll.id} is scheduled for <t:${Math.floor(postAt/1000)}:f> in <#${channel.id}>. Use /poll end to cancel it.`});
  }
  let message;
  try {
    message = await channel.send({ content: ping ? Mentions.role(ping.id,interaction.guildId) : undefined, ...Polls.render(interaction.client, poll), files, allowedMentions: Mentions.ping(ping?.id,interaction.guildId).allowedMentions });
  } catch (error) {
    Polls.update(poll.id, { closed: true, closedAt: Date.now() });
    return interaction.editReply({ content: `I could not post the poll in <#${channel.id}>: ${error.message}` });
  }
  // The picture stays a file on the poll's message and is always named by its file name (see imageRef in utils/polls.js).
  Polls.update(poll.id, { messageId: message.id, image: files.length ? `attachment://${files[0].name}` : null });

  const L = require('../utils/serverlogs');
  const e = L.entry(Polls.DEFAULT_COLOR, 'Poll started', `**${poll.question}**\n${poll.options.map((x, i) => `${Polls.NUMBERS[i]} ${x}`).join('\n')}`);
  L.field(e, 'By', L.who(interaction.user)); L.field(e, 'Channel', `<#${channel.id}>\n[Jump to poll](${Polls.linkOf(poll)})`);
  L.field(e, 'Closes', poll.endsAt ? `<t:${Math.floor(poll.endsAt / 1000)}:R>` : 'When staff end it');
  L.field(e, 'Settings', [poll.multiple ? 'several answers' : 'one answer', poll.anonymous ? 'anonymous' : 'votes visible', poll.hideResults ? 'results hidden until it closes' : null, poll.roleId ? `voters: ${Mentions.role(poll.roleId,poll.guildId)}` : null].filter(Boolean).join(', '), false);
  L.post(interaction.guild, 'messages', 'Poll', e, {actor:interaction.user});

  return interaction.editReply({ content: `✅ Poll #${poll.id} is live in <#${channel.id}>. ${poll.endsAt ? `It closes <t:${Math.floor(poll.endsAt / 1000)}:R>.` : 'It stays open until you press **End poll** or use `/poll end`.'}` });
}

module.exports = {
  data,
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    if (focused.name === 'schedule') return interaction.respond(Polls.scheduleChoices(focused.value));
    if (focused.name === 'colour') return interaction.respond(Polls.colorChoices(focused.value));
    const typed = String(focused.value || '');
    const sub = interaction.options.getSubcommand(false);
    const polls = Polls.list(interaction.guildId, sub === 'end' ? { open: true } : {}).filter(p => !typed || String(p.id).startsWith(typed)).slice(0, 25);
    await interaction.respond(polls.map(p => ({ name: `#${p.id}${p.closed ? ' (closed)' : ''} — ${p.question}`.slice(0, 100), value: p.id })));
  },
  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageMessages)) return interaction.reply({ content: 'Only staff can manage polls.', ...eph });
    const sub = interaction.options.getSubcommand();
    if (sub === 'create') return create(interaction);
    if (sub === 'list') {
      const open = Polls.list(interaction.guildId, { open: true });
      const embed = new EmbedBuilder().setColor(Polls.DEFAULT_COLOR).setTitle('Open polls').setFooter(footer(interaction.client, 'Polls')).setTimestamp()
        .setDescription(open.length ? open.slice(0, 20).map(p => `**#${p.id}** ${p.pending ? `${p.question.slice(0,80)} · scheduled <t:${Math.floor(p.postAt/1000)}:f>` : `[${p.question.slice(0,80)}](${Polls.linkOf(p)})`} · ${Polls.tally(p).voters} voter(s) · ${p.endsAt ? `closes <t:${Math.floor(p.endsAt / 1000)}:R>` : 'no time limit'}`).join('\n') : 'There are no open polls. Start one with `/poll create`.');
      return interaction.reply({ embeds: [embed], ...eph });
    }
    const poll = Polls.get(interaction.options.getInteger('id'));
    if (!poll || poll.guildId !== interaction.guildId) return interaction.reply({ content: 'I can\'t find a poll with that number. `/poll list` shows the open ones.', ...eph });
    if (sub === 'results') {
      const embed = require('../utils/branding').ownColor(new EmbedBuilder(), poll.color).setColor(Polls.drawable(poll.color ?? Polls.DEFAULT_COLOR)).setTitle(`Poll #${poll.id} results`).setFooter(footer(interaction.client, 'Polls')).setTimestamp()
        .setDescription(`**${poll.question}**\n\n${Polls.breakdown(poll)}\n\n${poll.closed ? Polls.resultLine(poll) : `Still open · ${Polls.tally(poll).voters} voter(s) so far`}${poll.anonymous ? '\n-# This poll is anonymous, so names are not kept on show.' : ''}`);
      return interaction.reply({ embeds: [embed], ...eph });
    }
    if (poll.closed) return interaction.reply({ content: `Poll #${poll.id} is already closed.`, ...eph });
    await interaction.deferReply(eph);
    await Polls.close(interaction.client, poll.id, interaction.user);
    return interaction.editReply({ content: poll.cancelled ? `Scheduled poll #${poll.id} cancelled.` : `Poll #${poll.id} is closed. ${Polls.resultLine(poll)}` });
  },
};
