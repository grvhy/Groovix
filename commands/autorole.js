// /autorole: bulk role add / remove for a target group, temp role add / remove for one member with a duration,
// and revoke to end a temp role early. Staff only: Owner, Co-Owner, Admin and Moderator.
// Every change is posted in the security log with who did it and why. The rules live in utils/autorole.js.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const A = require('../utils/autorole');
const { modOnly, isMod } = require('../utils/access');
const { logModeration, auditReason, cleanReason } = require('../utils/modlog');
const { parseDuration, human } = require('../utils/giveaways');
const { footer } = require('../utils/branding');

const eph = { flags: 64 };
const quiet = { allowedMentions: { parse: [] } };
const CONFIRM_MS = 2 * 60 * 1000;
const pending = new Map(); // token -> { guildId, userId, mode, roleId, target, inRoleId, reason, at }

const targetOption = o => o.setName('target').setDescription('Who the change is for').setRequired(true)
  .addChoices(...Object.entries(A.TARGETS).map(([value, name]) => ({ name, value })));
const bulkOptions = (s, word) => s
  .addStringOption(targetOption)
  .addRoleOption(o => o.setName('role').setDescription(`The role to ${word}`).setRequired(true))
  .addRoleOption(o => o.setName('in_role').setDescription('For the targets "with a role" and "without a role": which role'))
  .addStringOption(o => o.setName('reason').setDescription('Why? Saved and posted in the server logs').setMaxLength(300));
const tempOptions = (s, word, after) => s
  .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true))
  .addRoleOption(o => o.setName('role').setDescription(`The role to ${word}`).setRequired(true))
  .addStringOption(o => o.setName('duration').setDescription(`How long for, e.g. 30m, 2h, 1d, 1w. ${after}`).setRequired(true).setMaxLength(30))
  .addStringOption(o => o.setName('reason').setDescription('Why? Saved and posted in the server logs').setMaxLength(300));

function card(client, title, lines, color = 0x5865f2) {
  const embed = new EmbedBuilder().setColor(color).setTitle(title).setDescription(lines.filter(Boolean).join('\n'));
  try { embed.setFooter(footer(client, 'Auto Role')).setTimestamp(); } catch { /* shown without a footer */ }
  return embed;
}
// May this staff member change this member's roles? Members always; other staff only from above (colour and
// level roles often sit high in the list, so a member's highest role says nothing about rank).
function above(interaction, member) {
  const guild = interaction.guild;
  if (interaction.user.id === guild.ownerId || member.id === interaction.user.id) return null;
  if (member.id === guild.ownerId) return 'The server owner\'s roles are not changed by `/autorole`.';
  if (!isMod(member, guild)) return null;
  const mine = interaction.member?.roles?.highest;
  if (mine && member.roles.highest.comparePositionTo(mine) >= 0) return 'You can\'t change the roles of a staff member whose highest role is the same as or above yours.';
  return null;
}

async function bulk(interaction, mode) {
  const guild = interaction.guild;
  const role = interaction.options.getRole('role');
  const target = interaction.options.getString('target');
  const inRole = interaction.options.getRole('in_role');
  const reason = cleanReason(interaction.options.getString('reason'));
  const stopReason = A.refuse(guild, role, interaction.member, { bulk: true, giving: mode === 'add' });
  if (stopReason) return interaction.reply({ content: stopReason, ...eph, ...quiet });
  if ((target === 'role' || target === 'norole') && !inRole) return interaction.reply({ content: 'Pick the role in **in_role** for that target.', ...eph });
  if (A.running(guild.id)) return interaction.reply({ content: 'A bulk role change is already running. `/autorole list` shows how far it is and `/autorole stop` ends it.', ...eph });
  await interaction.deferReply(eph);
  const members = await guild.members.fetch().catch(() => guild.members.cache);
  const group = A.pick(members, target, inRole);
  const change = group.filter(m => m.roles.cache.has(role.id) !== (mode === 'add'));
  if (!change.length) return interaction.editReply({ content: `Nothing to do: ${mode === 'add' ? 'all' : 'none'} of ${A.targetText(target, inRole)} (${group.length}) ${mode === 'add' ? 'already have' : 'have'} <@&${role.id}>.`, ...quiet });
  const token = `${interaction.id}`;
  pending.set(token, { guildId: guild.id, userId: interaction.user.id, mode, roleId: role.id, target, inRoleId: inRole?.id || null, reason, at: Date.now() });
  for (const [key, p] of pending) if (Date.now() - p.at > CONFIRM_MS) pending.delete(key);
  const minutes = Math.max(1, Math.ceil(change.length / 50));
  return interaction.editReply({
    embeds: [card(interaction.client, mode === 'add' ? 'Bulk Role Add' : 'Bulk Role Remove', [
      `**Role:** <@&${role.id}>`, `**Target:** ${A.targetText(target, inRole)} (${group.length})`,
      `**${mode === 'add' ? 'Will get it' : 'Will lose it'}:** ${change.length} member${change.length === 1 ? '' : 's'}`,
      `**Reason:** ${reason}`, '', `-# Takes about ${minutes} minute${minutes === 1 ? '' : 's'}. Press Confirm within 2 minutes to start.`])],
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`ar:go:${token}`).setLabel('Confirm').setStyle(mode === 'add' ? ButtonStyle.Success : ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`ar:no:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary))],
    ...quiet,
  });
}

// The Confirm / Cancel buttons under a bulk preview.
async function button(interaction) {
  const [, verb, token] = interaction.customId.split(':');
  const plan = pending.get(token);
  pending.delete(token);
  const guild = interaction.guild;
  if (verb === 'no') return interaction.update({ content: 'Cancelled. No roles were changed.', embeds: [], components: [] });
  if (!plan || Date.now() - plan.at > CONFIRM_MS || plan.guildId !== guild.id) return interaction.update({ content: 'That confirmation ran out. Run the command again.', embeds: [], components: [] });
  const refused = modOnly(interaction);
  if (refused || plan.userId !== interaction.user.id) return interaction.reply({ content: refused || 'Only the person who ran the command can confirm it.', ...eph });
  const role = guild.roles.cache.get(plan.roleId);
  const inRole = plan.inRoleId ? guild.roles.cache.get(plan.inRoleId) : null;
  const stopReason = A.refuse(guild, role, interaction.member, { bulk: true, giving: plan.mode === 'add' }) || (plan.inRoleId && !inRole ? 'The target role no longer exists.' : null)
    || (A.running(guild.id) ? 'A bulk role change is already running.' : null);
  if (stopReason) return interaction.update({ content: stopReason, embeds: [], components: [], ...quiet });
  await interaction.deferUpdate();
  const members = A.pick(await guild.members.fetch().catch(() => guild.members.cache), plan.target, inRole).filter(m => m.roles.cache.has(role.id) !== (plan.mode === 'add'));
  const title = plan.mode === 'add' ? 'Bulk Role Add' : 'Bulk Role Remove';
  const verbText = plan.mode === 'add' ? 'gave' : 'took';
  await interaction.editReply({ embeds: [card(interaction.client, title, [`**Started.** ${plan.mode === 'add' ? 'Giving' : 'Taking'} <@&${role.id}> ${plan.mode === 'add' ? 'to' : 'from'} **${members.length}** member${members.length === 1 ? '' : 's'}.`, '-# The result is posted in the security log. `/autorole list` shows progress and `/autorole stop` ends it.'])], components: [], ...quiet });
  const by = interaction.user;
  A.runBulk(guild, {
    mode: plan.mode, role, members, by: by.id, reason: auditReason(by, plan.reason, title),
    onDone: async (job) => {
      await logModeration(guild, { type: 'mod', action: 'mass', title: `${title}${job.stop ? ' (stopped)' : ''}`, color: plan.mode === 'add' ? 0x57f287 : 0xed4245, moderator: by, reason: plan.reason,
        fields: [{ name: 'Role', value: `<@&${role.id}>` }, { name: 'Target', value: A.targetText(plan.target, inRole) }, { name: 'Changed', value: String(job.done) }, { name: 'Failed', value: String(job.failed) }],
        say: `${verbText} the role <@&${role.id}> ${plan.mode === 'add' ? 'to' : 'from'} ${job.done} member${job.done === 1 ? '' : 's'} (${A.targetText(plan.target, inRole)})` }).catch(() => {});
      await interaction.editReply({ embeds: [card(interaction.client, title, [`**${job.stop ? 'Stopped' : 'Finished'}.** <@&${role.id}> ${plan.mode === 'add' ? 'given to' : 'taken from'} **${job.done}** member${job.done === 1 ? '' : 's'}.`,
        job.failed ? `**${job.failed}** could not be changed (their role is above mine, or they left).` : '', `**Reason:** ${plan.reason}`], job.failed ? 0xfee75c : 0x57f287)], components: [], ...quiet }).catch(() => {});
    },
  }).catch(() => {});
  return null;
}

async function temp(interaction, mode) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('user');
  const role = interaction.options.getRole('role');
  const reason = cleanReason(interaction.options.getString('reason'));
  const ms = parseDuration(interaction.options.getString('duration'));
  if (!ms || ms < A.MIN_MS || ms > A.MAX_MS) return interaction.reply({ content: 'I could not read that duration. Write it like `30m`, `2h`, `1d` or `1w` (1 minute to 1 year).', ...eph });
  const stopReason = A.refuse(guild, role, interaction.member, { giving: true });
  if (stopReason) return interaction.reply({ content: stopReason, ...eph, ...quiet });
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: `${user.username} is not in this server.`, ...eph });
  const no = above(interaction, member);
  if (no) return interaction.reply({ content: no, ...eph });
  const has = member.roles.cache.has(role.id);
  const running = A.find(guild.id, user.id, role.id)[0];
  if (mode === 'add' && has && !(running && running.mode === 'add')) return interaction.reply({ content: `<@${user.id}> already has <@&${role.id}> for good, so a temp role would take it away at the end. Nothing was changed.`, ...eph, ...quiet });
  if (mode === 'remove' && !has && !(running && running.mode === 'remove')) return interaction.reply({ content: `<@${user.id}> does not have <@&${role.id}>, so there is nothing to take away.`, ...eph, ...quiet });
  await interaction.deferReply(eph);
  const title = mode === 'add' ? 'Temp Role Add' : 'Temp Role Remove';
  try {
    if (mode === 'add' && !has) await member.roles.add(role.id, auditReason(interaction.user, reason, title));
    if (mode === 'remove' && has) await member.roles.remove(role.id, auditReason(interaction.user, reason, title));
  } catch (error) { return interaction.editReply({ content: `I could not change that role: ${error.message}`, ...quiet }); }
  const saved = A.addTemp({ guildId: guild.id, userId: user.id, roleId: role.id, mode, ms, by: interaction.user.id, reason });
  const ends = Math.floor(saved.endsAt / 1000);
  await logModeration(guild, { action: 'role', title, color: mode === 'add' ? 0x57f287 : 0xfee75c, target: user, moderator: interaction.user, reason,
    fields: [{ name: 'Role', value: `<@&${role.id}>` }, { name: 'Duration', value: human(ms) }, { name: mode === 'add' ? 'Taken away' : 'Given back', value: `<t:${ends}:f>` }],
    say: `${mode === 'add' ? 'gave' : 'took'} the role <@&${role.id}> ${mode === 'add' ? 'to' : 'from'} <@${user.id}> for ${human(ms)}` }).catch(() => {});
  return interaction.editReply({ embeds: [card(interaction.client, title, [
    `**User:** <@${user.id}> | \`${user.username}\``, `**Role:** <@&${role.id}>`, `**Duration:** ${human(ms)}`,
    `**${mode === 'add' ? 'Taken away' : 'Given back'}:** <t:${ends}:f> (<t:${ends}:R>)`, `**Reason:** ${reason}`,
    running ? '-# This replaces the temp role that was already running for this member and role.' : ''], mode === 'add' ? 0x57f287 : 0xfee75c)], ...quiet });
}

async function revoke(interaction) {
  const guild = interaction.guild;
  const user = interaction.options.getUser('user');
  const role = interaction.options.getRole('role');
  const reason = cleanReason(interaction.options.getString('reason'));
  const found = A.find(guild.id, user.id, role?.id);
  if (!found.length) return interaction.reply({ content: `<@${user.id}> has no temp role${role ? ` for <@&${role.id}>` : ''} running. \`/autorole list\` shows them all.`, ...eph, ...quiet });
  await interaction.deferReply(eph);
  const lines = [];
  for (const t of found) {
    const result = await A.finish(guild, t, auditReason(interaction.user, reason, 'Temp role revoked'));
    if (result === 'failed') { lines.push(`<@&${t.roleId}>: I could not change it (my role must be above it). It is still running.`); continue; }
    A.drop(t.id);
    lines.push(`<@&${t.roleId}>: ${result === 'gone' ? 'cleared (the member or the role is no longer here)' : t.mode === 'add' ? 'taken away now' : 'given back now'}.`);
    if (result === 'done') {
      await logModeration(guild, { action: 'role', title: 'Temp Role Revoked', color: 0x5865f2, target: user, moderator: interaction.user, reason,
        fields: [{ name: 'Role', value: `<@&${t.roleId}>` }, { name: 'Was due', value: `<t:${Math.floor(t.endsAt / 1000)}:f>` }],
        say: `revoked the temp role <@&${t.roleId}> of <@${user.id}> (${t.mode === 'add' ? 'taken away' : 'given back'} early)` }).catch(() => {});
    }
  }
  return interaction.editReply({ embeds: [card(interaction.client, 'Temp Role Revoked', [`**User:** <@${user.id}> | \`${user.username}\``, ...lines, `**Reason:** ${reason}`])], ...quiet });
}

function list(interaction) {
  const guild = interaction.guild;
  const rows = A.temps(guild.id);
  const job = A.status(guild.id);
  const lines = [];
  if (job) lines.push(`**Bulk ${job.mode === 'add' ? 'add' : 'remove'}** of <@&${job.roleId}>: ${job.finished ? (job.stop ? 'stopped' : 'finished') : 'running'}, **${job.done + job.failed + job.skipped}** of **${job.total}** (${job.failed} failed).`, '');
  if (!rows.length) lines.push('No temp roles are running.');
  for (const t of rows.slice(0, 25)) lines.push(`<@${t.userId}> · <@&${t.roleId}> · ${t.mode === 'add' ? 'taken away' : 'given back'} <t:${Math.floor(t.endsAt / 1000)}:R> · by <@${t.by}>`);
  if (rows.length > 25) lines.push(`-# and ${rows.length - 25} more`);
  return interaction.reply({ embeds: [card(interaction.client, 'Auto Role', lines)], ...eph, ...quiet });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('autorole')
    .setDescription('Bulk role add / remove, temp roles and revoke. Owner, Co-Owner, Admin and Moderator only.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
    .setDMPermission(false)
    .addSubcommandGroup(g => g.setName('bulk').setDescription('Give a role to, or take it from, a whole group.')
      .addSubcommand(s => bulkOptions(s.setName('add').setDescription('Bulk role add: give a role to everyone in the target group.'), 'give'))
      .addSubcommand(s => bulkOptions(s.setName('remove').setDescription('Bulk role remove: take a role from everyone in the target group.'), 'take away')))
    .addSubcommandGroup(g => g.setName('temp').setDescription('A role change that lasts a set time.')
      .addSubcommand(s => tempOptions(s.setName('add').setDescription('Temp role add: give a member a role for a set time.'), 'give', 'The role is taken away after it.'))
      .addSubcommand(s => tempOptions(s.setName('remove').setDescription('Temp role remove: take a role from a member for a set time.'), 'take away', 'The role is given back after it.')))
    .addSubcommand(s => s.setName('revoke').setDescription('End a temp role early.')
      .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true))
      .addRoleOption(o => o.setName('role').setDescription('Only this role (leave empty for all their temp roles)'))
      .addStringOption(o => o.setName('reason').setDescription('Why? Saved and posted in the server logs').setMaxLength(300)))
    .addSubcommand(s => s.setName('list').setDescription('Show the temp roles that are running and the progress of a bulk change.'))
    .addSubcommand(s => s.setName('stop').setDescription('Stop the bulk role change that is running.')),

  button,
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand();
    if (group === 'bulk') return bulk(interaction, sub);
    if (group === 'temp') return temp(interaction, sub);
    if (sub === 'revoke') return revoke(interaction);
    if (sub === 'stop') return interaction.reply({ content: A.stop(interaction.guild.id) ? 'Stopping. Members already changed keep the change; the result is posted in the security log.' : 'No bulk role change is running.', ...eph });
    return list(interaction);
  },
};
