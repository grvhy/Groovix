// /ticket panel | add | remove | rename | stats | blocked | list | blacklist | transfer | close | transcript
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder, MessageFlags } = require('discord.js');
const { logModeration } = require('../utils/modlog');
const T = require('../utils/tickets');

const eph = { flags: MessageFlags.Ephemeral };
const DAY = 86400000;
const ago = ms => { const m = Math.floor(ms / 60000); if (m < 60) return `${m}m`; const h = Math.floor(m / 60); if (h < 24) return `${h}h ${m % 60}m`; return `${Math.floor(h / 24)}d ${h % 24}h`; };
const isAnyHoster = m => T.isStaff(m) || Object.keys(T.TYPES).some(k => T.isHosterFor(m, k));

async function stats(interaction) {
  if (!isAnyHoster(interaction.member)) return interaction.reply({ content: 'Only staff and hosters can view ticket stats.', ...eph });
  const service = interaction.options.getString('service') || 'all';
  const timeframe = interaction.options.getString('timeframe') || 'all';
  const days = { today: 1, '7d': 7, '30d': 30 }[timeframe] || 0;
  const since = days ? Date.now() - (days === 1 ? DAY : days * DAY) : 0;
  const period = { today: 'Today', '7d': 'Last 7 Days', '30d': 'Last 30 Days' }[timeframe] || 'All Time';
  const S = require('../utils/ticketStats');
  const activity = S.summary({ days, service });
  const rows = T.allTickets().filter(t => (service === 'all' || t.type === service) && (t.createdAt || 0) >= since);
  const open = rows.filter(t => !t.closed && !t.closedAt);
  const closed = rows.filter(t => t.closed || t.closedAt);
  const by = r => closed.filter(t => t.closeReason === T.REASONS[r]).length;
  const hosters = {};
  for (const t of closed) if (t.claimedBy && t.closeReason === T.REASONS.completed) hosters[t.claimedBy] = (hosters[t.claimedBy] || 0) + 1;
  const top = Object.entries(hosters).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([id, n], i) => `${i + 1}. <@${id}> — ${n}`).join('\n') || 'None yet';
  const perType = Object.entries(T.TYPES).map(([k, ty]) => `${ty.label}: **${rows.filter(t => t.type === k).length}**`).join('\n');
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Ticket Stats').setTimestamp()
    .setDescription(`${service === 'all' ? 'All Services' : T.TYPES[service].label} • ${period}`)
    .addFields(
      { name: 'Total Opened', value: String(rows.length), inline: true },
      { name: 'Open Now', value: String(open.length), inline: true },
      { name: 'Unclaimed', value: String(open.filter(t => !t.claimedBy).length), inline: true },
      { name: 'Closed', value: String(closed.length), inline: true },
      { name: T.REASONS.completed, value: String(by('completed')), inline: true },
      { name: T.REASONS.noresponse, value: String(by('noresponse')), inline: true },
      { name: T.REASONS.cancelled, value: String(by('cancelled')), inline: true },
      { name: `Activity (${period})`, value: [`Opened: **${activity.opened}**`, `Closed: **${activity.closed}**`, `Reopened: **${activity.reopened}**`, `Deleted: **${activity.deleted}**`,
        `Blocked cross-service attempts: **${activity.blocked}**`, `Average time to close: **${S.duration(activity.averageCloseMs)}**`].join('\n'), inline: false },
      { name: 'By Service', value: perType, inline: false },
      { name: 'Top Hosters (completed)', value: top, inline: false },
    );
  return interaction.reply({ embeds: [embed], ...eph });
}

// Staff only: the newest attempts by a hoster to act on a ticket of a service that is not theirs.
async function blocked(interaction) {
  if (!T.isStaff(interaction.member)) return interaction.reply({ content: 'Only staff can view blocked ticket attempts.', ...eph });
  const S = require('../utils/ticketStats');
  const service = interaction.options.getString('service') || 'all';
  const rows = S.recent('blocked', { limit: 15, service });
  const total = S.summary({ service }).blocked;
  const lines = rows.map(e => `<t:${Math.floor(e.at / 1000)}:f> • <@${e.by}> tried **${e.action || 'an action'}** on ${T.TYPES[e.type]?.label || e.type} #${e.number}`);
  const embed = new EmbedBuilder().setColor(0xed4245).setTitle(`Blocked Ticket Attempts (${total})`).setTimestamp()
    .setDescription(lines.join('\n') || 'Nobody has tried to use a ticket of another service.')
    .setFooter(require('../utils/branding').footer(interaction.client, 'Ticket Analytics'));
  return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] }, ...eph });
}

async function list(interaction) {
  if (!isAnyHoster(interaction.member)) return interaction.reply({ content: 'Only staff and hosters can list tickets.', ...eph });
  const filter = interaction.options.getString('filter') || 'all';
  const service = interaction.options.getString('service') || 'all';
  const d = T.load();
  const rows = Object.entries(d.tickets)
    .filter(([cid, t]) => !t.closed && interaction.guild.channels.cache.has(cid))
    .filter(([, t]) => service === 'all' || t.type === service)
    .filter(([, t]) => filter === 'all' || (filter === 'claimed' ? !!t.claimedBy : !t.claimedBy))
    .filter(([, t]) => T.isHosterFor(interaction.member, t.type))
    .sort((a, b) => (a[1].createdAt || 0) - (b[1].createdAt || 0));
  const lines = rows.map(([cid, t]) => `<#${cid}> • <@${t.ownerId}> • ${t.claimedBy ? `<@${t.claimedBy}>` : 'Unclaimed'} • open ${ago(Date.now() - (t.createdAt || Date.now()))}`);
  let text = lines.join('\n');
  if (text.length > 3900) { const shown = []; let len = 0; for (const l of lines) { if (len + l.length > 3800) break; shown.push(l); len += l.length + 1; } text = `${shown.join('\n')}\n…and ${lines.length - shown.length} more`; }
  const label = { all: 'All Open', unclaimed: 'Unclaimed Only', claimed: 'Claimed Only' }[filter];
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`Open Tickets (${rows.length})`)
    .setDescription(text || 'No tickets match.').setFooter({ text: `${label} • ${service === 'all' ? 'All Services' : T.TYPES[service].label}` });
  return interaction.reply({ embeds: [embed], ...eph });
}

async function blacklist(interaction) {
  if (!T.isStaff(interaction.member)) return interaction.reply({ content: 'Only staff can manage the ticket blacklist.', ...eph });
  const action = interaction.options.getString('action');
  const user = interaction.options.getUser('user');
  const reason = interaction.options.getString('reason') || null;
  const guild = interaction.guild;
  const roleId = T.CFG.blacklist();
  const role = guild.roles.cache.get(roleId);
  const member = await guild.members.fetch(user.id).catch(() => null);
  const saved = T.getBlacklist(user.id);

  if (action === 'check') {
    const on = member?.roles.cache.has(roleId) || !!saved;
    const info = saved ? `\n**Reason:** ${saved.reason || 'No reason given'}\n**By:** <@${saved.by}> • <t:${Math.floor(saved.at / 1000)}:R>` : '';
    return interaction.reply({ content: on ? `<@${user.id}> is blacklisted from tickets.${info}` : `<@${user.id}> is not blacklisted.`, ...eph });
  }
  if (!role) return interaction.reply({ content: `The blacklist role (${roleId}) was not found in this server.`, ...eph });
  if (T.botMissing(guild, null, [T.P.ManageRoles]).length) return interaction.reply({ content: 'I need the **Manage Roles** permission to do that.', ...eph });
  if (role.position >= guild.members.me.roles.highest.position) {
    return interaction.reply({ content: `My role must be above <@&${roleId}>. Drag the Groovix Bot role above it in Server Settings ➔ Roles.`, ...eph });
  }
  if (!member) return interaction.reply({ content: 'That user is not in this server.', ...eph });
  if (user.bot) return interaction.reply({ content: "Bots can't be blacklisted.", ...eph });

  if (action === 'add') {
    if (T.isStaff(member)) return interaction.reply({ content: "You can't blacklist a staff member.", ...eph });
    await member.roles.add(roleId, `Ticket blacklist by ${interaction.user.tag}${reason ? `: ${reason}` : ''}`);
    T.setBlacklist(user.id, { reason, by: interaction.user.id, at: Date.now() });
    await interaction.reply({ content: `<@${user.id}> can no longer open tickets.${reason ? `\n**Reason:** ${reason}` : ''}`, ...eph });
  } else {
    await member.roles.remove(roleId, `Ticket blacklist removed by ${interaction.user.tag}${reason ? `: ${reason}` : ''}`);
    T.setBlacklist(user.id, null);
    await interaction.reply({ content: `<@${user.id}> can open tickets again.`, ...eph });
  }
  await T.logAction(guild, action === 'add' ? 'Blacklist Added' : 'Blacklist Removed', [
    { name: 'Member', value: `<@${user.id}>` }, { name: 'By', value: `<@${interaction.user.id}>` }, { name: 'Reason', value: reason || 'No reason given', inline: false },
  ], action === 'add' ? 0xed4245 : 0x57f287);
  return logModeration(guild, {
    action: action === 'add' ? 'blacklist' : 'unblacklist', title: action === 'add' ? 'Ticket blacklist added' : 'Ticket blacklist removed', color: action === 'add' ? 0xed4245 : 0x57f287,
    target: user, moderator: interaction.user, reason,
  });
}

// Hands the claim to another hoster. Used by /ticket transfer.
// The hoster who claimed the ticket may pass it on; a senior role (Owner, Co-Owner, Admin, Moderator) may move
// anyone's ticket; an unclaimed ticket can be assigned by any hoster of that service.
async function transfer(interaction, t) {
  const ch = interaction.channel;
  if (t.closed) return interaction.reply({ content: 'This ticket is closed. Reopen it first.', ...eph });
  if (t.claimedBy && t.claimedBy !== interaction.user.id && !T.isSenior(interaction.member)) {
    return interaction.reply({ content: `This ticket is claimed by <@${t.claimedBy}>. Only they, or an Owner, Co-Owner, Admin, Moderator or Ticket Support, can transfer it.`, allowedMentions: { parse: [] }, ...eph });
  }
  const user = interaction.options.getUser('user');
  const reason = interaction.options.getString('reason') || null;
  const target = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!target || user.bot) return interaction.reply({ content: 'That user is not a member of this server.', ...eph });
  if (user.id === t.claimedBy) return interaction.reply({ content: `<@${user.id}> already has this ticket.`, ...eph });
  if (user.id === t.ownerId) return interaction.reply({ content: "You can't transfer a ticket to its customer.", ...eph });
  if (!T.isHosterFor(target, t.type)) {
    return interaction.reply({ content: `<@${user.id}> doesn't have a ${T.TYPES[t.type].label} hoster or staff role.`, ...eph });
  }
  if (T.botMissing(interaction.guild, ch, [T.P.ManageChannels]).length) return interaction.reply({ content: 'I need **Manage Channels** in this ticket to transfer it.', ...eph });
  const from = t.claimedBy;
  await ch.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true }).catch(() => {});
  T.updateTicket(ch.id, { claimedBy: user.id });
  await T.refreshCard(ch);
  await interaction.reply({ content: `Ticket transferred ${from ? `from <@${from}> ` : ''}to <@${user.id}>.${reason ? `\n**Reason:** ${reason}` : ''}` });
  return T.logAction(interaction.guild, 'Ticket Transferred', [
    { name: 'Ticket', value: `<#${ch.id}>` }, { name: 'From', value: from ? `<@${from}>` : 'Unclaimed' }, { name: 'To', value: `<@${user.id}>` },
    { name: 'By', value: `<@${interaction.user.id}>` }, { name: 'Reason', value: reason || 'None given', inline: false },
  ]);
}

async function close(interaction, t) {
  const ch = interaction.channel;
  if (t.closed) return interaction.reply({ content: 'This ticket is already closed.', ...eph });
  if (!T.isHosterFor(interaction.member, t.type)) {
    T.noteBlocked(interaction.member, t, ch.id, 'Close');
    return interaction.reply({ content: 'Only staff and hosters can close a ticket.', ...eph });
  }
  const missing = T.botMissing(interaction.guild, ch, [T.P.ManageChannels, T.P.EmbedLinks]);
  if (missing.length) return interaction.reply({ content: `I need **${T.permNames(missing)}** in this ticket to close it.`, ...eph });
  const reason = interaction.options.getString('reason') || 'completed';
  await interaction.reply({ content: `Closing with reason ${T.REASONS[reason]}…` });
  if (reason === 'completed') { T.updateTicket(ch.id, { status: 'completed' }); await T.refreshCard(ch); }
  return T.closeTicket(ch, reason, interaction.user.id);
}
const P = PermissionsBitField.Flags;

module.exports = {
  transfer,
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Ticket tools for staff.')
    .setDMPermission(false)
    .addSubcommand(s => s.setName('panel').setDescription('Deploy the ticket selection panel in this channel.'))
    .addSubcommand(s => s.setName('add').setDescription('Add a member to this ticket.')
      .addUserOption(o => o.setName('user').setDescription('Member to add').setRequired(true)))
    .addSubcommand(s => s.setName('remove').setDescription('Remove a member from this ticket.')
      .addUserOption(o => o.setName('user').setDescription('Member to remove').setRequired(true)))
    .addSubcommand(s => s.setName('rename').setDescription('Rename this ticket channel.')
      .addStringOption(o => o.setName('new-name').setDescription('New channel name').setRequired(true).setMaxLength(90)))
    .addSubcommand(s => s.setName('stats').setDescription('Ticket statistics (only you can see the reply).')
      .addStringOption(o => o.setName('service').setDescription('Service type').addChoices(
        { name: 'All Services', value: 'all' }, { name: 'Old Gen Services', value: 'oldgen' },
        { name: 'Next Gen Services', value: 'nextgen' }, { name: 'General Support', value: 'general' }))
      .addStringOption(o => o.setName('timeframe').setDescription('Time range').addChoices(
        { name: 'All Time', value: 'all' }, { name: 'Today', value: 'today' }, { name: 'Last 7 Days', value: '7d' }, { name: 'Last 30 Days', value: '30d' })))
    .addSubcommand(s => s.setName('blocked').setDescription('Hosters stopped from using another service\'s ticket (staff only).')
      .addStringOption(o => o.setName('service').setDescription('Service type').addChoices(
        { name: 'All Services', value: 'all' }, { name: 'Old Gen Services', value: 'oldgen' },
        { name: 'Next Gen Services', value: 'nextgen' }, { name: 'General Support', value: 'general' })))
    .addSubcommand(s => s.setName('list').setDescription('List open tickets (only you can see the reply).')
      .addStringOption(o => o.setName('filter').setDescription('Which tickets').addChoices(
        { name: 'All Open', value: 'all' }, { name: 'Unclaimed Only', value: 'unclaimed' }, { name: 'Claimed Only', value: 'claimed' }))
      .addStringOption(o => o.setName('service').setDescription('Service type').addChoices(
        { name: 'All Services', value: 'all' }, { name: 'Old Gen Services', value: 'oldgen' },
        { name: 'Next Gen Services', value: 'nextgen' }, { name: 'General Support', value: 'general' })))
    .addSubcommand(s => s.setName('blacklist').setDescription('Blacklist a member from opening tickets (staff only).')
      .addStringOption(o => o.setName('action').setDescription('What to do').setRequired(true).addChoices(
        { name: 'Add', value: 'add' }, { name: 'Remove', value: 'remove' }, { name: 'Check', value: 'check' }))
      .addUserOption(o => o.setName('user').setDescription('Member').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('Why? Saved and posted in the server logs').setMaxLength(500)))
    .addSubcommand(s => s.setName('transfer').setDescription('Hand this ticket to another hoster.')
      .addUserOption(o => o.setName('user').setDescription('New hoster').setRequired(true))
      .addStringOption(o => o.setName('reason').setDescription('e.g. Going offline').setMaxLength(300)))
    .addSubcommand(s => s.setName('close').setDescription('Close this ticket.')
      .addStringOption(o => o.setName('reason').setDescription('Close reason (default: Order Completed)').addChoices(
        { name: 'Order Completed', value: 'completed' }, { name: 'No Response', value: 'noresponse' }, { name: 'Cancelled', value: 'cancelled' })))
    .addSubcommand(s => s.setName('transcript').setDescription('Send this ticket\'s transcript to the transcript channel.')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const ch = interaction.channel;

    if (sub === 'panel') {
      if (!T.isStaff(interaction.member)) return interaction.reply({ content: 'Only staff can deploy the ticket panel.', ...eph });
      const perms = ch.permissionsFor(interaction.client.user);
      if (!perms || !perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks])) {
        return interaction.reply({ content: "I can't post here. Give me View Channel, Send Messages and Embed Links in this channel.", ...eph });
      }
      if (!interaction.guild.members.me.permissions.has([P.ManageChannels, P.ManageRoles])) {
        return interaction.reply({ content: 'I need Manage Channels and Manage Roles to create ticket channels.', ...eph });
      }
      const posted = await ch.send(T.panelPayload(interaction.client));
      T.rememberPanel(posted);
      const note = ch.id === T.CFG.panel() ? '' : ` (tip: the usual panel channel is <#${T.CFG.panel()}>)`;
      return interaction.reply({ content: `Ticket panel posted${note}.`, ...eph });
    }

    if (sub === 'stats') return stats(interaction);
    if (sub === 'list') return list(interaction);
    if (sub === 'blocked') return blocked(interaction);
    if (sub === 'blacklist') return blacklist(interaction);

    const t = T.getTicket(ch.id);
    if (!t) return interaction.reply({ content: 'Use this inside a ticket channel.', ...eph });
    if (!T.isHosterFor(interaction.member, t.type)) {
      T.noteBlocked(interaction.member, t, ch.id, { add: 'Add a member', remove: 'Remove a member', rename: 'Rename', transfer: 'Transfer', close: 'Close', transcript: 'Send transcript' }[sub] || 'Use');
      return interaction.reply({ content: 'Only staff and hosters can do that.', ...eph });
    }

    if (sub === 'transfer') return transfer(interaction, t);
    if (sub === 'close') return close(interaction, t);
    if (sub === 'transcript') {
      await interaction.deferReply(eph);
      const ok = await T.sendTranscript(ch, t, interaction.user.id).catch(() => false);
      return interaction.editReply(ok
        ? `Transcript **${T.transcriptName(t)}** sent to <#${T.CFG.transcript()}>.`
        : 'Could not send the transcript — I need View Channel, Send Messages, Embed Links and Attach Files in the transcript channel.');
    }

    if (sub === 'add' || sub === 'remove') {
      const user = interaction.options.getUser('user');
      if (sub === 'add') {
        await ch.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true });
      } else {
        if (user.id === t.ownerId) return interaction.reply({ content: "You can't remove the ticket creator.", ...eph });
        await ch.permissionOverwrites.delete(user.id).catch(() => {});
      }
      await interaction.reply({ content: sub === 'add' ? `<@${user.id}> was added to the ticket.` : `<@${user.id}> was removed from the ticket.` });
      return T.logAction(interaction.guild, sub === 'add' ? 'Member Added' : 'Member Removed', [
        { name: 'Ticket', value: `<#${ch.id}>` }, { name: 'Member', value: `<@${user.id}>` }, { name: 'By', value: `<@${interaction.user.id}>` },
      ]);
    }

    if (sub === 'rename') {
      const name = interaction.options.getString('new-name').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
      if (!name) return interaction.reply({ content: 'That name has no usable letters or numbers.', ...eph });
      const old = ch.name;
      await ch.setName(name);
      if (!t.closed) T.updateTicket(ch.id, { name });
      await interaction.reply({ content: `Ticket renamed to **${name}**.` });
      return T.logAction(interaction.guild, 'Ticket Renamed', [
        { name: 'Ticket', value: `<#${ch.id}>` }, { name: 'From', value: old }, { name: 'To', value: name }, { name: 'By', value: `<@${interaction.user.id}>` },
      ]);
    }
  },
};
