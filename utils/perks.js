// Perk roles: two roles the owner hands to members.
//   Pic Perms  holders may send GIFs from Discord's emoji / GIF / sticker picker. A GIF from the picker is a link
//              Discord turns into a picture, which needs the Embed Links permission.
//   /cmd       holders may use the "All Users" slash commands, which needs Use Application Commands.
// On start the bot makes sure each role carries its permission, and gives Pic Perms holders Embed Links in every
// channel where they may already post pictures (Attach Files) but Embed Links is switched off for them.
// Only permissions are touched: nobody is added to or removed from either role. PERK_ROLES_AUTO=off leaves the
// roles alone and /healthcheck only reports.
const { PermissionsBitField, ChannelType } = require('discord.js');

const P = PermissionsBitField.Flags;
const env = (key, fallback = '') => (process.env[key] || fallback).trim();
const picRoleId = () => env('PIC_PERMS_ROLE_ID', '100000000000075000');
const cmdRoleId = () => env('CMD_ROLE_ID', '100000000000076000');
const memberRoleId = () => env('MEMBER_ROLE_ID', '100000000000043000');
const auto = () => env('PERK_ROLES_AUTO', 'on').toLowerCase() !== 'off';
// CMD_ROLE_ONLY=on: plain members need the /cmd role to use the "All Users" commands (off: every member may).
const cmdOnly = () => env('CMD_ROLE_ONLY', 'off').toLowerCase() === 'on';
// The GIF picker's hosts. A link to one of these is a GIF, not a link a member typed.
const GIF_HOSTS = ['tenor.com', 'giphy.com', 'klipy.com', 'klipy.co'];

const PERKS = [
  { key: 'pic', label: 'Pic Perms', env: 'PIC_PERMS_ROLE_ID', id: picRoleId, flag: P.EmbedLinks, flagName: 'Embed Links', does: 'send GIFs from the picker' },
  { key: 'cmd', label: '/cmd', env: 'CMD_ROLE_ID', id: cmdRoleId, flag: P.UseApplicationCommands, flagName: 'Use Application Commands', does: 'use the All Users slash commands' },
];
const TEXT = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildForum, ChannelType.GuildStageVoice, ChannelType.GuildMedia];

// What a member holding Member + this role may do in a channel, worked out the way Discord does it.
function effective(guild, channel, roleId) {
  const roles = [guild.id, memberRoleId(), roleId].map(id => guild.roles.cache.get(id)).filter(Boolean);
  let bits = roles.reduce((sum, role) => sum | role.permissions.bitfield, 0n);
  if (bits & P.Administrator) return new PermissionsBitField(PermissionsBitField.All);
  const over = channel.permissionOverwrites?.cache;
  if (over) {
    const everyone = over.get(guild.id);
    if (everyone) bits = (bits & ~everyone.deny.bitfield) | everyone.allow.bitfield;
    let deny = 0n; let allow = 0n;
    for (const role of roles) { const o = role.id !== guild.id && over.get(role.id); if (o) { deny |= o.deny.bitfield; allow |= o.allow.bitfield; } }
    bits = (bits & ~deny) | allow;
  }
  return new PermissionsBitField(bits);
}
const chatChannels = guild => [...guild.channels.cache.values()].filter(ch => TEXT.includes(ch.type) && ch.permissionOverwrites);
// Channels where a holder can write. works = the perk works there, blocked = it does not.
function reach(guild, perk) {
  const works = []; const blocked = [];
  for (const ch of chatChannels(guild)) {
    const perms = effective(guild, ch, perk.id());
    if (!perms.has(P.ViewChannel) || !perms.has(P.SendMessages)) continue;
    (perms.has(perk.flag) ? works : blocked).push(ch);
  }
  return { works, blocked };
}
const editable = (guild, role) => !!role && !role.managed && !!guild.members.me && guild.members.me.permissions.has(P.ManageRoles) && guild.members.me.roles.highest.comparePositionTo(role) > 0;

// Start-up: gives each role its permission when it is missing. Returns a short note, or null when nothing changed.
async function ensure(guild) {
  if (!auto()) return null;
  const notes = [];
  for (const perk of PERKS) {
    const role = guild.roles.cache.get(perk.id());
    if (!role || role.permissions.has(perk.flag) || !editable(guild, role)) continue;
    try {
      await role.setPermissions(role.permissions.bitfield | perk.flag, `Groovix: ${perk.label} holders may ${perk.does}`);
      notes.push(`gave ${role.name} the ${perk.flagName} permission`);
    } catch (error) { notes.push(`could not give ${role.name} the ${perk.flagName} permission (${error.message})`); }
  }
  // Pic Perms: wherever holders may already post pictures, they may post GIFs too.
  const pic = guild.roles.cache.get(picRoleId());
  if (pic) {
    const fixed = []; const failed = [];
    for (const ch of chatChannels(guild)) {
      const perms = effective(guild, ch, pic.id);
      if (!perms.has(P.ViewChannel) || !perms.has(P.SendMessages) || !perms.has(P.AttachFiles) || perms.has(P.EmbedLinks)) continue;
      const mine = ch.permissionsFor(guild.members.me);
      if (!mine || !mine.has(P.ManageRoles) || !mine.has(P.ViewChannel)) { failed.push(ch.name); continue; }
      try { await ch.permissionOverwrites.edit(pic.id, { EmbedLinks: true }, { reason: 'Groovix: Pic Perms holders may send GIFs where they may send pictures' }); fixed.push(ch.name); }
      catch { failed.push(ch.name); }
    }
    if (fixed.length) notes.push(`switched Embed Links on for ${pic.name} in ${fixed.length} channel(s) (${fixed.slice(0, 5).join(', ')}${fixed.length > 5 ? '…' : ''})`);
    if (failed.length) notes.push(`could not switch Embed Links on for ${pic.name} in ${failed.slice(0, 5).join(', ')}${failed.length > 5 ? '…' : ''}`);
  }
  return notes.length ? `Perk roles: ${notes.join('; ')}.` : null;
}

// For /healthcheck and /security status: [{ level, text }].
function health(guild) {
  const out = [];
  const names = list => `${list.slice(0, 5).map(ch => `<#${ch.id}>`).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;
  for (const perk of PERKS) {
    const role = guild.roles.cache.get(perk.id());
    if (!role) { out.push({ level: 'warn', text: `The **${perk.label}** role (${perk.id()}) does not exist, so nobody gets it. Check ${perk.env}.` }); continue; }
    const { works, blocked } = reach(guild, perk);
    if (!role.permissions.has(perk.flag) && !works.length) {
      out.push({ level: 'fail', text: `**${role.name}** does not have **${perk.flagName}**, so its holders can't ${perk.does}. ${editable(guild, role) ? 'I switch it on at the next start.' : 'Drag my role above it (and give me Manage Roles) and I switch it on, or tick it in Server Settings ➔ Roles.'}` });
      continue;
    }
    if (!works.length) out.push({ level: 'warn', text: `**${role.name}** has **${perk.flagName}**, but its holders can't write in any channel I can see.` });
    else out.push({ level: 'ok', text: `**${role.name}** holders can ${perk.does} in ${works.length} channel(s).` });
    if (perk.key === 'pic') {
      const pictures = blocked.filter(ch => effective(guild, ch, role.id).has(P.AttachFiles));
      if (pictures.length) out.push({ level: 'warn', text: `**${role.name}** holders may post pictures but not GIFs in ${names(pictures)}: **Embed Links** is off for them there. I switch it on at the next start when I have Manage Permissions in the channel.` });
    }
  }
  for (const [label, key, fallback] of [['Nitro Booster', 'NITRO_BOOSTER_ROLE_ID', '100000000000066000'], ['Temp Nitro Booster', 'TEMP_NITRO_BOOSTER_ROLE_ID', '100000000000174000']]) {
    const id = env(key, fallback);
    if (!id) continue;
    const role = guild.roles.cache.get(id);
    out.push(role ? { level: 'ok', text: `**${label}** role found: **${role.name}**.` } : { level: 'warn', text: `**${label}** role \`${id}\` (${key}) is not in this server.` });
  }
  if (cmdOnly()) out.push({ level: 'ok', text: 'CMD_ROLE_ONLY is on: members need the **/cmd** role to use the All Users commands.' });
  return out;
}

module.exports = { PERKS, GIF_HOSTS, picRoleId, cmdRoleId, cmdOnly, auto, effective, reach, ensure, health };
