// Security incident log. Every anti-raid, anti-spam, anti-nuke, spam trap and moderation action is saved in
// storage/incidents.json (so it survives restarts and updates) and posted in a private #security-log channel
// inside the Server Logs category.
const { ChannelType, PermissionsBitField } = require('discord.js');
const store = require('./store');

const KEEP = 5000; // oldest incidents are dropped after this many
const CHANNEL_NAME = 'security-log';
const P = PermissionsBitField.Flags;
const TYPES = {
  raid: { label: 'Anti-raid', emoji: '🚨' },
  spam: { label: 'Anti-spam', emoji: '🧹' },
  nuke: { label: 'Anti-nuke', emoji: '☢️' },
  honeypot: { label: 'Groovix Shield', emoji: '🛡️' },
  action: { label: 'Moderation', emoji: '🔨' },
  mod: { label: 'Mass action', emoji: '👥' },
  settings: { label: 'Settings change', emoji: '⚙️' },
};

// What was done. Used by the review panel's "action" filter and the PDF report.
// level: 3 = serious (red), 2 = warning (amber), 1 = information (slate).
const ACTIONS = {
  honeypot: { label: 'Groovix Shield trap (ban)', level: 3 },
  ban: { label: 'Ban', level: 3 },
  kick: { label: 'Kick', level: 2 },
  timeout: { label: 'Timeout / mute', level: 2 },
  untimeout: { label: 'Timeout removed / unmute', level: 1 },
  unban: { label: 'Unban', level: 1 },
  blacklist: { label: 'Ticket blacklist added', level: 2 },
  unblacklist: { label: 'Ticket blacklist removed', level: 1 },
  wipe: { label: 'Messages wiped', level: 2 },
  mass: { label: 'Mass action (/inrole, /kickrole)', level: 3 },
  raid: { label: 'Anti-raid', level: 3 },
  spam: { label: 'Anti-spam', level: 2 },
  nuke: { label: 'Anti-nuke', level: 3 },
  settings: { label: 'Settings change', level: 1 },
  undo: { label: 'Protective action undone', level: 1 },
  warn: { label: 'Warning', level: 2 },
  lock: { label: 'Channel locked', level: 2 },
  unlock: { label: 'Channel unlocked', level: 1 },
  role: { label: 'Role given / taken (/autorole)', level: 1 },
};
const DEFAULT_ACTION = { raid: 'raid', spam: 'spam', nuke: 'nuke', honeypot: 'honeypot', mod: 'mass', settings: 'settings', action: 'ban' };
// Incidents saved before v1.4.0 have no action, so it is worked out from their kind.
const actionOf = item => (ACTIONS[item.action] ? item.action : DEFAULT_ACTION[item.type] || 'settings');

let db = null;
let saveTimer = null;
function load() {
  if (db) return db;
  db = store.read('incidents', () => ({})) || {};
  if (!Array.isArray(db.items)) db.items = [];
  if (!db.channels || typeof db.channels !== 'object') db.channels = {};
  db.nextId = Math.max(Number(db.nextId) || 1, ...db.items.map(i => (Number(i.id) || 0) + 1));
  return db;
}
function flush() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!db) return;
  try { store.write('incidents', db); } catch { /* not fatal */ }
}
// Saves shortly after a change, so a raid with hundreds of entries doesn't rewrite the file hundreds of times.
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(flush, 1500);
  if (saveTimer.unref) saveTimer.unref();
}
process.on('exit', flush);

function nextEvent() { const d=load(), n=d.nextId++; save(); return n; }
const creating = new Map(); // guildId -> promise, so two incidents at once don't create two channels

// Threat Defence: the channel every harmful attempt is logged in (THREAT_DEFENCE_CHANNEL_ID).
const THREATS = new Set(['raid', 'spam', 'nuke', 'honeypot']);
const defenceChannelId = () => { const raw = process.env.THREAT_DEFENCE_CHANNEL_ID; return (raw === undefined || raw.trim() === '' ? '100000000000176000' : raw.trim()); };
function defenceChannel(guild) {
  try {
    const ch = guild.channels.cache.get(defenceChannelId());
    if (!ch || !ch.isTextBased()) return null;
    const perms = ch.permissionsFor?.(guild.members.me);
    return !perms || perms.has([P.ViewChannel, P.SendMessages, P.EmbedLinks]) ? ch : null;
  } catch { return null; }
}
const defenceCount = () => { try { return require('./logbook').currentIn('defence'); } catch { return 0; } };
// The message at the top of Threat Defence shows the running total: redrawn at most once a minute.
const panelTimers = new Map();
function panelSoon(guild) {
  if (panelTimers.has(guild.id)) return;
  const t = setTimeout(() => { panelTimers.delete(guild.id); require('./notices').ensure(guild, 'threat', { onlyIfPosted: true }).catch(() => {}); }, 60000);
  if (t.unref) t.unref();
  panelTimers.set(guild.id, t);
}

// Finds the security log channel, or creates it in the Server Logs category. Returns null if it can't.
async function securityChannel(guild) {
  const d = load();
  const usable = id => { const ch = id && guild.channels.cache.get(id); return ch && ch.isTextBased() ? ch : null; };
  const fixed = usable((process.env.SECURITY_LOG_CHANNEL_ID || '').trim()) || usable('100000000000154000') || usable(d.channels[guild.id]);
  if (fixed) return fixed;
  if (creating.has(guild.id)) return creating.get(guild.id);

  const job = (async () => {
    const categoryId = (process.env.SERVER_LOGS_CATEGORY_ID || '100000000000064000').trim();
    const category = guild.channels.cache.get(categoryId);
    const parent = category && category.type === ChannelType.GuildCategory ? category.id : null;
    let ch = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === CHANNEL_NAME && (!parent || c.parentId === parent));
    if (!ch && require('./serverlogs').mayCreate()) {
      ch = await guild.channels.create({
        name: CHANNEL_NAME,
        type: ChannelType.GuildText,
        parent,
        topic: 'Groovix server log: moderation actions with reasons, spam trap bans, anti-raid, anti-spam and anti-nuke. Review with /incidents review.',
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [P.ViewChannel] },
          { id: guild.members.me.id, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory] },
        ],
        reason: 'Security incident log',
      }).catch(() => null);
    }
    if (ch) { d.channels[guild.id] = ch.id; save(); }
    return ch || null;
  })();
  creating.set(guild.id, job);
  try { return await job; } finally { creating.delete(guild.id); }
}

// Old alert channel (DETECT_LOG_CHANNEL_ID), used only if the security log channel can't be made.
function fallbackChannel(guild) {
  const id = (process.env.DETECT_LOG_CHANNEL_ID || process.env.TICKET_LOG_CHANNEL_ID || '').trim();
  const ch = id && guild.channels.cache.get(id);
  return ch && ch.isTextBased() ? ch : null;
}

// Saves an incident and posts it. `embed` is what staff see; the same details are kept in the file.
// options: userId (who it was about), userTag, by (staff member who did it), byTag, action (see ACTIONS), reason,
//          undo ({ kind: 'ban' | 'timeout' | 'quarantine' | 'kick', roles }: what /incidents undo has to reverse),
//          silent (save only, don't post), content, allowedMentions
async function logIncident(guild, type, embed, options = {}) {
  const d = load();
  const data = embed.data || {};
  const item = {
    id: d.nextId++,
    t: Date.now(),
    guildId: guild.id,
    type: TYPES[type] ? type : 'raid',
    title: data.title || TYPES[type]?.label || 'Incident',
    action: ACTIONS[options.action] ? options.action : DEFAULT_ACTION[TYPES[type] ? type : 'raid'],
    userId: options.userId || null,
    userTag: options.userTag || null,
    by: options.by || null,
    byTag: options.byTag || null,
    historyBy: options.by || guild.client.user.id,
    reason: options.reason || null,
    text: data.description || '',
    fields: (data.fields || []).map(f => ({ name: f.name, value: f.value })),
  };
  if (Array.isArray(options.outcomes)) item.outcomes = options.outcomes.map(o => ({ type: o.type, ...(o.detail ? { detail: String(o.detail).slice(0, 500) } : {}) }));
  if (options.undo && options.undo.kind) item.undo = { kind: options.undo.kind, ...(Array.isArray(options.undo.roles) ? { roles: options.undo.roles } : {}) };
  d.items.push(item);
  if (d.items.length > KEEP) d.items.splice(0, d.items.length - KEEP);
  save();
  if (options.silent) return item;
  try {
    const logs = require('./serverlogs');
    // The incident ID is what /incidents view and /incidents undo ask for, so it stays on the entry.
    try { embed.addFields({ name: 'Incident ID', value: `\`${item.id}\``, inline: true }); } catch { /* too many fields: the footer still numbers it */ }
    const u = options.userId ? `<@${options.userId}>` : null;
    const SAY = {
      honeypot: u ? `banned ${u} through the Spam Trap` : 'banned an account through the Spam Trap', ban: u ? `banned ${u}` : 'banned an account', kick: u ? `kicked ${u}` : 'kicked an account',
      timeout: u ? `timed out ${u}` : 'timed out a member', untimeout: u ? `removed the timeout from ${u}` : 'removed a timeout', unban: u ? `unbanned ${u}` : 'unbanned an account',
      blacklist: u ? `blocked ${u} from opening tickets` : 'blocked a member from opening tickets', unblacklist: u ? `allowed ${u} to open tickets again` : 'removed a ticket block',
      wipe: u ? `removed messages sent by ${u}` : 'removed messages', mass: 'ran a mass action', raid: u ? `acted against ${u} to stop a raid` : 'acted to stop a raid',
      spam: u ? `acted on spam from ${u}` : 'acted on spam', nuke: u ? `stopped ${u} to protect the server` : 'acted to protect the server',
      warn: u ? `warned ${u}` : 'gave a warning', lock: 'locked a channel', unlock: 'unlocked a channel',
      settings: 'changed a setting', undo: u ? `undid a protective action against ${u}` : 'undid a protective action',
    };
    const n = await logs.sign(guild,embed,options.by||guild.client.user,{group:'security',kind:TYPES[item.type]?.label,action:item.action,incident:item.id,users:[options.userId].filter(Boolean),say:options.say||SAY[item.action]||null});
    if (n) { item.event = { type: require('./logbook').typeFor({ group: 'security', kind: TYPES[item.type]?.label, title: logs.strip(item.title), action: item.action }), n }; save(); }
    // Harmful attempts (anti-raid, anti-spam, anti-nuke, the spam trap) are filed in Threat Defence, with the bot's
    // avatar and their own running number. Staff actions stay in the security log. No channel: the security log.
    let ch = THREATS.has(item.type) ? defenceChannel(guild) : null;
    if (ch) {
      try {
        const count = require('./logbook').nextIn('defence');
        item.defence = count; save();
        embed.setFooter(require('./branding').footer(guild.client, `Server Defence #${String(count).padStart(3, '0')}`));
        if (!embed.data.timestamp) embed.setTimestamp();
        panelSoon(guild);
      } catch { /* posted with the footer it already has */ }
    } else ch = await securityChannel(guild) || fallbackChannel(guild);
    if (ch) logs.sent(embed, await ch.send({ content: options.content || undefined, embeds: [embed], allowedMentions: options.allowedMentions || { parse: [] } }));
  } catch { /* the incident is still saved in the file */ }
  return item;
}

// Newest first. Every filter is optional: type, userId (the person it was about or the staff member who did it),
// action (see ACTIONS), from and to (times in milliseconds).
function listIncidents(guildId, { type, userId, action, from, to } = {}) {
  return load().items
    .filter(i => i.guildId === guildId && (!type || i.type === type) && (!userId || i.userId === userId || i.by === userId)
      && (!action || actionOf(i) === action) && (!from || i.t >= from) && (!to || i.t <= to))
    .sort((a, b) => b.id - a.id);
}
const getIncident = (guildId, id) => load().items.find(i => i.guildId === guildId && i.id === Number(id)) || null;

// Marks an incident as undone (who, when, why) so it is shown that way and can't be undone twice.
function markUndone(guildId, id, { by, byTag = null, reason = null }) {
  const item = getIncident(guildId, id);
  if (!item) return null;
  item.undone = { by, byTag, reason, t: Date.now() };
  save();
  return item;
}

module.exports = { nextEvent, TYPES, ACTIONS, actionOf, securityChannel, logIncident, listIncidents, getIncident, markUndone, flush };
