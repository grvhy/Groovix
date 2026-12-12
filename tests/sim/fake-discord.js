// A stand-in for Discord used by "npm run simulate". The real bot code (index.js, every command and event)
// runs unchanged against it: nothing here logs in, and nothing reaches a real server.
// It answers the bot's requests the way Discord does and REJECTS what Discord would reject
// (embeds that are too long, too many buttons, unknown emojis on buttons, answering an interaction twice...).
const fs = require('fs');
const path = require('path');
const discord = require('discord.js');
const { REST, Client, ClientUser, ClientApplication, DiscordAPIError, Events, GuildMemberManager } = discord;

const env = (key, fallback = '') => (process.env[key] || fallback).trim();
const list = key => env(key).split(',').map(s => s.trim()).filter(Boolean);

let counter = 0n;
const snow = () => String(((BigInt(Date.now()) - 1420070400000n) << 22n) + (counter++));
const oldSnow = daysAgo => String(((BigInt(Date.now() - daysAgo * 86400000) - 1420070400000n) << 22n) + (counter++));

const BOT_ID = env('CLIENT_ID', '100000000000124000');
const GUILD_ID = '100000000000041000';
const OWNER = env('OPERATOR', '100000000000012000');
const IDS = { OWNER, MOD: '100000000000014000', HOSTER: '100000000000015000', MEMBER: '100000000000016000', TARGET: '100000000000017000', NEWBIE: '100000000000018000', SPAMMER: '100000000000019000', OUTSIDER: '100000000000026000' };
const BOT_ROLE = '100000000000039000';
const BOOSTER_ROLE = '100000000000040000';
const GENERAL = '100000000000035000';
const VOICE = '100000000000036000';
const SHIELD_EMOJI = '100000000000085000';
const GIVEAWAYS = '100000000000037000';
const ARCANE = '100000000000023000';
const PNG = fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'groovix-shield.png'));

const S = {
  IDS, GUILD_ID, BOT_ID, GENERAL, VOICE, SHIELD_EMOJI, GIVEAWAYS,
  users: new Map(), members: new Map(), roles: new Map(), channels: new Map(), messages: new Map(), hidden: new Map(),
  bans: new Map(), webhooks: new Map(), interactions: new Map(), files: new Map(), appEmojis: new Map(), serverEmojis: new Map(), deletedEmojis: new Map(),
  problems: [], calls: [], inFlight: 0, lastCall: 0, client: null, log: [], touched: [],
};
const problem = (text) => { S.problems.push({ where: S.context || 'startup', text }); };

// ---------- the pretend server ----------
function user(id, name, extra = {}) {
  const u = { id, username: name, global_name: name, discriminator: '0', avatar: null, bot: false, public_flags: 0, banner: null, accent_color: null, ...extra };
  S.users.set(id, u);
  return u;
}
function role(id, name, position, permissions = '0', extra = {}) {
  S.roles.set(id, { id, name, color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, position, permissions, managed: false, mentionable: true, flags: 0, ...extra });
}
function channel(id, name, type = 0, parent = null, extra = {}) {
  const c = { id, name, type, guild_id: GUILD_ID, position: S.channels.size, parent_id: parent, permission_overwrites: [], topic: null, nsfw: false, last_message_id: null, rate_limit_per_user: 0, ...extra };
  S.channels.set(id, c);
  if (type !== 4) S.messages.set(id, []);
  return c;
}
function member(id, roles = [], extra = {}) {
  const m = { user: S.users.get(id), roles: [...roles], nick: null, joined_at: new Date(Date.now() - 40 * 86400000).toISOString(), premium_since: null, deaf: false, mute: false, flags: 0, pending: false, communication_disabled_until: null, ...extra };
  S.members.set(id, m);
  return m;
}

function build() {
  const staff = list('STAFF_ROLE_IDS');
  const memberRole = env('MEMBER_ROLE_ID', '100000000000045000');
  const unverified = env('UNVERIFIED_ROLE_ID', '100000000000062000');
  role(GUILD_ID, '@everyone', 0, String(1024n | 2048n | 65536n | 64n));
  let pos = 1;
  role(unverified, 'Unverified', pos++);
  role(memberRole, 'Member', pos++);
  role(env('TICKET_BLACKLIST_ROLE_ID', '100000000000073000'), 'Ticket Blacklist', pos++);
  role('100000000000038000', 'Event Winner', pos++); // a plain role below every staff role, for /autorole
  for (const id of list('VOUCH_ROLE_IDS')) if (!S.roles.has(id)) role(id, `Vouch role ${pos}`, pos++);
  for (const id of [env('OLD_GEN_HOSTER_ROLE_ID'), env('NEXT_GEN_HOSTER_ROLE_ID'), ...list('HOSTER_ROLE_ID')].filter(Boolean)) if (!S.roles.has(id) && !staff.includes(id)) role(id, `Hoster ${pos}`, pos++);
  const modPerms = String((1n << 1n) | (1n << 2n) | (1n << 13n) | (1n << 40n) | (1n << 28n) | (1n << 4n));
  [...staff].reverse().forEach((id) => { if (!S.roles.has(id)) role(id, `Staff ${pos}`, pos++, modPerms); });
  // Level roles the real server already has (5 to 75), and the self roles, found by name.
  for (const tier of require('../../data/level-tiers.json').tiers) if (tier.roleId) role(tier.roleId, `${tier.name} | Level ${tier.level}`, pos++);
  for (const [n, name] of ['UK', 'USA', 'Europe', 'The Rest of the World', 'XBOX', 'PC', 'PlayStation', 'Announcement Pings', 'Update Pings', 'XP & Level Exempt'].entries()) role(`100000000000001000${String(n).padStart(2, '0')}`, name, pos++);
  for(const d of require('../../data/hoster-icons.json')) role(d.roleId,d.name,pos++);
  // Perk roles: Pic Perms may attach files but has no Embed Links yet, /cmd has no permission yet (the bot adds both).
  role(env('PIC_PERMS_ROLE_ID', '100000000000077000'), 'Pic Perms', pos++, String(1n << 15n));
  role(env('CMD_ROLE_ID', '100000000000078000'), '/cmd', pos++, '0');
  role(BOOSTER_ROLE, 'Server Booster', pos++, '0', { managed: true, tags: { premium_subscriber: null } });
  role(BOT_ROLE, 'Groovix', pos++, '8', { managed: true, tags: { bot_id: BOT_ID } });

  user(BOT_ID, 'Groovix', { bot: true, avatar: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4' });
  user(IDS.OWNER, 'groovix'); user(IDS.MOD, 'modmike'); user(IDS.HOSTER, 'alpha.xex'); user(IDS.MEMBER, 'customer');
  user(IDS.TARGET, 'troublemaker'); user(IDS.NEWBIE, 'newbie'); user(IDS.SPAMMER, 'spambot'); user(IDS.OUTSIDER, 'outsider');
  member(BOT_ID, [BOT_ROLE]);
  member(IDS.OWNER, [staff[0], memberRole].filter(Boolean));
  member(IDS.MOD, [staff[3] || staff[0], memberRole].filter(Boolean));
  member(IDS.HOSTER, [env('OLD_GEN_HOSTER_ROLE_ID', '100000000000046000'), memberRole, '100000000000109000']); // already wears Ash | Level 10
  member(IDS.MEMBER, [memberRole]);
  member(IDS.TARGET, [memberRole]);
  member(IDS.SPAMMER, [memberRole]);

  const cat = (key, name) => { const id = env(key); if (id) channel(id, name, 4); return id || null; };
  const txt = (key, name, parent) => { const id = env(key); if (id && !S.channels.has(id)) channel(id, name, 0, parent); };
  const tickets = cat('TICKET_CATEGORY_ID', 'Tickets');
  const logs = cat('SERVER_LOGS_CATEGORY_ID', 'Server Logs');
  const verify = cat('VERIFY_CATEGORY_ID', 'Verification');
  const activity = cat('MEMBER_ACTIVITY_CATEGORY_ID', 'Member Activity');
  channel('100000000000034000', 'Community', 4);
  channel(GENERAL, 'general', 0, '100000000000034000');
  channel(VOICE, 'Lounge', 2, '100000000000034000');
  txt('TICKET_PANEL_CHANNEL_ID', 'support', tickets); txt('TICKET_TRANSCRIPT_CHANNEL_ID', 'transcripts', logs); txt('TICKET_LOG_CHANNEL_ID', 'ticket-logs', logs);
  txt('HOSTER_ROLES_CHANNEL_ID','hoster-roles','100000000000034000');
  txt('TICKET_SUPPORT_CHANNEL_ID', 'ticket-support', '100000000000034000'); txt('MEMES_CHANNEL_ID', 'memes', '100000000000034000');
  txt('VOUCH_CHANNEL_ID', 'vouches', '100000000000034000'); txt('DETECT_LOG_CHANNEL_ID', 'detect-log', logs);
  txt('VERIFY_CHANNEL_ID', 'verify', verify); txt('WELCOME_CHANNEL_ID', 'welcome', activity); txt('EXIT_CHANNEL_ID', 'exit', activity);
  txt('HONEYPOT_CHANNEL_ID', 'spam-trap', '100000000000034000'); txt('BOOSTER_CHANNEL_ID', 'boosters', '100000000000034000');
  txt('INVITE_CHANNEL_ID', 'server-invite', '100000000000034000'); txt('RULES_CHANNEL_ID', 'rules', '100000000000034000');
  txt('UPDATES_CHANNEL_ID', 'groovix-updates', '100000000000034000');
  txt('GIVEAWAY_LOG_CHANNEL_ID', 'giveaway-logs', logs); txt('THREAT_DEFENCE_CHANNEL_ID', 'threat-defence', logs); channel(GIVEAWAYS, 'giveaways', 0, '100000000000034000');
  const stats=cat('STATS_CATEGORY_ID','Server Statistics');
  for(const [key,label] of [['STATS_MEMBERS_CHANNEL_ID','Members'],['STATS_OLD_GEN_CHANNEL_ID','Old Gen Hoster'],['STATS_NEXT_GEN_CHANNEL_ID','Next Gen Hoster'],['STATS_BOTS_CHANNEL_ID','Bots'],['STATS_UNVERIFIED_CHANNEL_ID','Unverified']]) channel(env(key),label+': 0',2,stats);
  const xp = cat('LEVELS_CATEGORY_ID', 'XP Stats');
  txt('LEVELS_CHANNEL_ID', 'groovix-levels', xp); txt('LEVELS_ROADMAP_CHANNEL_ID', 'groovix-roadmap', xp); txt('LEVELS_LEADERBOARD_CHANNEL_ID', 'groovix-leaderboard', xp);
  txt('LEVELS_IMPORT_CHANNEL_ID', 'rankings', xp); txt('SELF_ROLES_CHANNEL_ID', 'roles', '100000000000034000');
  // What Arcane left behind in its rankings channel.
  if (env('LEVELS_IMPORT_CHANNEL_ID')) {
    const arcane = user(ARCANE, 'Arcane', { bot: true });
    for (const [id, level] of [[IDS.MOD, 3], [IDS.MEMBER, 7], [IDS.HOSTER, 11], [IDS.MOD, 4], [IDS.HOSTER, 12]]) {
      S.messages.get(env('LEVELS_IMPORT_CHANNEL_ID')).push(mkMessage(env('LEVELS_IMPORT_CHANNEL_ID'), { content: `<:xbox:100000000000086000> | <@${id}> is climbing the leaderboard — **Level ${level}** unlocked! <a:siren:100000000000071000>` }, [], arcane));
    }
  }
  // The owner's own log channels (v1.7.0): the bot uses them and never creates any.
  for (const [key, name] of [['LOG_MEMBER_CHANNEL_ID', 'member-logs'], ['LOG_ROLE_CHANNEL_ID', 'role-logs'], ['LOG_MESSAGE_CHANNEL_ID', 'message-logs'], ['LOG_CHANNEL_CHANNEL_ID', 'channel-logs'], ['LOG_VOICE_CHANNEL_ID', 'voice-logs'], ['LOG_SERVER_CHANNEL_ID', 'server-logs'], ['LOG_COMMAND_CHANNEL_ID', 'command-logs'], ['GROOVIX_LOG_CHANNEL_ID', 'groovix-security-logs']]) { txt(key, name, logs); const made = S.channels.get(env(key)); if (made) made.permission_overwrites = [{ id: GUILD_ID, type: 0, allow: '0', deny: '1024' }]; }
  txt('SECURITY_LOG_CHANNEL_ID', 'security-log', logs); txt('BACKUP_CHANNEL_ID', 'groovix-backup', logs);
  // Notices: the server's updates channel, and the Xbox Enforcement Notice thread inside the services channel.
  txt('SERVER_UPDATES_CHANNEL_ID', 'updates', '100000000000034000'); txt('XBOX_NOTICE_CHANNEL_ID', 'old-gen-services', '100000000000034000');
  if (env('NOTICE_PING_ROLE_ID') && !S.roles.has(env('NOTICE_PING_ROLE_ID'))) role(env('NOTICE_PING_ROLE_ID'), 'Service Pings', 1);
  if (env('XBOX_NOTICE_THREAD_ID') && env('XBOX_NOTICE_CHANNEL_ID')) {
    channel(env('XBOX_NOTICE_THREAD_ID'), 'XBOX Enforcement Notice', 11, env('XBOX_NOTICE_CHANNEL_ID'), { owner_id: OWNER, message_count: 0, member_count: 1, total_message_sent: 0,
      thread_metadata: { archived: false, auto_archive_duration: 10080, archive_timestamp: new Date().toISOString(), locked: false, create_timestamp: new Date().toISOString() } });
  }
}

// Every custom emoji the bot's code refers to exists in the pretend server (as they do in the real one).
// Any other emoji id on a button is refused, exactly like Discord refuses an emoji the bot can't use.
const KNOWN_EMOJIS = new Map([[SHIELD_EMOJI, { name: 'Groovix_Shield', animated: false }]]);
(function scan(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!['node_modules', 'storage', 'logs', 'tests', 'assets', 'emoji-pack', '.git'].includes(entry.name)) scan(full); continue; }
    if (!/\.(js|json|example)$/.test(entry.name) || entry.name === 'all-emojis.json' || entry.name === 'package-lock.json') continue;
    for (const m of fs.readFileSync(full, 'utf8').matchAll(/<(a?):(\w{2,32}):(\d{17,20})>/g)) KNOWN_EMOJIS.set(m[3], { name: m[2], animated: m[1] === 'a' });
  }
}(path.join(__dirname, '..', '..')));
KNOWN_EMOJIS.set('100000000000175000', { name: 'CrowLove', animated: false }); // a plain server emoji no bot file mentions
const EMOJIS = () => [...KNOWN_EMOJIS].map(([id, e]) => ({ id, name: e.name, animated: e.animated, available: true, roles: [], require_colons: true, managed: false }));
const rawGuild = () => ({
  id: GUILD_ID, name: 'Old Gen / Next Gen Services', icon: null, owner_id: OWNER, features: ['VANITY_URL', 'ENHANCED_ROLE_COLORS', 'ROLE_ICONS'], vanity_url_code: 'xb360',
  roles: [...S.roles.values()], channels: [...S.channels.values()], members: [...S.members.values()], emojis: EMOJIS(), stickers: [],
  presences: [], voice_states: [], threads: [], stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [],
  member_count: S.members.size, premium_tier: 3, premium_subscription_count: 14, preferred_locale: 'en-US', unavailable: false, large: false,
  joined_at: new Date(Date.now() - 90 * 86400000).toISOString(), verification_level: 1, mfa_level: 0, nsfw_level: 0, explicit_content_filter: 0,
  default_message_notifications: 0, system_channel_id: null, system_channel_flags: 0, rules_channel_id: null, public_updates_channel_id: null,
  afk_channel_id: null, afk_timeout: 300, application_id: null, banner: null, splash: null, discovery_splash: null, description: null, max_members: 500000,
});

// ---------- what Discord refuses ----------
const fail = (message) => { const e = new Error(message); e.validation = true; throw e; };
const isUrl = v => typeof v === 'string' && /^(https?:\/\/|attachment:\/\/)\S+$/.test(v);
function checkEmoji(emoji, where) {
  if (!emoji) return;
  if (emoji.id && !EMOJIS().some(e => e.id === String(emoji.id))) fail(`${where}: Invalid emoji (the bot can't use emoji ${emoji.id})`);
  if (!emoji.id && !emoji.name) fail(`${where}: Invalid emoji`);
}
function checkEmbeds(embeds = []) {
  if (embeds.length > 10) fail(`A message can hold 10 embeds, got ${embeds.length}`);
  let total = 0;
  embeds.forEach((e, i) => {
    const at = `embeds[${i}]`;
    const len = v => (v ? String(v).length : 0);
    if (len(e.title) > 256) fail(`${at}.title is ${len(e.title)} characters (limit 256)`);
    if (len(e.description) > 4096) fail(`${at}.description is ${len(e.description)} characters (limit 4096)`);
    if ((e.fields || []).length > 25) fail(`${at} has ${(e.fields || []).length} fields (limit 25)`);
    for (const [n, f] of (e.fields || []).entries()) {
      if (!len(f.name) || len(f.name) > 256) fail(`${at}.fields[${n}].name must be 1-256 characters (got ${len(f.name)})`);
      if (!len(f.value) || len(f.value) > 1024) fail(`${at}.fields[${n}].value must be 1-1024 characters (got ${len(f.value)})`);
      total += len(f.name) + len(f.value);
    }
    if (e.footer && len(e.footer.text) > 2048) fail(`${at}.footer.text too long`);
    if (e.author && len(e.author.name) > 256) fail(`${at}.author.name too long`);
    for (const [k, v] of [['url', e.url], ['image.url', e.image?.url], ['thumbnail.url', e.thumbnail?.url], ['footer.icon_url', e.footer?.icon_url], ['author.icon_url', e.author?.icon_url], ['author.url', e.author?.url]]) {
      if (v !== undefined && v !== null && !isUrl(v)) fail(`${at}.${k}: not a well formed URL (${String(v).slice(0, 60)})`);
    }
    if (e.color !== undefined && e.color !== null && !(Number.isInteger(e.color) && e.color >= 0 && e.color <= 0xffffff)) fail(`${at}.color is not a valid colour`);
    if (!e.title && !e.description && !(e.fields || []).length && !e.image && !e.thumbnail && !e.author && !e.footer) fail(`${at} is empty`);
    total += len(e.title) + len(e.description) + len(e.footer?.text) + len(e.author?.name);
  });
  if (total > 6000) fail(`The embeds add up to ${total} characters (limit 6000)`);
}
function checkComponents(rows = []) {
  if (rows.length > 5) fail(`A message can hold 5 rows of buttons/menus, got ${rows.length}`);
  const seen = new Set();
  rows.forEach((row, r) => {
    if (row.type !== 1) fail(`components[${r}] must be an action row`);
    const items = row.components || [];
    if (!items.length) fail(`components[${r}] is an empty row`);
    const selects = items.filter(c => c.type !== 2);
    if (selects.length && items.length > 1) fail(`components[${r}]: a menu must be alone in its row`);
    if (items.length > 5) fail(`components[${r}] has ${items.length} buttons (limit 5)`);
    for (const c of items) {
      if (c.custom_id !== undefined) {
        if (!c.custom_id.length || c.custom_id.length > 100) fail(`custom_id must be 1-100 characters (got ${c.custom_id.length})`);
        if (seen.has(c.custom_id)) fail(`Two components share the custom_id "${c.custom_id}"`);
        seen.add(c.custom_id);
      }
      if (c.type === 2) {
        if (c.style === 5 ? !isUrl(c.url) : (c.style !== 6 && !c.custom_id)) fail(`components[${r}]: button is missing its ${c.style === 5 ? 'url' : 'custom_id'}`);
        if (!c.label && !c.emoji && c.style !== 6) fail(`components[${r}]: a button needs a label or an emoji`);
        if (c.label && c.label.length > 80) fail(`Button label is ${c.label.length} characters (limit 80)`);
        checkEmoji(c.emoji, `Button "${c.label || c.custom_id}"`);
      } else if (c.type === 3) {
        const options = c.options || [];
        if (!options.length || options.length > 25) fail(`A menu needs 1-25 options, got ${options.length}`);
        const values = new Set();
        for (const o of options) {
          if (!o.label || o.label.length > 100) fail('Menu option label must be 1-100 characters');
          if (!o.value || o.value.length > 100) fail('Menu option value must be 1-100 characters');
          if (o.description && o.description.length > 100) fail(`Menu option description is ${o.description.length} characters (limit 100)`);
          if (values.has(o.value)) fail(`Menu has the value "${o.value}" twice`);
          values.add(o.value);
          checkEmoji(o.emoji, `Menu option "${o.label}"`);
        }
        if (c.placeholder && c.placeholder.length > 150) fail('Menu placeholder is over 150 characters');
        if (c.max_values !== undefined && c.max_values > options.length) fail(`Menu max_values (${c.max_values}) is more than its ${options.length} options`);
      } else if (![5, 6, 7, 8].includes(c.type)) fail(`components[${r}]: component type ${c.type} is not allowed in a message`);
    }
  });
}
function checkMessage(body = {}, files = [], { create = true } = {}) {
  if (body.content && String(body.content).length > 2000) fail(`Message text is ${String(body.content).length} characters (limit 2000)`);
  checkEmbeds(body.embeds || []);
  checkComponents(body.components || []);
  if (files.length > 10) fail(`A message can hold 10 files, got ${files.length}`);
  for (const f of files) if (Buffer.byteLength(f.data) > 10 * 1024 * 1024) fail(`File ${f.name} is over 10 MB`);
  if (create && !body.content && !(body.embeds || []).length && !files.length && !(body.components || []).length && !body.sticker_ids && !body.poll) fail('Cannot send an empty message');
}
function checkModal(data) {
  if (!data.title || data.title.length > 45) fail(`Pop-up title must be 1-45 characters (got ${(data.title || '').length})`);
  if (!data.custom_id || data.custom_id.length > 100) fail('Pop-up custom_id must be 1-100 characters');
  const rows = data.components || [];
  if (!rows.length || rows.length > 5) fail(`A pop-up needs 1-5 fields, got ${rows.length}`);
  for (const row of rows) for (const c of row.components || []) {
    if (c.type !== 4) fail('Only text fields are allowed in this pop-up');
    if (!c.label || c.label.length > 45) fail(`Pop-up field label must be 1-45 characters (got "${c.label}")`);
    if (c.placeholder && c.placeholder.length > 100) fail(`Pop-up placeholder is ${c.placeholder.length} characters (limit 100)`);
    if (c.value && c.value.length > 4000) fail('Pop-up prefilled value is over 4000 characters');
    if (c.max_length !== undefined && (c.max_length < 1 || c.max_length > 4000)) fail('Pop-up max_length must be 1-4000');
    if (c.value && c.max_length && c.value.length > c.max_length) fail(`Pop-up field "${c.label}" is prefilled with more text than it allows`);
  }
}

// ---------- messages ----------
// A picture inside an embed must be named attachment://<file> when the file sits on the same message.
// Pointing at the file's web address instead makes Discord show it twice: in the embed and loose above it.
function checkPictures(msg) {
  for (const e of msg.embeds || []) for (const part of [e.image, e.thumbnail]) {
    if (!part || !part.url) continue;
    if (msg.attachments.some(a => a.url === part.url || String(part.url).split('?')[0] === a.url)) problem(`The picture ${part.url.split('/').pop()} would be shown twice: inside the embed and again as a loose file on the message.`);
    const named = /^attachment:\/\/(.+)$/.exec(part.url);
    if (named && !msg.attachments.some(a => a.filename === named[1])) problem(`The embed points at the file ${named[1]}, which is not on the message, so the picture would be missing.`);
  }
  return msg;
}
function mkMessage(channelId, body = {}, files = [], author, extra = {}) {
  const id = snow();
  const attachments = files.map((f, i) => {
    const aid = snow();
    const bytes = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data);
    if (!bytes.length) problem(`The file ${f.name} was sent empty.`);
    if (/\.pdf$/i.test(f.name) && !(bytes.subarray(0, 5).toString() === '%PDF-' && bytes.subarray(-1024).toString().includes('%%EOF'))) problem(`${f.name} is not a complete PDF.`);
    if (/\.json$/i.test(f.name)) { try { JSON.parse(bytes.toString('utf8')); } catch { problem(`${f.name} is not valid JSON.`); } }
    if (/\.html?$/i.test(f.name) && !/<html/i.test(bytes.toString('utf8'))) problem(`${f.name} is not a complete HTML page.`);
    const url = `https://cdn.discordapp.com/attachments/${channelId}/${aid}/${f.name}`;
    S.files.set(url, Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data));
    return { id: aid, filename: f.name, size: Buffer.byteLength(f.data), url, proxy_url: url, content_type: f.contentType || null, _i: i };
  });
  return checkPictures({
    id, channel_id: channelId, author, content: body.content || '', timestamp: new Date().toISOString(), edited_timestamp: null, tts: false,
    mention_everyone: false, mentions: [], mention_roles: [], attachments, embeds: (body.embeds || []).map(e => ({ type: 'rich', ...e })),
    components: body.components || [], pinned: false, type: 0, flags: body.flags || 0, ...extra,
  });
}
function applyEdit(msg, body = {}, files = []) {
  if (body.content !== undefined) msg.content = body.content || '';
  if (body.embeds !== undefined) msg.embeds = (body.embeds || []).map(e => ({ type: 'rich', ...e }));
  if (body.components !== undefined) msg.components = body.components || [];
  if (body.attachments !== undefined || files.length) {
    const kept = (body.attachments || []).filter(a => a.id && msg.attachments.some(x => x.id === String(a.id))).map(a => msg.attachments.find(x => x.id === String(a.id)));
    const added = mkMessage(msg.channel_id, {}, files, msg.author).attachments;
    msg.attachments = [...(body.attachments === undefined ? msg.attachments : kept), ...added];
  }
  msg.edited_timestamp = new Date().toISOString();
  return checkPictures(msg);
}
const touch = (msg) => { if (msg.components && msg.components.length) S.touched.push(msg); return msg; };

// ---------- gateway events Discord sends after a change ----------
// discord.js keeps what it is handed, so it always gets its own copy (as it would from the network).
const clone = value => JSON.parse(JSON.stringify(value));
const act = (name, data, ...rest) => S.client.actions[name].handle(clone(data), ...rest);
const later = fn => setImmediate(() => { try { fn(); } catch (error) { problem(`Simulator event failed: ${error.stack}`); } });
const shard = { status: 0, id: 0 };
function emitMemberUpdate(id) {
  const m = S.members.get(id); if (!m) return;
  later(() => act('GuildMemberUpdate', { guild_id: GUILD_ID, ...m }, shard));
}
function removeMember(id, { ban = false, by = BOT_ID } = {}) {
  const m = S.members.get(id);
  if (m) { S.members.delete(id); later(() => act('GuildMemberRemove', { guild_id: GUILD_ID, user: m.user }, shard)); }
  later(() => act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: snow(), user_id: by, target_id: id, action_type: ban ? 22 : 20, changes: [] }));
}
function join(id, roles = []) {
  const m = member(id, roles, { joined_at: new Date().toISOString() });
  const guild = S.client.guilds.cache.get(GUILD_ID);
  const added = guild.members._add(clone(m));
  guild.memberCount++;
  S.client.emit(Events.GuildMemberAdd, added);
}
/** Put a member back quietly (after a test kicked or banned them) so the next command has someone to act on. */
function restore(id, roles) {
  S.bans.delete(id);
  const m = member(id, roles);
  S.client.guilds.cache.get(GUILD_ID).members._add(clone(m));
}
function userMessage(channelId, authorId, content, extra = {}) {
  const author = S.users.get(authorId);
  const msg = mkMessage(channelId, { content }, [], author, extra);
  msg.mentions = [...content.matchAll(/<@!?(\d+)>/g)].map(m => S.users.get(m[1])).filter(Boolean).map(u => ({ ...u, member: S.members.has(u.id) ? (({ user: _u, ...rest }) => rest)(S.members.get(u.id)) : undefined }));
  msg.mention_roles = [...content.matchAll(/<@&(\d+)>/g)].map(m => m[1]);
  S.messages.get(channelId).push(msg);
  act('MessageCreate', { ...msg, guild_id: GUILD_ID, member: (({ user: _u, ...rest }) => rest)(S.members.get(authorId)) });
  return msg;
}

// A member adds (or takes back) a reaction. quiet = it was already on the message before the bot was watching.
const reactionKey = (messageId, emoji) => `${messageId}:${emoji}`;
function react(channelId, messageId, userId, emoji = '👍', { remove = false, quiet = false } = {}) {
  const msg = findMessage(channelId, messageId);
  if (!msg) throw new Error(`react: no message ${messageId}`);
  S.reactors = S.reactors || new Map();
  const key = reactionKey(messageId, emoji);
  const who = S.reactors.get(key) || new Set();
  if (remove) who.delete(userId); else who.add(userId);
  S.reactors.set(key, who);
  msg.reactions = (msg.reactions || []).filter(r => r.emoji.name !== emoji);
  if (who.size) msg.reactions.push({ count: who.size, count_details: { burst: 0, normal: who.size }, me: false, me_burst: false, emoji: { id: null, name: emoji }, burst_colors: [] });
  if (quiet) return;
  const base = { user_id: userId, channel_id: channelId, message_id: messageId, guild_id: GUILD_ID, emoji: { id: null, name: emoji }, burst: false, type: 0 };
  if (remove) act('MessageReactionRemove', base);
  else act('MessageReactionAdd', { ...base, message_author_id: msg.author.id, member: { ...S.members.get(userId) } });
}

// ---------- the API ----------
const apiError = (status, code, message, req) => new DiscordAPIError({ code, message }, code, status, req.method, `https://discord.com/api/v10${req.fullRoute}`, { files: req.files, json: req.body });
const findMessage = (channelId, id) => (S.messages.get(channelId) || []).find(m => m.id === id);

const routes = [];
const on = (method, pattern, handler) => routes.push({ method, re: new RegExp(`^${pattern}$`), handler });
const ID = '(\\d+|@me|@original)';

on('POST', `/interactions/${ID}/([^/]+)/callback`, (req, [, token]) => {
  const it = S.interactions.get(token);
  if (!it) throw apiError(404, 10062, 'Unknown interaction', req);
  if (it.acked) throw apiError(400, 40060, 'Interaction has already been acknowledged.', req);
  if (Date.now() - it.at > 3000) { problem(`Answered after ${Date.now() - it.at} ms. Discord gives a command 3 seconds.`); throw apiError(404, 10062, 'Unknown interaction', req); }
  const { type, data = {} } = req.body;
  const files = req.files || [];
  if (type === 9) { checkModal(data); it.modal = data; }
  else if (type === 8) {
    const choices = data.choices || [];
    if (choices.length > 25) fail(`Autocomplete returned ${choices.length} choices (limit 25)`);
    for (const c of choices) if (!String(c.name).length || String(c.name).length > 100 || String(c.value).length > 100) fail(`Autocomplete choice "${String(c.name).slice(0, 40)}" must be 1-100 characters`);
    it.choices = choices;
  } else if (type === 4) { checkMessage(data, files); it.reply = touch(mkMessage(it.channelId, data, files, S.users.get(BOT_ID), { application_id: BOT_ID })); it.ephemeral = !!((data.flags || 0) & 64); }
  else if (type === 5) { it.deferred = true; it.ephemeral = !!((data.flags || 0) & 64); it.reply = mkMessage(it.channelId, { flags: (data.flags || 0) | 128 }, [], S.users.get(BOT_ID)); }
  else if (type === 6) { if (!it.source) fail('Only a button or menu can use a deferred update'); it.reply = it.source; }
  else if (type === 7) { if (!it.source) fail('Only a button or menu can update its message'); checkMessage(data, files, { create: false }); it.reply = touch(applyEdit(it.source, data, files)); }
  else fail(`Unknown interaction response type ${type}`);
  if ((type === 4 || type === 5) && !it.ephemeral) S.messages.get(it.channelId)?.push(it.reply);
  if (it.reply && it.ephemeral) S.hidden.set(it.reply.id, it.reply);
  it.acked = true; it.kind = type;
  if (req.query && req.query.get && req.query.get('with_response') === 'true') return { interaction: { id: it.id, type: it.type }, resource: { type, message: it.reply ? { ...it.reply } : undefined } };
  return null;
});
function interactionMessage(req, token, mid) {
  const it = S.interactions.get(token);
  if (!it.acked) throw apiError(404, 10015, 'Unknown Webhook', req);
  if (mid === '@original') { if (!it.reply) throw apiError(404, 10008, 'Unknown Message', req); return it.reply; }
  const m = (it.followups || []).find(x => x.id === mid) || S.hidden.get(mid) || findMessage(it.channelId, mid);
  if (!m) throw apiError(404, 10008, 'Unknown Message', req);
  return m;
}
on('GET', `/webhooks/${ID}/([^/]+)/messages/${ID}`, (req, [, token, mid]) => {
  if (S.interactions.has(token)) return { ...interactionMessage(req, token, mid) };
  const hook = [...S.webhooks.values()].find(w => w.token === token);
  const m = hook && findMessage(hook.channel_id, mid);
  if (!m) throw apiError(404, 10008, 'Unknown Message', req);
  return { ...m };
});
on('PATCH', `/webhooks/${ID}/([^/]+)/messages/${ID}`, (req, [, token, mid]) => {
  checkMessage(req.body, req.files || [], { create: false });
  if (S.interactions.has(token)) {
    const it = S.interactions.get(token);
    const m = interactionMessage(req, token, mid);
    it.edited = true;
    if (mid === '@original' && it.deferred && it.kind === 5) { it.deferred = false; m.flags &= ~128; if (!req.body.content && !(req.body.embeds || []).length && !(req.files || []).length && !(req.body.components || []).length) fail('Cannot send an empty message'); }
    return { ...touch(applyEdit(m, req.body, req.files || [])) };
  }
  const hook = [...S.webhooks.values()].find(w => w.token === token);
  const m = hook && findMessage(hook.channel_id, mid);
  if (!m || m.webhook_id !== hook.id) throw apiError(404, 10008, 'Unknown Message', req);
  return { ...applyEdit(m, req.body, req.files || []) };
});
on('DELETE', `/webhooks/${ID}/([^/]+)/messages/${ID}`, (req, [, token, mid]) => {
  if (S.interactions.has(token)) {
    const it = S.interactions.get(token);
    const m = interactionMessage(req, token, mid);
    const store = S.messages.get(it.channelId) || [];
    if (store.includes(m)) store.splice(store.indexOf(m), 1);
    S.hidden.delete(m.id); m.deleted = true;
    if (mid === '@original') { it.reply = null; it.deferred = false; }
    return null;
  }
  const hook = [...S.webhooks.values()].find(w => w.token === token);
  const store = hook && S.messages.get(hook.channel_id);
  const m = store && store.find(x => x.id === mid);
  if (!m) throw apiError(404, 10008, 'Unknown Message', req);
  store.splice(store.indexOf(m), 1);
  return null;
});
on('POST', `/webhooks/${ID}/([^/]+)`, (req, [, token]) => {
  checkMessage(req.body, req.files || []);
  if (S.interactions.has(token)) {
    const it = S.interactions.get(token);
    if (!it.acked) throw apiError(404, 10015, 'Unknown Webhook', req);
    it.edited = true;
    if (it.deferred && it.kind === 5) { it.deferred = false; return { ...touch(applyEdit(it.reply, req.body, req.files || [])), flags: it.reply.flags & ~128 }; }
    const hidden = !!((req.body.flags || 0) & 64);
    const m = touch(mkMessage(it.channelId, req.body, req.files || [], S.users.get(BOT_ID), { application_id: BOT_ID }));
    (it.followups = it.followups || []).push(m);
    if (hidden) S.hidden.set(m.id, m); else S.messages.get(it.channelId)?.push(m);
    return { ...m };
  }
  const hook = [...S.webhooks.values()].find(w => w.token === token);
  if (!hook) throw apiError(404, 10015, 'Unknown Webhook', req);
  const name = req.body.username || hook.name;
  if (req.body.username !== undefined && (!name.length || name.length > 80 || /discord|clyde/i.test(name))) fail(`Webhook name "${name}" is not allowed`);
  if (req.body.avatar_url && !/^https?:\/\//.test(req.body.avatar_url)) fail('Webhook avatar_url is not a URL');
  const m = touch(mkMessage(hook.channel_id, req.body, req.files || [], { id: hook.id, username: name, avatar: null, discriminator: '0000', bot: true }, { webhook_id: hook.id, application_id: hook.application_id }));
  S.messages.get(hook.channel_id).push(m);
  return { ...m };
});

// channels + messages
const needChannel = (req, id) => { const c = S.channels.get(id); if (!c) throw apiError(404, 10003, 'Unknown Channel', req); return c; };
on('GET', `/channels/${ID}`, (req, [id]) => ({ ...needChannel(req, id) }));
on('PATCH', `/channels/${ID}`, (req, [id]) => {
  const c = needChannel(req, id);
  if (req.body.name !== undefined && (!req.body.name.length || req.body.name.length > 100)) fail('Channel name must be 1-100 characters');
  if (req.body.topic && req.body.topic.length > 1024) fail('Channel topic is over 1024 characters');
  Object.assign(c, req.body);
  later(() => act('ChannelUpdate', { ...c }));
  return { ...c };
});
on('DELETE', `/channels/${ID}`, (req, [id]) => {
  const c = needChannel(req, id);
  S.channels.delete(id);
  later(() => { act('ChannelDelete', { ...c }); act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: snow(), user_id: BOT_ID, target_id: id, action_type: 12, changes: [] }); });
  return { ...c };
});
on('POST', `/guilds/${ID}/channels`, (req) => {
  const b = req.body;
  if (!b.name || b.name.length > 100) fail('Channel name must be 1-100 characters');
  if (b.topic && b.topic.length > 1024) fail('Channel topic is over 1024 characters');
  if (b.parent_id && !S.channels.has(b.parent_id)) fail('parent_id: unknown category');
  if (b.parent_id && [...S.channels.values()].filter(c => c.parent_id === b.parent_id).length >= 50) fail('Maximum number of channels in category reached (50)');
  for (const o of b.permission_overwrites || []) if (o.type === 0 ? !S.roles.has(o.id) : !S.members.has(o.id)) throw apiError(400, o.type === 0 ? 10011 : 10013, o.type === 0 ? 'Unknown Role' : 'Unknown User', req);
  const c = channel(snow(), b.name.toLowerCase().replace(/\s+/g, '-'), b.type || 0, b.parent_id || null, { topic: b.topic || null, permission_overwrites: (b.permission_overwrites || []).map(o => ({ ...o, allow: String(o.allow || 0), deny: String(o.deny || 0) })) });
  S.created = S.created || []; S.created.push(c.id);
  later(() => act('ChannelCreate', { ...c }));
  return { ...c };
});
on('PUT', `/channels/${ID}/permissions/${ID}`, (req, [id, target]) => {
  const c = needChannel(req, id);
  c.permission_overwrites = c.permission_overwrites.filter(o => o.id !== target).concat([{ id: target, type: req.body.type, allow: String(req.body.allow || 0), deny: String(req.body.deny || 0) }]);
  later(() => act('ChannelUpdate', { ...c }));
  return null;
});
on('DELETE', `/channels/${ID}/permissions/${ID}`, (req, [id, target]) => { const c = needChannel(req, id); c.permission_overwrites = c.permission_overwrites.filter(o => o.id !== target); later(() => act('ChannelUpdate', { ...c })); return null; });
// Private messages: the bot opens a DM with a user, then posts in it. S.dmClosed lists users who cannot be reached.
on('POST', `/users/${ID}/channels`, (req) => {
  const uid = String((req.body || {}).recipient_id || '');
  if (!S.users.has(uid)) throw apiError(400, 10013, 'Unknown User', req);
  S.dms = S.dms || new Map(); S.dmMessages = S.dmMessages || new Map();
  let cid = [...S.dms].find(([, u]) => u === uid)?.[0];
  if (!cid) { cid = snow(); S.dms.set(cid, uid); }
  return { id: cid, type: 1, last_message_id: null, flags: 0, recipients: [{ ...S.users.get(uid) }] };
});
on('POST', `/channels/${ID}/messages`, (req, [id]) => {
  if (S.dms && S.dms.has(id)) {
    const uid = S.dms.get(id);
    if ((S.dmClosed || new Set()).has(uid) || S.users.get(uid).bot) throw apiError(403, 50007, 'Cannot send messages to this user', req);
    checkMessage(req.body, req.files || []);
    const dm = mkMessage(id, req.body, req.files || [], S.users.get(BOT_ID));
    S.dmMessages.set(uid, [...(S.dmMessages.get(uid) || []), dm]);
    return { ...dm, guild_id: undefined };
  }
  const c = needChannel(req, id);
  if (c.type === 4 || c.type === 2 && false) fail('Cannot send messages in this channel');
  checkMessage(req.body, req.files || []);
  const m = touch(mkMessage(id, req.body, req.files || [], S.users.get(BOT_ID)));
  S.messages.get(id).push(m);
  return { ...m };
});
on('GET', `/channels/${ID}/messages`, (req, [id]) => {
  needChannel(req, id);
  const q = req.query && req.query.get ? req.query : new URLSearchParams();
  const limit = Number(q.get('limit') || 50);
  if (limit < 1 || limit > 100) fail(`limit must be 1-100 (got ${limit})`);
  let all = [...S.messages.get(id)].sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));
  if (q.get('before')) all = all.filter(m => BigInt(m.id) < BigInt(q.get('before')));
  if (q.get('after')) all = all.filter(m => BigInt(m.id) > BigInt(q.get('after'))).reverse().slice(0, limit).reverse();
  return all.slice(0, limit).map(m => ({ ...m }));
});
const needMessage = (req, cid, mid) => { needChannel(req, cid); const m = findMessage(cid, mid); if (!m) throw apiError(404, 10008, 'Unknown Message', req); return m; };
on('GET', `/channels/${ID}/messages/${ID}`, (req, [cid, mid]) => ({ ...needMessage(req, cid, mid) }));
on('PATCH', `/channels/${ID}/messages/${ID}`, (req, [cid, mid]) => {
  const m = needMessage(req, cid, mid);
  if (m.author.id !== BOT_ID) throw apiError(403, 50005, 'Cannot edit a message authored by another user', req);
  checkMessage(req.body, req.files || [], { create: false });
  return { ...touch(applyEdit(m, req.body, req.files || [])) };
});
on('DELETE', `/channels/${ID}/messages/${ID}`, (req, [cid, mid]) => {
  const m = needMessage(req, cid, mid);
  const store = S.messages.get(cid); store.splice(store.indexOf(m), 1);
  later(() => act('MessageDelete', { id: mid, channel_id: cid, guild_id: GUILD_ID }));
  return null;
});
on('POST', `/channels/${ID}/messages/bulk-delete`, (req, [cid]) => {
  const ids = req.body.messages || [];
  if (ids.length < 2 || ids.length > 100) fail(`Bulk delete needs 2-100 messages (got ${ids.length})`);
  const store = S.messages.get(cid);
  for (const mid of ids) { const m = store.find(x => x.id === mid); if (m) store.splice(store.indexOf(m), 1); }
  later(() => act('MessageDeleteBulk', { ids, channel_id: cid, guild_id: GUILD_ID }));
  return null;
});
on('PUT', `/channels/${ID}/pins/${ID}`, () => null);
on('PUT', `/channels/${ID}/messages/pins/${ID}`, () => null);
on('PUT', `/channels/${ID}/messages/${ID}/reactions/.+`, () => null);
on('GET', `/channels/${ID}/messages/${ID}/reactions/([^/]+)`, (req, [cid, mid, emoji]) => {
  needMessage(req, cid, mid);
  const q = req.query && req.query.get ? req.query : new URLSearchParams();
  const limit = Number(q.get('limit') || 25);
  if (limit < 1 || limit > 100) fail(`limit must be 1-100 (got ${limit})`);
  let ids = [...((S.reactors || new Map()).get(reactionKey(mid, decodeURIComponent(emoji))) || [])].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  if (q.get('after')) ids = ids.filter(id => BigInt(id) > BigInt(q.get('after')));
  return ids.slice(0, limit).map(id => ({ ...S.users.get(id) }));
});
on('POST', `/channels/${ID}/typing`, () => null);
on('GET', `/channels/${ID}/webhooks`, (req, [cid]) => [...S.webhooks.values()].filter(w => w.channel_id === cid).map(w => ({ ...w })));
on('GET', `/guilds/${ID}/webhooks`, () => [...S.webhooks.values()].map(w => ({ ...w })));
on('POST', `/channels/${ID}/webhooks`, (req, [cid]) => {
  needChannel(req, cid);
  const name = req.body.name || '';
  if (!name.length || name.length > 80 || /discord|clyde/i.test(name)) fail(`Webhook name "${name}" is not allowed`);
  if ([...S.webhooks.values()].filter(w => w.channel_id === cid).length >= 15) throw apiError(400, 30007, 'Maximum number of webhooks reached (15)', req);
  const w = { id: snow(), type: 1, guild_id: GUILD_ID, channel_id: cid, name, avatar: null, token: `whk${snow()}`, application_id: BOT_ID, user: S.users.get(BOT_ID) };
  S.webhooks.set(w.id, w);
  return { ...w };
});
on('GET', `/webhooks/${ID}`, (req, [id]) => { const w = S.webhooks.get(id); if (!w) throw apiError(404, 10015, 'Unknown Webhook', req); return { ...w }; });
on('PATCH', `/webhooks/${ID}`, (req, [id]) => { const w = S.webhooks.get(id); if (!w) throw apiError(404, 10015, 'Unknown Webhook', req); if (req.body.name) w.name = req.body.name; if (req.body.channel_id) w.channel_id = req.body.channel_id; return { ...w }; });
on('PATCH', `/webhooks/${ID}/([^/]+)`, (req, [id]) => { const w = S.webhooks.get(id); if (!w) throw apiError(404, 10015, 'Unknown Webhook', req); if (req.body.name) { if (req.body.name.length > 80 || /discord|clyde/i.test(req.body.name)) fail(`Webhook name "${req.body.name}" is not allowed`); w.name = req.body.name; } return { ...w }; });
on('DELETE', `/webhooks/${ID}(?:/[^/]+)?`, (req, [id]) => { if (!S.webhooks.delete(id)) throw apiError(404, 10015, 'Unknown Webhook', req); return null; });

// members, roles, bans
const needMember = (req, id) => { const m = S.members.get(id); if (!m) throw apiError(404, S.users.has(id) ? 10007 : 10013, S.users.has(id) ? 'Unknown Member' : 'Unknown User', req); return m; };
const botTop = () => Math.max(...S.members.get(BOT_ID).roles.map(r => S.roles.get(r).position));
const topOf = m => Math.max(0, ...m.roles.map(r => (S.roles.get(r) || { position: 0 }).position));
function canAct(req, m) {
  if (m.user.id === OWNER || topOf(m) >= botTop()) throw apiError(403, 50013, 'Missing Permissions', req);
}
on('GET', `/guilds/${ID}/members/${ID}`, (req, [, id]) => ({ ...needMember(req, id) }));
on('GET', `/guilds/${ID}/members`, () => [...S.members.values()].map(m => ({ ...m })));
on('GET', `/guilds/${ID}/members/search`, (req) => [...S.members.values()].filter(m => m.user.username.startsWith(req.query.get('query') || '')).map(m => ({ ...m })));
// The bot adds someone who approved it (OAuth2 guilds.join). A pass in this pretend server reads "pass-<user id>".
on('PUT', `/guilds/${ID}/members/${ID}`, (req, [, id]) => {
  const b = req.body || {};
  if (b.access_token !== `pass-${id}`) throw apiError(403, 50025, 'Invalid OAuth2 access token', req);
  if (S.bans.has(id)) throw apiError(403, 40007, 'The user is banned from this guild.', req);
  if (S.members.has(id)) return null; // already a member: Discord answers 204
  for (const r of b.roles || []) { const ro = S.roles.get(r); if (!ro) throw apiError(400, 10011, 'Unknown Role', req); if (ro.managed || ro.position >= botTop()) throw apiError(403, 50013, 'Missing Permissions', req); }
  if (!S.users.has(id)) user(id, `user${id.slice(-4)}`);
  S.addedBack = (S.addedBack || 0) + 1;
  later(() => join(id, b.roles || []));
  return { ...member(id, b.roles || [], { joined_at: new Date().toISOString() }) };
});
on('PATCH', `/guilds/${ID}/members/${ID}`, (req, [, id]) => {
  const m = needMember(req, id === '@me' ? BOT_ID : id);
  if (id !== '@me' && id !== BOT_ID) canAct(req, m);
  const b = req.body;
  if (b.communication_disabled_until) {
    if (new Date(b.communication_disabled_until).getTime() - Date.now() > 28 * 86400000 + 5000) fail('A timeout can last 28 days at most');
    if (m.roles.some(r => (BigInt(S.roles.get(r).permissions) & 8n) === 8n)) throw apiError(403, 50013, 'Missing Permissions', req);
  }
  if (b.roles) {
    for (const r of b.roles) { const ro = S.roles.get(r); if (!ro) throw apiError(400, 10011, 'Unknown Role', req); if (!m.roles.includes(r) && (ro.managed || ro.position >= botTop())) throw apiError(403, 50013, 'Missing Permissions', req); }
    m.roles = [...b.roles];
  }
  if (b.communication_disabled_until !== undefined) m.communication_disabled_until = b.communication_disabled_until;
  if (b.nick !== undefined) m.nick = b.nick;
  emitMemberUpdate(m.user.id);
  return { ...m };
});
on('PUT', `/guilds/${ID}/members/${ID}/roles/${ID}`, (req, [, id, rid]) => {
  const m = needMember(req, id); const ro = S.roles.get(rid);
  if (!ro) throw apiError(404, 10011, 'Unknown Role', req);
  if (ro.managed || ro.position >= botTop()) throw apiError(403, 50013, 'Missing Permissions', req);
  if (!m.roles.includes(rid)) m.roles.push(rid);
  emitMemberUpdate(id); return null;
});
on('DELETE', `/guilds/${ID}/members/${ID}/roles/${ID}`, (req, [, id, rid]) => {
  const m = needMember(req, id); const ro = S.roles.get(rid);
  if (!ro) throw apiError(404, 10011, 'Unknown Role', req);
  if (ro.managed || ro.position >= botTop()) throw apiError(403, 50013, 'Missing Permissions', req);
  m.roles = m.roles.filter(r => r !== rid);
  emitMemberUpdate(id); return null;
});
on('DELETE', `/guilds/${ID}/members/${ID}`, (req, [, id]) => { canAct(req, needMember(req, id)); removeMember(id); return null; });
on('PUT', `/guilds/${ID}/bans/${ID}`, (req, [, id]) => {
  const m = S.members.get(id);
  if (m) canAct(req, m);
  const seconds = req.body?.delete_message_seconds;
  if (seconds !== undefined && (seconds < 0 || seconds > 604800)) fail(`delete_message_seconds must be 0-604800 (got ${seconds})`);
  if (!S.users.has(id)) user(id, `user${id.slice(-4)}`);
  S.bans.set(id, { user: S.users.get(id), reason: req.reason || null });
  removeMember(id, { ban: true });
  later(() => act('GuildBanAdd', { guild_id: GUILD_ID, user: S.users.get(id) }));
  return null;
});
on('GET', `/guilds/${ID}/bans/${ID}`, (req, [, id]) => { const b = S.bans.get(id); if (!b) throw apiError(404, 10026, 'Unknown Ban', req); return { ...b }; });
on('GET', `/guilds/${ID}/bans`, () => [...S.bans.values()].map(b => ({ ...b })));
on('DELETE', `/guilds/${ID}/bans/${ID}`, (req, [, id]) => { if (!S.bans.delete(id)) throw apiError(404, 10026, 'Unknown Ban', req); later(() => act('GuildBanRemove', { guild_id: GUILD_ID, user: S.users.get(id) })); return null; });
on('GET', `/users/${ID}`, (req, [id]) => {
  if (id === '@me') return { ...S.users.get(BOT_ID) };
  if (!/^9\d{17}$|^\d{17,20}$/.test(id)) throw apiError(404, 10013, 'Unknown User', req);
  return { ...(S.users.get(id) || user(id, `user${id.slice(-4)}`)) };
});
on('GET', `/guilds/${ID}/roles`, () => [...S.roles.values()].map(r => ({ ...r })));
on('POST', `/guilds/${ID}/roles`, (req) => {
  const id = snow(); const b = req.body || {};
  if (b.name && b.name.length > 100) fail('Role name must be 1-100 characters');
  if (S.roles.size >= 250) throw apiError(400, 30005, 'Maximum number of guild roles reached (250)', req);
  const c = b.colors || { primary_color: b.color || 0, secondary_color: null, tertiary_color: null };
  if (c.tertiary_color && !(c.primary_color === 11127295 && c.secondary_color === 16759788 && c.tertiary_color === 16761760)) fail('A role with three colours must use the holographic colours');
  role(id, b.name || 'new role', 1, String(b.permissions || 0), { color: c.primary_color || 0, colors: { primary_color: c.primary_color || 0, secondary_color: c.secondary_color ?? null, tertiary_color: c.tertiary_color ?? null }, mentionable: !!b.mentionable, hoist: !!b.hoist });
  S.rolesCreated = (S.rolesCreated || 0) + 1; later(() => act('GuildRoleCreate', { guild_id: GUILD_ID, role: { ...S.roles.get(id) } })); return { ...S.roles.get(id) };
});
on('GET', `/guilds/${ID}/channels`, () => [...S.channels.values()].map(c => ({ ...c })));
on('GET', `/guilds/${ID}`, () => ({ ...rawGuild(), approximate_member_count: S.members.size, approximate_presence_count: 3, members: undefined, channels: undefined }));
on('GET', `/guilds/${ID}/threads/active`, () => ({ threads: [], members: [] }));
on('GET', `/guilds/${ID}/audit-logs`, () => ({ audit_log_entries: [], users: [], webhooks: [], integrations: [], threads: [], guild_scheduled_events: [], auto_moderation_rules: [], application_commands: [] }));
on('GET', `/guilds/${ID}/invites`, () => []);
on('GET', `/guilds/${ID}/vanity-url`, () => ({ code: 'xb360', uses: 1200 }));
on('GET', `/guilds/${ID}/emojis`, () => EMOJIS());
on('POST', `/guilds/${ID}/emojis`, (req) => {
  const { name, image } = req.body || {};
  if (!/^\w{2,32}$/.test(String(name || ''))) fail(`Emoji name "${name}" must be 2-32 letters, numbers or underscores`);
  const m = /^data:image\/(png|gif|jpe?g|webp);base64,(.+)$/.exec(String(image || ''));
  if (!m) fail('An emoji needs its picture as a data: URI');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > 256 * 1024) fail('An emoji picture can be 256 KB at most');
  if (bytes.subarray(1, 4).toString('latin1') !== 'PNG') fail('A still emoji picture must be a PNG');
  if (KNOWN_EMOJIS.size >= 250) throw apiError(400, 30008, 'Maximum number of emojis reached (250)', req);
  const id = snow();
  KNOWN_EMOJIS.set(id, { name, animated: false }); S.serverEmojis.set(id, { name, animated: false }); S.serverEmojiUploads = (S.serverEmojiUploads || 0) + 1;
  return EMOJIS().find(e => e.id === id);
});
on('PATCH', `/guilds/${ID}/roles/${ID}`, (req, [, rid]) => {
  const ro = S.roles.get(rid);
  if (!ro) throw apiError(404, 10011, 'Unknown Role', req);
  if (ro.managed || ro.position >= botTop()) throw apiError(403, 50013, 'Missing Permissions', req);
  const b = req.body || {};
  if (b.icon !== undefined && b.icon !== null) {
    const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/.exec(String(b.icon));
    if (!m) fail('A role icon needs its picture as a data: URI');
    if (Buffer.from(m[2], 'base64').length > 256 * 1024) fail('A role icon can be 256 KB at most');
    ro.icon = `icon${rid.slice(-6)}`; S.roleIcons = (S.roleIcons || 0) + 1; S.roleIconsByRole=S.roleIconsByRole||{}; S.roleIconsByRole[rid]=(S.roleIconsByRole[rid]||0)+1;
  }
  if (b.name !== undefined) ro.name = b.name;
  if (b.permissions !== undefined && b.permissions !== null) ro.permissions = String(b.permissions);
  later(() => act('GuildRoleUpdate', { guild_id: GUILD_ID, role: { ...ro } }));
  return { ...ro };
});
// Deleting a server emoji: it is gone for good (also after the simulator restarts) and Discord tells the bot.
on('DELETE', `/guilds/${ID}/emojis/${ID}`, (req, [, id]) => {
  if (!KNOWN_EMOJIS.has(id)) throw apiError(404, 10014, 'Unknown Emoji', req);
  KNOWN_EMOJIS.delete(id); S.serverEmojis.delete(id); S.deletedEmojis.set(id, true); S.serverEmojiDeletes = (S.serverEmojiDeletes || 0) + 1;
  later(() => act('GuildEmojisUpdate', { guild_id: GUILD_ID, emojis: EMOJIS() }));
  return undefined;
});
on('GET', `/guilds/${ID}/emojis/${ID}`, (req, [, id]) => { const e = EMOJIS().find(x => x.id === id); if (!e) throw apiError(404, 10014, 'Unknown Emoji', req); return e; });
// The bot's own emoji collection (application emojis): where it keeps copies of emojis from servers it is not in.
const appEmoji = e => ({ id: e.id, name: e.name, animated: e.animated, available: true, roles: [], require_colons: true, managed: false, user: S.users.get(BOT_ID) });
on('GET', `/applications/${ID}/emojis`, () => ({ items: [...S.appEmojis.values()].map(appEmoji) }));
on('POST', `/applications/${ID}/emojis`, (req) => {
  const { name, image } = req.body || {};
  if (!/^\w{2,32}$/.test(String(name || ''))) fail(`Emoji name "${name}" must be 2-32 letters, numbers or underscores`);
  // discord.js labels every uploaded picture image/jpg; Discord looks at the picture itself.
  const m = /^data:image\/(png|gif|jpe?g|webp);base64,(.+)$/.exec(String(image || ''));
  if (!m) fail('An emoji needs its picture as a data: URI');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > 256 * 1024) fail('An emoji picture can be 256 KB at most');
  const isGif = bytes.subarray(0, 3).toString('latin1') === 'GIF';
  if (!isGif && bytes.subarray(1, 4).toString('latin1') !== 'PNG') fail('An emoji picture must be a PNG or a GIF');
  if (S.appEmojis.size >= 2000) throw apiError(400, 30008, 'Maximum number of emojis reached (2000)', req);
  if ([...S.appEmojis.values()].some(e => e.name === name)) throw apiError(400, 50035, 'Invalid Form Body: name already taken', req);
  const e = { id: snow(), name, animated: isGif };
  S.appEmojis.set(e.id, e); S.appEmojiUploads = (S.appEmojiUploads || 0) + 1;
  return appEmoji(e);
});
on('GET', `/applications/${ID}`, () => ({ id: BOT_ID, name: 'Groovix', flags: 0, owner: S.users.get(OWNER) }));
on('GET', '/oauth2/applications/@me', () => ({ id: BOT_ID, name: 'Groovix', flags: 0, owner: S.users.get(OWNER) }));
on('GET', '/users/@me/guilds', () => [{ id: GUILD_ID, name: 'Old Gen / Next Gen Services', owner: false, permissions: '8', features: [] }]);
on('PATCH', '/users/@me', (req) => ({ ...S.users.get(BOT_ID) }));
// The bot writing its own bio. Discord allows 400 characters.
on('PATCH', '/applications/@me', (req) => {
  const description = req.body && req.body.description;
  if (typeof description !== 'string') throw apiError(400, 50035, 'Invalid Form Body: description', req);
  if ([...description].length > 400) throw apiError(400, 50035, 'Invalid Form Body: description must be 400 or fewer in length', req);
  S.bio = description; S.bioWrites = (S.bioWrites || 0) + 1;
  return { id: BOT_ID, name: 'Groovix', flags: 0, description, owner: S.users.get(OWNER) };
});
const putCommands = (req) => {
  const body = req.body || [];
  if (body.length > 100) fail(`Discord allows 100 slash commands, got ${body.length}`);
  const names = new Set();
  for (const c of body) { if (names.has(c.name)) fail(`Slash command /${c.name} is registered twice`); names.add(c.name); }
  // Discord's own rules for a command (a doubled option name, a long description...): the whole list is refused.
  for (const c of body) { const found = require('../../utils/commandCheck').problems(c); if (found.length) { problem(`Discord would refuse the command list: ${found[0]}`); fail(`Invalid Form Body: ${found[0]}`); } }
  S.registered = (S.registered || 0) + body.length;
  S.registeredNames = [...new Set([...(S.registeredNames || []), ...body.map(c => c.name)])];
  return body.map(c => ({ ...c, id: snow(), application_id: BOT_ID, version: snow() }));
};
on('PUT', `/applications/${ID}/commands`, putCommands);
on('POST', `/applications/${ID}/commands`, (req) => ({ ...req.body, id: snow(), application_id: BOT_ID, version: snow() }));
on('POST', `/applications/${ID}/guilds/${ID}/commands`, (req) => ({ ...req.body, id: snow(), application_id: BOT_ID, version: snow() }));
on('PUT', `/applications/${ID}/guilds/${ID}/commands`, putCommands);
on('GET', `/applications/${ID}/guilds/${ID}/commands`, () => []);
on('GET', `/applications/${ID}/guilds/${ID}/commands/permissions`, () => []);
on('GET', `/applications/${ID}/commands`, () => []);
on('GET', '/gateway/bot', () => ({ url: 'wss://sim.invalid', shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 } }));

REST.prototype.queueRequest = async function queueRequest(req) {
  const route = decodeURIComponent(req.fullRoute);
  S.inFlight++; S.lastCall = Date.now();
  S.calls.push(`${req.method} ${route}`);
  try {
    await new Promise(resolve => setImmediate(resolve)); // answers never arrive in the same tick on the real API either
    if (req.reason && req.reason.length > 512) fail(`Audit log reason is ${req.reason.length} characters (limit 512)`);
    const body = req.body === undefined ? undefined : JSON.parse(JSON.stringify(req.body));
    const files = (req.files || []).map(f => ({ name: f.name, data: f.data, contentType: f.contentType }));
    const found = routes.find(r => r.method === req.method && r.re.test(route));
    if (!found) { problem(`The simulator has no answer for ${req.method} ${route}`); throw apiError(404, 0, '404: Not Found (not simulated)', req); }
    let result;
    try {
      result = found.handler({ ...req, body, files }, route.match(found.re).slice(1));
    } catch (error) {
      if (!error.validation) throw error;
      problem(`Discord would reject ${req.method} ${route}: ${error.message}`);
      throw apiError(400, 50035, `Invalid Form Body: ${error.message}`, req);
    }
    if (result === null || result === undefined) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } });
  } finally { S.inFlight--; S.lastCall = Date.now(); }
};

// Asking Discord for the whole member list goes over the gateway; answer from the pretend server instead.
GuildMemberManager.prototype._fetchMany = async function fetchMany() {
  for (const m of S.members.values()) this._add({ ...m });
  return this.cache;
};

// File downloads (avatars for the PDFs, uploaded webhook images, the backup file).
const axios = require('axios');
axios.get = async (url, options = {}) => {
  S.calls.push(`DOWNLOAD ${url.split('?')[0]}`);
  const stored = S.files.get(url.split('?')[0]) || S.files.get(url);
  const GIF = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.alloc(32)]);
  const data = stored || (/\/emojis\/\d+\.gif/.test(url) ? GIF : null) || (/\.(png|jpe?g|webp|gif)/i.test(url) || /avatars|embed\/avatars/.test(url) ? PNG : null);
  if (!data) { const e = new Error('Request failed with status code 404'); e.response = { status: 404 }; throw e; }
  if (options.maxContentLength && data.length > options.maxContentLength) throw new Error(`maxContentLength size of ${options.maxContentLength} exceeded`);
  const headers = { 'content-type': /\.json/i.test(url) ? 'application/json' : /\.gif/i.test(url) ? 'image/gif' : 'image/png', 'content-length': String(data.length) };
  return { status: 200, headers, data: options.responseType === 'arraybuffer' ? data : data.toString('utf8') };
};

// Logging in: instead of opening a connection, hand the bot the pretend server and say "ready".
Client.prototype.login = async function login(token) {
  this.token = token; this.rest.setToken(token);
  S.client = this;
  this.user = new ClientUser(this, S.users.get(BOT_ID));
  this.users.cache.set(this.user.id, this.user);
  // The status: what is shown is remembered, and checked against Discord's rules for an activity.
  S.statuses = [];
  this.user.setPresence = (presence) => {
    const a = presence && presence.activities && presence.activities[0];
    if (!a) S.problem('The bot set a status with no activity.');
    else {
      const text = a.type === 4 ? a.state : a.name;
      if (!text || [...String(text)].length > 128) S.problem(`A status line is empty or over 128 characters: ${text}`);
      if (a.type === 1 && !/^https:\/\/(www\.)?(twitch\.tv|youtube\.com)\//.test(a.url || '')) S.problem('A LIVE status was set without a Twitch or YouTube link.');
      if (a.type === 3) S.problem(`The status used Discord's own "Watching" activity, which takes the bubble off the avatar: ${text}`);
      if (![1, 4].includes(a.type)) S.problem(`Unexpected status type ${a.type}.`);
      S.statuses.push({ type: a.type, text: String(text), at: Date.now() });
    }
    return this.user.presence;
  };
  this.user.setActivity = () => this.user.presence;
  this.application = new ClientApplication(this, { id: BOT_ID, flags: 0 });
  this.guilds._add(clone(rawGuild()));
  this.readyTimestamp = Date.now();
  this.ws.status = discord.Status.Ready;
  setImmediate(() => { this.emit(Events.ClientReady, this); if (S.onReady) S.onReady(this); });
  return token;
};

// The pretend server is kept between runs (like the real one is), so a restart finds its old messages again.
const stateFile = process.env.SIM_STATE;
function saveState() {
  if (!stateFile) return;
  const maps = {};
  for (const key of ['users', 'members', 'roles', 'channels', 'messages', 'bans', 'webhooks', 'appEmojis', 'serverEmojis', 'deletedEmojis']) maps[key] = [...S[key]];
  maps.files = [...S.files].map(([url, data]) => [url, Buffer.from(data).toString('base64')]);
  fs.writeFileSync(stateFile, JSON.stringify(maps));
}
if (stateFile && fs.existsSync(stateFile)) {
  const maps = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  for (const key of ['users', 'members', 'roles', 'channels', 'messages', 'bans', 'webhooks', 'appEmojis', 'serverEmojis', 'deletedEmojis']) S[key] = new Map(maps[key] || []);
  for (const id of S.deletedEmojis.keys()) KNOWN_EMOJIS.delete(id); // emojis the bot replaced earlier stay gone
  S.files = new Map(maps.files.map(([url, data]) => [url, Buffer.from(data, 'base64')]));
  for (const [id, e] of S.serverEmojis) KNOWN_EMOJIS.set(id, e); // emojis the bot uploaded to the server earlier
} else build();

/** One of Discord's own notices, such as "X pinned a message to this channel" (type 6). */
function systemMessage(channelId, authorId, type, about) {
  const msg = mkMessage(channelId, {}, [], S.users.get(authorId), { type, ...(about ? { message_reference: { message_id: about, channel_id: channelId, guild_id: GUILD_ID } } : {}) });
  S.messages.get(channelId).push(msg);
  act('MessageCreate', { ...msg, guild_id: GUILD_ID, member: (({ user: _u, ...rest }) => rest)(S.members.get(authorId)) });
  return msg;
}
/** A member starts boosting: Discord sets the date and gives them the Server Booster role. */
function boost(id) {
  const m = S.members.get(id);
  m.premium_since = new Date().toISOString();
  if (!m.roles.includes(BOOSTER_ROLE)) m.roles.push(BOOSTER_ROLE);
  emitMemberUpdate(id);
}
Object.assign(S, { ARCANE, systemMessage, clone, act, boost, saveState, snow, oldSnow, user, member, join, restore, removeMember, userMessage, mkMessage, problem, emitMemberUpdate, shard, react });
module.exports = S;
