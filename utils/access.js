// Who may use which slash command.
// A plain member (the Member role and nothing more) may use only the commands in MEMBER_COMMANDS; inside /levels
// only "opt in" and "opt out". Everything else answers privately that it is for staff. Owner, operator, staff,
// hosters and the giveaway roles are not plain members: each command's own checks decide for them.
// Every other command is also hidden from members in Discord's command list (applyVisibility).
// The /cmd role (CMD_ROLE_ID) is a member perk, not a staff role: its holders stay plain members and use the
// member commands; utils/perks.js makes sure the role carries Use Application Commands.
const { PermissionsBitField } = require('discord.js');

const P = PermissionsBitField.Flags;
const MEMBER_COMMANDS = ['vouch', 'vouchlb', 'levelslb', 'levels', 'commands'];
const DEVELOPER_COMMANDS = ['cmdreload'];
const ADMIN_COMMANDS = ['hackban', 'kickrole', 'detect', 'verify', 'leveladmin', 'selfroles', 'notice', 'antiraid', 'antinuke', 'incidents', 'honeypot', 'healthcheck', 'rules', 'webhook', 'counts', 'recovery', 'logs', 'security'];
const STAFF_PERMISSIONS = [P.Administrator, P.ManageGuild, P.ManageMessages, P.ModerateMembers, P.KickMembers, P.BanMembers, P.ManageRoles, P.ManageChannels];
const ROLE_KEYS = ['STAFF_ROLE_IDS', 'TICKET_SENIOR_ROLE_IDS', 'HOSTER_ROLE_ID', 'OLD_GEN_HOSTER_ROLE_ID', 'NEXT_GEN_HOSTER_ROLE_ID', 'GIVEAWAY_ROLE_IDS', 'GIVEAWAYS_ROLE_ID'];

const ids = key => String(process.env[key] || '').split(',').map(s => s.trim()).filter(Boolean);
// "Staff" on this server is four roles and nothing else: Owner, Co-Owner, Admin and Moderator (MOD_ROLE_IDS).
// Hosters, Ticket Support and the Giveaways role are not staff.
const MOD_DEFAULT = '100000000000062000,100000000000079000,100000000000053000,100000000000093000';
const modRoles = () => { const set = ids('MOD_ROLE_IDS'); return set.length ? set : MOD_DEFAULT.split(','); };
function isMod(member, guild = member?.guild) {
  if (!member) return false;
  if (guild && member.id === guild.ownerId) return true;
  if (member.id === (process.env.OPERATOR || '').trim()) return true;
  if (member.permissions && typeof member.permissions.has === 'function' && member.permissions.has(P.Administrator)) return true;
  return modRoles().some(id => hasRole(member, id));
}
// The private answer for someone who is not staff, or null when they may go ahead.
const modOnly = interaction => (isMod(interaction.member, interaction.guild) ? null : `\`/${interaction.commandName}\` is for staff: **Owner**, **Co-Owner**, **Admin** and **Moderator**.`);
const trustedRoles = () => new Set(ROLE_KEYS.flatMap(ids));
const hasRole = (member, id) => (member.roles?.cache ? member.roles.cache.has(id) : Array.isArray(member.roles) && member.roles.includes(id));

function isPlainMember(interaction) {
  const { guild, member, user } = interaction;
  if (!guild || !member) return false; // outside a server each command decides for itself
  if (user.id === guild.ownerId || user.id === (process.env.OPERATOR || '').trim()) return false;
  const perms = member.permissions;
  if (perms && typeof perms.has === 'function' && STAFF_PERMISSIONS.some(flag => perms.has(flag))) return false;
  for (const id of trustedRoles()) if (hasRole(member, id)) return false;
  return true;
}

// The private answer a plain member gets for a command that is not theirs, or null when they may go ahead.
function refusal(interaction) {
  const name = interaction.commandName;
  // Developer commands answer the operator only, whoever else can see them.
  if (interaction.guild && DEVELOPER_COMMANDS.includes(name) && interaction.user.id !== (process.env.OPERATOR || '').trim()) return `🚫 \`/${name}\` is a developer command.`;
  if (!isPlainMember(interaction)) return null;
  if (MEMBER_COMMANDS.includes(name)) {
    // The /cmd role: its holders always may. With CMD_ROLE_ONLY=on it is also the only way in for a plain member.
    const perks = require('./perks');
    if (!perks.cmdOnly() || hasRole(interaction.member, perks.cmdRoleId())) return null;
    return `🚫 You need the <@&${perks.cmdRoleId()}> role to use \`/${name}\`.`;
  }
  return `🚫 \`/${name}\` is for staff. Use \`/commands\` to see the commands you can use.`;
}

// Who sees what in Discord's own command list, matching the four groups in /commands:
//   members    their own commands only
//   staff      staff + member commands (Manage Messages, or the stricter permission a command already asks for)
//   admins     admin + staff + member commands (Administrator)
//   developer  /cmdreload: shown to Administrators only, because Discord always shows every command
//              to Administrators, and answered for the operator alone (refusal above)
function tierOf(name) {
  if (MEMBER_COMMANDS.includes(name)) return 'member';
  if (DEVELOPER_COMMANDS.includes(name)) return 'developer';
  if (ADMIN_COMMANDS.includes(name)) return 'admin';
  return 'staff';
}
function applyVisibility(commands) {
  for (const [name, command] of commands) {
    const tier = tierOf(name);
    if (tier === 'member') continue;
    try {
      if (tier === 'admin' || tier === 'developer') { command.data.setDefaultMemberPermissions(0n); continue; }
      const current = command.data.toJSON().default_member_permissions;
      if (current === undefined || current === null) command.data.setDefaultMemberPermissions(P.ManageMessages);
    } catch { /* the check in refusal() still applies */ }
  }
}

// Roles that use a command without holding a staff permission (hosters with /ticket, the Giveaways role with
// /giveaway) only see it once the owner adds the role to that command in Server Settings > Integrations > Groovix.
// The bot can read those settings but Discord does not let a bot change them.
const ROLE_COMMANDS = [
  { command: 'ticket', keys: ['HOSTER_ROLE_ID', 'OLD_GEN_HOSTER_ROLE_ID', 'NEXT_GEN_HOSTER_ROLE_ID', 'STAFF_ROLE_IDS'] },
  { command: 'giveaway', keys: ['GIVEAWAY_ROLE_IDS', 'GIVEAWAYS_ROLE_ID'] },
];
const overrides = new Map(); // guildId -> { byCommand: Map(name -> [{ id, type, permission }]), app: [...] }
async function loadOverrides(guild) {
  const { Routes } = require('discord.js');
  const appId = guild.client.application?.id || guild.client.user.id;
  const registered = await guild.commands.fetch();
  const rows = await guild.client.rest.get(Routes.guildApplicationCommandsPermissions(appId, guild.id));
  const byId = new Map((Array.isArray(rows) ? rows : []).map(row => [row.id, row.permissions || []]));
  const byCommand = new Map();
  for (const command of registered.values()) byCommand.set(command.name, { needs: command.defaultMemberPermissions, rules: byId.get(command.id) || null });
  overrides.set(guild.id, { byCommand, app: byId.get(appId) || [] });
  return overrides.get(guild.id);
}
// Which of those roles cannot see their command. Empty until loadOverrides has run for the server.
function hiddenFrom(guild) {
  const known = overrides.get(guild.id);
  if (!known) return [];
  const out = [];
  for (const { command, keys } of ROLE_COMMANDS) {
    const entry = known.byCommand.get(command);
    if (!entry || !entry.needs) continue;
    for (const id of new Set(keys.flatMap(ids))) {
      const role = guild.roles.cache.get(id);
      if (!role || role.permissions.has(P.Administrator) || role.permissions.has(entry.needs)) continue;
      const rule = (entry.rules || known.app).find(r => r.id === id && r.type === 1);
      if (!rule || !rule.permission) out.push({ command, role });
    }
  }
  return out;
}

module.exports = { isMod, modOnly, modRoles, MEMBER_COMMANDS, ADMIN_COMMANDS, DEVELOPER_COMMANDS, tierOf, isPlainMember, refusal, applyVisibility, loadOverrides, hiddenFrom };
