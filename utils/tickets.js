// Ticket engine: settings, saved state, permissions, status card, HTML transcripts and audit logs.
const store = require('./store');
const { avatar } = require('./branding');
const {
  PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, ChannelType,
} = require('discord.js');

const P = PermissionsBitField.Flags;
const ids = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

const CFG = {
  category: () => process.env.TICKET_CATEGORY_ID || '100000000000043000',
  panel: () => process.env.TICKET_PANEL_CHANNEL_ID || '100000000000048000',
  transcript: () => process.env.TICKET_TRANSCRIPT_CHANNEL_ID || '100000000000079000',
  // Ticket logs moved to Ticket-Logs in v1.5.6. An .env written for an older version still names the old
  // channel, so that one value is read as the new channel; any other channel set by hand is respected.
  log: () => { const set = (process.env.TICKET_LOG_CHANNEL_ID || '').trim(); return !set || set === '100000000000065000' ? '100000000000162000' : set; },
  blacklist: () => process.env.TICKET_BLACKLIST_ROLE_ID || '100000000000073000',
  vouch: () => process.env.VOUCH_CHANNEL_ID || '100000000000049000',
  staff: () => ids(process.env.STAFF_ROLE_IDS || '100000000000066000,100000000000084000,100000000000057000,100000000000098000,100000000000058000'),
  // Owner, Co-Owner, Admin, Moderator and Ticket Support: the only roles that may unclaim a ticket somebody else
  // claimed. Ticket Support is added here as well, so an .env written before v1.6.3 does not leave it out.
  senior: () => [...new Set([...ids(process.env.TICKET_SENIOR_ROLE_IDS || '100000000000066000,100000000000084000,100000000000057000,100000000000098000,100000000000058000'), ...ids(process.env.TICKET_SUPPORT_ROLE_ID || '100000000000058000')])],
  oldGen: () => ids(process.env.OLD_GEN_HOSTER_ROLE_ID || '100000000000046000'),
  nextGen: () => ids(process.env.NEXT_GEN_HOSTER_ROLE_ID || '100000000000056000'),
};

const TYPES = {
  oldgen: {
    label: 'Old Gen Services', slug: 'oldgen', oldSlugs: ['oldgenservices'], emoji: '<a:OGServices_Logo:100000000000075000>', style: ButtonStyle.Secondary, hosters: CFG.oldGen,
    info: "When requesting a service, provide the following:\n• What game you're requesting for\n• What you want done\n• Your gamertag (cap and space sensitive)",
  },
  nextgen: {
    label: 'Next Gen Services', slug: 'nextgen', oldSlugs: ['nextgenservices'], emoji: '<:PS:100000000000076000>', style: ButtonStyle.Secondary, hosters: CFG.nextGen,
    info: 'When requesting a service from Next Gen Services:\n• Please be specific in what you want\n• If you have any questions feel free to ask!',
  },
  general: {
    label: 'General Support', slug: 'support', oldSlugs: ['generalsupport'], emoji: '<:Support:100000000000104000>', style: ButtonStyle.Secondary, hosters: () => [],
    info: 'General Support is here to assist you with a wide range of enquiries.',
  },
};

const STATUS = { pending: 'Pending', progress: 'In Progress', completed: 'Completed' };
const REASONS = { completed: 'Order Completed', noresponse: 'No Response', cancelled: 'Cancelled' };

// Ticket channels are named <service>-<user>-<number>, for example oldgen-alpha-598. Tickets made before
// v1.5.6 used the long names (oldgenservices-…); those are still recognised everywhere a name is read.
const typeOfSlug = slug => Object.keys(TYPES).find(k => TYPES[k].slug === slug || TYPES[k].oldSlugs.includes(slug));
const channelName = (typeKey, username, number) => `${TYPES[typeKey].slug}-${cleanName(username)}-${number}`;
// Swaps a long old name for the short one. Names staff chose with /ticket rename are left alone.
function shortName(name) {
  const m = /^([a-z]+)-(.+)-(\d+)$/.exec(String(name || ''));
  if (!m) return null;
  const typeKey = Object.keys(TYPES).find(k => TYPES[k].oldSlugs.includes(m[1]));
  return typeKey ? `${TYPES[typeKey].slug}-${m[2]}-${m[3]}` : null;
}
// Runs on every start: open tickets still carrying a long name are renamed once. Returns how many were renamed.
async function renameOldTickets(guild) {
  const d = load(); let renamed = 0; let changed = false;
  for (const [channelId, t] of Object.entries(d.tickets)) {
    const ch = guild.channels.cache.get(channelId);
    // The number moved on from Ticket Tool's count (carryOver): the channel follows, once.
    if (t.oldName) {
      if (ch && !t.closed && ch.name === t.oldName) { const ok = await ch.setName(t.name, 'Ticket numbers carry on from Ticket Tool').then(() => true).catch(() => false); if (!ok) continue; renamed++; }
      delete t.oldName; changed = true;
    }
    const next = shortName(t.name);
    if (!next) continue;
    if (!ch) continue;
    if (!t.closed) {
      if (ch.name === t.name) { const ok = await ch.setName(next, 'Shorter ticket names').then(() => true).catch(() => false); if (!ok) continue; renamed++; }
    }
    t.name = next; changed = true;
  }
  if (changed) save(d);
  return renamed;
}

// ---- saved state ----
// Saved in storage/tickets.json (see utils/store.js): ticket numbers, open tickets and history survive restarts and updates.
function load() {
  const d = store.read('tickets', () => ({}));
  return { counters: d.counters || {}, tickets: d.tickets || {}, history: d.history || [], blacklist: d.blacklist || {}, panels: d.panels || [], carried: d.carried || null };
}
function save(d) { store.write('tickets', d); }
function getTicket(channelId) { return load().tickets[channelId] || null; }
function updateTicket(channelId, patch) {
  const d = load(); if (!d.tickets[channelId]) return null;
  Object.assign(d.tickets[channelId], patch); save(d); return d.tickets[channelId];
}
// Deleted tickets are kept as a short summary so /ticket stats still counts them.
function removeTicket(channelId, byId = null) {
  const d = load(); const t = d.tickets[channelId];
  if (t) {
    require('./ticketStats').record('deleted', { type: t.type, number: t.number, channelId, by: byId, ownerId: t.ownerId });
    d.history.push({ channelId, type: t.type, number: t.number, ownerId: t.ownerId, claimedBy: t.claimedBy || null,
      createdAt: t.createdAt, closedAt: t.closedAt || Date.now(), closeReason: t.closeReason || null });
    if (d.history.length > 20000) d.history = d.history.slice(-20000);
  }
  delete d.tickets[channelId]; save(d);
}
// Every ticket ever (open, closed and deleted) for stats.
function allTickets() { const d = load(); return [...Object.entries(d.tickets).map(([channelId, t]) => ({ channelId, ...t })), ...d.history]; }
function setBlacklist(userId, entry) { const d = load(); if (entry) d.blacklist[userId] = entry; else delete d.blacklist[userId]; save(d); }
function getBlacklist(userId) { return load().blacklist[userId] || null; }
// Lists bot permissions missing in a channel (or server-wide when channel is null).
function botMissing(guild, channel, flags) {
  const me = guild.members.me; if (!me) return flags;
  const perms = channel ? channel.permissionsFor(me) : me.permissions;
  return flags.filter(f => !perms || !perms.has(f));
}
const PERM_NAMES = { [String(P.ManageRoles)]: 'Manage Roles', [String(P.ManageChannels)]: 'Manage Channels', [String(P.EmbedLinks)]: 'Embed Links', [String(P.AttachFiles)]: 'Attach Files', [String(P.SendMessages)]: 'Send Messages', [String(P.ViewChannel)]: 'View Channel' };
const permNames = flags => flags.map(f => PERM_NAMES[String(f)] || String(f)).join(', ');
// Separate counter per server AND per service type (e.g. guildId:oldgen).
// The next number is always one above the highest ever used, whatever the saved counter says.
function highestSaved(d, guildId, typeKey) {
  let top = Number(d.counters[`${guildId}:${typeKey}`]) || 0;
  for (const t of [...Object.values(d.tickets), ...d.history]) {
    if (t.type === typeKey && (!t.guildId || t.guildId === guildId)) top = Math.max(top, parseInt(t.number, 10) || 0);
  }
  return top;
}
function nextNumber(guildId, typeKey) {
  const d = load(); const key = `${guildId}:${typeKey}`;
  d.counters[key] = highestSaved(d, guildId, typeKey) + 1; save(d);
  return String(d.counters[key]);
}
// Ticket numbers carry on from Ticket Tool (v1.6.6). Its last numbers (591 Old Gen, 79 Next Gen, 34 General Support)
// are added once to each counter and to every saved ticket, so ticket 7 becomes 598 and the next one is 599.
// Done once per saved file and remembered there; TICKET_TOOL_* in .env changes the numbers, 0 skips a service.
const TOOL = { oldgen: ['TICKET_TOOL_OLDGEN', 591], nextgen: ['TICKET_TOOL_NEXTGEN', 79], general: ['TICKET_TOOL_SUPPORT', 34] };
function toolCount(typeKey) {
  const [name, fallback] = TOOL[typeKey] || [];
  if (!name) return 0;
  const raw = (process.env[name] || '').trim(); const n = Math.floor(Number(raw));
  return raw !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
}
function carryOver(guildId) {
  const d = load();
  if (d.carried) return null;
  const added = {};
  for (const typeKey of Object.keys(TYPES)) {
    const extra = toolCount(typeKey);
    if (!extra) continue;
    const top = highestSaved(d, guildId, typeKey);
    for (const t of [...Object.values(d.tickets), ...d.history]) {
      if (t.type !== typeKey || (t.guildId && t.guildId !== guildId)) continue;
      const n = parseInt(t.number, 10) || 0;
      if (n <= 0) continue;
      const old = String(t.number);
      t.number = String(n + extra);
      // An open ticket still carrying its old number in the name is renamed on the next start-up step.
      if (typeof t.name === 'string' && t.name.endsWith(`-${old}`)) { t.oldName = t.name; t.name = `${t.name.slice(0, -old.length)}${t.number}`; }
    }
    d.counters[`${guildId}:${typeKey}`] = top + extra;
    added[typeKey] = top + extra;
  }
  d.carried = { at: Date.now(), added };
  save(d);
  return added;
}

// Runs on every start. Looks at the server itself (ticket channels still open, and the files in the transcript
// channel) and lifts each counter to the highest ticket number found, so numbering carries on even when the
// saved file is brand new. Counters are only ever raised. Returns { oldgen: 12, ... } for the ones it raised.
async function reconcileCounters(guild) {
  const found = await scanServer(guild);
  const d = load(); const raised = {};
  for (const [typeKey, n] of Object.entries(found)) {
    if (n > highestSaved(d, guild.id, typeKey)) { d.counters[`${guild.id}:${typeKey}`] = n; raised[typeKey] = n; }
  }
  if (Object.keys(raised).length) save(d);
  return raised;
}
// The highest ticket number of each service that can be seen in the server itself. Changes nothing.
async function scanServer(guild) {
  const found = {};
  const note = (slug, number) => {
    const typeKey = typeOfSlug(slug);
    const n = parseInt(number, 10);
    if (typeKey && n > 0) found[typeKey] = Math.max(found[typeKey] || 0, n);
  };
  for (const ch of guild.channels.cache.values()) {
    const m = String(ch.name || '').match(/^([a-z]+)-.*-(\d+)$/);
    if (m && (!CFG.category() || ch.parentId === CFG.category())) note(m[1], m[2]);
    const topic = String(ch.topic || '').match(/^(.+) ticket #(\d+) for /);
    if (topic) { const key = Object.keys(TYPES).find(k => TYPES[k].label === topic[1]); if (key) note(TYPES[key].slug, topic[2]); }
  }
  const dest = guild.channels.cache.get(CFG.transcript());
  if (dest && dest.isTextBased()) {
    let before;
    for (let page = 0; page < 30; page++) {
      const batch = await dest.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
      if (!batch || batch.size === 0) break;
      for (const msg of batch.values()) {
        for (const file of msg.attachments?.values?.() || []) {
          const m = String(file.name || '').match(/^transcript-([a-z]+)-.*-(\d+)\.html$/);
          if (m) note(m[1], m[2]);
        }
      }
      before = batch.last().id;
      if (batch.size < 100) break;
    }
  }
  return found;
}
// For /counts check: the saved number of each service next to the highest number on record
// (the server's channels and transcripts, and the tickets the bot has saved).
async function counterReport(guild) {
  const found = await scanServer(guild);
  const d = load();
  return Object.keys(TYPES).map((typeKey) => {
    let record = found[typeKey] || 0;
    for (const t of [...Object.values(d.tickets), ...d.history]) {
      if (t.type === typeKey && (!t.guildId || t.guildId === guild.id)) record = Math.max(record, parseInt(t.number, 10) || 0);
    }
    return { typeKey, label: TYPES[typeKey].label, saved: Number(d.counters[`${guild.id}:${typeKey}`]) || 0, found: record };
  });
}
function getCounter(guildId, typeKey) { return Number(load().counters[`${guildId}:${typeKey}`]) || 0; }
function setCounter(guildId, typeKey, n) { const d = load(); d.counters[`${guildId}:${typeKey}`] = Math.max(0, Math.floor(Number(n) || 0)); save(d); }

// ---- the "OGS Support Tickets" panel ----
function panelPayload(client) {
  const embed = new EmbedBuilder().setColor(0x5865f2).setDescription('**OGS Support Tickets**')
    .setFooter({ text: 'Groovix | Support & Services', iconURL: avatar(client) });
  const row = new ActionRowBuilder().addComponents(Object.entries(TYPES).map(([key, t]) =>
    new ButtonBuilder().setCustomId(`tk:open:${key}`).setLabel(t.label).setEmoji(t.emoji).setStyle(t.style)));
  return { embeds: [embed], components: [row] };
}
function rememberPanel(message) {
  const d = load();
  d.panels = [...d.panels.filter(p => p.messageId !== message.id), { channelId: message.channelId, messageId: message.id }].slice(-10);
  save(d);
}
const isPanel = (m, client) => m.author.id === client.user.id &&
  m.components.some(row => (row.components || []).some(c => String(c.customId || '').startsWith('tk:open:')));
// Redraws every ticket panel the bot posted (used when the bot's avatar changes). Returns how many were updated.
async function refreshPanels(guild) {
  const client = guild.client;
  const found = new Map();
  const d = load();
  for (const p of d.panels) {
    const ch = guild.channels.cache.get(p.channelId);
    const m = ch && ch.isTextBased() ? await ch.messages.fetch(p.messageId).catch(() => null) : null;
    if (m && isPanel(m, client)) found.set(m.id, m);
  }
  const usual = guild.channels.cache.get(CFG.panel());
  if (usual && usual.isTextBased()) {
    const recent = await usual.messages.fetch({ limit: 50 }).catch(() => null);
    if (recent) for (const m of recent.filter(x => isPanel(x, client)).values()) found.set(m.id, m);
  }
  let done = 0;
  for (const m of found.values()) await m.edit(panelPayload(client)).then(() => done++).catch(() => {});
  return done;
}

// ---- people ----
const hasAny = (member, list) => !!member && member.roles.cache.some(r => list.includes(r.id));
function isStaff(member) { return !!member && (member.id === member.guild?.ownerId || member.permissions.has(P.Administrator) || hasAny(member, [...CFG.staff(), ...CFG.senior()])); }
// Owner, Co-Owner, Admin, Moderator (or anyone with Administrator, and the server owner).
function isSenior(member) { return !!member && (member.permissions.has(P.Administrator) || member.id === member.guild?.ownerId || hasAny(member, CFG.senior())); }
// Who may take the claim off a ticket: the hoster who claimed it, or a senior role. Returns true or the reason why not.
function canUnclaim(member, t) {
  if (!t.claimedBy) return 'This ticket is not claimed.';
  if (t.claimedBy === member.id || isSenior(member)) return true;
  return `This ticket is claimed by <@${t.claimedBy}>. Only they, or an Owner, Co-Owner, Admin, Moderator or Ticket Support, can unclaim it.`;
}
function isHosterFor(member, type) { return isStaff(member) || hasAny(member, (TYPES[type]?.hosters() || [])); }
// The service-specific isHosterFor check controls every ticket action; this helper is for overall stats only.
function isAnyHoster(member) { return isStaff(member) || hasAny(member, [...CFG.oldGen(), ...CFG.nextGen()]); }
// A hoster of one service trying to act on a ticket of another: counted and logged (once a minute per person,
// ticket and action), then refused by the caller. Customers and other members are not counted. Returns true when counted.
const blockedLately = new Map();
function noteBlocked(member, t, channelId, action) {
  try {
    if (!member || !t || isHosterFor(member, t.type) || !isAnyHoster(member)) return false;
    const key = `${member.id}:${channelId}:${action}`;
    const now = Date.now();
    if (now - (blockedLately.get(key) || 0) < 60000) return false;
    blockedLately.set(key, now);
    if (blockedLately.size > 500) for (const [k, at] of blockedLately) if (now - at > 60000) blockedLately.delete(k);
    require('./ticketStats').record('blocked', { type: t.type, number: t.number, channelId, by: member.id, ownerId: t.ownerId, action });
    if (member.guild) logAction(member.guild, 'Access Blocked', [
      { name: 'Ticket', value: `<#${channelId}>` }, { name: 'Service', value: TYPES[t.type]?.label || t.type }, { name: 'By', value: `<@${member.id}>` }, { name: 'Action', value: action },
    ], 0xed4245).catch(() => {});
    return true;
  } catch { return false; }
}
function cleanName(s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20) || 'user'; }

function openTicketOf(guild, userId) {
  const d = load();
  for (const [cid, t] of Object.entries(d.tickets)) {
    if (t.ownerId !== userId || t.closed) continue;
    if (guild.channels.cache.has(cid)) return cid;
  }
  return null;
}

// ---- status card ----
function statusCard(t) {
  const type = TYPES[t.type];
  const embed = new EmbedBuilder()
    .setColor(t.status === 'completed' ? 0x57f287 : t.status === 'progress' ? 0xfee75c : 0x5865f2)
    .setTitle(`Order Card — ${type.label} #${t.number}`)
    .addFields(
      { name: 'Customer', value: `<@${t.ownerId}>`, inline: true },
      { name: 'Claimed by', value: t.claimedBy ? `<@${t.claimedBy}>` : 'Unclaimed', inline: true },
      { name: 'Order Status', value: STATUS[t.status] || STATUS.pending, inline: true },
      { name: 'Username', value: t.gamertag || 'Not set', inline: true },
      { name: 'Ticket Description / Game', value: t.details || 'Not set', inline: false },
    )
    .setTimestamp();
  const rowA = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk:claim').setLabel('Claim').setStyle(ButtonStyle.Success).setDisabled(!!t.claimedBy),
    new ButtonBuilder().setCustomId('tk:unclaim').setLabel('Unclaim').setStyle(ButtonStyle.Secondary).setDisabled(!t.claimedBy),
    new ButtonBuilder().setCustomId('tk:details').setLabel('Set Username / Details').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('tk:close').setLabel('Close').setStyle(ButtonStyle.Danger),
    // Hosters do not see /ticket in Discord's command list, so everything it does is behind this button too.
    new ButtonBuilder().setCustomId('tk:manage').setLabel('Manage Ticket').setStyle(ButtonStyle.Secondary),
  );
  const rowB = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk:status:pending').setLabel('Pending').setStyle(ButtonStyle.Secondary).setDisabled(t.status === 'pending'),
    new ButtonBuilder().setCustomId('tk:status:progress').setLabel('In Progress').setStyle(ButtonStyle.Secondary).setDisabled(t.status === 'progress'),
    new ButtonBuilder().setCustomId('tk:status:completed').setLabel('Completed').setStyle(ButtonStyle.Secondary).setDisabled(t.status === 'completed'),
  );
  return { embeds: [embed], components: [rowA, rowB] };
}
async function refreshCard(channel) {
  const t = getTicket(channel.id); if (!t || !t.cardId) return;
  const msg = await channel.messages.fetch(t.cardId).catch(() => null);
  if (msg) await msg.edit(statusCard(t)).catch(() => {});
}

// ---- audit log ----
async function logAction(guild, title, fields = [], color = 0x5865f2) {
  const ch = guild.channels.cache.get(CFG.log()); if (!ch) return;
  const embed = new EmbedBuilder().setTitle(title).setColor(color).setTimestamp()
    .addFields(fields.filter(f => f && f.value).map(f => ({ name: f.name, value: String(f.value).slice(0, 1024), inline: f.inline ?? true })));
  const logs = require('./serverlogs');
  // Who did it and what they did, for the sentence at the top of the entry.
  const val = name => { const f = fields.find(x => x && x.name === name); return f && f.value ? String(f.value) : ''; };
  const idIn = text => /<@!?(\d+)>/.exec(text)?.[1] || null;
  const ticket = val('Ticket') ? `the ticket ${val('Ticket')}` : 'a ticket';
  const DID = {
    'Ticket Opened': `opened ${ticket}`, 'Ticket Claimed': `claimed ${ticket}`, 'Ticket Unclaimed': `unclaimed ${ticket}`,
    'Ticket Closed': `closed ${ticket}`, 'Ticket Reopened': `reopened ${ticket}`, 'Ticket Deleted': `deleted ${ticket}`,
    'Ticket Transferred': `transferred ${ticket} to ${val('To')}`, 'Ticket Renamed': `renamed ${ticket} to **${val('To')}**`,
    'Member Added': `added ${val('Member')} to ${ticket}`, 'Member Removed': `removed ${val('Member')} from ${ticket}`,
    'Access Blocked': `tried to ${val('Action').toLowerCase() || 'use'} ${ticket}, which belongs to another service, and was stopped`,
    'Blacklist Added': `blocked ${val('Member')} from opening tickets`, 'Blacklist Removed': `allowed ${val('Member')} to open tickets again`,
  };
  const actorId = idIn(val('By')) || idIn(val('Closed by')) || (title === 'Ticket Opened' ? idIn(val('Customer')) : null) || (title === 'Ticket Claimed' ? idIn(val('Hoster')) : null)
    || (val('Closed by') === 'Automatic' ? guild.client.user.id : null);
  await logs.sign(guild,embed,actorId,{group:'tickets',kind:'Ticket',type:title,say:DID[title]||null});
  logs.sent(embed, await ch.send({ embeds: [embed],allowedMentions:{parse:[]} }).catch(() => null));
}

// ---- transcript ----
function participants(messages) {
  const counts=new Map();
  for (const m of messages) { const u=counts.get(m.author.id)||{id:m.author.id,username:m.author.username,count:0}; u.count++; counts.set(u.id,u); }
  return [...counts.values()].sort((a,b)=>b.count-a.count || a.username.localeCompare(b.username));
}
function creatorHtml(guild,t,creator=null,pictures=null) {
  const member=guild.members.cache.get(t.ownerId), user=creator || member?.user;
  const name=(user?.username || t.ownerTag || t.ownerId).replace(/#0$/,'');
  const src=user ? (pictures?.get(user.id) || initialPicture(name)) : null;
  return `${src ? `<img class="av" src="${esc(src)}" alt=""> ` : ''}${esc(name)}`;
}
// Avatars are put inside the transcript file itself. A link to Discord's picture server shows a broken picture
// (a question mark) when the file is opened on a phone or after the member changes their avatar.
const AVATAR_COLOURS = ['#9b59b6', '#5865f2', '#3ba55d', '#faa81a', '#ed4245', '#eb459e'];
function initialPicture(name) {
  const text = String(name || '?').trim();
  const letter = (text.match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
  const colour = AVATAR_COLOURS[[...text].reduce((n, c) => n + c.codePointAt(0), 0) % AVATAR_COLOURS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${colour}"/><text x="32" y="43" font-family="Arial,sans-serif" font-size="32" font-weight="700" fill="#fff" text-anchor="middle">${esc(letter)}</text></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}
const avatarLink = person => { try { return person.displayAvatarURL({ extension: 'png', forceStatic: true, size: 64 }); } catch { return null; } };
let downloadAvatar = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (!data.length || data.length > 400000) throw new Error('unusable picture');
  return `data:${(res.headers.get('content-type') || 'image/png').split(';')[0]};base64,${data.toString('base64')}`;
};
// Tests swap the download for a pretend one.
function setAvatarDownload(fn) { downloadAvatar = fn; }
// Map(userId -> picture as data). people: [{ id, name, url }]. Never throws; a picture that cannot be fetched becomes the person's initial.
async function avatarPictures(people) {
  const out = new Map();
  const unique = [...new Map(people.filter(p => p && p.id).map(p => [p.id, p])).values()];
  for (let i = 0; i < unique.length; i += 8) {
    await Promise.all(unique.slice(i, i + 8).map(async (p) => {
      let src = null;
      if (p.url && (process.env.TRANSCRIPT_AVATARS || 'on').trim().toLowerCase() !== 'off') src = await Promise.resolve().then(() => downloadAvatar(p.url)).catch(() => null);
      out.set(p.id, src || initialPicture(p.name));
    }));
  }
  return out;
}

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function fmt(text, guild) {
  return esc(text)
    .replace(/&lt;@!?(\d+)&gt;/g, (_, id) => `<span class="m">@${esc(guild.members.cache.get(id)?.displayName || id)}</span>`)
    .replace(/&lt;@&amp;(\d+)&gt;/g, (_, id) => `<span class="m">@${esc(guild.roles.cache.get(id)?.name || id)}</span>`)
    .replace(/&lt;#(\d+)&gt;/g, (_, id) => `<span class="m">#${esc(guild.channels.cache.get(id)?.name || id)}</span>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\n/g, '<br>');
}
async function fetchAll(channel) {
  const out = []; let before;
  while (out.length < 5000) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || !batch.size) break;
    out.push(...batch.values()); before = batch.last().id;
    if (batch.size < 100) break;
  }
  return out.reverse();
}
async function buildTranscript(channel, t, messages = null) {
  const guild = channel.guild;
  const msgs = messages || await fetchAll(channel);
  const creator=guild.members.cache.get(t.ownerId)?.user || (guild.client.users?.fetch ? await guild.client.users.fetch(t.ownerId).catch(()=>null) : null);
  const pictures = await avatarPictures([
    ...(creator ? [{ id: creator.id, name: creator.username, url: avatarLink(creator) }] : []),
    ...msgs.map(m => ({ id: m.author.id, name: m.member?.displayName || m.author.username, url: avatarLink(m.member || m.author) })),
  ]);
  const rows = msgs.map(m => {
    const embeds = m.embeds.map(e => `<div class="e" style="border-color:${e.hexColor || '#5865f2'}">
      ${e.title ? `<div class="et">${fmt(e.title, guild)}</div>` : ''}${e.description ? `<div>${fmt(e.description, guild)}</div>` : ''}
      ${(e.fields || []).map(f => `<div class="ef"><b>${fmt(f.name, guild)}</b><div>${fmt(f.value, guild)}</div></div>`).join('')}</div>`).join('');
    const files = [...m.attachments.values()].map(a => (a.contentType || '').startsWith('image/')
      ? `<a href="${esc(a.url)}"><img class="img" src="${esc(a.url)}" alt="${esc(a.name)}"></a>`
      : `<a class="file" href="${esc(a.url)}">${esc(a.name)}</a>`).join('');
    return `<div class="msg"><img class="av" src="${esc(pictures.get(m.author.id) || initialPicture(m.author.username))}" alt="">
      <div><div><span class="n">${esc(m.member?.displayName || m.author.username)}</span>${m.author.bot ? '<span class="bot">BOT</span>' : ''}
      <span class="ts">${esc(m.createdAt.toLocaleString('en-GB', { timeZone: 'UTC' }))} UTC</span></div>
      <div class="c">${fmt(m.content, guild)}</div>${embeds}${files}</div></div>`;
  }).join('\n');
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Transcript ${esc(channel.name)}</title><style>
body{background:#313338;color:#dbdee1;font-family:"gg sans","Helvetica Neue",Arial,sans-serif;margin:0}
header{background:#2b2d31;padding:20px 24px;border-bottom:1px solid #1e1f22}h1{margin:0;font-size:20px;color:#f2f3f5}
header p{margin:4px 0 0;color:#949ba4;font-size:13px}.msg{display:flex;gap:14px;padding:8px 24px}.msg:hover{background:#2e3035}
.av{width:40px;height:40px;border-radius:50%}.n{color:#f2f3f5;font-weight:600}.bot{background:#5865f2;color:#fff;font-size:10px;padding:1px 4px;border-radius:3px;margin-left:6px}
.ts{color:#949ba4;font-size:12px;margin-left:8px}.c{margin-top:2px;line-height:1.4}.m{background:#3c4270;color:#c9cdfb;border-radius:3px;padding:0 2px}
.e{background:#2b2d31;border-left:4px solid;border-radius:4px;padding:10px 14px;margin-top:6px;max-width:520px}.et{font-weight:700;color:#f2f3f5;margin-bottom:4px}
.ef{margin-top:6px}.img{max-width:400px;border-radius:6px;margin-top:6px;display:block}.file{display:inline-block;margin-top:6px;color:#00a8fc}
code{background:#1e1f22;padding:1px 4px;border-radius:3px}</style></head><body>
<header><h1>${creatorHtml(guild,t,creator,pictures)}</h1><p><b>Ticket Owner</b> ${fmt(`<@${t.ownerId}>`,guild)}<br><b>Ticket Name</b> ${esc(t.name || channel.name)}<br><b>Panel Name</b> ${esc(TYPES[t.type]?.label || '')}<br><b>Users in Transcript</b><br>${participants(msgs).map(u=>`${u.count} | ${fmt(`<@${u.id}>`,guild)} | ${esc(u.username)}`).join('<br>')}<br>${esc(TYPES[t.type]?.label || '')} • Ticket #${esc(t.number)} • ${msgs.length} messages • Generated ${esc(new Date().toUTCString())}</p></header>
${rows}</body></html>`;
  return new AttachmentBuilder(Buffer.from(html, 'utf8'), { name: transcriptName(t) });
}
function transcriptName(t) {
  const service = TYPES[t.type]?.slug || t.type;
  const user = cleanName(String(t.ownerTag || t.ownerId).split('#')[0]);
  return `transcript-${service}-${user}-${t.number}.html`;
}
// Transcripts only go to the transcript channel, never to DMs.
async function sendTranscript(channel, t, byId) {
  const dest = channel.guild.channels.cache.get(CFG.transcript());
  if (!dest) return false;
  if (botMissing(channel.guild, dest, [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles]).length) return false;
  const messages=await fetchAll(channel), users=participants(messages);
  const file = await buildTranscript(channel, t, messages);
  const user=channel.guild.members.cache.get(t.ownerId)?.user || await channel.client.users.fetch(t.ownerId).catch(()=>null);
  const author={name:(user?.username || t.ownerTag || t.ownerId).replace(/#0$/,'')};
  if (user?.displayAvatarURL) author.iconURL=user.displayAvatarURL({size:128});
  const embed = new EmbedBuilder().setColor(0x5865f2).setAuthor(author).setTimestamp().addFields(
    {name:'Ticket Owner',value:`<@${t.ownerId}>`,inline:true},
    {name:'Ticket Name',value:t.name || channel.name,inline:true},
    {name:'Panel Name',value:TYPES[t.type]?.label || 'Support',inline:true},
  );
  const groups=[]; let chunk='';
  for (const u of users) {
    const line=`${u.count} | <@${u.id}> | ${u.username}`;
    if (chunk.length+line.length+1>1000) { groups.push(chunk); chunk=''; }
    chunk+=(chunk ? '\n' : '')+line;
  }
  if (chunk) groups.push(chunk);
  if (!groups.length) groups.push('No messages');
  // Full participant list is always in the file; cap the accompanying message below Discord's 6,000 characters.
  let size=0;
  for (const [i,g] of groups.entries()) { if (size+g.length>4300) break; embed.addFields({name:i===0?'Users in Transcript':'Users in Transcript (continued)',value:g}); size+=g.length; }
  embed.setFooter({text:'Groovix | Transcripts',iconURL:avatar(channel.client)});
  await dest.send({ embeds: [embed], files: [file], allowedMentions:{parse:[]} });
  updateTicket(channel.id, { transcriptSent: true });
  return true;
}

// ---- close / reopen ----
function closedControls() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('tk:transcript').setLabel('Transcript').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('tk:reopen').setLabel('Open').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('tk:delete').setLabel('Delete').setStyle(ButtonStyle.Danger),
  );
}
// Closed tickets posted by an older version showed "Close" on the button that deletes the ticket: it now reads Delete.
async function relabelClosed(guild) {
  let done = 0;
  for (const [channelId, t] of Object.entries(load().tickets || {})) {
    try {
      if (!t.closed || !t.closedMsgId) continue;
      const ch = guild.channels.cache.get(channelId); if (!ch) continue;
      const m = await ch.messages.fetch(t.closedMsgId).catch(() => null);
      const last = m && m.components[0] && m.components[0].components[2];
      if (!last || last.customId !== 'tk:delete' || last.label === 'Delete') continue;
      await m.edit({ components: [closedControls()] }); done++;
    } catch { /* that ticket keeps its old button */ }
  }
  return done;
}
async function closeTicket(channel, reasonKey, byId) {
  const t = getTicket(channel.id); if (!t || t.closed) return null;
  const reason = REASONS[reasonKey] || reasonKey;
  updateTicket(channel.id, { closed: true, closeReason: reason, closedAt: Date.now() });
  require('./ticketStats').record('closed', { type: t.type, number: t.number, channelId: channel.id, by: byId, ownerId: t.ownerId, reason, ms: t.createdAt ? Date.now() - t.createdAt : null });
  if (t.cardId) { const m = await channel.messages.fetch(t.cardId).catch(() => null); if (m) await m.delete().catch(() => {}); updateTicket(channel.id, { cardId: null }); }
  await channel.permissionOverwrites.edit(t.ownerId, { ViewChannel: true, ReadMessageHistory: true, SendMessages: false }).catch(() => {});
  await channel.setName(`closed-${t.number}`).catch(() => {});
  const embed = new EmbedBuilder().setColor(0xed4245).setTitle('Ticket Closed')
    .setDescription(`Closed by ${byId ? `<@${byId}>` : 'the system'}\n**Reason:** ${reason}`).setTimestamp();
  const cm = await channel.send({ embeds: [embed], components: [closedControls()] }).catch(() => null);
  if (cm) updateTicket(channel.id, { closedMsgId: cm.id });
  if (reasonKey === 'completed' && t.claimedBy) {
    const vm = await channel.send(`<@${t.ownerId}> Thank you for using ${TYPES[t.type].label}! If you were happy with your service from <@${t.claimedBy}>, leave a vouch using \`@mentionhoster [your review]\` in <#${CFG.vouch()}>!`).catch(() => null);
    if (vm) updateTicket(channel.id, { vouchMsgId: vm.id });
  }
  await logAction(channel.guild, 'Ticket Closed', [
    { name: 'Ticket', value: `${TYPES[t.type].label} #${t.number}` }, { name: 'Customer', value: `<@${t.ownerId}>` },
    { name: 'Closed by', value: byId ? `<@${byId}>` : 'Automatic' }, { name: 'Reason', value: reason },
  ], 0xed4245);
  return t;
}
async function reopenTicket(channel, byId) {
  const t = getTicket(channel.id); if (!t || !t.closed) return null;
  updateTicket(channel.id, { closed: false, transcriptSent: false, closeReason: null, lastActivity: Date.now(), reminded: false });
  require('./ticketStats').record('reopened', { type: t.type, number: t.number, channelId: channel.id, by: byId, ownerId: t.ownerId });
  await channel.permissionOverwrites.edit(t.ownerId, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true }).catch(() => {});
  await channel.setName(t.name).catch(() => {});
  for (const id of [t.closedMsgId, t.vouchMsgId]) { if (!id) continue; const m = await channel.messages.fetch(id).catch(() => null); if (m) await m.delete().catch(() => {}); }
  const fresh = getTicket(channel.id);
  const card = await channel.send(statusCard(fresh)).catch(() => null);
  updateTicket(channel.id, { closedMsgId: null, vouchMsgId: null, cardId: card ? card.id : null });
  await logAction(channel.guild, 'Ticket Reopened', [
    { name: 'Ticket', value: `${TYPES[t.type].label} #${t.number}` }, { name: 'By', value: `<@${byId}>` },
  ], 0x57f287);
  return t;
}

function ticketOverwrites(guild, user, type) {
  const MEMBER = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
  const roles = [...new Set([...CFG.staff(), ...CFG.senior(), ...TYPES[type].hosters()])].filter(id => guild.roles.cache.has(id));
  return [
    { id: guild.id, deny: [P.ViewChannel] },
    { id: user.id, allow: MEMBER },
    { id: guild.client.user.id, allow: [...MEMBER, P.ManageChannels, P.ManageMessages] },
    ...roles.map(id => ({ id, allow: [...MEMBER, P.ManageMessages] })),
    ...[...new Set([...CFG.oldGen(), ...CFG.nextGen()])].filter(id => !roles.includes(id) && guild.roles.cache.has(id)).map(id => ({ id, deny: [...MEMBER, P.ManageMessages] })),
  ];
}

// Replace role access only. Customer and individually added member overwrites, including closed-ticket
// send restrictions, remain exactly as saved. Missing/deleted channels are left alone.
async function repairTicketAccess(guild) {
  let repaired = 0;
  for (const [id, t] of Object.entries(load().tickets)) {
    const channel = guild.channels.cache.get(id);
    if (!channel || !TYPES[t.type] || !channel.permissionOverwrites) continue;
    const members = [...channel.permissionOverwrites.cache.values()].filter(o => o.type === 1 && o.id !== guild.client.user.id);
    const roles = ticketOverwrites(guild, { id: t.ownerId }, t.type).filter(o => o.id !== t.ownerId);
    await channel.permissionOverwrites.set([...roles, ...members], 'Repair ticket service access');
    repaired++;
  }
  return repaired;
}

module.exports = {
  CFG, TYPES, STATUS, REASONS, ChannelType, panelPayload, rememberPanel, refreshPanels,
  P, load, save, getTicket, updateTicket, removeTicket, nextNumber, carryOver, toolCount, reconcileCounters, scanServer, counterReport, getCounter, setCounter, allTickets, setBlacklist, getBlacklist, botMissing, permNames, transcriptName,
  isStaff, isSenior, canUnclaim, isHosterFor, isAnyHoster, noteBlocked, relabelClosed, closedControls, cleanName, channelName, shortName, renameOldTickets, typeOfSlug, openTicketOf, statusCard, refreshCard,
  participants, initialPicture, avatarPictures, setAvatarDownload, logAction, buildTranscript, sendTranscript, closeTicket, reopenTicket, ticketOverwrites, repairTicketAccess,
};
