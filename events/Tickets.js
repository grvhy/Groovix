// Ticket buttons: open, claim/unclaim, details, status, close flow, transcript, reopen, delete, and Manage:
// add or remove a member, hand the ticket to another hoster, rename it, send the transcript. Manage runs the same
// code as /ticket, so hosters who do not see /ticket in Discord's command list can still do all of it.
const {
  Events, ChannelType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
  ModalBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder,
} = require('discord.js');
const T = require('../utils/tickets');

const eph = { flags: MessageFlags.Ephemeral };
const busy = new Set(); // stops double-clicks opening two tickets

async function openTicket(interaction, typeKey) {
  const type = T.TYPES[typeKey];
  if (!type) return interaction.reply({ content: 'That service is not available.', ...eph });
  const { guild, user, member } = interaction;
  if (member.roles.cache.has(T.CFG.blacklist())) {
    return interaction.reply({ content: 'You are blacklisted from opening tickets.', ...eph });
  }
  const existing = T.openTicketOf(guild, user.id);
  if (existing) {
    return interaction.reply({ content: `You already have an open ticket in <#${existing}>! Please use that channel or close it first.`, ...eph });
  }
  if (busy.has(user.id)) return interaction.reply({ content: 'Your ticket is already being created…', ...eph });
  busy.add(user.id);
  try {
    await interaction.deferReply(eph);
    const number = T.nextNumber(guild.id, typeKey);
    const name = T.channelName(typeKey, user.username, number);
    const channel = await guild.channels.create({
      name, type: ChannelType.GuildText,
      parent: T.CFG.category() || '100000000000043000',
      topic: `${type.label} ticket #${number} for ${user.tag}`,
      permissionOverwrites: T.ticketOverwrites(guild, user, typeKey),
    });
    const d = T.load();
    d.tickets[channel.id] = {
      ownerId: user.id, ownerTag: user.tag, type: typeKey, number, name,
      claimedBy: null, status: 'pending', gamertag: null, details: null,
      closed: false, createdAt: Date.now(), lastActivity: Date.now(), reminded: false, cardId: null,
    };
    T.save(d);
    require('../utils/ticketStats').record('opened', { type: typeKey, number, channelId: channel.id, by: user.id, ownerId: user.id });

    const info = new EmbedBuilder().setColor(0x5865f2).setDescription(`${type.emoji} **${type.label}**\n${type.info}`);
    await channel.send({ content: `Hey <@${user.id}>, thanks for creating a ticket in ${type.label}, how can we help you?`, embeds: [info] });
    const card = await channel.send(T.statusCard(d.tickets[channel.id]));
    T.updateTicket(channel.id, { cardId: card.id });

    const jump = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Go to ticket').setURL(`https://discord.com/channels/${guild.id}/${channel.id}`),
    );
    await interaction.editReply({ content: `Ticket Created <#${channel.id}>`, components: [jump] });
    await T.logAction(guild, 'Ticket Opened', [
      { name: 'Ticket', value: `<#${channel.id}>` }, { name: 'Service', value: type.label }, { name: 'Customer', value: `<@${user.id}>` },
    ], 0x57f287);
  } finally { busy.delete(user.id); }
}

function needTicket(interaction) {
  const t = T.getTicket(interaction.channelId);
  if (!t) interaction.reply({ content: 'This is not a ticket channel.', ...eph }).catch(() => {});
  return t;
}
const actionOf = interaction => ({ claim: 'Claim', unclaim: 'Unclaim', manage: 'Manage Ticket', m: 'Manage Ticket', rename: 'Rename', status: 'Change status', close: 'Close', confirm: 'Close', reason: 'Close',
  transcript: 'Send transcript', reopen: 'Reopen', delete: 'Delete', details: 'Edit details', detailsmodal: 'Edit details', renamemodal: 'Rename' }[String(interaction.customId || '').split(':')[1]] || 'Use');
function needHoster(interaction, t) {
  if (T.isHosterFor(interaction.member, t.type)) return true;
  T.noteBlocked(interaction.member, t, interaction.channelId, actionOf(interaction));
  interaction.reply({ content: 'Only staff and hosters can do that.', ...eph }).catch(() => {});
  return false;
}

// Closing, reopening and deleting use the same service-specific access as every other action.
function needCloser(interaction, t) {
  if (T.isHosterFor(interaction.member, t.type)) return true;
  T.noteBlocked(interaction.member, t, interaction.channelId, actionOf(interaction));
  interaction.reply({ content: 'Only staff and hosters can do that.', ...eph }).catch(() => {});
  return false;
}

// Runs a /ticket subcommand for somebody who pressed a button or picked from a menu instead of typing it.
function asCommand(interaction, sub, { user = null, strings = {} } = {}) {
  interaction.options = {
    getSubcommand: () => sub,
    getUser: () => user,
    getString: name => (strings[name] === undefined ? null : strings[name]),
    getBoolean: () => null,
  };
  return require('../commands/ticket').execute(interaction);
}
function managePayload(t) {
  const menu = (id, text) => new ActionRowBuilder().addComponents(new UserSelectMenuBuilder().setCustomId(`tk:m:${id}`).setPlaceholder(text).setMinValues(1).setMaxValues(1));
  const rows = [];
  if (!t.closed) rows.push(menu('add', 'Add a member to this ticket'), menu('remove', 'Remove a member from this ticket'), menu('transfer', 'Hand this ticket to another hoster'));
  rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk:rename').setLabel('Rename').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('tk:m:transcript').setLabel('Send transcript').setStyle(ButtonStyle.Secondary),
  ));
  return { content: '**Manage this ticket**\n-# Pick from a list or press a button. Only you can see this.', components: rows, ...eph };
}
async function handleSelect(interaction) {
  const t = needTicket(interaction); if (!t) return null;
  const sub = interaction.customId.split(':')[2];
  if (!['add', 'remove', 'transfer'].includes(sub)) return null;
  const user = interaction.users.first();
  if (!user) return interaction.reply({ content: 'Nobody was picked.', ...eph });
  return asCommand(interaction, sub, { user });
}

async function handleButton(interaction) {
  const [, action, arg] = interaction.customId.split(':');
  if (action === 'open') return openTicket(interaction, arg);

  const t = needTicket(interaction); if (!t) return;
  const ch = interaction.channel;
  const label = T.TYPES[t.type].label;

  switch (action) {
    case 'claim': {
      if (!needHoster(interaction, t)) return;
      if (t.claimedBy) return interaction.reply({ content: `Already claimed by <@${t.claimedBy}>.`, ...eph });
      T.updateTicket(ch.id, { claimedBy: interaction.user.id });
      await interaction.reply({ content: `Ticket claimed by <@${interaction.user.id}>` });
      await T.refreshCard(ch);
      return T.logAction(interaction.guild, 'Ticket Claimed', [{ name: 'Ticket', value: `<#${ch.id}>` }, { name: 'Hoster', value: `<@${interaction.user.id}>` }]);
    }
    case 'unclaim': {
      if (!needHoster(interaction, t)) return;
      const allowed = T.canUnclaim(interaction.member, t);
      if (allowed !== true) return interaction.reply({ content: allowed, allowedMentions: { parse: [] }, ...eph });
      T.updateTicket(ch.id, { claimedBy: null });
      await interaction.reply({ content: `Ticket unclaimed by <@${interaction.user.id}> — free for another hoster.` });
      await T.refreshCard(ch);
      return T.logAction(interaction.guild, 'Ticket Unclaimed', [{ name: 'Ticket', value: `<#${ch.id}>` }, { name: 'Was claimed by', value: `<@${t.claimedBy}>` }, { name: 'By', value: `<@${interaction.user.id}>` }]);
    }
    case 'details': {
      if (interaction.user.id !== t.ownerId && !T.isHosterFor(interaction.member, t.type)) {
        T.noteBlocked(interaction.member, t, interaction.channelId, 'Edit details');
        return interaction.reply({ content: 'Only the ticket creator or staff can edit these details.', ...eph });
      }
      const modal = new ModalBuilder().setCustomId('tk:detailsmodal').setTitle('Order details').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('gamertag').setLabel('Username (cap and space sensitive)')
          .setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(100).setValue(t.gamertag || '')),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Game / what you want done')
          .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(1000).setValue(t.details || '')),
      );
      return interaction.showModal(modal);
    }
    case 'manage': {
      if (!needHoster(interaction, t)) return;
      return interaction.reply(managePayload(t));
    }
    case 'm': {
      if (arg !== 'transcript') return;
      return asCommand(interaction, 'transcript');
    }
    case 'rename': {
      if (!needHoster(interaction, t)) return;
      const modal = new ModalBuilder().setCustomId('tk:renamemodal').setTitle('Rename this ticket').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('name').setLabel('New channel name')
          .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(90).setValue(String(ch.name || '').slice(0, 90))));
      return interaction.showModal(modal);
    }
    case 'status': {
      if (!needHoster(interaction, t)) return;
      if (!T.STATUS[arg]) return;
      T.updateTicket(ch.id, { status: arg });
      await interaction.reply({ content: `Order status set to **${T.STATUS[arg]}** by <@${interaction.user.id}>` });
      return T.refreshCard(ch);
    }
    case 'close': {
      if (!T.isHosterFor(interaction.member, t.type)) {
        T.noteBlocked(interaction.member, t, interaction.channelId, 'Close');
        return interaction.reply({ content: 'Only staff or hosters can close tickets. A team member will close it once you are done.', ...eph });
      }
      if (t.closed) return interaction.reply({ content: 'This ticket is already closed.', ...eph });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('tk:confirm').setLabel('Close').setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId('tk:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      );
      return interaction.reply({ content: `Are you sure you would like to close this ticket for ${label}?`, components: [row], ...eph });
    }
    case 'cancel':
      return interaction.update({ content: 'Close cancelled.', components: [] });
    case 'confirm': {
      if (!needCloser(interaction, t)) return;
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('tk:reason:completed').setLabel('Order Completed').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('tk:reason:noresponse').setLabel('No Response').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('tk:reason:cancelled').setLabel('Cancelled').setStyle(ButtonStyle.Danger),
      );
      return interaction.update({ content: 'Pick a reason for closing:', components: [row] });
    }
    case 'reason': {
      if (!needCloser(interaction, t)) return;
      if (!T.REASONS[arg]) return;
      await interaction.update({ content: `Closed — ${T.REASONS[arg]}`, components: [] });
      if (arg === 'completed') { T.updateTicket(ch.id, { status: 'completed' }); await T.refreshCard(ch); }
      return T.closeTicket(ch, arg, interaction.user.id);
    }
    case 'transcript': {
      if (!needCloser(interaction, t)) return;
      await interaction.deferReply(eph);
      const ok = await T.sendTranscript(ch, t, interaction.user.id).catch(() => false);
      return interaction.editReply(ok ? `Transcript sent to <#${T.CFG.transcript()}>.` : 'Could not send the transcript — check the transcript channel ID and my permissions there.');
    }
    case 'reopen': {
      if (!needCloser(interaction, t)) return;
      if (!t.closed) return interaction.reply({ content: 'This ticket is already open.', ...eph });
      await interaction.deferUpdate();
      return T.reopenTicket(ch, interaction.user.id);
    }
    case 'delete': {
      if (!needCloser(interaction, t)) return;
      if (!t.closed) return interaction.reply({ content: 'Close the ticket first.', ...eph });
      await interaction.reply({ content: `Deleting ticket for ${label}…` });
      if (!t.transcriptSent) await T.sendTranscript(ch, t, interaction.user.id).catch(() => false);
      await T.logAction(interaction.guild, 'Ticket Deleted', [
        { name: 'Ticket', value: `${label} #${t.number}` }, { name: 'Customer', value: `<@${t.ownerId}>` }, { name: 'By', value: `<@${interaction.user.id}>` },
      ], 0x99aab5);
      setTimeout(async () => { T.removeTicket(ch.id, interaction.user.id); await ch.delete('Ticket deleted').catch(() => {}); }, 2000);
      return;
    }
  }
}

async function handleModal(interaction) {
  const t = needTicket(interaction); if (!t) return;
  if (interaction.user.id !== t.ownerId && !T.isHosterFor(interaction.member, t.type)) {
    T.noteBlocked(interaction.member, t, interaction.channelId, 'Edit details');
    return interaction.reply({ content: 'Only the ticket creator or staff can edit these details.', ...eph });
  }
  const gamertag = interaction.fields.getTextInputValue('gamertag').trim() || null;
  const details = interaction.fields.getTextInputValue('details').trim() || null;
  T.updateTicket(interaction.channelId, { gamertag, details });
  await interaction.reply({ content: 'Order card updated.', ...eph });
  await T.refreshCard(interaction.channel);
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    try {
      if (!interaction.guild) return;
      if (interaction.isButton() && interaction.customId.startsWith('tk:')) return await handleButton(interaction);
      if (interaction.isUserSelectMenu() && interaction.customId.startsWith('tk:m:')) return await handleSelect(interaction);
      if (interaction.isModalSubmit() && interaction.customId === 'tk:detailsmodal') return await handleModal(interaction);
      if (interaction.isModalSubmit() && interaction.customId === 'tk:renamemodal') {
        if (!needTicket(interaction)) return null;
        return await asCommand(interaction, 'rename', { strings: { 'new-name': interaction.fields.getTextInputValue('name') } });
      }
    } catch (error) {
      console.error('Ticket error:', error);
      const msg = { content: 'Something went wrong with your ticket. Please contact staff.', ...eph };
      if (interaction.deferred || interaction.replied) await interaction.followUp(msg).catch(() => {});
      else await interaction.reply(msg).catch(() => {});
    }
  },
};
