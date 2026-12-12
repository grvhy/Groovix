// Server logs. Everything that happens in the server is written to a small set of private channels inside the
// Server Logs category. Related logs share a channel so the category stays short and easy to read:
//
//   #member-logs    New Member Logs, User Logs (leaves, bans, nicknames, usernames, avatars, timeouts)
//   #role-logs      Role Logs (roles made, changed, deleted, given and taken)
//   #message-logs   Message Logs and Poll Logs (edits, deletes, bulk deletes, polls)
//   #channel-logs   Channel Logs and Thread Logs
//   #voice-logs     Voice Channel Logs, Stage Logs and Soundboard Logs
//   #server-logs    Invite, Webhook, Auto-Mod Update, Application, Event, Emoji & Sticker and Server Settings Logs
//   #command-logs   Admin Command Logs (every slash command, who ran it and with what)
//   #security-log   Anti-Nuke, Anti-Raid, Anti-Bot, spam trap and moderation (utils/incidents.js)
//
// The footer of each entry names the exact log it belongs to, for example "Groovix | Thread Logs".
// Nothing here may ever throw: a log that can't be written is skipped and the bot carries on.
const { ChannelType, PermissionsBitField, EmbedBuilder, AuditLogEvent, Events, AttachmentBuilder } = require('discord.js');
const store = require('./store');
const { footer } = require('./branding');

const P = PermissionsBitField.Flags;
const GREEN = 0x57f287; const RED = 0xed4245; const AMBER = 0xfee75c; const BLUE = 0x5865f2;

const GROUPS = {
  members: { id: '100000000000155000', name: 'member-logs', env: 'LOG_MEMBER_CHANNEL_ID', holds: ['New Member', 'User'], topic: 'Groovix: new members, leaves, kicks, bans, nicknames, usernames, avatars and timeouts.' },
  roles: { id: '100000000000156000', name: 'role-logs', env: 'LOG_ROLE_CHANNEL_ID', holds: ['Role'], topic: 'Groovix: roles created, changed and deleted, and roles given to or taken from members.' },
  messages: { id: '100000000000157000', name: 'message-logs', env: 'LOG_MESSAGE_CHANNEL_ID', holds: ['Message', 'Poll'], topic: 'Groovix: edited and deleted messages, bulk deletes and polls.' },
  channels: { id: '100000000000158000', name: 'channel-logs', env: 'LOG_CHANNEL_CHANNEL_ID', holds: ['Channel', 'Thread'], topic: 'Groovix: channels and threads created, changed and deleted.' },
  voice: { id: '100000000000159000', name: 'voice-logs', env: 'LOG_VOICE_CHANNEL_ID', holds: ['Voice Channel', 'Stage', 'Soundboard'], topic: 'Groovix: voice joins, leaves and moves, server mutes, stages and soundboard.' },
  server: { id: '100000000000160000', name: 'server-logs', env: 'LOG_SERVER_CHANNEL_ID', holds: ['Invite', 'Webhook', 'Auto-Mod Update', 'Application', 'Event', 'Emoji & Sticker', 'Server Settings'], topic: 'Groovix: invites, webhooks, auto-mod rules, applications and bots, events, emojis, stickers and server settings.' },
  commands: { id: '100000000000161000', name: 'command-logs', env: 'LOG_COMMAND_CHANNEL_ID', holds: ['Admin Command'], topic: 'Groovix: every slash command, who ran it, where and with what.' },
};
// Kept in #security-log by utils/incidents.js; listed here so /healthcheck and the docs show the whole picture.
const SECURITY_HOLDS = ['Anti-Nuke', 'Anti-Raid', 'Anti-Bot', 'Anti-Spam', 'Spam Trap', 'Moderation'];

const enabled = () => (process.env.SERVER_LOGS || 'on').trim().toLowerCase() !== 'off';
const categoryId = () => (process.env.SERVER_LOGS_CATEGORY_ID || '100000000000064000').trim();
const cut = (text, max = 1000) => { const s = String(text ?? ''); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const who = user => (user ? `<@${user.id}> (${user.tag || user.username || 'unknown'})\n\`${user.id}\`` : 'Unknown');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function saved() {
  const d = store.read('serverlogs', () => ({})) || {};
  if (!d.channels || typeof d.channels !== 'object') d.channels = {};
  return d;
}

// Log channels are the ones the owner made: the ID in .env, else the server's own channel (built in), else one
// remembered or found by name. A channel is only ever created with LOG_CHANNELS_CREATE=on (off by default), so an
// update can never add a second set of log channels next to the existing ones.
const mayCreate = () => (process.env.LOG_CHANNELS_CREATE || 'off').trim().toLowerCase() === 'on';
const creating = new Map();
// Finds one log channel. Returns null if there is none.
async function channelFor(guild, group, { create = mayCreate() } = {}) {
  const def = GROUPS[group];
  if (!def) return null;
  const usable = id => { const ch = id && guild.channels.cache.get(id); return ch && ch.isTextBased() ? ch : null; };
  const d = saved();
  const known = usable((process.env[def.env] || '').trim()) || usable(def.id) || usable((d.channels[guild.id] || {})[group]);
  if (known) return known;
  const key = `${guild.id}:${group}`;
  if (creating.has(key)) return creating.get(key);
  const job = (async () => {
    const category = guild.channels.cache.get(categoryId());
    const parent = category && category.type === ChannelType.GuildCategory ? category.id : null;
    let ch = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === def.name && (!parent || c.parentId === parent));
    if (!ch && create) {
      ch = await guild.channels.create({
        name: def.name,
        type: ChannelType.GuildText,
        parent,
        topic: def.topic,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
          { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory] },
        ],
        reason: 'Groovix server logs',
      }).catch(() => null);
    }
    if (ch) {
      const now = saved();
      now.channels[guild.id] = { ...(now.channels[guild.id] || {}), [group]: ch.id };
      try { store.write('serverlogs', now); } catch { /* not fatal */ }
    }
    return ch || null;
  })();
  creating.set(key, job);
  try { return await job; } finally { creating.delete(key); }
}

// Start-up: make sure every log channel exists. Returns a note for the console.
async function ensureChannels(guild) {
  if (!enabled()) return 'Server logs are switched off (SERVER_LOGS=off).';
  const made = [];
  for (const group of Object.keys(GROUPS)) { const ch = await channelFor(guild, group); if (ch) made.push(`#${ch.name}`); }
  rememberInvites(guild).catch(() => {});
  const missing = Object.keys(GROUPS).length - made.length;
  return `Server logs: ${made.length} channel(s) ready${missing ? `, ${missing} not found (set the channel IDs in .env; I do not create log channels)` : ''}.`;
}

// For /healthcheck: [group, definition, channel or null]
const status = guild => Object.entries(GROUPS).map(([group, def]) => {
  const pick = [(process.env[def.env] || '').trim(), def.id, (saved().channels[guild.id] || {})[group]].find(id => id && guild.channels.cache.has(id));
  return [group, def, (pick && guild.channels.cache.get(pick)) || null];
});

// Channels an earlier version made in the Server Logs category that are no longer written to (the owner's own
// channels are used instead). Listed by /healthcheck so they can be deleted by hand; the bot never deletes them.
function leftovers(guild) {
  const inUse = new Set(status(guild).map(([, , ch]) => ch && ch.id).filter(Boolean));
  try { const sec = (process.env.SECURITY_LOG_CHANNEL_ID || '').trim() || '100000000000154000'; if (guild.channels.cache.has(sec)) inUse.add(sec); } catch { /* none */ }
  const names = new Set([...Object.values(GROUPS).map(g => g.name), 'security-log']);
  const me = guild.client.user.id;
  return [...guild.channels.cache.values()].filter(c => c.type === ChannelType.GuildText && c.parentId === categoryId() && names.has(c.name) && !inUse.has(c.id)
    && c.permissionOverwrites?.cache?.has(me));
}
const inLogs = channel => !!channel && (channel.parentId === categoryId() || channel.parent?.parentId === categoryId());

// A flood (raid, nuke, mass delete) must not bury the bot in its own log posts: after 25 entries in 10 seconds
// in one channel the rest are counted and reported in a single line.
const flood = new Map();
function allowed(ch) {
  const now = Date.now();
  let f = flood.get(ch.id);
  if (!f || now - f.start > 10000) {
    const skipped = f ? f.skipped : 0;
    f = { start: now, count: 0, skipped: 0 };
    flood.set(ch.id, f);
    if (skipped) ch.send({ content: `-# ${skipped} more log entr${skipped === 1 ? 'y was' : 'ies were'} skipped during a burst of activity.`, allowedMentions: { parse: [] } }).catch(() => {});
  }
  f.count++;
  if (f.count > 25) { f.skipped++; return false; }
  return true;
}


// Every log uses the actor's avatar and name, its own event number and the time.
const actors = new WeakMap();
// The sentence at the top of an entry: who did what ("@Mia deleted a message by @Sam in #general.").
//   did      the rest of the sentence after the person, past tense
//   self     the member's ID when the event is something only they can do themselves (joining, editing their message)
//   unknown  what to write when nobody can be named; without it: "Discord did not say who <did>."
const says = new WeakMap();
//   face     whose avatar and name the footer shows when nobody is confirmed (the author of a deleted message)
const say = (embed, did, { self = null, unknown = null, face = null } = {}) => { if (embed && did) says.set(embed, { did: String(did), self, unknown, face }); return embed; };
function sentence(spec, confirmed) {
  if (!spec || !spec.did) return null;
  const id = confirmed || spec.self;
  if (id) return `<@${id}> ${spec.did}.`;
  return spec.unknown || `Discord did not say who ${spec.did}.`;
}
const strip = t => String(t || '').replace(/<a?:\w+:\d+>|[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\p{Emoji_Modifier}]/gu,'').trim();
const box = t => String(t || '').replace(/(?<![`<@#&:/=\w])(\d{17,20})(?![`>\w])/g,'`$1`');
function actorFrom(embed) {
  for (const name of ['By','Deleted by','Closed by','Edited by','Requested by','Rerolled by','Cancelled by','Hoster','Author','Member','User','Customer']) {
    const f=embed.data.fields?.find(x=>x.name===name), m=/<@!?(\d+)>/.exec(f?.value || ''); if (m) return m[1];
  }
  return null;
}
// What the entry is about: every member mentioned in it.
function mentioned(data) {
  const text = [data.description || '', ...(data.fields || []).map(f => f.value || '')].join('\n');
  return [...text.matchAll(/<@!?(\d{5,20})>/g)].map(m => m[1]);
}
// Finishes one log entry: clean headline, IDs in code boxes, and a footer with the avatar and name of whoever did
// it, followed by this entry's own number ("Timeout Event #004"). Every kind of entry counts separately in each log
// (utils/logbook.js). `opts`: group, kind, command, action, incident (the incident ID), type (to name it outright).
// A plain number is still accepted and used as the event number (older callers).
async function sign(guild,embed,actor=null,opts=null) {
  try {
    const logbook=require('./logbook');
    const o=opts && typeof opts==='object' ? opts : {};
    const data=embed.data;
    const rawTitle=data.title||'';
    if (data.title) embed.setTitle(strip(data.title)||'Event');
    if (data.description) embed.setDescription(box(data.description).slice(0,4096));
    if (data.fields) embed.setFields(data.fields.map(f=>({name:strip(f.name)||'Details',value:box(f.value)||'—',inline:f.inline})));
    const spec=says.get(embed) || (typeof o.say==='string' ? {did:o.say} : o.say && o.say.did ? o.say : null);
    const confirmed=(actor && typeof actor==='object' ? actor.id : actor)||actors.get(embed)||null;
    // With a sentence, the footer never borrows the face of the person the entry is about.
    const id=confirmed||(spec ? (spec.self||spec.face) : actorFrom(embed))||guild.client.user.id;
    const line=sentence(spec,confirmed);
    if (line) embed.setDescription(`${line}${embed.data.description ? `\n\n${embed.data.description}` : ''}`.slice(0,4096));
    let person=guild.members?.cache?.get(id) || (actor && typeof actor==='object' ? actor : null) || guild.client.users?.cache?.get(id);
    if (!person && id!==guild.client.user.id && guild.client.users?.fetch) person=await guild.client.users.fetch(id).catch(()=>null);
    if (!person && id===guild.client.user.id) person=guild.client.user;
    const who=require('./branding').look(person,{name:id===guild.client.user.id ? 'Groovix' : `Unknown (${id})`});
    const group=o.group||'log';
    const type=o.type||logbook.typeFor({group,kind:o.kind,title:strip(rawTitle),action:o.action,command:o.command});
    const n=typeof opts==='number' ? opts : logbook.next(group,type);
    // The footer number is the log channel's own running count ("Message Events #012").
    const cn=typeof opts==='number' ? opts : logbook.nextIn(group);
    embed.setFooter({text:`@${who.name.replace(/^@+/,'')} | ${logbook.channelLabel(group,cn)}`, ...(who.avatar ? {iconURL:who.avatar} : {})});
    if (!data.timestamp) embed.setTimestamp();
    const item=logbook.record({guildId:guild.id,group,type,n,cn,command:o.command||null,by:id,users:[...(o.users||[]),...mentioned(embed.data)],title:strip(rawTitle),incident:o.incident||null,reason:data.fields?.find(f=>f.name==='Reason')?.value||null,actorKnown:confirmed!==null||!!spec?.self,botActor:id===guild.client.user.id});
    if (item) entries.set(embed,item);
    return n;
  } catch { return null; } // logging must never throw
}
// Call after the entry is posted, so /logs search can link to the message.
const entries = new WeakMap();
function sent(embed,message) { try { require('./logbook').sent(entries.get(embed),message); } catch { /* not fatal */ } return message; }

// Posts one entry. `kind` is the name shown in the footer ("Groovix | <kind> Logs").
async function post(guild, group, kind, embed, extra = {}) {
  try {
    if (!enabled() || !guild) return null;
    const ch = await channelFor(guild, group);
    if (!ch || !allowed(ch)) return null;
    await sign(guild,embed,extra.actor||null,{group,kind,command:extra.command||null,type:extra.type||null,users:extra.users||[],say:extra.say||null});
    if (!embed.data.timestamp) embed.setTimestamp();
    return sent(embed,await ch.send({ embeds: [embed], files: extra.files, allowedMentions: { parse: [] } }));
  } catch { return null; }
}

const entry = (color, title, description) => {
  const e = new EmbedBuilder().setColor(color).setTitle(cut(title, 250));
  if (description) e.setDescription(cut(description, 4000));
  return e;
};
const field = (embed, name, value, inline = true) => { if (value !== null && value !== undefined && String(value).length) embed.addFields({ name, value: cut(value, 1000), inline }); return embed; };

// ----- who did it: Discord sends the audit log entry at about the same moment as the change itself -----
const audit = new Map(); // "guild:action:target" -> { by, reason, at }
function rememberAudit(entryData, guild) {
  const now = Date.now();
  audit.set(`${guild.id}:${entryData.action}:${entryData.targetId}`, { by: entryData.executorId, reason: entryData.reason || null, at: now });
  if (audit.size > 500) for (const [k, v] of audit) if (now - v.at > 60000) audit.delete(k);
}
async function doer(guild, actions, targetId) {
  const find = () => {
    for (const a of [].concat(actions)) {
      const hit = audit.get(`${guild.id}:${a}:${targetId}`);
      if (hit && Date.now() - hit.at < 15000) return hit;
    }
    return null;
  };
  let hit = find();
  if (!hit) { await sleep(600); hit = find(); }
  return hit;
}
// `did` finishes the sentence "<who> ...": "deleted the channel #general". When the audit log names nobody the entry
// says so instead of guessing.
// An emoji's picture for a log entry. Discord's default link is a still picture even for an animated emoji, so an
// animated one is linked as its GIF, which plays inside the embed.
const emojiPicture = emoji => `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'png'}?size=128&quality=lossless`;
const emojiCode = emoji => `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
const by = (embed, hit, did = null, options = {}) => { if (did) say(embed, did, options); if (hit && hit.by) { actors.set(embed,hit.by); field(embed, 'By', `<@${hit.by}>`); if (hit.reason) field(embed, 'Reason', hit.reason, false); } return embed; };

// ----- which invite a new member used -----
const invites = new Map(); // guildId -> Map(code -> uses)
async function rememberInvites(guild) {
  const list = await guild.invites.fetch();
  invites.set(guild.id, new Map(list.map(i => [i.code, i.uses || 0])));
}
async function usedInvite(guild) {
  try {
    const before = invites.get(guild.id) || new Map();
    const list = await guild.invites.fetch();
    invites.set(guild.id, new Map(list.map(i => [i.code, i.uses || 0])));
    const hit = list.find(i => (i.uses || 0) > (before.get(i.code) || 0));
    return hit ? `\`${hit.code}\`${hit.inviterId ? ` by <@${hit.inviterId}>` : ''} (${hit.uses} uses)` : null;
  } catch { return null; }
}

const age = ms => {
  const days = Math.floor(ms / 86400000);
  if (days >= 365) return `${Math.floor(days / 365)} year(s)`;
  if (days >= 1) return `${days} day(s)`;
  return `${Math.max(1, Math.floor(ms / 3600000))} hour(s)`;
};
const stamp = (ms, style = 'F') => `<t:${Math.floor(ms / 1000)}:${style}>`;
const CHANNEL_TYPES = { 0: 'Text', 2: 'Voice', 4: 'Category', 5: 'Announcement', 13: 'Stage', 15: 'Forum', 16: 'Media', 10: 'Thread', 11: 'Thread', 12: 'Private thread' };
const typeName = ch => CHANNEL_TYPES[ch.type] || 'Channel';
const diff = (list, label, a, b, show = v => v) => { if (a !== b && !(a == null && b == null)) list.push(`**${label}:** ${cut(show(a) ?? 'none', 300) || 'none'} ➜ ${cut(show(b) ?? 'none', 300) || 'none'}`); };
const permNames = bits => bits.map(n => n.replace(/([a-z])([A-Z])/g, '$1 $2')).join(', ');

// Discord only reports who deleted a message when it was somebody other than the author.
const deletedUnknown = (authorId, channelId) => `A message by <@${authorId}> was deleted in <#${channelId}>. Discord did not say who deleted it, which usually means the author removed it themselves.`;

const statusSeen = new Map(); // userId -> time of their last logged status change

// ----- the handlers -----
const H = {
  async [Events.GuildMemberAdd](member) {
    const user = member.user;
    if (user.bot) {
      const hit = await doer(member.guild, AuditLogEvent.BotAdd, user.id);
      return post(member.guild, 'server', 'Application', by(field(entry(BLUE, '🤖 Bot added to the server').setThumbnail(user.displayAvatarURL({ size: 128 })), 'Bot', who(user)), hit, `added the bot <@${user.id}> to the server`));
    }
    const fresh = Date.now() - user.createdTimestamp;
    const days = Number(process.env.DETECT_NEW_ACCOUNT_DAYS) || 7;
    const e = entry(GREEN, '📥 Member joined').setThumbnail(user.displayAvatarURL({ size: 128 }));
    field(e, 'Member', who(user));
    field(e, 'Account created', `${stamp(user.createdTimestamp, 'R')}${fresh < days * 86400000 ? `\n⚠️ New account (${age(fresh)} old)` : ''}`);
    field(e, 'Members now', String(member.guild.memberCount));
    field(e, 'Invite used', await usedInvite(member.guild), false);
    return post(member.guild, 'members', 'New Member', say(e, 'joined the server', { self: user.id }));
  },
  async [Events.GuildMemberRemove](member) {
    const user = member.user;
    if (!user) return null;
    const kick = await doer(member.guild, AuditLogEvent.MemberKick, user.id);
    const e = entry(kick ? AMBER : RED, kick ? '👢 Member kicked' : '📤 Member left').setThumbnail(user.displayAvatarURL({ size: 128 }));
    field(e, user.bot ? 'Bot' : 'Member', who(user));
    if (member.joinedTimestamp) field(e, 'Was here for', age(Date.now() - member.joinedTimestamp));
    const roles = member.roles ? [...member.roles.cache.values()].filter(r => r.id !== member.guild.id).map(r => `<@&${r.id}>`) : [];
    if (roles.length) field(e, 'Roles', roles.slice(0, 20).join(' '), false);
    return post(member.guild, 'members', 'User', kick ? by(e, kick, `kicked <@${user.id}> from the server`) : say(e, 'left the server', { self: user.id }));
  },
  async [Events.GuildBanAdd](ban) {
    const hit = await doer(ban.guild, AuditLogEvent.MemberBanAdd, ban.user.id);
    return post(ban.guild, 'members', 'User', by(field(entry(RED, '🔨 Member banned').setThumbnail(ban.user.displayAvatarURL({ size: 128 })), 'User', who(ban.user)), hit, `banned <@${ban.user.id}> from the server`));
  },
  async [Events.GuildBanRemove](ban) {
    const hit = await doer(ban.guild, AuditLogEvent.MemberBanRemove, ban.user.id);
    return post(ban.guild, 'members', 'User', by(field(entry(GREEN, '🔓 Member unbanned').setThumbnail(ban.user.displayAvatarURL({ size: 128 })), 'User', who(ban.user)), hit, `unbanned <@${ban.user.id}>`));
  },
  async [Events.GuildMemberUpdate](before, after) {
    const guild = after.guild;
    if (!before.partial && before.nickname !== after.nickname) {
      const hit = await doer(guild, AuditLogEvent.MemberUpdate, after.id);
      const e = entry(AMBER, '✏️ Nickname changed');
      field(e, 'Member', who(after.user)); field(e, 'Before', before.nickname || 'none'); field(e, 'After', after.nickname || 'none');
      await post(guild, 'members', 'User', by(e, hit, hit && hit.by === after.id ? 'changed their own nickname' : `changed the nickname of <@${after.id}>`));
    }
    if (!before.partial) {
      const added = after.roles.cache.filter(r => !before.roles.cache.has(r.id));
      const removed = before.roles.cache.filter(r => !after.roles.cache.has(r.id));
      if (added.size || removed.size) {
        const hit = await doer(guild, AuditLogEvent.MemberRoleUpdate, after.id);
        const e = entry(added.size ? GREEN : RED, added.size && removed.size ? '🎭 Member roles changed' : added.size ? '➕ Role given' : '➖ Role removed');
        field(e, 'Member', who(after.user));
        if (added.size) field(e, 'Given', added.map(r => `<@&${r.id}>`).join(' '));
        if (removed.size) field(e, 'Removed', removed.map(r => `<@&${r.id}>`).join(' '));
        const names = list => list.map(r => `<@&${r.id}>`).join(' ');
        await post(guild, 'roles', 'Role', by(e, hit, added.size && removed.size ? `changed the roles of <@${after.id}>` : added.size ? `gave <@${after.id}> ${names(added)}` : `removed ${names(removed)} from <@${after.id}>`));
      }
      const was = before.communicationDisabledUntilTimestamp || 0; const now = after.communicationDisabledUntilTimestamp || 0;
      if (was !== now && (now > Date.now() || was > Date.now())) {
        const hit = await doer(guild, AuditLogEvent.MemberUpdate, after.id);
        const e = entry(now > Date.now() ? AMBER : GREEN, now > Date.now() ? '🔇 Member timed out' : '🔊 Timeout removed');
        field(e, 'Member', who(after.user));
        if (now > Date.now()) field(e, 'Until', `${stamp(now)} (${stamp(now, 'R')})`);
        await post(guild, 'members', 'User', by(e, hit, now > Date.now() ? `timed out <@${after.id}>` : `removed the timeout from <@${after.id}>`));
      }
    }
    return null;
  },
  async [Events.UserUpdate](before, after) {
    const changes = [];
    if (before.partial) return null;
    diff(changes, 'Username', before.username, after.username);
    diff(changes, 'Display name', before.globalName, after.globalName);
    const avatar = before.avatar !== after.avatar;
    // Discord only sends the banner with some updates, so it is compared only when both sides are known.
    const banner = before.banner !== undefined && after.banner !== undefined && (before.banner || null) !== (after.banner || null);
    if (banner) changes.push(`**Banner:** ${after.banner ? 'a new profile banner was set' : 'the profile banner was removed'}`);
    if (!changes.length && !avatar) return null;
    for (const guild of require('./home').guilds(after.client)) {
      if (!guild.members.cache.has(after.id)) continue;
      const e = entry(AMBER, avatar && !changes.length ? 'Avatar changed' : banner && changes.length === 1 && !avatar ? 'Banner changed' : 'Profile changed', changes.join('\n')).setThumbnail(after.displayAvatarURL({ size: 256 }));
      field(e, 'User', who(after));
      if (avatar) field(e, 'Avatar', 'New avatar shown on the right');
      await post(guild, 'members', 'User', say(e, avatar && !changes.length ? 'changed their avatar' : 'changed their profile', { self: after.id }));
    }
    return null;
  },
  // The custom status line (the bubble over the avatar). Online, idle and games are not logged.
  async [Events.PresenceUpdate](before, after) {
    const guild = after?.guild; const user = after?.user || after?.member?.user;
    if (!guild || !user || user.bot || !before) return null;
    const text = p => { const a = (p.activities || []).find(x => x.type === 4); return a ? [a.emoji && !a.emoji.id ? a.emoji.name : '', a.state || ''].filter(Boolean).join(' ').trim() : ''; };
    const was = text(before); const now = text(after);
    if (was === now) return null;
    const last = statusSeen.get(user.id) || 0;
    if (Date.now() - last < 60000) return null; // one entry a minute per person is plenty
    statusSeen.set(user.id, Date.now());
    if (statusSeen.size > 5000) statusSeen.clear();
    const e = entry(AMBER, 'Status changed').setThumbnail(user.displayAvatarURL({ size: 128 }));
    field(e, 'User', who(user)); field(e, 'Before', cut(was, 300) || 'none'); field(e, 'After', cut(now, 300) || 'none');
    return post(guild, 'members', 'User', say(e, 'changed their status', { self: user.id }), { actor: user });
  },

  async [Events.GuildRoleCreate](role) {
    const hit = await doer(role.guild, AuditLogEvent.RoleCreate, role.id);
    return post(role.guild, 'roles', 'Role', by(field(entry(GREEN, '🆕 Role created'), 'Role', `${require("./mentions").role(role.id,role.guild.id)} (${role.name})\n\`${role.id}\``), hit, `created the role <@&${role.id}>`));
  },
  async [Events.GuildRoleDelete](role) {
    const hit = await doer(role.guild, AuditLogEvent.RoleDelete, role.id);
    return post(role.guild, 'roles', 'Role', by(field(entry(RED, '🗑️ Role deleted'), 'Role', `${role.name}\n\`${role.id}\``), hit, `deleted the role **${cut(role.name, 80)}**`));
  },
  async [Events.GuildRoleUpdate](before, after) {
    const changes = [];
    diff(changes, 'Name', before.name, after.name);
    diff(changes, 'Colour', before.hexColor, after.hexColor);
    diff(changes, 'Shown separately', before.hoist, after.hoist, v => (v ? 'yes' : 'no'));
    diff(changes, 'Can be @mentioned', before.mentionable, after.mentionable, v => (v ? 'yes' : 'no'));
    const gained = before.permissions.missing(after.permissions, false);
    const lost = after.permissions.missing(before.permissions, false);
    if (gained.length) changes.push(`**Permissions added:** ${permNames(gained)}`);
    if (lost.length) changes.push(`**Permissions removed:** ${permNames(lost)}`);
    if (!changes.length) return null; // only its position moved
    const hit = await doer(after.guild, AuditLogEvent.RoleUpdate, after.id);
    const danger = gained.some(n => ['Administrator', 'BanMembers', 'KickMembers', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks'].includes(n));
    return post(after.guild, 'roles', 'Role', by(field(entry(danger ? RED : AMBER, `${danger ? '⚠️' : '✏️'} Role changed`, changes.join('\n')), 'Role', `${require("./mentions").role(after.id,after.guild.id)}`), hit, `changed the role ${require("./mentions").role(after.id,after.guild.id)}`));
  },

  async [Events.ChannelCreate](channel) {
    if (!channel.guild) return null;
    const hit = await doer(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
    const e = entry(GREEN, `🆕 ${typeName(channel)} channel created`);
    field(e, 'Channel', `<#${channel.id}> (${channel.name})\n\`${channel.id}\``);
    if (channel.parent) field(e, 'Category', channel.parent.name);
    return post(channel.guild, 'channels', 'Channel', by(e, hit, `created the channel <#${channel.id}>`));
  },
  async [Events.ChannelDelete](channel) {
    if (!channel.guild) return null;
    const hit = await doer(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
    const e = entry(RED, `🗑️ ${typeName(channel)} channel deleted`);
    field(e, 'Channel', `#${channel.name}\n\`${channel.id}\``);
    if (channel.parent) field(e, 'Category', channel.parent.name);
    return post(channel.guild, 'channels', 'Channel', by(e, hit, `deleted the channel **#${cut(channel.name, 80)}**`));
  },
  async [Events.ChannelUpdate](before, after) {
    if (!after.guild) return null;
    const changes = [];
    diff(changes, 'Name', before.name, after.name);
    diff(changes, 'Topic', before.topic || null, after.topic || null);
    diff(changes, 'Category', before.parent?.name || null, after.parent?.name || null);
    diff(changes, 'Slow mode', before.rateLimitPerUser || 0, after.rateLimitPerUser || 0, v => `${v}s`);
    diff(changes, 'Age-restricted', !!before.nsfw, !!after.nsfw, v => (v ? 'yes' : 'no'));
    if (before.bitrate !== undefined) diff(changes, 'Bitrate', before.bitrate, after.bitrate, v => `${Math.round(v / 1000)} kbps`);
    if (before.userLimit !== undefined) diff(changes, 'User limit', before.userLimit, after.userLimit, v => (v ? String(v) : 'none'));
    const overwrites = c => [...c.permissionOverwrites.cache.values()].map(o => `${o.id}:${o.allow.bitfield}:${o.deny.bitfield}`).sort().join('|');
    let permissions = false;
    try { permissions = overwrites(before) !== overwrites(after); } catch { /* channel type without permissions */ }
    if (permissions) changes.push('**Permissions:** who can see or use this channel was changed');
    if (!changes.length) return null; // only its position moved
    const hit = await doer(after.guild, [AuditLogEvent.ChannelUpdate, AuditLogEvent.ChannelOverwriteUpdate, AuditLogEvent.ChannelOverwriteCreate, AuditLogEvent.ChannelOverwriteDelete], after.id);
    return post(after.guild, 'channels', 'Channel', by(field(entry(AMBER, `✏️ ${typeName(after)} channel changed`, changes.join('\n')), 'Channel', `<#${after.id}>`), hit, `changed the channel <#${after.id}>`));
  },
  async [Events.ThreadCreate](thread, fresh) {
    if (!fresh || !thread.guild) return null;
    const e = entry(GREEN, '🧵 Thread created');
    field(e, 'Thread', `<#${thread.id}> (${thread.name})`); if (thread.parentId) field(e, 'In', `<#${thread.parentId}>`); if (thread.ownerId) field(e, 'By', `<@${thread.ownerId}>`);
    return post(thread.guild, 'channels', 'Thread', say(e, `created the thread <#${thread.id}>`, { self: thread.ownerId || null }));
  },
  async [Events.ThreadDelete](thread) {
    if (!thread.guild) return null;
    const hit = await doer(thread.guild, AuditLogEvent.ThreadDelete, thread.id);
    const e = entry(RED, '🗑️ Thread deleted');
    field(e, 'Thread', `${thread.name}\n\`${thread.id}\``); if (thread.parentId) field(e, 'In', `<#${thread.parentId}>`);
    return post(thread.guild, 'channels', 'Thread', by(e, hit, `deleted the thread **${cut(thread.name, 80)}**`));
  },
  async [Events.ThreadUpdate](before, after) {
    if (!after.guild) return null;
    const changes = [];
    diff(changes, 'Name', before.name, after.name);
    diff(changes, 'Archived', !!before.archived, !!after.archived, v => (v ? 'yes' : 'no'));
    diff(changes, 'Locked', !!before.locked, !!after.locked, v => (v ? 'yes' : 'no'));
    diff(changes, 'Slow mode', before.rateLimitPerUser || 0, after.rateLimitPerUser || 0, v => `${v}s`);
    if (!changes.length) return null;
    const hit = await doer(after.guild, AuditLogEvent.ThreadUpdate, after.id);
    return post(after.guild, 'channels', 'Thread', by(field(entry(AMBER, '✏️ Thread changed', changes.join('\n')), 'Thread', `<#${after.id}>`), hit, `changed the thread <#${after.id}>`));
  },

  async [Events.MessageDelete](message) {
    if (!message.guild || inLogs(message.channel)) return null;
    const Memory = require('./messageMemory');
    if (message.partial || !message.author) {
      // Sent before the bot last started, so Discord doesn't say who wrote it: use the bot's own saved copy.
      const kept = Memory.recall(message.id);
      Memory.forget(message.id);
      if (kept) {
        const e = entry(RED, '🗑️ Message deleted', kept.notice ? `**${cut(kept.notice, 300)}**\n-# This was Discord's own notice, not something a member wrote.` : kept.text ? cut(kept.text, 3500) : '-# No text (picture, file, sticker or embed only)');
        if (kept.notice && kept.about) field(e, 'About message', `https://discord.com/channels/${message.guild.id}/${message.channelId}/${kept.about}`, false);
        field(e, 'Author', `<@${kept.authorId}> (${kept.authorName})\n\`${kept.authorId}\``); field(e, 'Channel', `<#${message.channelId}>`);
        field(e, 'Sent', stamp(kept.sentAt, 'f'));
        if (kept.files.length) field(e, 'Files', cut(kept.files.join(', '), 1000), false);
        if (kept.extra.length) field(e, 'Also', cut(kept.extra.join(', '), 1000), false);
        const hit = await doer(message.guild, AuditLogEvent.MessageDelete, kept.authorId);
        if (hit && hit.by) { field(e, 'Deleted by', `<@${hit.by}>`); actors.set(e,hit.by); }
        return post(message.guild, 'messages', 'Message', say(e, `deleted a message by <@${kept.authorId}> in <#${message.channelId}>`, { unknown: deletedUnknown(kept.authorId, message.channelId), face: kept.authorId }));
      }
      // The vouch note is replaced all day: skip that channel.
      if (message.channelId === (process.env.VOUCH_CHANNEL_ID || '').trim()) return null;
      return post(message.guild, 'messages', 'Message', field(entry(RED, '🗑️ Message deleted', '-# I have no copy of this one: it was a bot or embed message, or it is older than the messages I keep.'), 'Channel', `<#${message.channelId}>`), { say: { did: `deleted a message in <#${message.channelId}>`, unknown: `A message was deleted in <#${message.channelId}>. Discord did not say who deleted it.` } });
    }
    Memory.forget(message.id);
    if (message.author.bot) return null;
    const notice = Memory.systemNote(message);
    const e = entry(RED, '🗑️ Message deleted', notice ? `**${cut(notice, 300)}**\n-# This was Discord's own notice, not something a member wrote.` : message.content ? cut(message.content, 3500) : '-# No text (picture, file, sticker or embed only)');
    if (notice && message.reference?.messageId) field(e, 'About message', `https://discord.com/channels/${message.guild.id}/${message.channelId}/${message.reference.messageId}`, false);
    field(e, 'Author', who(message.author)); field(e, 'Channel', `<#${message.channelId}>`);
    if (message.attachments.size) field(e, 'Files', message.attachments.map(a => a.name).join(', '), false);
    if (message.poll) field(e, 'Poll', message.poll.question?.text || 'A poll', false);
    const hit = await doer(message.guild, AuditLogEvent.MessageDelete, message.author.id);
    if (hit && hit.by) { field(e, 'Deleted by', `<@${hit.by}>`); actors.set(e,hit.by); }
    return post(message.guild, 'messages', 'Message', say(e, `deleted a message by <@${message.author.id}> in <#${message.channelId}>`, { unknown: deletedUnknown(message.author.id, message.channelId), face: message.author.id }));
  },
  async [Events.MessageBulkDelete](messages, channel) {
    if (!channel.guild || inLogs(channel)) return null;
    const Memory = require('./messageMemory');
    // Messages from before the bot last started come from its saved copy.
    const lines = [...messages.values()].map((m) => {
      const kept = m.author ? null : Memory.recall(m.id);
      Memory.forget(m.id);
      if (m.author) return { at: m.createdTimestamp, name: m.author.tag, id: m.author.id, text: m.content };
      return kept ? { at: kept.sentAt, name: kept.authorName, id: kept.authorId, text: kept.text || (kept.files.length ? `(files: ${kept.files.join(', ')})` : '') } : null;
    }).filter(Boolean).sort((a, b) => a.at - b.at)
      .map(m => `[${new Date(m.at).toISOString()}] ${m.name} (${m.id}): ${m.text || '(no text)'}`);
    const e = entry(RED, `🧹 ${messages.size} messages deleted at once`);
    field(e, 'Channel', `<#${channel.id}>`);
    const files = lines.length ? [new AttachmentBuilder(Buffer.from(lines.join('\n'), 'utf8'), { name: `deleted-messages-${channel.id}.txt` })] : undefined;
    if (lines.length) field(e, 'Copy', 'The deleted messages are in the attached text file.');
    const hit = await doer(channel.guild, AuditLogEvent.MessageBulkDelete, channel.id);
    return post(channel.guild, 'messages', 'Message', by(e, hit, `deleted ${messages.size} messages at once in <#${channel.id}>`), { files });
  },
  async [Events.MessageUpdate](before, after) {
    if (!after.guild || inLogs(after.channel) || !after.author || after.author.bot) return null;
    // An edit to a message from before the bot last started: the old text comes from the bot's saved copy.
    const kept = before.partial ? require('./messageMemory').recall(after.id) : null;
    const old = before.partial ? (kept ? kept.text : null) : before.content;
    if (old === null || old === after.content) return null; // link previews and pins also count as "updates"
    const e = entry(AMBER, '✏️ Message edited');
    field(e, 'Author', who(after.author)); field(e, 'Channel', `<#${after.channelId}>\n[Jump to message](${after.url})`);
    field(e, 'Before', old || '(no text)', false); field(e, 'After', after.content || '(no text)', false);
    return post(after.guild, 'messages', 'Message', say(e, `edited their message in <#${after.channelId}>`, { self: after.author.id }));
  },
  async [Events.MessageCreate](message) {
    if (!message.guild || !message.poll || !message.author || message.author.id === message.client.user.id) return null;
    const poll = message.poll;
    const e = entry(BLUE, '📊 Discord poll started', `**${cut(poll.question?.text || 'Poll', 300)}**\n${[...poll.answers.values()].map((a, i) => `${i + 1}. ${a.text || ''}`).join('\n')}`);
    field(e, 'By', who(message.author)); field(e, 'Channel', `<#${message.channelId}>\n[Jump to poll](${message.url})`);
    if (poll.expiresTimestamp) field(e, 'Ends', stamp(poll.expiresTimestamp, 'R'));
    return post(message.guild, 'messages', 'Poll', say(e, `started a poll in <#${message.channelId}>`, { self: message.author.id }));
  },

  async [Events.VoiceStateUpdate](before, after) {
    const guild = after.guild; const member = after.member || before.member;
    if (!member) return null;
    const lines = [];
    let color = BLUE; let title = '🔊 Voice update'; let did = 'changed their voice settings';
    if (before.channelId !== after.channelId) {
      if (!before.channelId) { color = GREEN; title = '🔊 Joined voice'; did = `joined the voice channel <#${after.channelId}>`; lines.push(`Joined <#${after.channelId}>`); }
      else if (!after.channelId) { color = RED; title = '🔇 Left voice'; did = `left the voice channel <#${before.channelId}>`; lines.push(`Left <#${before.channelId}>`); }
      else { color = AMBER; title = '🔀 Moved voice channel'; did = `moved from <#${before.channelId}> to <#${after.channelId}>`; lines.push(`<#${before.channelId}> ➜ <#${after.channelId}>`); }
    }
    if (before.serverMute !== after.serverMute) lines.push(after.serverMute ? 'Muted by staff' : 'Unmuted by staff');
    if (before.serverDeaf !== after.serverDeaf) lines.push(after.serverDeaf ? 'Deafened by staff' : 'Undeafened by staff');
    if (before.streaming !== after.streaming && after.channelId) lines.push(after.streaming ? 'Started sharing their screen' : 'Stopped sharing their screen');
    if (before.selfVideo !== after.selfVideo && after.channelId) lines.push(after.selfVideo ? 'Turned their camera on' : 'Turned their camera off');
    if (!lines.length) return null;
    const e = field(entry(color, title, lines.join('\n')), 'Member', who(member.user));
    // A server mute or deafen is done by staff, and the audit log names them.
    if (before.serverMute !== after.serverMute || before.serverDeaf !== after.serverDeaf) {
      const hit = await doer(guild, AuditLogEvent.MemberUpdate, member.id);
      const what = before.serverMute !== after.serverMute ? (after.serverMute ? 'server-muted' : 'server-unmuted') : (after.serverDeaf ? 'server-deafened' : 'server-undeafened');
      return post(guild, 'voice', 'Voice Channel', by(e, hit, `${what} <@${member.id}> in voice`));
    }
    return post(guild, 'voice', 'Voice Channel', say(e, did, { self: member.id }));
  },
  async [Events.StageInstanceCreate](stage) {
    const hit = await doer(stage.guild, AuditLogEvent.StageInstanceCreate, stage.id);
    return post(stage.guild, 'voice', 'Stage', by(field(field(entry(GREEN, '🎙️ Stage started'), 'Topic', stage.topic), 'Channel', `<#${stage.channelId}>`), hit, `started a stage in <#${stage.channelId}>`));
  },
  async [Events.StageInstanceDelete](stage) {
    const hit = await doer(stage.guild, AuditLogEvent.StageInstanceDelete, stage.id);
    return post(stage.guild, 'voice', 'Stage', by(field(field(entry(RED, '🎙️ Stage ended'), 'Topic', stage.topic), 'Channel', `<#${stage.channelId}>`), hit, `ended the stage in <#${stage.channelId}>`));
  },
  async [Events.StageInstanceUpdate](before, after) {
    if (!before || before.topic === after.topic) return null;
    const hit = await doer(after.guild, AuditLogEvent.StageInstanceUpdate, after.id);
    return post(after.guild, 'voice', 'Stage', by(field(entry(AMBER, '🎙️ Stage topic changed', `${before.topic} ➜ ${after.topic}`), 'Channel', `<#${after.channelId}>`), hit, `changed the stage topic in <#${after.channelId}>`));
  },
  async [Events.GuildSoundboardSoundCreate](sound) {
    return post(sound.guild, 'voice', 'Soundboard', field(field(entry(GREEN, '🔔 Soundboard sound added'), 'Sound', sound.name), 'By', sound.user ? `<@${sound.user.id}>` : null), { say: { did: `added the soundboard sound **${cut(sound.name, 80)}**`, self: sound.user ? sound.user.id : null } });
  },
  async [Events.GuildSoundboardSoundDelete](sound) {
    const hit = await doer(sound.guild, AuditLogEvent.SoundboardSoundDelete, sound.soundId);
    return post(sound.guild, 'voice', 'Soundboard', by(field(entry(RED, '🔕 Soundboard sound removed'), 'Sound', sound.name || sound.soundId), hit, `removed the soundboard sound **${cut(sound.name || sound.soundId, 80)}**`));
  },
  async [Events.GuildSoundboardSoundUpdate](before, after) {
    const hit = await doer(after.guild, AuditLogEvent.SoundboardSoundUpdate, after.soundId);
    return post(after.guild, 'voice', 'Soundboard', by(field(entry(AMBER, '🔔 Soundboard sound changed'), 'Sound', before && before.name !== after.name ? `${before.name} ➜ ${after.name}` : after.name), hit, `changed the soundboard sound **${cut(after.name, 80)}**`));
  },
  async [Events.VoiceChannelEffectSend](effect) {
    if (!effect.soundId || !effect.guild) return null;
    const sound = effect.soundboardSound;
    const e = entry(BLUE, '🔔 Soundboard sound played');
    field(e, 'Member', `<@${effect.userId}>`); field(e, 'Channel', `<#${effect.channelId}>`); field(e, 'Sound', sound?.name || String(effect.soundId));
    return post(effect.guild, 'voice', 'Soundboard', say(e, `played the soundboard sound **${cut(sound?.name || String(effect.soundId), 80)}** in <#${effect.channelId}>`, { self: effect.userId }));
  },

  async [Events.InviteCreate](invite) {
    if (!invite.guild || !invite.guild.channels) return null;
    const map = invites.get(invite.guild.id) || new Map(); map.set(invite.code, invite.uses || 0); invites.set(invite.guild.id, map);
    const e = entry(GREEN, '🔗 Invite created');
    field(e, 'Code', `\`${invite.code}\``); field(e, 'By', invite.inviterId ? `<@${invite.inviterId}>` : 'Unknown'); field(e, 'Channel', invite.channelId ? `<#${invite.channelId}>` : null);
    field(e, 'Expires', invite.maxAge ? stamp(Date.now() + invite.maxAge * 1000, 'R') : 'Never'); field(e, 'Max uses', invite.maxUses ? String(invite.maxUses) : 'No limit');
    return post(invite.guild, 'server', 'Invite', say(e, `created the invite \`${invite.code}\``, { self: invite.inviterId || null }));
  },
  async [Events.InviteDelete](invite) {
    if (!invite.guild || !invite.guild.channels) return null;
    invites.get(invite.guild.id)?.delete(invite.code);
    const hit = await doer(invite.guild, AuditLogEvent.InviteDelete, invite.code);
    return post(invite.guild, 'server', 'Invite', by(field(entry(RED, '🔗 Invite deleted'), 'Code', `\`${invite.code}\``), hit, `deleted the invite \`${invite.code}\``));
  },
  async [Events.AutoModerationRuleCreate](rule) {
    return post(rule.guild, 'server', 'Auto-Mod Update', field(field(entry(GREEN, '🛡️ Auto-mod rule created'), 'Rule', rule.name), 'By', rule.creatorId ? `<@${rule.creatorId}>` : null), { say: { did: `created the auto-mod rule **${cut(rule.name, 80)}**`, self: rule.creatorId || null } });
  },
  async [Events.AutoModerationRuleDelete](rule) {
    const hit = await doer(rule.guild, AuditLogEvent.AutoModerationRuleDelete, rule.id);
    return post(rule.guild, 'server', 'Auto-Mod Update', by(field(entry(RED, '🛡️ Auto-mod rule deleted'), 'Rule', rule.name), hit, `deleted the auto-mod rule **${cut(rule.name, 80)}**`));
  },
  async [Events.AutoModerationRuleUpdate](before, after) {
    const changes = [];
    if (before) { diff(changes, 'Name', before.name, after.name); diff(changes, 'Switched on', before.enabled, after.enabled, v => (v ? 'yes' : 'no')); }
    const hit = await doer(after.guild, AuditLogEvent.AutoModerationRuleUpdate, after.id);
    return post(after.guild, 'server', 'Auto-Mod Update', by(field(entry(AMBER, '🛡️ Auto-mod rule changed', changes.join('\n') || 'Its settings were changed.'), 'Rule', after.name), hit, `changed the auto-mod rule **${cut(after.name, 80)}**`));
  },
  async [Events.AutoModerationActionExecution](action) {
    if (action.action?.type !== 1) return null; // one entry per blocked message, not one per action taken
    const e = entry(AMBER, '🛡️ Auto-mod blocked a message', action.content ? cut(action.content, 1500) : null);
    field(e, 'Member', `<@${action.userId}>`); field(e, 'Channel', action.channelId ? `<#${action.channelId}>` : null); field(e, 'Matched', action.matchedKeyword || action.matchedContent || null);
    return post(action.guild, 'server', 'Auto-Mod Update', e, { say: { did: `blocked a message from <@${action.userId}>`, unknown: `Discord's AutoMod blocked a message from <@${action.userId}>${action.channelId ? ` in <#${action.channelId}>` : ''}.` } });
  },
  async [Events.GuildScheduledEventCreate](event) {
    const e = entry(GREEN, '📅 Event created', event.description ? cut(event.description, 1000) : null);
    field(e, 'Event', event.name); field(e, 'Starts', event.scheduledStartTimestamp ? stamp(event.scheduledStartTimestamp) : null); field(e, 'By', event.creatorId ? `<@${event.creatorId}>` : null);
    return post(event.guild, 'server', 'Event', say(e, `created the event **${cut(event.name, 80)}**`, { self: event.creatorId || null }));
  },
  async [Events.GuildScheduledEventDelete](event) {
    const hit = await doer(event.guild, AuditLogEvent.GuildScheduledEventDelete, event.id);
    return post(event.guild, 'server', 'Event', by(field(entry(RED, '📅 Event cancelled or deleted'), 'Event', event.name), hit, `cancelled or deleted the event **${cut(event.name, 80)}**`));
  },
  async [Events.GuildScheduledEventUpdate](before, after) {
    const changes = [];
    if (before) {
      diff(changes, 'Name', before.name, after.name);
      diff(changes, 'Starts', before.scheduledStartTimestamp, after.scheduledStartTimestamp, v => (v ? stamp(v) : 'not set'));
      diff(changes, 'Status', before.status, after.status, v => ({ 1: 'Scheduled', 2: 'Live', 3: 'Finished', 4: 'Cancelled' }[v] || String(v)));
      diff(changes, 'Description', before.description || null, after.description || null);
    }
    if (!changes.length) return null;
    const hit = await doer(after.guild, AuditLogEvent.GuildScheduledEventUpdate, after.id);
    return post(after.guild, 'server', 'Event', by(field(entry(AMBER, '📅 Event changed', changes.join('\n')), 'Event', after.name), hit, `changed the event **${cut(after.name, 80)}**`));
  },
  async [Events.GuildEmojiCreate](emoji) {
    const hit = await doer(emoji.guild, AuditLogEvent.EmojiCreate, emoji.id);
    // The emoji itself is drawn in the entry (it moves when it is animated), and the picture uses the GIF file.
    const e = field(entry(GREEN, '😀 Emoji added').setThumbnail(emojiPicture(emoji)), 'Emoji', `${emojiCode(emoji)} \`:${emoji.name}:\`\n\`${emoji.id}\``);
    field(e, 'Type', emoji.animated ? 'Animated' : 'Still');
    return post(emoji.guild, 'server', 'Emoji & Sticker', by(e, hit, `added the ${emoji.animated ? 'animated ' : ''}emoji \`:${emoji.name}:\``));
  },
  async [Events.GuildEmojiDelete](emoji) { const hit = await doer(emoji.guild, AuditLogEvent.EmojiDelete, emoji.id); return post(emoji.guild, 'server', 'Emoji & Sticker', by(field(entry(RED, '😶 Emoji removed').setThumbnail(emojiPicture(emoji)), 'Emoji', `\`:${emoji.name}:\`\n\`${emoji.id}\``), hit, `removed the emoji \`:${emoji.name}:\``)); },
  async [Events.GuildEmojiUpdate](before, after) { if (before.name === after.name) return null; const hit = await doer(after.guild, AuditLogEvent.EmojiUpdate, after.id); return post(after.guild, 'server', 'Emoji & Sticker', by(field(entry(AMBER, '😀 Emoji renamed'), 'Emoji', `\`:${before.name}:\` ➜ \`:${after.name}:\``), hit, `renamed the emoji \`:${before.name}:\` to \`:${after.name}:\``)); },
  async [Events.GuildStickerCreate](sticker) { if (!sticker.guild) return null; const hit = await doer(sticker.guild, AuditLogEvent.StickerCreate, sticker.id); return post(sticker.guild, 'server', 'Emoji & Sticker', by(field(entry(GREEN, '🏷️ Sticker added'), 'Sticker', sticker.name), hit, `added the sticker **${cut(sticker.name, 80)}**`)); },
  async [Events.GuildStickerDelete](sticker) { if (!sticker.guild) return null; const hit = await doer(sticker.guild, AuditLogEvent.StickerDelete, sticker.id); return post(sticker.guild, 'server', 'Emoji & Sticker', by(field(entry(RED, '🏷️ Sticker removed'), 'Sticker', sticker.name), hit, `removed the sticker **${cut(sticker.name, 80)}**`)); },
  async [Events.GuildStickerUpdate](before, after) { if (!after.guild || before.name === after.name) return null; const hit = await doer(after.guild, AuditLogEvent.StickerUpdate, after.id); return post(after.guild, 'server', 'Emoji & Sticker', by(field(entry(AMBER, '🏷️ Sticker renamed'), 'Sticker', `${before.name} ➜ ${after.name}`), hit, `renamed the sticker **${cut(before.name, 80)}** to **${cut(after.name, 80)}**`)); },
  async [Events.GuildUpdate](before, after) {
    const changes = [];
    diff(changes, 'Name', before.name, after.name);
    diff(changes, 'Owner', before.ownerId, after.ownerId, v => `<@${v}>`);
    diff(changes, 'Verification level', before.verificationLevel, after.verificationLevel, v => ['None', 'Low', 'Medium', 'High', 'Highest'][v] || String(v));
    diff(changes, 'Custom invite link', before.vanityURLCode || null, after.vanityURLCode || null);
    diff(changes, 'Description', before.description || null, after.description || null);
    if (before.icon !== after.icon) changes.push('**Icon:** the server icon was changed');
    if (before.banner !== after.banner) changes.push('**Banner:** the server banner was changed');
    if (!changes.length) return null;
    const hit = await doer(after, AuditLogEvent.GuildUpdate, after.id);
    return post(after, 'server', 'Server Settings', by(entry(AMBER, '⚙️ Server settings changed', changes.join('\n')), hit, 'changed the server settings'));
  },

  // Webhooks and applications are only announced through the audit log, which also says who did it.
  async [Events.GuildAuditLogEntryCreate](item, guild) {
    rememberAudit(item, guild);
    const me = guild.client.user.id;
    const A = AuditLogEvent;
    const name = item.target?.name || item.changes?.find(c => c.key === 'name')?.new || item.changes?.find(c => c.key === 'name')?.old || item.targetId;
    if ([A.WebhookCreate, A.WebhookUpdate, A.WebhookDelete].includes(item.action)) {
      if (item.executorId === me) return null; // the bot's own update feed and /webhook messages
      const [color, title] = item.action === A.WebhookCreate ? [GREEN, '🪝 Webhook created'] : item.action === A.WebhookDelete ? [RED, '🪝 Webhook deleted'] : [AMBER, '🪝 Webhook changed'];
      const e = entry(color, title);
      field(e, 'Webhook', `${name}`); field(e, 'By', `<@${item.executorId}>`);
      const channelId = item.target?.channelId || item.changes?.find(c => c.key === 'channel_id')?.new;
      if (channelId) field(e, 'Channel', `<#${channelId}>`);
      const verb = item.action === A.WebhookCreate ? 'created' : item.action === A.WebhookDelete ? 'deleted' : 'changed';
      return post(guild, 'server', 'Webhook', e, { actor: item.executorId || null, say: `${verb} the webhook **${cut(String(name), 80)}**${channelId ? ` in <#${channelId}>` : ''}` });
    }
    if ([A.IntegrationCreate, A.IntegrationUpdate, A.IntegrationDelete, A.ApplicationCommandPermissionUpdate].includes(item.action)) {
      const title = item.action === A.IntegrationCreate ? '🧩 Application added' : item.action === A.IntegrationDelete ? '🧩 Application removed'
        : item.action === A.IntegrationUpdate ? '🧩 Application changed' : '🧩 Application command permissions changed';
      const e = entry(item.action === A.IntegrationDelete ? RED : item.action === A.IntegrationCreate ? GREEN : AMBER, title);
      field(e, 'Application', `${name}`); field(e, 'By', item.executorId ? `<@${item.executorId}>` : null);
      const verb = item.action === A.IntegrationCreate ? 'added the application' : item.action === A.IntegrationDelete ? 'removed the application' : item.action === A.IntegrationUpdate ? 'changed the application' : 'changed the command permissions of';
      return post(guild, 'server', 'Application', e, { actor: item.executorId || null, say: `${verb} **${cut(String(name), 80)}**` });
    }
    return null;
  },
};

// Slash commands: who ran what, where and with which settings.
async function logCommand(interaction, failed = false) {
  try {
    if (!interaction.guild) return null;
    const parts = [];
    const walk = (options) => {
      for (const o of options || []) {
        if (o.type === 1 || o.type === 2) { parts.push(o.name); walk(o.options); }
        else {
          const value = o.type === 6 || o.type === 9 ? `<@${o.value}>` : o.type === 7 ? `<#${o.value}>` : o.type === 8 ? require('./mentions').role(o.value,interaction.guildId) : o.type === 11 ? (o.attachment?.name || 'file') : cut(String(o.value), 150);
          parts.push(`${o.name}: ${value}`);
        }
      }
    };
    walk(interaction.options?.data);
    const staff = interaction.memberPermissions?.has(P.ManageMessages);
    const e = entry(failed ? RED : staff ? BLUE : 0x99aab5, `${failed ? '⚠️' : '⌨️'} /${interaction.commandName}${failed ? ' (failed)' : ''}`, parts.length ? cut(`\`/${interaction.commandName}\` ${parts.join(' · ')}`, 2000) : null);
    field(e, 'By', who(interaction.user)); field(e, 'Channel', interaction.channelId ? `<#${interaction.channelId}>` : null); field(e, 'Access', staff ? 'Staff' : 'Member');
    return await post(interaction.guild, 'commands', 'Admin Command', e,{actor:interaction.member||interaction.user,command:interaction.commandName,say:`ran \`/${[interaction.commandName, ...parts.filter(p => !p.includes(':')).slice(0, 2)].join(' ')}\`${interaction.channelId ? ` in <#${interaction.channelId}>` : ''}${failed ? ', and it failed' : ''}`});
  } catch { return null; }
}

// Connects every handler. A handler that fails is skipped silently: logging must never stop the bot.
let attached = false;
function attach(client) {
  if (attached) return 0;
  attached = true;
  let n = 0;
  for (const name of Object.keys(H)) {
    if (!name || name === 'undefined') continue; // an event this discord.js version doesn't have
    client.on(name, (...args) => { if (enabled()) Promise.resolve().then(() => H[name](...args)).catch(() => {}); });
    n++;
  }
  return n;
}

module.exports = { sign, sent, say, sentence, strip, box, GROUPS, SECURITY_HOLDS, enabled, categoryId, inLogs, channelFor, ensureChannels, status, leftovers, mayCreate, post, entry, field, who, logCommand, attach, handlers: H };
