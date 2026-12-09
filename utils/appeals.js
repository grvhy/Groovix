// Timeout appeals. A timed-out member cannot write, press buttons or use commands in the server, so the whole
// member side happens in a private message with the bot:
//   1. When someone is timed out (by staff or by the bot) Groovix sends them a private message with an Appeal button.
//      Members with private messages closed can open a chat with Groovix and use /appeal instead.
//   2. The button opens a form: what happened, in their own words. One appeal per timeout.
//   3. The appeal is posted for staff (the channel set with /appeals channel, else APPEALS_CHANNEL_ID, else the
//      security log) with Approve, Deny and History.
//   4. Approve ends the timeout; Deny leaves it. Both ask for a reason, are logged with logModeration and the
//      member is told the outcome in a private message.
// Appeals are saved in storage/appeals.json (part of the backup). Nothing here throws into the rest of the bot.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags } = require('discord.js');
const store = require('./store');
const { botLog } = require('./logger');
const { footer } = require('./branding');

const STORE = 'appeals';
const KEEP = 2000;
const DAY = 86400000;
const BLUE = 0x5865f2; const GREEN = 0x57f287; const RED = 0xed4245; const GREY = 0x99aab5;
const env = (name, fallback = '') => String(process.env[name] ?? fallback).trim();
const num = (name, fallback, min, max) => { const raw = env(name); const n = Number(raw); return raw !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback; };
const enabled = () => env('APPEALS', 'on').toLowerCase() !== 'off';
// Where staff see the appeals: the channel chosen with /appeals channel, else APPEALS_CHANNEL_ID, else Groovix Review Log.
const envChannelId = () => env('APPEALS_CHANNEL_ID') || '100000000000177000';
function channelId() {
  const saved = load().channelId;
  if (!saved) return envChannelId();
  try { return require('./recovery').mapId(saved); } catch { return String(saved); }
}
const weeklyLimit = () => num('APPEAL_LIMIT_PER_WEEK', 3, 1, 50);
const minLength = () => num('APPEAL_MIN_LENGTH', 20, 1, 500);
const stamp = (ms, style = 'f') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const cut = (text, max) => { const s = String(text ?? '').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const eph = { flags: MessageFlags.Ephemeral };

// ---------- saved appeals ----------
let db = null;
function load() {
  if (!db) {
    const s = store.exists(STORE) ? store.read(STORE, () => null) : null;
    db = s && typeof s === 'object' && Array.isArray(s.items) ? s : { nextId: 1, items: [], offers: {} };
    if (!db.offers || typeof db.offers !== 'object') db.offers = {};
    if (!Number.isInteger(db.nextId) || db.nextId < 1) db.nextId = db.items.reduce((m, a) => Math.max(m, a.id || 0), 0) + 1;
  }
  return db;
}
function save() { try { store.write(STORE, load()); } catch (error) { botLog('WARN', `Appeals: could not save: ${error.message}`); } }
function reset() { db = null; }
const get = id => load().items.find(a => a.id === Number(id)) || null;
const forUser = (guildId, userId) => load().items.filter(a => a.guildId === guildId && a.userId === userId);
const open = guildId => load().items.filter(a => a.guildId === guildId && a.status === 'open');
const offerKey = (guildId, userId) => `${guildId}:${userId}`;
// What the bot knows about the member's current timeout: why and by whom (from the audit log when it was given).
function noteTimeout(guildId, userId, { until, reason = null, by = null }) {
  const d = load();
  d.offers[offerKey(guildId, userId)] = { until, reason: reason ? cut(reason, 500) : null, by, at: Date.now() };
  const keys = Object.keys(d.offers);
  if (keys.length > 500) for (const k of keys) if ((d.offers[k].until || 0) < Date.now()) delete d.offers[k];
  save();
}
const known = (guildId, userId) => load().offers[offerKey(guildId, userId)] || null;

// May this member appeal the timeout that runs until `until`? Returns null when they may, or the reason why not.
function blocked(guildId, userId, until, now = Date.now()) {
  if (!enabled()) return 'Appeals are switched off on this server.';
  if (!until || until <= now) return 'You are not timed out right now, so there is nothing to appeal.';
  const mine = forUser(guildId, userId);
  const same = mine.find(a => a.until === until);
  if (same) {
    if (same.status === 'open') return `You already sent appeal **#${same.id}** for this timeout. Staff will answer it here.`;
    return `Appeal **#${same.id}** for this timeout was already ${same.status === 'approved' ? 'approved' : 'answered'}. One appeal per timeout.`;
  }
  const recent = mine.filter(a => now - a.at < 7 * DAY).length;
  if (recent >= weeklyLimit()) return `You have sent ${recent} appeals in the last 7 days, which is the limit. Wait for your timeout to end.`;
  return null;
}
function create({ guildId, userId, userTag, until, text, now = Date.now() }) {
  const d = load();
  const info = known(guildId, userId);
  const sameTimeout = info && info.until === until;
  const item = { id: d.nextId++, guildId, userId, userTag: userTag || null, until, reason: sameTimeout ? info.reason : null, givenBy: sameTimeout ? info.by : null,
    text: cut(text, 1000), at: now, status: 'open', channelId: null, messageId: null, decidedBy: null, decidedAt: null, note: null };
  d.items.push(item);
  if (d.items.length > KEEP) d.items.splice(0, d.items.length - KEEP);
  save();
  return item;
}
// status: approved, denied, or ended (the timeout ran out or was lifted before staff answered).
function close(id, status, { by = null, note = null, now = Date.now() } = {}) {
  const item = get(id);
  if (!item || item.status !== 'open') return null;
  item.status = status; item.decidedBy = by; item.decidedAt = now; item.note = note ? cut(note, 500) : null;
  save();
  return item;
}

// ---------- what people see ----------
const mark = embed => { try { embed.setTimestamp(); } catch { /* shown without a time */ } return embed; };
// The private message a member gets when they are timed out.
function offerPayload(client, guild, { until, reason }) {
  const embed = mark(new EmbedBuilder().setColor(BLUE).setTitle('You have been timed out')
    .setDescription([`**Server:** ${guild.name}`, `**Ends:** ${stamp(until, 'f')} (${stamp(until, 'R')})`, `**Reason:** ${reason ? cut(reason, 500) : 'No reason was given.'}`, '',
      'If you think this is a mistake, press **Appeal** and explain what happened. Staff read every appeal and answer you here.',
      '-# One appeal per timeout. Only you and the staff team see it.'].join('\n'))
    .setFooter(footer(client, 'Appeals')));
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`appeal:open:${guild.id}`).setLabel('Appeal').setStyle(ButtonStyle.Primary));
  return { embeds: [embed], components: [row] };
}
function formModal(guildId) {
  return new ModalBuilder().setCustomId(`appeal:form:${guildId}`).setTitle('Timeout appeal').addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('text').setLabel('What happened?').setStyle(TextInputStyle.Paragraph)
      .setPlaceholder('Explain in your own words why the timeout should be lifted.').setMinLength(minLength()).setMaxLength(1000).setRequired(true)));
}
function decideModal(kind, id) {
  return new ModalBuilder().setCustomId(`appeal:decide:${kind}:${id}`).setTitle(kind === 'approve' ? `Approve appeal #${id}` : `Deny appeal #${id}`).addComponents(
    new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel('Reason (logged, and sent to the member)').setStyle(TextInputStyle.Paragraph)
      .setMinLength(3).setMaxLength(500).setRequired(true)));
}
function historyLine(item) {
  try {
    const rows = require('./memberHistory').list(item.guildId, item.userId, { from: Date.now() - 90 * DAY });
    const count = type => rows.filter(r => r.type === type).length;
    return `Last 90 days: **${count('warning')}** warning(s), **${count('removed')}** removed message(s), **${count('timeout')}** timeout(s), **${count('ban')}** ban(s).`;
  } catch { return 'History could not be read.'; }
}
const STATUS = { open: 'Waiting for staff', approved: 'Approved: timeout lifted', denied: 'Denied: timeout stays', ended: 'Closed: the timeout ended before it was answered' };
function staffPayload(client, item, member = null) {
  const earlier = forUser(item.guildId, item.userId).filter(a => a.id !== item.id);
  const embed = mark(new EmbedBuilder().setColor(item.status === 'open' ? BLUE : item.status === 'approved' ? GREEN : item.status === 'denied' ? RED : GREY)
    .setTitle(`Timeout appeal #${item.id}`)
    .setDescription(`<@${item.userId}> asks for their timeout to be lifted.\n**Status:** ${STATUS[item.status] || item.status}`)
    .addFields(
      { name: 'Member', value: `<@${item.userId}>${item.userTag ? ` (${item.userTag})` : ''}\n\`${item.userId}\``, inline: true },
      { name: 'Timeout ends', value: `${stamp(item.until, 'f')}\n${stamp(item.until, 'R')}`, inline: true },
      { name: 'Timed out by', value: item.givenBy ? `<@${item.givenBy}>` : 'Discord did not say', inline: true },
      { name: 'Reason for the timeout', value: item.reason || 'No reason was recorded.', inline: false },
      { name: 'Their explanation', value: cut(item.text, 1000) || 'Nothing written.', inline: false },
      { name: 'Record', value: `${historyLine(item)}\nEarlier appeals: **${earlier.length}**${earlier.length ? ` (${earlier.filter(a => a.status === 'approved').length} approved, ${earlier.filter(a => a.status === 'denied').length} denied)` : ''}.`, inline: false })
    .setFooter(footer(client, 'Appeals')));
  if (item.status !== 'open') embed.addFields({ name: item.status === 'ended' ? 'Closed' : `${item.status === 'approved' ? 'Approved' : 'Denied'} by`, value: item.status === 'ended' ? stamp(item.decidedAt) : `<@${item.decidedBy}> ${stamp(item.decidedAt)}\n${item.note || 'No reason given'}`, inline: false });
  try { if (member && member.displayAvatarURL) embed.setThumbnail(member.displayAvatarURL({ size: 128 })); } catch { /* no picture */ }
  const done = item.status !== 'open';
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`appeal:approve:${item.id}`).setLabel('Approve').setStyle(ButtonStyle.Success).setDisabled(done),
    new ButtonBuilder().setCustomId(`appeal:deny:${item.id}`).setLabel('Deny').setStyle(ButtonStyle.Danger).setDisabled(done),
    new ButtonBuilder().setCustomId(`appeal:history:${item.id}`).setLabel('History').setStyle(ButtonStyle.Secondary));
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}
function outcomePayload(client, guild, item) {
  const approved = item.status === 'approved';
  const embed = mark(new EmbedBuilder().setColor(approved ? GREEN : RED).setTitle(approved ? `Appeal #${item.id} approved` : `Appeal #${item.id} denied`)
    .setDescription([`**Server:** ${guild.name}`, approved ? 'Your timeout has been lifted. You can chat again.' : `Your timeout stays in place until ${stamp(item.until, 'f')}.`, `**Staff note:** ${item.note || 'No note.'}`].join('\n'))
    .setFooter(footer(client, 'Appeals')));
  return { embeds: [embed] };
}

// ---------- where appeals go ----------
async function staffChannel(guild) {
  const id = channelId();
  const picked = id ? guild.channels.cache.get(id) : null;
  if (picked && picked.isTextBased?.()) return picked;
  try { return await require('./incidents').securityChannel(guild); } catch { return null; }
}
// ---------- /appeals channel: choose the review channel and prove the bot can post there ----------
const NEEDS = [['ViewChannel', 'View Channel'], ['SendMessages', 'Send Messages'], ['EmbedLinks', 'Embed Links'], ['ReadMessageHistory', 'Read Message History']];
// Who must not see the appeals: everyone, and the roles every member holds.
function seenBy(guild, channel) {
  const out = [];
  try {
    if (channel.permissionsFor(guild.roles.everyone)?.has('ViewChannel')) out.push('@everyone');
    for (const [key, name] of [['MEMBER_ROLE_ID', 'Member'], ['UNVERIFIED_ROLE_ID', 'Unverified']]) {
      const role = env(key) ? guild.roles.cache.get(env(key)) : null;
      if (role && !out.length && channel.permissionsFor(role)?.has('ViewChannel')) out.push(`the ${name} role`);
    }
  } catch { /* unknown: nothing reported */ }
  return out;
}
/**
 * Really posts a message with Approve, Deny and History buttons in `channel`, changes it and removes it again.
 * Returns { ok, missing: [permission names], error, seenBy: [who can see the channel], steps: [what worked] }. Never throws.
 */
async function testChannel(guild, channel) {
  const out = { ok: false, missing: [], error: null, seenBy: [], steps: [] };
  try {
    if (!channel || channel.guild?.id !== guild.id || !channel.isTextBased?.() || channel.isThread?.() || channel.isVoiceBased?.()) { out.error = 'That is not a text channel in this server.'; return out; }
    out.seenBy = seenBy(guild, channel);
    const perms = channel.permissionsFor(guild.members.me);
    out.missing = perms ? NEEDS.filter(([flag]) => !perms.has(flag)).map(([, name]) => name) : [];
    if (out.missing.length) return out;
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('appeal:test:approve').setLabel('Approve').setStyle(ButtonStyle.Success).setDisabled(true),
      new ButtonBuilder().setCustomId('appeal:test:deny').setLabel('Deny').setStyle(ButtonStyle.Danger).setDisabled(true),
      new ButtonBuilder().setCustomId('appeal:test:history').setLabel('History').setStyle(ButtonStyle.Secondary).setDisabled(true));
    const embed = text => new EmbedBuilder().setColor(BLUE).setTitle('Appeal channel test').setDescription(text).setFooter(footer(guild.client, 'Appeals')).setTimestamp();
    let message;
    try { message = await channel.send({ embeds: [embed('Checking that I can post timeout appeals with their buttons here. This message removes itself.')], components: [row], allowedMentions: { parse: [] } }); out.steps.push('posted a message with buttons'); }
    catch (error) { out.error = `Discord refused the test message: ${error.message}`; return out; }
    try { await message.edit({ embeds: [embed('Test passed. This message removes itself.')], components: [row] }); out.steps.push('changed it'); }
    catch (error) { out.error = `I posted the test message but could not change it, so an answered appeal could not be updated: ${error.message}`; }
    try { await message.delete(); out.steps.push('removed it'); } catch { /* the test message stays; nothing depends on it */ }
    out.ok = !out.error;
    return out;
  } catch (error) { out.error = String(error.message || error); return out; }
}
// Saves the channel chosen with /appeals channel (null = back to the settings file). Returns the ID before and after.
function setChannel(channel) {
  const before = channelId();
  load().channelId = channel ? String(channel.id) : null;
  save();
  return { before, after: channelId() };
}
const savedChannelId = () => load().channelId || null;

// The servers a private-message appeal may belong to: only the server Groovix works in.
function homeGuild(client, guildId = null) {
  const guilds = require('./home').guilds(client);
  return guildId ? guilds.find(g => g.id === guildId) || null : guilds[0] || null;
}
const untilOf = member => { const t = member?.communicationDisabledUntilTimestamp; return t && t > Date.now() ? t : 0; };

// ---------- member side ----------
// Called when a member's timeout starts or changes. Sends the private message once per timeout.
async function offer(member, { reason = null, by = null } = {}) {
  try {
    if (!enabled() || !member || member.user?.bot) return 'off';
    const until = untilOf(member);
    if (!until) return 'none';
    const before = known(member.guild.id, member.id);
    noteTimeout(member.guild.id, member.id, { until, reason: reason || (before && before.until === until ? before.reason : null), by: by || (before && before.until === until ? before.by : null) });
    if (before && before.until === until && before.told) return 'told';
    const info = known(member.guild.id, member.id);
    try { await member.send(offerPayload(member.client, member.guild, { until, reason: info.reason })); info.told = 'dm'; }
    catch { info.told = 'closed'; }
    save();
    return info.told;
  } catch (error) { botLog('WARN', `Appeals: could not offer an appeal: ${error.message}`); return 'error'; }
}
// The Appeal button in the private message, and /appeal.
async function start(interaction, guildId = null) {
  const guild = homeGuild(interaction.client, guildId);
  if (!guild) return interaction.reply({ content: 'That server is not one I work in any more.', ...eph });
  const member = await guild.members.fetch({ user: interaction.user.id, force: true }).catch(() => null);
  if (!member) return interaction.reply({ content: `You are not a member of **${guild.name}**.`, ...eph });
  const refused = blocked(guild.id, member.id, untilOf(member));
  if (refused) return interaction.reply({ content: refused, ...eph });
  return interaction.showModal(formModal(guild.id));
}
async function submit(interaction, guildId) {
  const guild = homeGuild(interaction.client, guildId);
  if (!guild) return interaction.reply({ content: 'That server is not one I work in any more.', ...eph });
  const member = await guild.members.fetch({ user: interaction.user.id, force: true }).catch(() => null);
  if (!member) return interaction.reply({ content: `You are not a member of **${guild.name}**.`, ...eph });
  const until = untilOf(member);
  const refused = blocked(guild.id, member.id, until);
  if (refused) return interaction.reply({ content: refused, ...eph });
  const text = String(interaction.fields.getTextInputValue('text') || '').trim();
  if (text.length < minLength()) return interaction.reply({ content: `Please write at least ${minLength()} characters so staff can understand what happened.`, ...eph });
  const channel = await staffChannel(guild);
  if (!channel) return interaction.reply({ content: 'I could not reach the staff team right now. Please try again later.', ...eph });
  await interaction.deferReply(eph);
  const item = create({ guildId: guild.id, userId: member.id, userTag: interaction.user.tag || interaction.user.username, until, text });
  try {
    const message = await channel.send(staffPayload(interaction.client, item, member));
    item.channelId = channel.id; item.messageId = message.id; save();
  } catch (error) {
    load().items = load().items.filter(a => a.id !== item.id); save();
    botLog('WARN', `Appeals: could not post appeal #${item.id}: ${error.message}`);
    return interaction.editReply({ content: 'I could not send your appeal to the staff team. Please try again later.' });
  }
  return interaction.editReply({ content: `Appeal **#${item.id}** was sent to the staff team of **${guild.name}**. You will get their answer in this chat.` });
}

// ---------- staff side ----------
const isStaff = interaction => require('./access').isMod(interaction.member, interaction.guild);
const STAFF_ONLY = 'Appeals are answered by staff: **Owner**, **Co-Owner**, **Admin** and **Moderator**.';
async function redraw(guild, item) {
  try {
    const channel = guild.channels.cache.get(item.channelId);
    if (!channel || !item.messageId) return false;
    const member = guild.members.cache.get(item.userId) || null;
    const message = await channel.messages.fetch(item.messageId);
    await message.edit(staffPayload(guild.client, item, member));
    return true;
  } catch { return false; }
}
async function askDecision(interaction, kind, id) {
  if (!isStaff(interaction)) return interaction.reply({ content: STAFF_ONLY, ...eph });
  const item = get(id);
  if (!item || item.guildId !== interaction.guild.id) return interaction.reply({ content: 'That appeal is no longer saved.', ...eph });
  if (item.status !== 'open') return interaction.reply({ content: `Appeal **#${item.id}** was already closed (${STATUS[item.status] || item.status}).`, ...eph });
  if (item.userId === interaction.user.id) return interaction.reply({ content: 'You cannot answer your own appeal.', ...eph });
  return interaction.showModal(decideModal(kind, item.id));
}
async function decide(interaction, kind, id) {
  if (!isStaff(interaction)) return interaction.reply({ content: STAFF_ONLY, ...eph });
  const guild = interaction.guild;
  const item = get(id);
  if (!item || item.guildId !== guild.id) return interaction.reply({ content: 'That appeal is no longer saved.', ...eph });
  if (item.status !== 'open') return interaction.reply({ content: `Appeal **#${item.id}** was already closed (${STATUS[item.status] || item.status}).`, ...eph });
  if (item.userId === interaction.user.id) return interaction.reply({ content: 'You cannot answer your own appeal.', ...eph });
  const reason = String(interaction.fields.getTextInputValue('reason') || '').trim();
  if (reason.length < 3) return interaction.reply({ content: 'A reason is needed: it is logged and sent to the member.', ...eph });
  await interaction.deferReply(eph);
  const { logModeration, auditReason } = require('./modlog');
  const member = await guild.members.fetch({ user: item.userId, force: true }).catch(() => null);
  const stillTimedOut = !!untilOf(member);
  if (!member || !stillTimedOut) {
    close(item.id, 'ended'); await redraw(guild, item);
    return interaction.editReply({ content: member ? `<@${item.userId}> is no longer timed out, so appeal **#${item.id}** was closed without a decision.` : `<@${item.userId}> left the server, so appeal **#${item.id}** was closed.`, allowedMentions: { parse: [] } });
  }
  const approve = kind === 'approve';
  if (approve) {
    try { await member.timeout(null, auditReason(interaction.user, reason, `Appeal #${item.id} approved`)); }
    catch (error) { return interaction.editReply({ content: `I could not lift the timeout: ${error.message}. The appeal stays open.` }); }
  }
  close(item.id, approve ? 'approved' : 'denied', { by: interaction.user.id, note: reason });
  await redraw(guild, item);
  await logModeration(guild, { action: approve ? 'untimeout' : 'settings', title: approve ? `Appeal #${item.id} approved: timeout lifted` : `Appeal #${item.id} denied: timeout stays`, color: approve ? GREEN : RED,
    target: member.user, moderator: interaction.user, reason, fields: [{ name: 'Appeal', value: `#${item.id}` }, { name: 'Timeout ends', value: approve ? 'Lifted now' : stamp(item.until, 'f') }] }).catch(() => {});
  let told = true;
  try { await member.send(outcomePayload(interaction.client, guild, item)); } catch { told = false; }
  return interaction.editReply({ content: `Appeal **#${item.id}** ${approve ? 'approved: the timeout is lifted' : 'denied: the timeout stays'}. ${told ? 'The member was told in a private message.' : 'The member has private messages closed, so they were not told.'}` });
}
async function showHistory(interaction, id) {
  if (!isStaff(interaction)) return interaction.reply({ content: STAFF_ONLY, ...eph });
  const item = get(id);
  if (!item) return interaction.reply({ content: 'That appeal is no longer saved.', ...eph });
  let rows = [];
  try { rows = require('./memberHistory').list(item.guildId, item.userId, {}); } catch { /* shown empty */ }
  const lines = rows.slice(0, 12).map(r => `${stamp(r.at || r.t || Date.now(), 'd')} **${r.type}**: ${cut(r.reason || 'No reason given', 120)}`);
  const past = forUser(item.guildId, item.userId).filter(a => a.id !== item.id).slice(-5).map(a => `#${a.id} ${stamp(a.at, 'd')}: ${STATUS[a.status] || a.status}`);
  const embed = mark(new EmbedBuilder().setColor(BLUE).setTitle(`Record for appeal #${item.id}`)
    .setDescription([`**Member:** <@${item.userId}>`, '', lines.length ? lines.join('\n') : 'Nothing on record.', past.length ? `\n**Earlier appeals**\n${past.join('\n')}` : '', '', '-# `/modhistory` shows the full record.'].join('\n').slice(0, 3900))
    .setFooter(footer(interaction.client, 'Appeals')));
  return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] }, ...eph });
}
// A timeout that ended or was lifted another way closes its open appeal.
async function onTimeoutGone(member) {
  try {
    for (const item of open(member.guild.id).filter(a => a.userId === member.id)) { close(item.id, 'ended'); await redraw(member.guild, item); }
  } catch (error) { botLog('WARN', `Appeals: could not close an appeal: ${error.message}`); }
}
// Start-up: appeals whose timeout ran out while the bot was off are closed.
async function sweep(guild) {
  let closed = 0;
  for (const item of open(guild.id)) if (item.until <= Date.now()) { close(item.id, 'ended'); await redraw(guild, item); closed++; }
  return closed;
}

// For /healthcheck.
function health(guild) {
  if (!enabled()) return { level: 'warn', text: 'Timeout appeals are switched off (APPEALS=off).' };
  const id = channelId();
  const channel = (id && guild.channels.cache.get(id)) || guild.channels.cache.find(c => c.name === 'security-log') || null;
  if (!channel) return { level: 'warn', text: id ? 'The appeals channel was not found. Choose one with `/appeals channel`.' : 'Timeout appeals go to the security log, which I make with the first entry.' };
  const perms = channel.permissionsFor?.(guild.members.me);
  if (perms && !['ViewChannel', 'SendMessages', 'EmbedLinks'].every(p => perms.has(p))) return { level: 'fail', text: `**Appeals** (<#${channel.id}>): I need View Channel, Send Messages and Embed Links there.` };
  const everyone = channel.permissionsFor?.(guild.roles.everyone);
  if (everyone && everyone.has('ViewChannel')) return { level: 'warn', text: `Everyone can see <#${channel.id}>, where timeout appeals are posted. Hide it from members.` };
  return { level: 'ok', text: `Timeout appeals are posted in <#${channel.id}> for staff (${open(guild.id).length} waiting).` };
}

module.exports = { STORE, STATUS, enabled, channelId, envChannelId, savedChannelId, setChannel, testChannel, seenBy, weeklyLimit, minLength, load, reset, get, forUser, open, known, noteTimeout, blocked, create, close,
  offerPayload, formModal, decideModal, staffPayload, outcomePayload, staffChannel, homeGuild, untilOf, offer, start, submit, askDecision, decide, showHistory, onTimeoutGone, sweep, redraw, health };
