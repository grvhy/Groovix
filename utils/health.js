// Setup health check. Looks at everything the bot depends on and says, in plain words, what is fine, what
// should be looked at and what will stop a feature working: permissions, role order, the verification
// channels, the other channels the bot posts in, and the folder where counts are saved.
// Used by /healthcheck, on every start (problems are posted in the server logs) and by "npm run check".
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EmbedBuilder, PermissionsBitField, ChannelType } = require('discord.js');
const store = require('./store');
const { footer } = require('./branding');

const P = PermissionsBitField.Flags;
const ICON = { ok: '✅', warn: '⚠️', fail: '❌' };
const env = (key, fallback = '') => (process.env[key] || fallback).trim();

// What the bot needs across the server, and what breaks without it.
const SERVER_PERMS = [
  [P.ViewChannel, 'View Channels', 'see the channels it works in'],
  [P.SendMessages, 'Send Messages', 'post anything'],
  [P.EmbedLinks, 'Embed Links', 'post its messages (they are all embeds)'],
  [P.AttachFiles, 'Attach Files', 'send transcripts, the PDF report and the backup'],
  [P.ReadMessageHistory, 'Read Message History', 'keep its panels up to date and count vouches'],
  [P.ManageMessages, 'Manage Messages', 'remove spam and trap messages'],
  [P.ManageRoles, 'Manage Roles', 'give Unverified and Member'],
  [P.ManageChannels, 'Manage Channels', 'create tickets and its log channels'],
  [P.ManageWebhooks, 'Manage Webhooks', 'post /webhook messages and the updates feed'],
  [P.KickMembers, 'Kick Members', 'kick, and remove raiders'],
  [P.BanMembers, 'Ban Members', 'ban, and run the spam trap'],
  [P.ModerateMembers, 'Timeout Members', 'time out spammers'],
  [P.ViewAuditLog, 'View Audit Log', 'see who did what for anti-nuke'],
  [P.UseExternalEmojis, 'Use External Emojis', 'show custom emojis'],
];

const item = (level, text) => ({ level, text });

function checkPermissions(guild) {
  const me = guild.members.me;
  if (me.permissions.has(P.Administrator)) return [item('ok', 'I have **Administrator**, which covers every permission I need.')];
  const out = [];
  const missing = SERVER_PERMS.filter(([flag]) => !me.permissions.has(flag));
  if (!missing.length) out.push(item('ok', `All ${SERVER_PERMS.length} permissions I need are granted.`));
  for (const [, name, why] of missing) out.push(item('fail', `Missing **${name}**: I can't ${why}.`));
  return out;
}

function checkRoles(guild) {
  const me = guild.members.me;
  const top = me.roles.highest;
  const out = [];
  const need = [
    ['Member', env('MEMBER_ROLE_ID', '100000000000045000'), 'MEMBER_ROLE_ID'],
    ['Unverified', env('UNVERIFIED_ROLE_ID', '100000000000062000'), 'UNVERIFIED_ROLE_ID'],
    ['Ticket blacklist', env('TICKET_BLACKLIST_ROLE_ID', '100000000000073000'), 'TICKET_BLACKLIST_ROLE_ID'],
  ];
  for (const [label, id, key] of need) {
    const role = guild.roles.cache.get(id);
    if (!role) { out.push(item(label === 'Ticket blacklist' ? 'warn' : 'fail', `The **${label}** role (${id}) does not exist. Check ${key}.`)); continue; }
    if (role.managed) { out.push(item('fail', `The **${label}** role belongs to another bot or integration, so I can't hand it out.`)); continue; }
    if (top.position > role.position) out.push(item('ok', `My role **${top.name}** is above **${role.name}**.`));
    else out.push(item('fail', `My role **${top.name}** is below **${role.name}**, so I can't give or remove it. Drag my role above it in Server Settings ➔ Roles.`));
  }
  // Roles the bot only reads (it never hands them out), so their position does not matter.
  const G = require('./giveaways');
  if (guild.roles.cache.has(G.giveawaysRoleId())) out.push(item('ok', `The **${guild.roles.cache.get(G.giveawaysRoleId()).name}** role can use \`/giveaway\`.`));
  else out.push(item('warn', `The **Giveaways** role (${G.giveawaysRoleId()}) does not exist, so only the Owner, Co-Owner, Admins and Moderators can use \`/giveaway\`. Check GIVEAWAYS_ROLE_ID.`));
  const seniors = require('./tickets').CFG.senior();
  if (!seniors.some(id => guild.roles.cache.has(id))) out.push(item('warn', 'None of the Owner, Co-Owner, Admin or Moderator roles were found, so only people with Administrator can unclaim a ticket someone else claimed. Check TICKET_SENIOR_ROLE_IDS.'));
  // Staff the bot can't act on. Staff above the bot is normal, so this is only a note.
  const above = guild.roles.cache.filter(r => r.position > top.position && r.id !== guild.id);
  if (above.size) out.push(item('warn', `${above.size} role(s) sit above mine (${[...above.values()].sort((a, b) => b.position - a.position).slice(0, 5).map(r => r.name).join(', ')}${above.size > 5 ? '…' : ''}). I can't timeout, kick or ban anyone holding them, and the spam trap can't ban them.`));
  else out.push(item('ok', 'My role is the highest in the server.'));
  return out;
}

const canSee = (channel, role) => !!channel.permissionsFor(role)?.has(P.ViewChannel);

function checkVerification(guild) {
  const out = [];
  const me = guild.members.me;
  const category = guild.channels.cache.get(env('VERIFY_CATEGORY_ID', '100000000000061000'));
  const channel = guild.channels.cache.get(env('VERIFY_CHANNEL_ID', '100000000000063000'));
  const member = guild.roles.cache.get(env('MEMBER_ROLE_ID', '100000000000045000'));
  const unverified = guild.roles.cache.get(env('UNVERIFIED_ROLE_ID', '100000000000062000'));

  if (!category || category.type !== ChannelType.GuildCategory) out.push(item('fail', 'The verification category was not found. Check VERIFY_CATEGORY_ID.'));
  else out.push(item('ok', `Verification category: **${category.name}**.`));
  if (!channel || !channel.isTextBased?.()) { out.push(item('fail', 'The verify channel was not found. Check VERIFY_CHANNEL_ID.')); return out; }
  if (category && channel.parentId !== category.id) out.push(item('warn', `<#${channel.id}> is not inside the verification category.`));

  const perms = channel.permissionsFor(me);
  const lacks = [[P.ViewChannel, 'View Channel'], [P.SendMessages, 'Send Messages'], [P.EmbedLinks, 'Embed Links'], [P.ReadMessageHistory, 'Read Message History']]
    .filter(([flag]) => !perms || !perms.has(flag)).map(([, name]) => name);
  if (lacks.length) out.push(item('fail', `In <#${channel.id}> I am missing: ${lacks.join(', ')}. The verification message can't be posted.`));
  else out.push(item('ok', `I can post the verification message in <#${channel.id}>.`));

  if (unverified) {
    if (canSee(channel, unverified)) out.push(item('ok', 'Unverified members can see the verify channel.'));
    else out.push(item('fail', 'Unverified members can\'t see the verify channel, so nobody new can verify. Run `/verify lock`.'));
    const leaks = guild.channels.cache.filter(c => c.id !== channel.id && c.parentId !== category?.id
      && [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildVoice, ChannelType.GuildForum].includes(c.type) && canSee(c, unverified));
    if (leaks.size) out.push(item('warn', `Unverified members can still see ${leaks.size} other channel(s) (${[...leaks.values()].slice(0, 4).map(c => `#${c.name}`).join(', ')}${leaks.size > 4 ? '…' : ''}). Run \`/verify lock\` to close them.`));
    else out.push(item('ok', 'Unverified members see nothing but the verification category.'));
  }
  if (member) {
    // A verified member has Member and @everyone; if @everyone can see the channel the Member role's own setting decides.
    if (canSee(channel, member)) out.push(item('warn', 'Verified members can still see the verify channel. Run `/verify lock` to hide it from them.'));
    else out.push(item('ok', 'Verified members no longer see the verify channel.'));
  }
  for (const [level, text] of require('./verifyWatch').report(guild)) out.push(item(level, text));
  return out;
}

// Channels the bot posts in. [label, id, .env key, permissions, needed (fail) or optional (warn)]
function channelList() {
  const send = [P.ViewChannel, P.SendMessages, P.EmbedLinks];
  const T = require('./tickets').CFG;
  return [
    ['Welcome', env('WELCOME_CHANNEL_ID', '100000000000044000'), 'WELCOME_CHANNEL_ID', send, true],
    ['Exit', env('EXIT_CHANNEL_ID', '100000000000052000'), 'EXIT_CHANNEL_ID', send, true],
    ['Spam trap', env('HONEYPOT_CHANNEL_ID', '100000000000106000'), 'HONEYPOT_CHANNEL_ID', [...send, P.AttachFiles, P.ReadMessageHistory, P.ManageMessages], true],
    ['Vouches', T.vouch(), 'VOUCH_CHANNEL_ID', [...send, P.ReadMessageHistory, P.ManageMessages], true],
    ['Ticket category', T.category(), 'TICKET_CATEGORY_ID', [P.ViewChannel, P.ManageChannels], true],
    ['Ticket transcripts', T.transcript(), 'TICKET_TRANSCRIPT_CHANNEL_ID', [...send, P.AttachFiles, P.ReadMessageHistory], true],
    ['Ticket log', T.log(), 'TICKET_LOG_CHANNEL_ID', send, false],
    ['Giveaway log', require('./giveaways').logChannelId(), 'GIVEAWAY_LOG_CHANNEL_ID', send, false],
    ['Server Logs category', env('SERVER_LOGS_CATEGORY_ID', '100000000000064000'), 'SERVER_LOGS_CATEGORY_ID', [P.ViewChannel, P.ManageChannels], true],
    ['Server boosts', require('./boosts').channelId(), 'BOOSTER_CHANNEL_ID', send, false],
    ['Server invite', require('./invite').channelId(), 'INVITE_CHANNEL_ID', [...send, P.ReadMessageHistory], false],
    ['Server rules', require('./rules').channelId(), 'RULES_CHANNEL_ID', [...send, P.ReadMessageHistory], true],
    ['Groovix updates', require('./updates').channelId(), 'UPDATES_CHANNEL_ID', [P.ViewChannel, P.ManageWebhooks], false],
    ...(require('./levels').enabled() ? [
      ...(require('./levels').announceOn() ? [['Level-up messages', require('./levels').channelId(), 'LEVELS_CHANNEL_ID', [P.ViewChannel, P.SendMessages], false]] : []),
      ['Level roadmap', require('./levels').roadmapChannelId(), 'LEVELS_ROADMAP_CHANNEL_ID', [...send, P.AttachFiles, P.ReadMessageHistory], false],
      ['Leaderboard', require('./levels').leaderboardChannelId(), 'LEVELS_LEADERBOARD_CHANNEL_ID', [...send, P.ReadMessageHistory], false],
    ] : []),
    ['Self roles', require('./selfroles').channelId(), 'SELF_ROLES_CHANNEL_ID', [...send, P.ReadMessageHistory], false],
    ['Threat Defence log', require('./threats').channelId(), 'THREAT_DEFENCE_CHANNEL_ID', [...send, P.ReadMessageHistory], false],
    ...(require('./notices').enabled() ? [
      ['Server updates (vouch reminder)', require('./notices').announceChannelId(), 'SERVER_UPDATES_CHANNEL_ID', [...send, P.ReadMessageHistory], false],
      ['Services channel (Xbox notice thread)', require('./notices').servicesChannelId(), 'XBOX_NOTICE_CHANNEL_ID', [P.ViewChannel, P.SendMessagesInThreads, P.EmbedLinks, P.ReadMessageHistory], false],
    ] : []),
  ];
}
const FLAG_NAMES = Object.fromEntries(Object.entries(P).map(([name, flag]) => [String(flag), name.replace(/([a-z])([A-Z])/g, '$1 $2')]));

function checkChannels(guild) {
  const out = [];
  const fine = [];
  for (const [label, id, key, flags, needed] of channelList()) {
    const ch = guild.channels.cache.get(id);
    if (!ch) { out.push(item(needed ? 'fail' : 'warn', `**${label}**: channel ${id || '(not set)'} was not found. Check ${key}.`)); continue; }
    const perms = ch.permissionsFor(guild.members.me);
    const lacks = flags.filter(f => !perms || !perms.has(f)).map(f => FLAG_NAMES[String(f)]);
    if (lacks.length) out.push(item(needed ? 'fail' : 'warn', `**${label}** (<#${ch.id}>): I am missing ${lacks.join(', ')}.`));
    else fine.push(label);
  }
  if (fine.length) out.unshift(item('ok', `Ready: ${fine.join(', ')}.`));
  return out;
}

// The server log channels (utils/serverlogs.js) and the security log.
function checkLogs(guild) {
  const L = require('./serverlogs');
  if (!L.enabled()) return [item('warn', 'Server logs are switched off (SERVER_LOGS=off in .env).')];
  const out = [];
  const fine = [];
  const need = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles];
  for (const [, def, ch] of L.status(guild)) {
    if (!ch) { out.push(item('fail', `**#${def.name}** (${def.holds.join(', ')} logs) was not found. Put its channel ID after \`${def.env}=\` in \`.env\`. I never create log channels by myself.`)); continue; }
    const perms = ch.permissionsFor(guild.members.me);
    const lacks = need.filter(f => !perms || !perms.has(f)).map(f => FLAG_NAMES[String(f)]);
    if (lacks.length) out.push(item('fail', `**#${def.name}** (<#${ch.id}>): I am missing ${lacks.join(', ')}.`));
    else fine.push(`#${def.name}`);
    if (ch.permissionsFor(guild.roles.everyone)?.has(P.ViewChannel)) out.push(item('warn', `<#${ch.id}> can be seen by everyone. Logs should be private to staff.`));
  }
  if (fine.length) out.unshift(item('ok', `Log channels ready: ${fine.join(', ')}.`));
  try { const spare = L.leftovers(guild); if (spare.length) out.push(item('warn', `Left over from an earlier version and no longer used: ${spare.map(c => `<#${c.id}>`).join(', ')}. You can delete ${spare.length === 1 ? 'it' : 'them'}; I will not make ${spare.length === 1 ? 'it' : 'them'} again.`)); } catch { /* shown without this row */ }
  const me = guild.members.me;
  if (!me.permissions.has(P.ViewAuditLog)) out.push(item('warn', 'Without **View Audit Log** the logs can\'t say who made a change.'));
  if (!me.permissions.has(P.ManageGuild)) out.push(item('warn', 'Without **Manage Server** the member log can\'t show which invite a new member used.'));
  return out;
}

// The saved-data folder. Works without Discord, so it can also be tested before the bot logs in.
function checkStorage(guild = null) {
  const out = [];
  const dir = store.DIR;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.health-${process.pid}`);
    const token = crypto.randomBytes(8).toString('hex');
    fs.writeFileSync(probe, token);
    const back = fs.readFileSync(probe, 'utf8');
    fs.rmSync(probe, { force: true });
    if (back !== token) throw new Error('what I read back was not what I wrote');
    out.push(item('ok', `I can save to the storage folder (\`${dir}\`).`));
  } catch (error) {
    out.push(item('fail', `I can't save to the storage folder (\`${dir}\`): ${error.message}. Counts would be lost on restart.`));
    return out;
  }
  const names = store.NAMES.filter(name => store.exists(name));
  const broken = [];
  for (const name of names) { try { JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8')); } catch { broken.push(name); } }
  if (broken.length) out.push(item('warn', `Damaged saved file(s): ${broken.join(', ')}. I will restore them from the last good copy the next time they are read.`));
  else if (names.length) out.push(item('ok', `Saved files are readable: ${names.join(', ')}.`));
  else out.push(item('warn', 'Nothing has been saved yet. That is normal on a first start; if this is not a first start, the storage folder was wiped by the host.'));

  const leaked = store.NAMES.filter(name => fs.existsSync(path.join(__dirname, '..', 'data', `${name}.json`)));
  if (leaked.length) out.push(item('warn', `Old saved files are still in the data folder (${leaked.join(', ')}). They were copied to storage and can be deleted.`));

  const vouches = store.exists('vouches') ? Object.keys(store.read('vouches', () => ({})).counts || {}).length : 0;
  const counters = store.exists('tickets') ? Object.keys(store.read('tickets', () => ({})).counters || {}).length : 0;
  out.push(item('ok', `Remembered right now: vouch counts for ${vouches} hoster(s), ${counters} ticket counter(s).`));

  // The saved copy of members' messages, which is what lets the message log show a deleted message after a restart.
  const Memory = require('./messageMemory');
  if (!Memory.enabled()) out.push(item('warn', 'Message memory is switched off (`MESSAGE_MEMORY=off`): a message deleted after a restart is logged without its text or author.'));
  else {
    out.push(item('ok', `Message memory: ${Memory.size().toLocaleString('en-US')} message(s) remembered for the deleted-message log (kept on the host only, never posted to the backup channel).`));
    if (guild) {
      const blind = [...guild.channels.cache.values()].filter((c) => {
        try {
          if (c.type !== ChannelType.GuildText && c.type !== ChannelType.GuildAnnouncement) return false;
          const can = c.permissionsFor(guild.members.me);
          return !!can && can.has(P.ViewChannel) && !can.has(P.ReadMessageHistory);
        } catch { return false; }
      });
      if (blind.length) out.push(item('warn', `I can't read old messages in ${blind.slice(0, 5).map(c => `<#${c.id}>`).join(', ')}${blind.length > 5 ? ` and ${blind.length - 5} more` : ''}, so messages sent there while I was off are not remembered. I need **Read Message History** there.`));
    }
  }

  const backupOn = env('DISCORD_BACKUP', 'on').toLowerCase() !== 'off';
  if (!backupOn) out.push(item('warn', 'The Discord backup is switched off (DISCORD_BACKUP=off). If the host wipes the storage folder, nothing can put the counts back.'));
  else if (guild) {
    const B = require('./backup');
    const ch = guild.channels.cache.get(env('BACKUP_CHANNEL_ID')) || guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === B.CHANNEL_NAME);
    if (ch) {
      out.push(item('ok', `The second copy of the counts is kept in <#${ch.id}>.`));
      if (!ch.permissionsFor(guild.members.me)?.has(P.ManageWebhooks)) out.push(item('warn', `Without **Manage Webhooks** in <#${ch.id}> backups are posted under my own name instead of the **Groovix Backup** webhook.`));
    }
    else out.push(item('warn', 'The backup channel does not exist yet. I create it about a minute after starting; if it never appears I need Manage Channels.'));
  }
  try {
    const Snap = require('./snapshot');
    const snap = Snap.latest();
    if (!Snap.enabled()) out.push(item('warn', 'The server layout is not being saved (SERVER_SNAPSHOT=off).'));
    else if (snap && Date.now() - snap.at > 3 * 86400000) out.push(item('warn', `The saved server layout is from <t:${Math.floor(snap.at / 1000)}:R>: roles or channels have gone missing since, so it was kept. \`/recovery status\` shows what is missing; \`/recovery save\` saves the server as it is now.`));
    else if (snap) out.push(item('ok', `Server layout saved <t:${Math.floor(snap.at / 1000)}:R>: ${snap.roles.length} roles and ${snap.channels.length} channels.`));
    else out.push(item('warn', 'No server layout has been saved yet. It is saved on the next start.'));
  } catch { /* the other storage checks still count */ }
  return out;
}

// The bio and the status need no permission in the server; this reports whether the last bio update went through.
// Server recovery: the saved layout is covered under Saved data; this is the approval page and the client secret.
function checkRecovery(guild) {
  const R = require('./recovery');
  const web = R.webStatus();
  if (!web.enabled) return [item('warn', 'Members cannot be added back after a rebuild yet: put the bot\'s client secret after `CLIENT_SECRET=` in `.env` on the host, then restart. `/recovery status` lists the steps.')];
  const out = [];
  if (!web.listening) out.push(item('fail', `The approval page is not running on port ${web.port}${web.listenError ? ` (${web.listenError})` : ''}. Members are verified without the approval step.`));
  else if (web.selfTestOk || Date.now() - web.outsideAt < 7 * 86400000) out.push(item('ok', `The approval page answers at ${web.url}.`));
  else out.push(item('warn', `I could not load my own page at ${web.url}, so members are verified without the approval step. Open that link in your phone's browser: if a Groovix page appears the address is fine and this line clears by itself; if nothing loads, check the address (RECOVERY_URL) and the port (${web.port}) on the host.`));
  out.push(item('ok', `${R.approvedCount()} member(s) have approved Groovix and can be added back. The Developer Portal redirect must be \`${web.redirect}\`.`));
  if (guild && !guild.members.me.permissions.has(P.CreateInstantInvite)) out.push(item('warn', 'Without **Create Invite** I cannot add members back to this server.'));
  return out;
}

function checkProfile() {
  const bio = require('./bio');
  const status = require('./status');
  const out = [];
  if (!bio.enabled()) out.push(item('ok', 'The bio is left as you typed it in the Developer Portal; I never change it.'));
  else if (bio.last.ok === false) out.push(item('warn', `I could not update my bio: ${bio.last.error}. I try again every ${bio.minutes()} minutes.`));
  else if (bio.last.ok) out.push(item('ok', `My bio is kept up to date every ${bio.minutes()} minutes (last written <t:${Math.floor(bio.last.at / 1000)}:R>).`));
  else out.push(item('ok', `My bio is written on start and every ${bio.minutes()} minutes.`));
  const typed = (process.env.STATUS_STREAM_URL || '').trim();
  if (typed && !status.streamUrl()) out.push(item('warn', '`STATUS_STREAM_URL` is not a Twitch or YouTube link, so the purple LIVE status stays off.'));
  else out.push(item('ok', status.streamUrl() ? 'The purple LIVE status is on.' : 'The purple LIVE status is off (no `STATUS_STREAM_URL`); every status line stays in the bubble over my avatar.'));
  return out;
}

// Levels: the name-colour roles must exist and sit below the bot's own role, or it can't hand them out.
function checkLevels(guild) {
  const L = require('./levels');
  if (!L.enabled()) return [item('warn', 'Levels are switched off (LEVELS=off in .env).')];
  const out = [];
  const announce=L.announceOn() ? guild.channels.cache.get(L.channelId()) : null;
  if (!L.announceOn()) { /* level-up messages are off: nothing to check */ }
  else if (!announce) out.push(item('fail',`Groovix-Levels channel ${L.channelId()} is missing.`));
  else if (!announce.permissionsFor(guild.members.me)?.has([P.ViewChannel,P.SendMessages])) out.push(item('fail','I need View Channel and Send Messages in Groovix-Levels for level-up messages.'));
  if (L.announceOn() && L.delivery.error) out.push(item('warn',`Level-up message could not be sent: ${L.delivery.error}`));
  const found = L.TIERS.filter(t => L.roleFor(t, guild));
  const missing = L.TIERS.filter(t => !L.roleFor(t, guild));
  const stuck = found.filter(t => !L.canGive(guild, L.roleFor(t, guild)));
  if (!missing.length) out.push(item('ok', `All ${L.TIERS.length} level roles exist (levels ${L.TIERS[0].level} to ${L.TIERS.at(-1).level}).`));
  else out.push(item('warn', `Level role(s) missing for level ${missing.map(t => t.level).join(', ')}. I create them on start; run \`/leveladmin setup\` if they are still missing (I need Manage Roles).`));
  if (stuck.length) out.push(item('fail', `My role is below ${stuck.length} level role(s) (${stuck.slice(0, 4).map(t => L.roleFor(t, guild).name).join(', ')}${stuck.length > 4 ? '…' : ''}), so I can't give them. Drag my role above the level roles in Server Settings ➔ Roles.`));
  else if (found.length) out.push(item('ok', 'My role is above every level role.'));
  const noEmoji = L.TIERS.filter(t => !L.emojiFor(t, guild));
  if (noEmoji.length) out.push(item('warn', `No badge emoji yet for level ${noEmoji.map(t => t.level).join(', ')}. Run \`/leveladmin setup\` and I add them.`));
  else out.push(item('ok', 'Every level has its badge emoji.'));
  const drawn = L.boardStatus();
  if (drawn.error && drawn.errorAt > drawn.okAt) out.push(item('warn', `The leaderboard message could not be redrawn <t:${Math.floor(drawn.errorAt / 1000)}:R> (${drawn.error}), so it may show old totals. \`/leveladmin panels\` posts it again.`));
  const exempt = L.exemptRole(guild);
  if (exempt && !L.canGive(guild, exempt)) out.push(item('warn', `I can't give or remove **${exempt.name}** (it is above my role), so opting out is remembered by me but the role is not changed.`));
  out.push(item('ok', `Levels remembered for ${L.size().toLocaleString('en-US')} member(s); they are part of the backup.`));
  const S = require('./selfroles');
  const lost = S.OPTIONS.filter(o => !S.roleOf(o, guild));
  const risky = S.OPTIONS.map(o => S.roleOf(o, guild)).filter(r => r && S.unsafe(guild, r));
  if (lost.length) out.push(item('warn', `Self roles not found: ${lost.map(o => o.role).join(', ')}. Their buttons are left out until you run \`/selfroles post create-missing:True\` or \`/selfroles set\`.`));
  if (risky.length) out.push(item('warn', `Self role(s) I refuse to hand out: ${risky.map(r => `**${r.name}** (${S.unsafe(guild, r)})`).join(', ')}.`));
  if (!lost.length && !risky.length) out.push(item('ok', 'Every self role exists and is safe to hand out.'));
  const N = require('./notices');
  if (N.enabled()) {
    if (!guild.roles.cache.has(N.pingRoleId())) out.push(item('warn', `The notice role ${N.pingRoleId()} was not found, so \`/notice post ping:True\` cannot ping it. Check NOTICE_PING_ROLE_ID.`));
  }
  return out;
}

// Who sees which slash command in Discord's own list.
function checkCommands(guild) {
  const out = [];
  out.push(item('ok', `Members see and can use only: ${require('./access').MEMBER_COMMANDS.map(n => (n === 'levels' ? '`/levels opt in`, `/levels opt out`' : `\`/${n}\``)).join(', ')}.`));
  try {
    const hidden = require('./access').hiddenFrom(guild);
    // Hosters need nothing set up: the Manage button inside every ticket does what /ticket does.
    const viaButtons = hidden.filter(h => h.command === 'ticket').map(h => `**${h.role.name}**`);
    if (viaButtons.length) out.push(item('ok', `${viaButtons.join(', ')} use the buttons inside a ticket (Claim, Close, **Manage**: add, remove, transfer, rename, transcript), so they need no slash command.`));
    for (const { role } of hidden.filter(h=>h.command==='giveaway')) out.push(item('ok',`**${role.name}**: staff can host for this member with /giveaway start host:@member.`));
  } catch { /* the line above still stands */ }
  return out;
}

// v1.6.3 features: what members can see and do where, and what the bot needs there.
function checkFeatures(guild) {
  const out = [];
  const me = guild.members.me;
  const everyone = guild.roles.everyone;
  const memberRole = guild.roles.cache.get(require('./protect').CFG.memberRole()) || everyone;
  const can = (ch, who, flags) => { try { const p = ch.permissionsFor(who); return !!p && flags.every(f => p.has(f)); } catch { return false; } };
  const need = (label, ch, flags) => { const lacks = flags.filter(f => !can(ch, me, [f])).map(f => FLAG_NAMES[String(f)]); if (lacks.length) out.push(item('fail', `**${label}** (<#${ch.id}>): I am missing ${lacks.join(', ')}.`)); return !lacks.length; };
  const L = require('./levels');
  if (L.enabled()) {
    const levels = L.announceOn() ? guild.channels.cache.get(L.channelId()) : null;
    if (levels) {
      need('Groovix-Levels', levels, [P.ViewChannel, P.SendMessages, P.EmbedLinks]);
      if (!can(levels, memberRole, [P.ViewChannel, P.ReadMessageHistory])) out.push(item('warn', `Members can't see <#${levels.id}>, so nobody sees the level-up messages. Give the Member role View Channel and Read Message History there.`));
      else if (can(levels, memberRole, [P.SendMessages])) out.push(item('warn', `Members can write in <#${levels.id}>. Turn Send Messages off for them there so it stays a clean list of level-ups.`));
      else out.push(item('ok', 'Members can read Groovix-Levels and only I post there.'));
    }
    const history = L.historyStatus(guild);
    if (history.state === 'done') out.push(item(history.skipped ? 'warn' : 'ok', `Message history counted for the Messages leaderboard: ${Number(history.messages).toLocaleString('en-GB')} messages${history.skipped ? `. ${history.skipped} channel(s) I can't read were left out` : ''}.`));
    else out.push(item('ok', history.state === 'not started' ? 'The message history has not been counted yet. It starts by itself on start-up, or with `/leveladmin messages`.' : `Counting the message history in the background: ${Number(history.messages).toLocaleString('en-GB')} so far.`));
  }
  const support = guild.channels.cache.get(require('../events/TicketSupport').channelId());
  if (!support) out.push(item('warn', 'The Ticket Support channel was not found. Check TICKET_SUPPORT_CHANNEL_ID.'));
  else if (need('Ticket Support', support, [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory, P.ManageMessages])) out.push(item('ok', 'Ticket Support replies and the spam guard are ready.'));
  // Anti-nuke trusts people, not roles: a role ID in the trusted list protects nobody.
  const trustedRoles = String(process.env.ANTINUKE_TRUSTED_IDS || '').split(',').map(s => s.trim()).filter(id => id && guild.roles.cache.has(id));
  if (trustedRoles.length) out.push(item('warn', `ANTINUKE_TRUSTED_IDS holds ${trustedRoles.length} role ID(s). Only people can be trusted, so those entries do nothing: members with those roles are still stopped by anti-nuke. Trust a person with \`/antinuke trust\`.`));
  // The staff commands answer four roles only: say so when one of them is missing from the server.
  const lostStaff = require('./access').modRoles().filter(id => !guild.roles.cache.has(id));
  if (lostStaff.length) out.push(item('warn', `Staff role(s) not found: ${lostStaff.map(id => `\`${id}\``).join(', ')}. /lockdown, /unlock, /purge, /slowmode, /warn and /warns answer Owner, Co-Owner, Admin and Moderator only. Check MOD_ROLE_IDS.`));
  const G = require('./memeGuard');
  const memes = G.channelIds().map(id => guild.channels.cache.get(id)).filter(Boolean);
  if (!memes.length) out.push(item('warn', 'The Memes channel was not found. Check MEMES_CHANNEL_ID.'));
  for (const ch of memes) need('Memes', ch, [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ManageMessages, P.ReadMessageHistory]);
  if (memes.length && !me.permissions.has(P.ModerateMembers)) out.push(item('fail', 'I need Timeout Members to time out a member who posts an explicit picture in Memes.'));
  const guard = G.status(); out.push(item(guard.level, guard.text));
  try { const one = require('./instance').health(); out.push(item(one.level, one.text)); } catch { /* shown without this row */ }
  try { const appeals = require('./appeals').health(guild); out.push(item(appeals.level, appeals.text)); } catch { /* shown without the appeals row */ }
  try { const sync = require('./commandCheck').health(guild.id); if (sync) out.push(item(sync.level, sync.text)); } catch { /* shown without the command sync row */ }
  const linkMode = (process.env.LINK_GUARD || 'on').trim().toLowerCase();
  out.push(item(linkMode === 'off' ? 'warn' : 'ok', linkMode === 'off' ? 'The link guard is switched off (LINK_GUARD=off).' : linkMode === 'dodgy' ? 'The link guard removes only dangerous links (LINK_GUARD=dodgy).' : 'The link guard removes links posted by members, with a 15 second warning and no timeout.'));
  if (linkMode !== 'off') {
    const blind = [...guild.channels.cache.values()].filter(ch => ch.isTextBased?.() && !ch.isThread?.() && ch.type !== 4 && can(ch, memberRole, [P.ViewChannel, P.SendMessages]) && !can(ch, me, [P.ViewChannel, P.ManageMessages]));
    if (blind.length) out.push(item('warn', `Members can write in ${blind.length} channel(s) where I can't remove messages (${blind.slice(0, 5).map(ch => `<#${ch.id}>`).join(', ')}${blind.length > 5 ? '…' : ''}), so links stay up there. Give me View Channel and Manage Messages.`));
  }
  const backup = guild.channels.cache.find(ch => ch.name === require('./backup').CHANNEL_NAME);
  if (backup && can(backup, everyone, [P.ViewChannel])) out.push(item('warn', `Everyone can see <#${backup.id}>. Hide the backup channel from members: it holds the saved counts and logs.`));
  const old = guild.channels.cache.get(L.importChannelId());
  if (L.enabled() && L.announceOn() && old && old.id !== L.channelId() && can(old, memberRole, [P.ViewChannel, P.SendMessages])) out.push(item('warn', `Members can still write in the old rankings channel <#${old.id}>. Make it read-only or hide it now that level-ups go to Groovix-Levels.`));
  return out;
}

// Refreshes what the checks read from Discord (the verify channel as it is now). Await it before run().
async function prepare(guild) {
  try { await require('./verifyWatch').scan(guild); } catch { /* the check still runs on what is known */ }
}

// Runs every check. Returns { sections: [{ title, items }], ok, warn, fail }.
function run(guild) {
  const safe = (title, job) => {
    try { return { title, items: job() }; }
    catch (error) { return { title, items: [item('warn', `This check could not run: ${error.message}`)] }; }
  };
  const sections = [
    safe('Permissions', () => checkPermissions(guild)),
    safe('Role order', () => checkRoles(guild)),
    safe('Commands', () => checkCommands(guild)),
    safe('Verification', () => checkVerification(guild)),
    safe('Channels', () => checkChannels(guild)),
    safe('Server logs', () => checkLogs(guild)),
    safe('Hoster roles',()=>require('./hosterIcons').health(guild)),
    safe('Channels and moderation', () => checkFeatures(guild)),
    safe('Server statistics',()=>require('./serverStats').health(guild)),
    safe('Scheduled polls',()=>{const waiting=require('./polls').list(guild.id,{open:true}).filter(p=>p.pending&&p.lastError);return waiting.length?waiting.map(p=>item('warn',`Scheduled poll #${p.id} will retry: ${p.lastError}`)):[item('ok','No failed scheduled poll posts.')];}),
    safe('Perk roles', () => require('./perks').health(guild)),
    safe('Auto role', () => require('./autorole').health(guild)),
    safe('Levels and self roles', () => checkLevels(guild)),
    safe('Saved data', () => checkStorage(guild)),
    safe('Server recovery', () => checkRecovery(guild)),
    safe('Profile', () => checkProfile()),
  ];
  const all = sections.flatMap(s => s.items);
  const count = level => all.filter(i => i.level === level).length;
  return { sections, ok: count('ok'), warn: count('warn'), fail: count('fail') };
}

const verdict = r => (r.fail ? `❌ Not ready: ${r.fail} thing(s) must be fixed${r.warn ? `, ${r.warn} to look at` : ''}.`
  : r.warn ? `⚠️ Ready, with ${r.warn} thing(s) to look at.` : '✅ Everything is ready.');

function toEmbed(client, result, { problemsOnly = false } = {}) {
  const embed = new EmbedBuilder()
    .setColor(result.fail ? 0xed4245 : result.warn ? 0xfee75c : 0x57f287)
    .setTitle('🩺 Groovix health check')
    .setDescription(`**${verdict(result)}**`)
    .setFooter(footer(client, 'Health Check'))
    .setTimestamp();
  for (const section of result.sections) {
    const items = problemsOnly ? section.items.filter(i => i.level !== 'ok') : section.items;
    if (!items.length) continue;
    let text = '';
    for (const i of items) {
      const line = `${ICON[i.level]} ${i.text}\n`;
      if (text.length + line.length > 1000) { text += '…'; break; }
      text += line;
    }
    embed.addFields({ name: section.title, value: text, inline: false });
  }
  return embed;
}

// Plain text for the console and "npm run check".
function toText(result) {
  const lines = [];
  for (const section of result.sections) {
    lines.push(`\n${section.title}`);
    for (const i of section.items) lines.push(`  ${ICON[i.level]} ${i.text.replace(/\*\*|`/g, '').replace(/<#(\d+)>/g, 'channel $1')}`);
  }
  lines.push(`\n${verdict(result)}`);
  return lines.join('\n');
}

// Start-up: problems are posted in the server logs, once per set of problems, so a healthy server stays quiet.
// Groovix's own reports (the start-up health check) go to the Groovix Security Logs channel; without it, the security log.
const reportChannelId = () => (process.env.GROOVIX_LOG_CHANNEL_ID || '100000000000148000').trim();
function reportChannel(guild) { const ch = guild.channels.cache.get(reportChannelId()); return ch && ch.isTextBased() ? ch : null; }
async function reportOnStart(guild) {
  await prepare(guild);
  const result = run(guild);
  const problems = result.sections.flatMap(s => s.items.filter(i => i.level !== 'ok').map(i => `${s.title}:${i.text}`));
  const hash = crypto.createHash('sha1').update(problems.join('|')).digest('hex').slice(0, 12);
  const seen = store.read('settings', () => ({})) || {};
  const key = `HEALTH_SEEN_${guild.id}`;
  if (problems.length && seen[key] !== hash) {
    const ch = reportChannel(guild) || await require('./incidents').securityChannel(guild).catch(() => null);
    if (ch) { const embed=toEmbed(guild.client,result,{problemsOnly:true}); await require('./serverlogs').sign(guild,embed,guild.client.user,{group:'health',kind:'Health Check',type:'Health Check'}); await ch.send({embeds:[embed]}).catch(()=>{}); }
  }
  if (seen[key] !== hash) require('./protect').setSetting(key, problems.length ? hash : '');
  return `Health check: ${verdict(result)}${result.fail || result.warn ? ' Run /healthcheck in Discord for the list.' : ''}`;
}

module.exports = { checkCommands, checkFeatures, prepare, run, toEmbed, toText, verdict, reportOnStart, reportChannel, reportChannelId, checkStorage, checkPermissions, checkRoles, checkVerification, checkChannels, checkLogs, checkLevels, checkProfile, checkRecovery };
