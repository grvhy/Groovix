// Verification: the panel in the verify channel, the quick "are you human" check and the role swap.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField, ChannelType } = require('discord.js');
const { CFG, raidActive, setting } = require('./protect');
const { avatar } = require('./branding');
const { botLog } = require('./logger');
const Recovery = require('./recovery');

const P = PermissionsBitField.Flags;
const PANEL_TEXT = 'Welcome to Old Gen/Next Gen Services. This server requires you to verify yourself to gain access to other channels!';
const CHOICES = [
  ['🍕', 'pizza'], ['🎮', 'controller'], ['🚀', 'rocket'], ['🐶', 'dog'], ['⚽', 'football'], ['🎧', 'headphones'],
  ['🔥', 'fire'], ['🌙', 'moon'], ['🍎', 'apple'], ['🚗', 'car'], ['🎁', 'present'], ['👑', 'crown'],
];
const pending = new Map(); // userId -> { answer, expires }
const fails = new Map(); // userId -> { count, until }

const PANEL_COLOR = 0x5865f2; // the Verify button uses the matching blurple (Discord's "Primary" button colour)
// Changed in Discord with /verify emoji (saved), or VERIFY_BUTTON_EMOJI in .env.
const BUTTON_EMOJI = () => (setting('VERIFY_BUTTON_EMOJI') || '<a:OGServices_Logo:100000000000075000>').trim();

function panelPayload(client, emoji = BUTTON_EMOJI()) {
  const embed = new EmbedBuilder().setColor(PANEL_COLOR).setDescription(`**${PANEL_TEXT}**`)
    .setFooter({ text: 'Groovix | Verification', iconURL: avatar(client) });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('vf:start').setLabel('Verify').setEmoji(emoji).setStyle(ButtonStyle.Primary));
  return { embeds: [embed], components: [row] };
}

const isPanel = (m, client) => m.author.id === client.user.id &&
  m.components.some(row => (row.components || []).some(c => c.customId === 'vf:start'));

// Makes sure exactly one up-to-date panel sits in the verify channel. Returns a short note for staff.
async function ensurePanel(guild, { fresh = false } = {}) {
  const ch = guild.channels.cache.get(CFG.verifyChannel());
  if (!ch || !ch.isTextBased()) return 'I could not find the verify channel. Check VERIFY_CHANNEL_ID.';
  const perms = ch.permissionsFor(guild.members.me);
  if (!perms || !perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) {
    return `I can't post in <#${ch.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there.`;
  }
  const recent = await ch.messages.fetch({ limit: 50 }).catch(() => null);
  const old = recent ? [...recent.filter(m => isPanel(m, guild.client)).values()] : [];
  // If Discord refuses the custom emoji (the bot must be in the server that owns it), fall back to a plain tick.
  const withFallback = async (send) => {
    try { await send(panelPayload(guild.client)); return ''; }
    catch { await send(panelPayload(guild.client, '✅')); return ' ⚠️ I could not use the custom button emoji, so I used ✅ instead. The emoji must be in a server I am in. Set it again with `/verify emoji`.'; }
  };
  if (!fresh && old.length) {
    const note = await withFallback(payload => old[0].edit(payload)).catch(() => '');
    for (const extra of old.slice(1)) await extra.delete().catch(() => {});
    return `The verification message is already in <#${ch.id}> (refreshed).${note}`;
  }
  for (const m of old) await m.delete().catch(() => {});
  const note = await withFallback(payload => ch.send(payload));
  return `Verification message posted in <#${ch.id}>.${note}`;
}

// New people get the Unverified role so they only see the verify channel.
async function giveUnverified(member) {
  if (member.user.bot) return;
  const roleId = CFG.unverifiedRole();
  if (member.roles.cache.has(CFG.memberRole())) return;
  await member.roles.add(roleId, 'Joined: needs to verify').catch(error =>
    botLog('ERROR', `Could not give the Unverified role to ${member.user.tag}: ${error.message}. My role must be above it and I need Manage Roles.`));
}

// Swaps Unverified for Member. Returns null when it worked, or a message explaining what went wrong.
async function verifyMember(member, reason) {
  try {
    await member.roles.add(CFG.memberRole(), reason);
    if (member.roles.cache.has(CFG.unverifiedRole())) await member.roles.remove(CFG.unverifiedRole(), reason);
    return null;
  } catch (error) {
    botLog('ERROR', `Could not verify ${member.user.tag}: ${error.message}`);
    return "I couldn't update the roles. My role must sit above the Member and Unverified roles, and I need Manage Roles.";
  }
}

const eph = { flags: 64 };

// Approving Groovix (so a member can be added back after a raid) is optional and never part of verifying: no
// button is shown here. Members who want it find the message in the server's Updates channel.
const approvalLink = () => (process.env.RECOVERY_APPROVAL_LINK || 'https://discord.com/channels/100000000000042000/100000000000067000/100000000000178000').trim();
function approvalHint(member) {
  try {
    if (Recovery.mode() === 'off' || Recovery.approved(member.id) || !approvalLink()) return '';
    return `\n-# Optional, any time you like: approve Groovix here ${approvalLink()} so you can be added back if the server is ever lost.`;
  } catch { return ''; }
}

async function handleButton(interaction) {
  const [, action, pick] = interaction.customId.split(':');
  const member = interaction.member;
  const now = Date.now();

  // Anyone who already has the Member role is verified and can't go through it again.
  if (member.roles.cache.has(CFG.memberRole())) {
    pending.delete(member.id);
    if (member.roles.cache.has(CFG.unverifiedRole())) await member.roles.remove(CFG.unverifiedRole(), 'Already verified').catch(() => {});
    const text = `✅ You are already verified, so you can't verify again.${approvalHint(member)}`;
    const components = [];
    return action === 'pick' ? interaction.update({ content: text, components }) : interaction.reply({ content: text, components, ...eph });
  }
  if (raidActive(interaction.guildId)) {
    return interaction.reply({ content: '🛡️ Verification is paused for a few minutes while we deal with a raid. Please try again shortly.', ...eph });
  }
  const strikes = fails.get(member.id);
  if (strikes && strikes.until > now) {
    return interaction.reply({ content: `Too many wrong answers. Try again <t:${Math.ceil(strikes.until / 1000)}:R>.`, ...eph });
  }

  if (action === 'start') {
    const options = [...CHOICES].sort(() => Math.random() - 0.5).slice(0, 5);
    const answer = Math.floor(Math.random() * options.length);
    pending.set(member.id, { answer, expires: now + 120000 });
    const row = new ActionRowBuilder().addComponents(options.map(([emoji], i) =>
      new ButtonBuilder().setCustomId(`vf:pick:${i}`).setEmoji(emoji).setStyle(ButtonStyle.Secondary)));
    return interaction.reply({ content: `One quick check: press the **${options[answer][1]}** button.`, components: [row], ...eph });
  }

  if (action === 'pick') {
    const check = pending.get(member.id);
    pending.delete(member.id);
    if (!check || check.expires < now) {
      return interaction.update({ content: 'That check ran out. Press **Verify** again.', components: [] });
    }
    if (Number(pick) !== check.answer) {
      const count = (strikes && strikes.count ? strikes.count : 0) + 1;
      fails.set(member.id, count >= 3 ? { count: 0, until: now + 5 * 60000 } : { count, until: 0 });
      return interaction.update({ content: count >= 3 ? 'Wrong button three times. Please wait 5 minutes, then press **Verify** again.' : 'Wrong button. Press **Verify** to try again.', components: [] });
    }
    fails.delete(member.id);
    // The check is passed: the member is verified now. Approval is never a condition (v1.6.6); the button is only
    // offered afterwards. Discord is answered first so a slow role change can't end in "This interaction failed".
    let held = false;
    if (typeof interaction.deferUpdate === 'function') held = await interaction.deferUpdate().then(() => true).catch(() => false);
    const answer = payload => (held ? interaction.editReply(payload) : interaction.update(payload));
    const problem = await verifyMember(member, 'Passed verification');
    if (problem) return answer({ content: `⚠️ ${problem} Please tell a staff member.`, components: [] });
    return answer({ content: `✅ You are verified. Welcome to Old Gen/Next Gen Services!${approvalHint(member)}`, components: [] });
  }
}

// Sets the channel permissions so Unverified people only see the verify channel, and members never see it.
async function lockServer(guild) {
  const unverified = CFG.unverifiedRole();
  const member = CFG.memberRole();
  const categoryId = CFG.verifyCategory();
  const category = guild.channels.cache.get(categoryId);
  const verifyChannel = guild.channels.cache.get(CFG.verifyChannel());
  if (!category || category.type !== ChannelType.GuildCategory) return 'I could not find the Verification category. Check VERIFY_CATEGORY_ID.';
  if (!guild.roles.cache.has(unverified) || !guild.roles.cache.has(member)) return 'I could not find the Member or Unverified role. Check the role IDs.';

  let done = 0; const failed = [];
  const reason = 'Verification lock';
  const inside = [
    { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
    { id: member, deny: [P.ViewChannel] },
    { id: unverified, allow: [P.ViewChannel, P.ReadMessageHistory], deny: [P.SendMessages, P.AddReactions, P.CreatePublicThreads, P.CreatePrivateThreads, P.SendMessagesInThreads] },
    { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory, P.ManageMessages] },
  ];
  for (const ch of [category, verifyChannel].filter(Boolean)) {
    await ch.permissionOverwrites.set(inside, reason).then(() => done++).catch(() => failed.push(ch.name));
  }
  const others = guild.channels.cache.filter(c => !c.isThread() && c.id !== categoryId && c.parentId !== categoryId);
  for (const ch of others.values()) {
    const current = ch.permissionOverwrites.cache.get(unverified);
    if (current && current.deny.has(P.ViewChannel)) { done++; continue; }
    await ch.permissionOverwrites.edit(unverified, { ViewChannel: false }, { reason }).then(() => done++).catch(() => failed.push(ch.name));
  }
  return `🔒 Done. ${done} channels and categories are set: Unverified people only see <#${CFG.verifyChannel()}>, and members can't see the Verification category.` +
    (failed.length ? `\n⚠️ I couldn't change ${failed.length}: ${failed.slice(0, 15).join(', ')}${failed.length > 15 ? '…' : ''}. Give me access to those channels and run this again.` : '');
}

module.exports = { ensurePanel, giveUnverified, verifyMember, handleButton, approvalHint, approvalLink, lockServer, panelPayload, PANEL_TEXT, CHOICES };
