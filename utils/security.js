// /security status: one look at how well the server is protected. Reads the anti-raid, anti-spam and anti-nuke
// settings in use right now, the log channels, and who holds which staff permission, and says in plain words
// what is fine, what to look at and what leaves the server open. Nothing is changed by it.
const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const { footer } = require('./branding');

const P = PermissionsBitField.Flags;
const ICON = { ok: '✅', warn: '⚠️', fail: '❌' };
const env = (key, fallback = '') => (process.env[key] || fallback).trim();
const item = (level, text) => ({ level, text });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Permissions that let someone damage the server, most dangerous first.
const POWER = [
  [P.Administrator, 'Administrator'], [P.ManageGuild, 'Manage Server'], [P.ManageRoles, 'Manage Roles'], [P.ManageChannels, 'Manage Channels'],
  [P.ManageWebhooks, 'Manage Webhooks'], [P.BanMembers, 'Ban Members'], [P.KickMembers, 'Kick Members'], [P.ModerateMembers, 'Timeout Members'],
  [P.ManageMessages, 'Manage Messages'], [P.MentionEveryone, 'Mention @everyone'], [P.ManageGuildExpressions, 'Manage Expressions'], [P.ManageNicknames, 'Manage Nicknames'],
];
const powersOf = role => (role.permissions.has(P.Administrator) ? ['Administrator'] : POWER.filter(([flag]) => role.permissions.has(flag)).map(([, name]) => name));
const holders = role => { try { return role.members ? role.members.filter(m => !m.user?.bot).size : 0; } catch { return 0; } };
const STAFF_NAMES = ['Owner', 'Co-Owner', 'Admin', 'Moderator'];

function antiRaid(guild) {
  const { CFG, raidActive, raidEndsAt } = require('./protect');
  const me = guild.members.me;
  const out = [];
  if (raidActive(guild.id)) out.push(item('warn', `**Raid mode is ON** until <t:${Math.floor(raidEndsAt(guild.id) / 1000)}:t>: new joins are removed and verification is paused. \`/antiraid off\` ends it.`));
  else out.push(item('ok', 'Raid mode is off (the server is calm).'));
  if (CFG.raidJoins() === 0) out.push(item('fail', 'The join limit is **0**, so raid mode never switches on by itself. Set one with `/antiraid set join_limit:8`.'));
  else if (CFG.raidJoins() > 20 || CFG.raidSeconds() < 3) out.push(item('warn', `Raid mode needs **${CFG.raidJoins()} joins in ${CFG.raidSeconds()}s**, which a real raid may never reach. 18 joins in 10 seconds is the usual setting.`));
  else out.push(item('ok', `Raid mode switches on at **${CFG.raidJoins()} joins in ${CFG.raidSeconds()} seconds** and stays on for **${CFG.raidMinutes()} minutes**.`));
  const need = CFG.raidAction() === 'ban' ? [P.BanMembers, 'Ban Members'] : [P.KickMembers, 'Kick Members'];
  if (me.permissions.has(need[0])) out.push(item('ok', `Accounts caught in a raid are **${CFG.raidAction() === 'ban' ? 'banned' : 'kicked'}**.`));
  else out.push(item('fail', `Raiders should be ${CFG.raidAction() === 'ban' ? 'banned' : 'kicked'}, but I don't have **${need[1]}**.`));
  out.push(item('ok', CFG.minAccountHours() > 0 ? `Accounts newer than **${CFG.minAccountHours()} hours** are removed on joining.` : 'No minimum account age is set (`/antiraid set min_account_age_hours`), so new accounts go through verification like everyone else.'));
  if (CFG.suspectHours() > 0) out.push(item('ok', `An account under **${plural(CFG.suspectHours(), 'hour')}** old with no profile picture counts twice towards the join limit.`));
  return out;
}

function antiSpam(guild) {
  const { CFG } = require('./protect');
  const me = guild.members.me;
  const out = [];
  if (CFG.spamMessages() === 0) out.push(item('warn', 'Message flood protection is switched off (ANTISPAM_MESSAGE_LIMIT=0).'));
  else out.push(item('ok', `Message flood: **${CFG.spamMessages()} messages in ${CFG.spamSeconds()}s**; repeats: **${CFG.spamRepeats() || 'off'}**; timeout **${CFG.spamTimeoutMinutes()} minutes**.`));
  if (CFG.spamMentions() === 0 && CFG.spamMentionBurst() === 0) out.push(item('warn', 'Mass-ping protection is switched off.'));
  else out.push(item('ok', `Pings: **${CFG.spamMentions() || 'off'}** in one message, **${CFG.spamMentionBurst() || 'off'}** in 10 seconds, **${CFG.spamEveryone() || 'off'}** @everyone attempts.`));
  if (!me.permissions.has(P.ModerateMembers)) out.push(item('fail', 'I don\'t have **Timeout Members**, so spammers are not timed out.'));
  if (!me.permissions.has(P.ManageMessages)) out.push(item('fail', 'I don\'t have **Manage Messages**, so spam and links are not removed.'));
  const links = env('LINK_GUARD', 'on').toLowerCase();
  out.push(links === 'off' ? item('warn', 'The link guard is switched off (LINK_GUARD=off): members can post any link.')
    : item('ok', links === 'dodgy' ? 'Link guard: only dangerous links are removed (LINK_GUARD=dodgy).' : 'Link guard: links from members are removed, dangerous ones are flagged.'));
  const Threats = require('./threats');
  out.push(Threats.scamOn() ? item('ok', `Scam guard: scams are removed and the sender is timed out for ${Threats.length(Threats.scamMinutes())}, then ${Threats.length(Threats.scamRepeatMinutes())} from strike ${Threats.scamRepeatAt()}${Threats.scamBanAfter() > 0 ? `, banned on the ${Threats.scamBanAfter() === 3 ? 'third' : `${Threats.scamBanAfter()}th`}` : ''}.`)
    : item('warn', 'The scam guard is switched off (SCAM_GUARD=off): crypto and fake giveaway scams are not removed.'));
  out.push(Threats.crossOn() ? item('ok', `Cross-channel spam: the same message in ${Threats.crossChannels()} channels (one fewer with a link, ping or picture) is removed and timed out for ${Threats.length(Threats.crossMinutes())}.`)
    : item('warn', 'The cross-channel spam check is switched off (CROSS_POST_GUARD=off).'));
  const defence = guild.channels.cache.get(Threats.channelId());
  out.push(defence ? item('ok', `Harmful attempts are logged in <#${defence.id}>.`) : item('warn', `The Threat Defence channel (${Threats.channelId()}) does not exist, so harmful attempts are logged in the security log instead. Check THREAT_DEFENCE_CHANNEL_ID.`));
  const trap = guild.channels.cache.get(require('./honeypot').channelId());
  if (!trap) out.push(item('warn', 'The spam trap channel does not exist, so the trap catches nobody.'));
  else if (!me.permissions.has(P.BanMembers)) out.push(item('fail', `The spam trap <#${trap.id}> can't ban: I don't have **Ban Members**.`));
  else out.push(item('ok', `Spam trap <#${trap.id}> is armed (${plural(require('./honeypot').trappedCount(guild.id), 'account')} banned so far).`));
  return out;
}

function antiNuke(guild) {
  const { CFG } = require('./protect');
  const me = guild.members.me;
  const out = [];
  if (CFG.nukeActions() === 0) out.push(item('fail', 'The action limit is **0**, so anti-nuke is off. Set one with `/antinuke set action_limit:3`.'));
  else if (CFG.nukeActions() > 8) out.push(item('warn', `Anti-nuke waits for **${CFG.nukeActions()} destructive actions**: that many channels or roles are gone before it acts. 3 is a safe setting.`));
  else out.push(item('ok', `Anti-nuke acts at **${CFG.nukeActions()} destructive actions in ${CFG.nukeSeconds()} seconds** (deleted channels and roles, bans, kicks, webhooks).`));
  out.push(CFG.nukeEdits() === 0 ? item('warn', 'Mass renames and permission changes are not counted (ANTINUKE_EDIT_LIMIT=0).') : item('ok', `Renames and permission changes count too, up to **${CFG.nukeEdits()}**.`));
  out.push(CFG.nukeIdentity() === 0 ? item('warn', 'Changes to the server name, icon and banner are not put back (ANTINUKE_IDENTITY_LIMIT=0).') : item('ok', `The server name, icon and banner are put back after **${CFG.nukeIdentity()} changes**.`));
  out.push(item('ok', `The person responsible is **${CFG.nukeAction() === 'ban' ? 'banned' : 'quarantined (roles removed and timed out, can be undone)'}**; an untrusted person who adds a bot is **${CFG.botAddAction() === 'log' ? 'logged only' : 'quarantined'}** and the bot removed.`));
  if (!me.permissions.has(P.ViewAuditLog)) out.push(item('fail', 'I don\'t have **View Audit Log**, so I can\'t see who is doing the damage: anti-nuke can\'t act.'));
  const missing = [[P.ManageRoles, 'Manage Roles'], [P.BanMembers, 'Ban Members'], [P.KickMembers, 'Kick Members'], [P.ModerateMembers, 'Timeout Members'], [P.ManageChannels, 'Manage Channels']].filter(([flag]) => !me.permissions.has(flag)).map(([, name]) => name);
  if (missing.length) out.push(item('fail', `I am missing **${missing.join(', ')}**, which anti-nuke needs to stop someone and repair the damage.`));
  const above = guild.roles.cache.filter(r => r.id !== guild.id && r.position > me.roles.highest.position && !r.managed);
  const risky = [...above.values()].filter(r => powersOf(r).length);
  if (risky.length) out.push(item('warn', `${plural(risky.length, 'staff role')} sit above my role (${risky.sort((a, b) => b.position - a.position).slice(0, 5).map(r => `**${r.name}**`).join(', ')}${risky.length > 5 ? '…' : ''}). I can't quarantine, kick or ban anyone holding them: if one of those accounts is hacked I can only alert you. Drag my role to the top to close that gap.`));
  else out.push(item('ok', 'No staff role sits above mine, so I can stop anyone who is not the owner.'));
  const trusted = [...new Set(CFG.trusted().filter(Boolean))].filter(id => id !== guild.ownerId && id !== guild.client.user.id);
  if (trusted.length > 5) out.push(item('warn', `**${trusted.length} people** are trusted (never touched by anti-nuke). Keep that list short: \`/antinuke status\` shows it, \`/antinuke untrust\` removes someone.`));
  else out.push(item('ok', trusted.length ? `Trusted (never touched): the owner and ${trusted.map(id => `<@${id}>`).join(', ')}.` : 'Only the server owner is trusted.'));
  return out;
}

function logChannels(guild) {
  const out = [];
  try { out.push(...require('./health').checkLogs(guild)); } catch (error) { out.push(item('warn', `The log channels could not be checked: ${error.message}`)); }
  const L = require('./serverlogs');
  const everyone = guild.roles.everyone;
  try {
    const security = L.status(guild).find(([, def]) => /security/i.test(def.name));
    if (security && security[2]) out.push(item('ok', `Protection alerts and moderation go to <#${security[2].id}>.`));
    else out.push(item('fail', 'There is no **#security-log** channel, so protection alerts have nowhere to go.'));
  } catch { /* the lines above cover it */ }
  // Looked up only: the backup channel is made by the backup itself, never by this check.
  let backup = null;
  try {
    const B = require('./backup');
    const id = env('BACKUP_CHANNEL_ID', '100000000000148000');
    backup = guild.channels.cache.get(id) || guild.channels.cache.find(c => c.name === B.CHANNEL_NAME) || null;
  } catch { /* reported below */ }
  if (!backup) out.push(item('warn', 'The backup channel was not found, so saved counts and settings are not copied anywhere.'));
  else if (everyone && backup.permissionsFor(everyone)?.has(P.ViewChannel)) out.push(item('fail', `The backup channel <#${backup.id}> can be seen by everyone. It must be private.`));
  else out.push(item('ok', `Backups are kept in <#${backup.id}>, private.`));
  return out;
}

function staff(guild) {
  const A = require('./access');
  const out = [];
  const me = guild.members.me;
  const staffIds = A.modRoles();
  staffIds.forEach((id, i) => {
    const role = guild.roles.cache.get(id);
    const label = STAFF_NAMES[i] || 'Staff';
    if (!role) { out.push(item('warn', `The **${label}** role (${id}) does not exist. Check MOD_ROLE_IDS.`)); return; }
    const powers = powersOf(role);
    out.push(item(powers.length ? 'ok' : 'warn', `**${role.name}** · ${plural(holders(role), 'member')} · ${powers.length ? powers.join(', ') : 'no staff permission at all, so its holders can\'t moderate in Discord'}${role.position > me.roles.highest.position ? ' · above my role' : ''}`));
  });
  const known = new Set([...staffIds, guild.id]);
  // Everyone, Member and Unverified must hold nothing dangerous.
  const open = [['@everyone', guild.id], ['Member', env('MEMBER_ROLE_ID', '100000000000043000')], ['Unverified', env('UNVERIFIED_ROLE_ID', '100000000000060000')]];
  const clean = [];
  for (const [label, id] of open) {
    const role = guild.roles.cache.get(id);
    if (!role) continue;
    known.add(id);
    const powers = powersOf(role);
    if (powers.length) out.push(item('fail', `**${label}** has **${powers.join(', ')}**. Every ${label === '@everyone' ? 'person in the server' : `${label} holder`} can use that: take it off in Server Settings ➔ Roles.`));
    else clean.push(label);
  }
  if (clean.length) out.push(item('ok', `${clean.join(', ')}: no staff permissions.`));
  // Other roles (not staff, not a bot's own role) that carry staff permissions.
  const extra = [...guild.roles.cache.values()].filter(r => !known.has(r.id) && !r.managed && powersOf(r).length).sort((a, b) => b.position - a.position);
  const admins = extra.filter(r => r.permissions.has(P.Administrator));
  if (admins.length) out.push(item('warn', `Outside the four staff roles, **Administrator** is also held by ${admins.slice(0, 6).map(r => `**${r.name}** (${holders(r)})`).join(', ')}${admins.length > 6 ? '…' : ''}. Anyone with Administrator can undo every protection.`));
  const others = extra.filter(r => !r.permissions.has(P.Administrator));
  if (others.length) out.push(item('ok', `Other roles with staff permissions: ${others.slice(0, 6).map(r => `**${r.name}** (${powersOf(r).slice(0, 3).join(', ')}${powersOf(r).length > 3 ? '…' : ''})`).join('; ')}${others.length > 6 ? `; and ${others.length - 6} more` : ''}.`));
  // Other bots with full control.
  const bots = [...guild.roles.cache.values()].filter(r => r.managed && r.tags?.botId && r.tags.botId !== guild.client.user.id && r.permissions.has(P.Administrator));
  if (bots.length) out.push(item('warn', `${plural(bots.length, 'other bot')} hold **Administrator** (${bots.slice(0, 6).map(r => `**${r.name}**`).join(', ')}${bots.length > 6 ? '…' : ''}). A hacked bot with Administrator can wipe the server: give bots only what they need.`));
  else out.push(item('ok', 'No other bot holds Administrator.'));
  out.push(Number(guild.mfaLevel) === 1 ? item('ok', 'Staff need two-step sign-in (2FA) to moderate.') : item('warn', 'Staff can moderate without two-step sign-in. Switch on **Require 2FA for moderator actions** in Server Settings ➔ Safety Setup.'));
  out.push(Number(guild.verificationLevel) >= 1 ? item('ok', 'Discord\'s own verification level is on.') : item('warn', 'Discord\'s verification level is **None**: accounts with no verified email can join. Raise it in Server Settings ➔ Safety Setup.'));
  return out;
}

// Runs every check. Returns { sections: [{ title, items }], ok, warn, fail }.
function report(guild) {
  const safe = (title, job) => {
    try { return { title, items: job() }; }
    catch (error) { return { title, items: [item('warn', `This check could not run: ${error.message}`)] }; }
  };
  const sections = [
    safe('Anti-raid', () => antiRaid(guild)),
    safe('Anti-spam, links and spam trap', () => antiSpam(guild)),
    safe('Anti-nuke', () => antiNuke(guild)),
    safe('Log channels', () => logChannels(guild)),
    safe('Staff permissions', () => staff(guild)),
  ];
  const all = sections.flatMap(s => s.items);
  const count = level => all.filter(i => i.level === level).length;
  return { sections, ok: count('ok'), warn: count('warn'), fail: count('fail') };
}

const verdict = r => (r.fail ? `❌ Open to attack: ${plural(r.fail, 'thing')} must be fixed${r.warn ? `, ${r.warn} to look at` : ''}.`
  : r.warn ? `⚠️ Protected, with ${plural(r.warn, 'thing')} to look at.` : '✅ Fully protected.');

// One embed per section (a section can be longer than one field holds), footer under the last.
function toEmbeds(client, result, { problemsOnly = false } = {}) {
  const color = result.fail ? 0xed4245 : result.warn ? 0xfee75c : 0x57f287;
  const embeds = [new EmbedBuilder().setColor(color).setTitle('Security status').setDescription(`**${verdict(result)}**\n-# ${result.ok} fine · ${result.warn} to look at · ${result.fail} to fix`)];
  for (const section of result.sections) {
    const items = problemsOnly ? section.items.filter(i => i.level !== 'ok') : section.items;
    if (!items.length) continue;
    let text = '';
    for (const i of items) {
      const line = `${ICON[i.level]} ${i.text}\n`;
      if (text.length + line.length > 3900) { text += '…'; break; }
      text += line;
    }
    embeds.push(new EmbedBuilder().setColor(color).setTitle(section.title).setDescription(text.trim()));
  }
  if (problemsOnly && embeds.length === 1) embeds[0].setDescription(`**${verdict(result)}**\nNothing needs attention.`);
  // A message holds 6000 characters across its embeds: the longest sections are shortened until it fits.
  const size = () => embeds.reduce((sum, e) => sum + (e.data.title || '').length + (e.data.description || '').length, 0);
  while (size() > 5600) {
    const longest = embeds.slice(1).sort((a, b) => b.data.description.length - a.data.description.length)[0];
    const lines = longest.data.description.replace(/\n…$/, '').split('\n');
    if (lines.length <= 1) break;
    longest.setDescription(`${lines.slice(0, -1).join('\n')}\n…`);
  }
  embeds.at(-1).setFooter(footer(client, 'Security')).setTimestamp();
  return embeds;
}

module.exports = { report, toEmbeds, verdict, antiRaid, antiSpam, antiNuke, logChannels, staff, POWER };
