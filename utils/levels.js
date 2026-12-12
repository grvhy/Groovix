// Levels (replaces Arcane). Every message a member sends earns XP, at most once a minute; XP becomes levels,
// and every 5 levels (5 to 100) unlocks the next name-colour role from data/level-tiers.json.
//  - Saved in storage/levels.json through utils/store.js, so nothing resets on a restart or an update, and it
//    is part of the Discord backup.
//  - Server boosters earn more: x1.5 on weekdays and x2.5 at weekends.
//  - A member can opt out (button under the roadmap, /levels opt out, or the "XP & Level Exempt" role): no XP, no
//    level-up messages, and they are left off the leaderboard. What they earned before is kept.
//  - /leveladmin import reads the level roles members already hold and the old Arcane level-up messages, so nobody
//    starts again from zero. It only ever raises a member, never lowers.
//  - Reactions are counted as well (one per reaction a member adds, taken off again when they remove it) for the
//    Reactions leaderboard. /leveladmin import counts the reactions already on the server's messages.
//  - Roles, badge emojis and role icons a server does not have yet are made by the bot. Starting the level
//    system never adds anyone to a level role or removes anyone from one.
const path = require('path');
const { PermissionsBitField, ChannelType, EmbedBuilder } = require('discord.js');
const store = require('./store');
const Roster = require('./roster');

const P = PermissionsBitField.Flags;
const TIERS = require('../data/level-tiers.json').tiers;
const STORE = 'levels';
const MAX_LEVEL = 100;
const HOLO = { primaryColor: 11127295, secondaryColor: 16759788, tertiaryColor: 16761760 }; // Discord's fixed holographic style

const env = (key, fallback = '') => (process.env[key] || fallback).trim();
const number = (key, fallback) => { const typed = env(key); const n = Number(typed); return typed !== '' && Number.isFinite(n) && n >= 0 ? n : fallback; };
const ids = text => String(text || '').split(',').map(s => s.trim()).filter(Boolean);
const enabled = () => env('LEVELS', 'on').toLowerCase() !== 'off';
// Older host configurations sometimes pointed level-up messages at the Arcane import/history channel.
// Keep that channel for history only; send new announcements to Groovix-Levels.
const channelId = () => { const id=env('LEVELS_CHANNEL_ID','100000000000169000'); return id==='100000000000107000' ? '100000000000169000' : id; };
const roadmapChannelId = () => env('LEVELS_ROADMAP_CHANNEL_ID', '100000000000171000');
const leaderboardChannelId = () => env('LEVELS_LEADERBOARD_CHANNEL_ID', '100000000000170000');
const importChannelId = () => env('LEVELS_IMPORT_CHANNEL_ID', '100000000000107000');
const xpMin = () => Math.max(1, Math.round(number('LEVEL_XP_MIN', 15)));
const xpMax = () => Math.max(xpMin(), Math.round(number('LEVEL_XP_MAX', 25)));
const cooldownMs = () => number('LEVEL_XP_COOLDOWN_SECONDS', 60) * 1000;
const boostWeekday = () => Math.max(1, number('LEVEL_BOOST_WEEKDAY', 1.5));
const boostWeekend = () => Math.max(1, number('LEVEL_BOOST_WEEKEND', 2.5));
const LOGO = () => env('LEVEL_UP_EMOJI', '<a:OGServices_Logo:100000000000075000>');
// Channels where writing earns nothing: the spam trap, the verify channel and anything listed in .env.
const ignoredChannels = () => new Set([env('HONEYPOT_CHANNEL_ID', '100000000000106000'), env('VERIFY_CHANNEL_ID', '100000000000063000'), ...ids(process.env.LEVEL_IGNORE_CHANNEL_IDS)]);

// ---- the maths: level L needs 50 x L x L XP in total (level 5 = 1,250, level 100 = 500,000) ----
const xpFor = level => 50 * level * level;
function levelOf(xp) {
  let level = Math.floor(Math.sqrt(Math.max(0, Number(xp) || 0) / 50));
  while (xpFor(level + 1) <= xp) level++;
  while (level > 0 && xpFor(level) > xp) level--;
  return Math.min(MAX_LEVEL, level);
}
const tierFor = level => [...TIERS].reverse().find(t => t.level <= level) || null;
const nextTier = level => TIERS.find(t => t.level > level) || null;
const roleName = tier => `${tier.name} | Level ${tier.level}`;

// ---- saved data ----
let data = null;
let saveTimer = null;
let boardDirty = false;
function load() {
  if (!data) {
    const saved = store.read(STORE, () => ({}));
    data = saved && typeof saved === 'object' ? saved : {};
    if (!data.users || typeof data.users !== 'object') data.users = {};
    if (!data.roles || typeof data.roles !== 'object') data.roles = {};
  }
  return data;
}
function flush() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!data || !data.unsaved) return;
  delete data.unsaved;
  try { store.write(STORE, data); } catch (error) { data.unsaved = true; try { require('./logger').botLog('WARN', `Levels could not be saved: ${error.message}`); } catch { /* no logger */ } }
}
// Chat can be busy, so XP is written to disk a few seconds after it changes (and always when the bot stops).
function save({ now = false } = {}) {
  load().unsaved = true;
  boardDirty = true;
  if (now) return flush();
  if (!saveTimer) { saveTimer = setTimeout(flush, 5000); if (saveTimer.unref) saveTimer.unref(); }
  return undefined;
}
const takeBoardDirty = () => { const was = boardDirty; boardDirty = false; return was; };
const markBoardDirty = () => { boardDirty = true; };
// How the last redraw of the kept leaderboard message went (/healthcheck reports a redraw that keeps failing).
const boardState = { okAt: 0, error: '', errorAt: 0 };
const boardDrawn = (error = null) => { if (error) { boardState.error = String(error.message || error); boardState.errorAt = Date.now(); } else { boardState.okAt = Date.now(); boardState.error = ''; } };
const boardStatus = () => ({ ...boardState });

// Weekly and monthly boards: XP earned since Monday, and since the 1st (UTC).
function periodKeys(now = Date.now()) {
  const d = new Date(now);
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
  return { week: monday.toISOString().slice(0, 10), month: d.toISOString().slice(0, 7) };
}
function record(userId, { create = false } = {}) {
  const users = load().users;
  if (!users[userId] && create) users[userId] = { xp: 0, msgs: 0 };
  return users[userId] || null;
}
const profile = (userId) => {
  const r = record(userId) || { xp: 0, msgs: 0 };
  const level = levelOf(r.xp);
  return { xp: r.xp || 0, msgs: r.msgs || 0, reacts: r.reacts || 0, level, out: !!r.out, into: (r.xp || 0) - xpFor(level), need: xpFor(level + 1) - xpFor(level), tier: tierFor(level), next: nextTier(level) };
};

// Adds XP to a member's total. Returns the level before and after.
function addXp(userId, amount, { message = false, now = Date.now() } = {}) {
  const r = record(userId, { create: true });
  const before = levelOf(r.xp);
  const gain = Math.max(0, Math.round(amount));
  r.xp = Math.min(xpFor(MAX_LEVEL) * 4, (r.xp || 0) + gain);
  if (message) r.msgs = (r.msgs || 0) + 1;
  const keys = periodKeys(now);
  if (r.wk !== keys.week) { r.wk = keys.week; r.wxp = 0; }
  if (r.mo !== keys.month) { r.mo = keys.month; r.mxp = 0; }
  r.wxp = (r.wxp || 0) + gain; r.mxp = (r.mxp || 0) + gain;
  save();
  return { gain, xp: r.xp, before, after: levelOf(r.xp) };
}
// Puts a member exactly on a level (admin command), or at least on it (import: never lowers anyone).
function setLevel(userId, level, { atLeast = false } = {}) {
  const target = Math.max(0, Math.min(MAX_LEVEL, Math.floor(level)));
  const r = record(userId, { create: true });
  const before = levelOf(r.xp);
  if (atLeast && r.xp >= xpFor(target)) return { before, after: before, changed: false };
  r.xp = xpFor(target);
  save();
  return { before, after: target, changed: before !== target };
}
// ---- reactions ----
// One reaction added = +1, one taken back = -1 (never below zero), so adding and removing the same emoji gains nothing.
function addReaction(userId, delta = 1) {
  const existing = record(userId);
  if (!existing && delta <= 0) return 0;
  const r = existing || record(userId, { create: true });
  r.reacts = Math.max(0, (r.reacts || 0) + delta);
  save();
  return r.reacts;
}
// Puts a member's reaction count on a number (admin command), or at least on it (import: never lowers anyone).
function setReactions(userId, count, { atLeast = false } = {}) {
  const target = Math.max(0, Math.floor(Number(count) || 0));
  const r = record(userId, { create: true });
  const before = r.reacts || 0;
  if (atLeast && before >= target) return { before, after: before, changed: false };
  r.reacts = target;
  save();
  return { before, after: target, changed: before !== target };
}
async function onReaction(reaction, user, delta) {
  if (!enabled() || !reaction || !user) return null;
  const message = reaction.message;
  const guild = message && message.guild;
  if (!guild || ignoredChannels().has(message.channelId)) return null;
  let who = user;
  if (who.partial) { try { who = await who.fetch(); } catch { return null; } }
  if (who.bot) return null;
  const member = guild.members.cache.get(who.id);
  if (member ? isOut(member) : (record(who.id) || {}).out) return null;
  return addReaction(who.id, delta);
}
function reset(userId) {
  const users = load().users;
  if (!users[userId]) return false;
  delete users[userId];
  save({ now: true });
  return true;
}

// ---- boosters ----
function isWeekend(now = Date.now()) {
  const day = zone => new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short' }).format(new Date(now));
  let name;
  try { name = day(env('FOOTER_TIMEZONE') || 'Europe/London'); } catch { name = day('Europe/London'); }
  return name === 'Sat' || name === 'Sun';
}
const isBooster = member => !!(member && (member.premiumSinceTimestamp || member.premiumSince));
const multiplier = (member, now = Date.now()) => (isBooster(member) ? (isWeekend(now) ? boostWeekend() : boostWeekday()) : 1);

// ---- opting out ----
function exemptRole(guild) {
  const id = env('LEVEL_EXEMPT_ROLE_ID');
  // The ID first; a server where that role does not exist (a rebuilt or backup server) falls back to the name.
  const byId = id && guild.roles.cache.get(id);
  if (byId) return byId;
  return guild.roles.cache.find(r => /^xp\s*(&|and)\s*level\s*exempt$/i.test(r.name)) || null;
}
function isOut(member) {
  if (!member) return false;
  if ((record(member.id) || {}).out) return true;
  const role = member.guild ? exemptRole(member.guild) : null;
  return !!(role && member.roles?.cache?.has(role.id));
}
// Switches a member's XP off or on. The saved choice is what counts; the exempt role is kept in step when it exists.
async function setOut(member, out) {
  const r = record(member.id, { create: true });
  if (out) r.out = true; else delete r.out;
  save({ now: true });
  const role = exemptRole(member.guild);
  if (role && role.editable !== false && !role.managed) {
    try {
      if (out && !member.roles.cache.has(role.id)) await member.roles.add(role.id, 'Opted out of XP and levels');
      if (!out && member.roles.cache.has(role.id)) await member.roles.remove(role.id, 'Opted back in to XP and levels');
    } catch { /* the saved choice still applies */ }
  }
  return out;
}

// ---- roles, emojis and role icons ----
function roleFor(tier, guild) {
  const saved = load().roles[tier.level];
  return (saved && guild.roles.cache.get(saved)) || (tier.roleId && guild.roles.cache.get(tier.roleId))
    || guild.roles.cache.find(r => r.name.toLowerCase() === roleName(tier).toLowerCase()) || null;
}
const canGive = (guild, role) => !!role && !role.managed && !!guild.members.me && guild.members.me.roles.highest.comparePositionTo(role) > 0;
const appEmojiName = tier => `gx_lvl${tier.level}`;
function emojiFor(tier, guild) {
  const want = tier.emoji && /:(\d+)>$/.exec(tier.emoji);
  const inGuild = (want && guild.emojis?.cache?.get(want[1])) || guild.emojis?.cache?.find?.(e => e.name === tier.emojiName && e.available !== false);
  const own = inGuild || guild.client?.application?.emojis?.cache?.find?.(e => e.name === appEmojiName(tier));
  return own ? `<${own.animated ? 'a' : ''}:${own.name}:${own.id}>` : '';
}
// A button can only carry an emoji the bot can use; anything else falls back to a plain one.
function usableEmoji(guild, markup, fallback) {
  const m = /^<(a?):(\w+):(\d+)>$/.exec(String(markup || ''));
  if (!m) return markup || fallback;
  const pools = [guild.emojis?.cache, guild.client?.emojis?.cache, guild.client?.application?.emojis?.cache].filter(Boolean);
  return pools.some(pool => pool.get?.(m[3])) ? markup : fallback;
}

let emojisListed = false;
// Discord limits how fast emojis may be made. A wait longer than this is treated as "not now", so start-up
// and the roadmap never hang on it.
const WAIT = 'Discord is making me wait before more emojis can be added';
const within = (job, ms = 20000) => Promise.race([job, new Promise((_, reject) => { const t = setTimeout(() => reject(new Error(WAIT)), ms); if (t.unref) t.unref(); })]);
const badgeFile = tier => path.join(__dirname, '..', 'assets', 'levels', `lvl${String(tier.level).padStart(2, '0')}.png`);
// Static emoji slots by boost level (animated emojis have their own).
const emojiSlots = guild => [50, 100, 150, 250][guild.premiumTier] || 50;
// Makes the badge emoji of every tier that has none: uploaded to the server when the bot may and a slot is
// free, otherwise copied into the bot's own emoji collection (which takes no server slot). Once each.
async function makeEmojis(guild) {
  const added = []; const failed = []; const own = [];
  const missing = TIERS.filter((tier) => {
    const want = tier.emoji && /:(\d+)>$/.exec(tier.emoji);
    return !((want && guild.emojis.cache.get(want[1])) || guild.emojis.cache.find(e => e.name === tier.emojiName && e.available !== false));
  });
  if (!missing.length) return { added, own, failed };
  const manager = guild.client?.application?.emojis;
  const mayUpload = typeof guild.emojis.create === 'function' && !!guild.members.me?.permissions?.has(P.ManageGuildExpressions);
  if (manager && typeof manager.fetch === 'function' && !emojisListed) { try { await manager.fetch(); emojisListed = true; } catch { /* use what is in memory */ } }
  for (const tier of missing) {
    if (manager?.cache?.some(e => e.name === appEmojiName(tier))) continue;
    if (mayUpload && guild.emojis.cache.filter(e => !e.animated).size < emojiSlots(guild)) {
      try { await within(guild.emojis.create({ attachment: badgeFile(tier), name: tier.emojiName, reason: 'Groovix level badge' })); added.push(tier.level); continue; } catch { /* fall back to the bot's own collection */ }
    }
    if (!manager || typeof manager.create !== 'function') { failed.push(`${tier.level}: no emoji slot and no emoji collection`); continue; }
    try { await within(manager.create({ attachment: badgeFile(tier), name: appEmojiName(tier) })); own.push(tier.level); } catch (error) { failed.push(`${tier.level}: ${error.message}`); }
  }
  return { added, own, failed };
}
// Which tiers have no badge emoji the bot can show right now.
const withoutBadge = guild => TIERS.filter(tier => !emojiFor(tier, guild));
// Reads the server's emojis and the bot's own collection again, then makes whatever badge is still missing.
// Used after the pictures were swapped and when an emoji is added to or removed from the server.
async function repairNow(guild) {
  try { if (typeof guild.emojis?.fetch === 'function') await within(guild.emojis.fetch(), 15000); } catch { /* use what is in memory */ }
  const manager = guild.client?.application?.emojis;
  if (manager && typeof manager.fetch === 'function') { try { await within(manager.fetch(), 15000); emojisListed = true; } catch { /* use what is in memory */ } }
  const before = withoutBadge(guild).map(t => t.level);
  const made = before.length ? await makeEmojis(guild) : { added: [], own: [], failed: [] };
  return { before, ...made, missing: withoutBadge(guild).map(t => t.level) };
}
// The badge pictures change now and then (80 to 100 in v1.6.3; in v1.6.4 the numbers on all twenty are set in
// Montserrat ExtraBold). This swaps the old pictures for the new ones, once: the badge emoji (in the server or in the bot's own
// collection) and the role icon. Spare copies of a badge emoji are removed so there is one of each.
// Only pictures are touched: no role is deleted and nobody is added to or removed from a role.
// LEVEL_BADGE_REPLACE=off leaves emojis a person uploaded alone (only the bot's own are swapped).
const BADGE_SET = '1.6.4';
const replaceAll = () => env('LEVEL_BADGE_REPLACE', 'on').toLowerCase() !== 'off';
async function swapBadges(guild) {
  const d = load();
  if (!d.badgeSets || typeof d.badgeSets !== 'object') d.badgeSets = {};
  // No levels saved yet means no older version ever ran here: every picture was just made from the new files.
  const hasOld = TIERS.some((t) => { const m = t.emoji && /:(\d+)>$/.exec(t.emoji); return m && guild.emojis?.cache?.get?.(m[1]); });
  if (!d.badgeSets[guild.id] && !Object.keys(d.users || {}).length && !hasOld) { d.badgeSets[guild.id] = { set: BADGE_SET }; save(); return { done: [], failed: [], skipped: true }; }
  const seen = d.badgeSets[guild.id] || {};
  if (seen.set === BADGE_SET || (seen.tries || 0) >= 5) return { done: [], failed: [], skipped: true };
  const done = []; const failed = [];
  const manager = guild.client?.application?.emojis;
  if (manager && typeof manager.fetch === 'function') { try { await manager.fetch(); emojisListed = true; } catch { /* use what is in memory */ } }
  const me = guild.client.user.id;
  const mayManage = !!guild.members.me?.permissions?.has(P.ManageGuildExpressions);
  // On a first install the bot has only just made the 80 to 100 badges from the new pictures.
  const upToDate = !d.badgeSets[guild.id] && !Object.keys(d.users || {}).length;
  for (const tier of TIERS.filter(t => !upToDate || t.level <= 75)) {
    try {
      const own = manager?.cache?.find?.(e => e.name === appEmojiName(tier));
      if (own && typeof manager.delete === 'function' && typeof manager.create === 'function') {
        await manager.delete(own.id);
        await manager.create({ attachment: badgeFile(tier), name: appEmojiName(tier) });
      }
      const wanted = tier.emoji && /:(\d+)>$/.exec(tier.emoji);
      const pool = guild.emojis?.cache;
      const copies = pool && typeof pool.values === 'function' ? [...pool.values()].filter(e => e.name === tier.emojiName || (wanted && e.id === wanted[1])) : [];
      if (copies.length && mayManage) {
        const mine = [];
        for (const e of copies) {
          const author = e.author || (typeof e.fetchAuthor === 'function' ? await e.fetchAuthor().catch(() => null) : null);
          if (replaceAll() || (author && author.id === me)) mine.push(e);
        }
        if (mine.length) {
          // The old picture and any spare copies go, then one new emoji takes the name.
          // The new emoji is made first, so a tier is never left without a badge when Discord refuses or stalls;
          // with no free slot the old one has to go before the new one fits.
          const swap = mine.length === copies.length;
          let made = false;
          if (swap && pool.filter(e => !e.animated).size < emojiSlots(guild)) {
            await within(guild.emojis.create({ attachment: badgeFile(tier), name: tier.emojiName, reason: 'Groovix level badge: new picture' }));
            made = true;
          }
          for (const e of mine) await e.delete('Groovix level badge: new picture');
          if (swap && !made) await guild.emojis.create({ attachment: badgeFile(tier), name: tier.emojiName, reason: 'Groovix level badge: new picture' });
        }
      }
      const role = roleFor(tier, guild);
      if (role && guild.features?.includes?.('ROLE_ICONS') && canGive(guild, role) && typeof role.setIcon === 'function') await role.setIcon(badgeFile(tier), 'Groovix level badge: new picture');
      done.push(tier.level);
    } catch (error) { failed.push(`Level ${tier.level}: ${error.message}`); }
  }
  d.badgeSets[guild.id] = failed.length ? { tries: (seen.tries || 0) + 1 } : { set: BADGE_SET };
  save();
  return { done, failed, skipped: false };
}
// One emoji job at a time: start-up, a picture swap and the check that follows an emoji change must not
// overlap, or two of them would each make the same missing badge.
let emojiQueue = Promise.resolve();
const oneAtATime = job => (...args) => { const run = emojiQueue.then(() => job(...args)); emojiQueue = run.catch(() => {}); return run; };
const ensureEmojis = oneAtATime(makeEmojis);
const repairBadges = oneAtATime(repairNow);
const refreshBadges = oneAtATime(swapBadges);
// Puts the badge picture on each level role as its role icon (servers with role icons: boost Level 2 and up).
// Only the icon is touched: nobody is added to or removed from a role. With all = false, roles that already
// have an icon are left as they are.
async function ensureIcons(guild, { all = false, skip = [] } = {}) {
  const set = []; const failed = [];
  if (!guild.features?.includes?.('ROLE_ICONS')) return { set, failed, unsupported: true };
  for (const tier of TIERS) {
    const role = roleFor(tier, guild);
    if (!role || !canGive(guild, role) || typeof role.setIcon !== 'function') continue;
    if (!all && (skip.includes(tier.level) || role.icon || role.unicodeEmoji)) continue; // skip: the icon was set a moment ago
    try { await role.setIcon(badgeFile(tier), 'Groovix level badge'); set.push(tier.level); } catch (error) { failed.push(`Level ${tier.level}: ${error.message}`); }
  }
  return { set, failed };
}
function colorsFor(tier, guild) {
  const primaryColor = parseInt(tier.color.slice(1), 16);
  const fancy = guild.features?.includes?.('ENHANCED_ROLE_COLORS');
  if (fancy && tier.gradient?.holographic) return { ...HOLO };
  if (fancy && tier.gradient?.secondary) return { primaryColor, secondaryColor: parseInt(tier.gradient.secondary.slice(1), 16) };
  return { primaryColor };
}
// Makes the name-colour roles this server does not have yet. Roles that exist are never touched.
async function ensureRoles(guild) {
  const created = []; const failed = [];
  const me = guild.members.me;
  if (!me?.permissions?.has(P.ManageRoles)) return { created, failed: ['I need the Manage Roles permission to create the level roles.'] };
  for (const tier of TIERS) {
    if (roleFor(tier, guild)) continue;
    try {
      const role = await guild.roles.create({ name: roleName(tier), colors: colorsFor(tier, guild), permissions: [], hoist: false, mentionable: false, reason: 'Groovix level role' });
      load().roles[tier.level] = role.id;
      created.push(tier.level);
    } catch (error) { failed.push(`Level ${tier.level}: ${error.message}`); }
  }
  if (created.length) save({ now: true });
  return { created, failed };
}
// A member wears one level role: the one for their level. Returns what changed.
async function syncRoles(member, level) {
  const guild = member.guild;
  const want = tierFor(level);
  const wanted = want ? roleFor(want, guild) : null;
  const out = { added: null, removed: [] };
  // LEVEL_ROLES_STACK=on keeps the earlier colours on the member as well (the highest role in the role list is the one shown).
  const stack = env('LEVEL_ROLES_STACK', 'off').toLowerCase() === 'on';
  for (const tier of TIERS) {
    const role = roleFor(tier, guild);
    if (stack && want && tier.level < want.level) continue;
    if (!role || (wanted && role.id === wanted.id) || !member.roles.cache.has(role.id) || !canGive(guild, role)) continue;
    try { await member.roles.remove(role.id, 'Groovix levels: moved to a new level role'); out.removed.push(role.id); } catch { /* keep going */ }
  }
  if (wanted && !member.roles.cache.has(wanted.id) && canGive(guild, wanted)) {
    try { await member.roles.add(wanted.id, `Groovix levels: reached level ${want.level}`); out.added = wanted.id; } catch { /* reported by the health check */ }
  }
  return out;
}

// ---- level-up message ----
// 100 different lines in data/levelup-messages.json, used in order, one per level-up, starting again from the top
// when the list runs out. {user} is the member's mention and {level} the new level. The place is saved with the levels.
const delivery={error:'',at:0};
const FIRST_LINE = '{user} is climbing the leaderboard — **Level {level}** unlocked!';
function lines() {
  try {
    const items = require('../data/levelup-messages.json');
    const clean = Array.isArray(items) ? items.filter(s => typeof s === 'string' && s.includes('{user}') && s.includes('{level}')) : [];
    return clean.length ? clean : [FIRST_LINE];
  } catch { return [FIRST_LINE]; }
}
function nextLine() {
  const items = lines();
  const d = load();
  const index = (Number.isInteger(d.line) && d.line >= 0 ? d.line : 0) % items.length;
  d.line = (index + 1) % items.length;
  save();
  return items[index];
}
// The level-up message is an embed: logo, the line, and on a new colour tier the badge and the role underneath.
// The member is mentioned inside the embed, the colour is their tier's, and the footer is "Groovix | Levels | time".
// Level-up messages are off since v1.6.6: the owner removed the levels channel, members look at the leaderboard.
// LEVEL_UP_MESSAGES=on (with LEVELS_CHANNEL_ID) brings them back. Name colours are still given either way.
const announceOn = () => env('LEVEL_UP_MESSAGES', 'off').toLowerCase() === 'on';
async function announce(guild, member, level, tierChanged) {
  if (!announceOn()) { delivery.error = ''; return false; }
  const ch = guild.channels.cache.get(channelId());
  if (!ch || !ch.isTextBased?.()) { delivery.error='Groovix-Levels channel is missing or not a text channel.'; delivery.at=Date.now(); return false; }
  const tier = tierFor(level);
  let text = `${LOGO()}︱${nextLine().replaceAll('{user}', `<@${member.id}>`).replaceAll('{level}', String(level))}`;
  if (tierChanged && tier) {
    const role = roleFor(tier, guild);
    text += `\n${`${emojiFor(tier, guild)} New name colour:`.trim()} ${role ? `<@&${role.id}>` : `**${tier.name}**`}`;
  }
  try { text = (await require('./emojis').resolveForSend(text, guild)).text; } catch { /* post it as written */ }
  const embed = new EmbedBuilder().setColor(tier ? parseInt(tier.color.slice(1), 16) : 0x5865f2).setDescription(text.slice(0, 4000));
  try { const avatar = member.displayAvatarURL?.({ size: 128 }) || member.user?.displayAvatarURL?.({ size: 128 }); if (avatar) embed.setThumbnail(avatar); } catch { /* no picture */ }
  try { embed.setFooter(require('./branding').footer(guild.client, 'Levels')).setTimestamp(); } catch { /* posted without a footer */ }
  return ch.send({ embeds: [embed], allowedMentions: { parse: [] } }).then(() => {delivery.error='';return true;}).catch(e=>{delivery.error=String(e.message);delivery.at=Date.now();return false;});
}

// ---- a message was sent ----
const lastGain = new Map();
async function onMessage(message, { now = Date.now(), random = Math.random } = {}) {
  if (!enabled() || !message.guild || !message.author || message.author.bot || message.webhookId || message.system) return null;
  countMessage(message); // every message counts towards the Messages leaderboard, XP or not
  if (ignoredChannels().has(message.channelId)) return null;
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member || isOut(member)) return null;
  const key = `${message.guild.id}:${member.id}`;
  if (now - (lastGain.get(key) || 0) < cooldownMs()) return null;
  lastGain.set(key, now);
  if (lastGain.size > 20000) for (const [k, at] of lastGain) if (now - at > cooldownMs()) lastGain.delete(k);
  const base = xpMin() + Math.floor(random() * (xpMax() - xpMin() + 1));
  const result = addXp(member.id, base * multiplier(member, now), { now });
  if (result.after > result.before) await levelUp(member, result.before, result.after);
  return result;
}
async function levelUp(member, before, after, { quiet = false } = {}) {
  const tierChanged = (tierFor(after) || {}).level !== (tierFor(before) || {}).level;
  try { if (tierChanged) await syncRoles(member, after); } catch { /* the message is still posted */ }
  if (!quiet) await announce(member.guild, member, after, tierChanged && !!tierFor(after));
}

// ---- message counts ----
// The Messages leaderboard counts every message a member sends. New messages are counted as they arrive; the
// messages already in the server are counted once by reading the history of every channel the bot can read
// (countHistory), a page at a time in the background. Progress is saved, so a restart carries on where it stopped.
function scanFor(guildId) {
  const d = load();
  if (!d.msgScan || typeof d.msgScan !== 'object') d.msgScan = {};
  return d.msgScan[guildId] || null;
}
function countMessage(message) {
  try {
    const id = message.author.id;
    const r = record(id, { create: true });
    r.msgs = (r.msgs || 0) + 1;
    const scan = scanFor(message.guild.id);
    if (scan && !scan.done) scan.live[id] = (scan.live[id] || 0) + 1; // sent while the history is still being read
    save();
  } catch { /* a count is never worth stopping a message for */ }
}
const snowflake = ms => String((BigInt(ms) - 1420070400000n) << 22n);
const pauseFor = ms => new Promise((resolve) => { const t = setTimeout(resolve, ms); if (t.unref) t.unref(); });
const scanning = new Set();
// Reads the history and sets every member's message count to: messages found + messages sent since the read began.
// options: restart (count again from scratch), pause (ms between pages), maxPages (stop early; carries on next time)
async function countHistory(guild, { restart = false, pause = 1000, maxPages = Infinity } = {}) {
  if (scanning.has(guild.id)) return { busy: true };
  const d = load();
  if (!d.msgScan || typeof d.msgScan !== 'object') d.msgScan = {};
  let scan = d.msgScan[guild.id];
  if (restart || !scan || typeof scan !== 'object') {
    scan = d.msgScan[guild.id] = { startId: snowflake(Date.now()), startedAt: Date.now(), channels: {}, counts: {}, live: {}, pages: 0, messages: 0, skipped: 0, done: false };
    save({ now: true });
  }
  if (scan.done) return { done: true, already: true, messages: scan.messages, members: scan.members || 0, skipped: scan.skipped || 0 };
  scanning.add(guild.id);
  let pages = 0;
  try {
    const me = guild.members.me;
    const readable = (ch) => { try { const p = ch.permissionsFor(me); return !!p && p.has(P.ViewChannel) && p.has(P.ReadMessageHistory); } catch { return false; } };
    const list = [...guild.channels.cache.values()].filter(ch => ch.isTextBased?.() && !ch.isThread?.() && typeof ch.messages?.fetch === 'function');
    try { const active = await guild.channels.fetchActiveThreads(); for (const t of active.threads.values()) list.push(t); } catch { /* threads are a bonus */ }
    for (const ch of list) {
      const c = scan.channels[ch.id] || (scan.channels[ch.id] = { before: scan.startId, done: false });
      if (c.done) continue;
      if (!readable(ch)) { c.done = true; c.skipped = true; continue; }
      while (!c.done) {
        if (pages >= maxPages) { save(); return { done: false, paused: true, messages: scan.messages }; }
        const page = await ch.messages.fetch({ limit: 100, before: c.before }).catch(() => null);
        if (!page) { c.done = true; c.skipped = true; break; }
        let oldest = null;
        for (const m of page.values()) {
          if (!oldest || BigInt(m.id) < BigInt(oldest)) oldest = m.id;
          if (!m.author || m.author.bot || m.webhookId || m.system) continue;
          scan.counts[m.author.id] = (scan.counts[m.author.id] || 0) + 1;
          scan.messages++;
        }
        if (oldest) c.before = oldest;
        if (page.size < 100) c.done = true;
        pages++; scan.pages++;
        if (scan.pages % 20 === 0) save();
        if (!c.done && pause > 0) await pauseFor(pause);
      }
    }
    // Finished: the history plus everything sent since the read began is each member's total.
    for (const id of new Set([...Object.keys(scan.counts), ...Object.keys(scan.live)])) {
      record(id, { create: true }).msgs = (scan.counts[id] || 0) + (scan.live[id] || 0);
    }
    scan.skipped = Object.values(scan.channels).filter(c => c.skipped).length;
    scan.members = Object.keys(scan.counts).length;
    scan.done = true; scan.finishedAt = Date.now();
    delete scan.counts; delete scan.live; delete scan.channels;
    save({ now: true });
    return { done: true, messages: scan.messages, members: scan.members, skipped: scan.skipped };
  } finally { scanning.delete(guild.id); }
}
// For /leveladmin messages and /healthcheck.
function historyStatus(guild) {
  const scan = scanFor(guild.id);
  if (!scan) return { state: 'not started' };
  if (scan.done) return { state: 'done', messages: scan.messages, members: scan.members || 0, skipped: scan.skipped || 0, finishedAt: scan.finishedAt };
  return { state: scanning.has(guild.id) ? 'reading' : 'paused', messages: scan.messages, pages: scan.pages, channelsDone: Object.values(scan.channels || {}).filter(c => c.done).length };
}

// ---- leaderboards ----
const BOARDS = { xp: 'Overall XP', week: 'Weekly XP', month: 'Monthly XP', msgs: 'Messages', reacts: 'Reactions' };
function board(type = 'xp', { guild = null, now = Date.now() } = {}) {
  const keys = periodKeys(now);
  const exempt = guild ? exemptRole(guild) : null;
  const rows = [];
  for (const [id, r] of Object.entries(load().users)) {
    if (r.out) continue;
    if (guild && !Roster.here(guild.id, id)) continue; // left the server: hidden, nothing deleted
    if (exempt && guild.members.cache?.get?.(id)?.roles.cache.has(exempt.id)) continue;
    const value = type === 'week' ? (r.wk === keys.week ? r.wxp || 0 : 0) : type === 'month' ? (r.mo === keys.month ? r.mxp || 0 : 0) : type === 'msgs' ? r.msgs || 0 : type === 'reacts' ? r.reacts || 0 : r.xp || 0;
    if (value > 0) rows.push({ id, value, xp: r.xp || 0, level: levelOf(r.xp || 0) });
  }
  return rows.sort((a, b) => b.value - a.value || b.xp - a.xp || (a.id < b.id ? -1 : 1));
}
// Everyone with saved level data (for the start-up check of who is still in the server).
const memberIds = () => Object.keys(load().users);
function rankOf(userId, guild = null) {
  const index = board('xp', { guild }).findIndex(r => r.id === userId);
  return index === -1 ? null : index + 1;
}

// ---- bringing levels over from Arcane ----
// Arcane's level-up messages read "@member is climbing the leaderboard — Level 14 unlocked!" (or "has reached level 14").
function parseLevelUps(message) {
  const texts = [message.content || '', ...(message.embeds || []).map(e => `${e.description || ''}\n${e.title || ''}`)];
  const found = [];
  for (const text of texts) {
    for (const m of text.matchAll(/<@!?(\d{17,20})>[^\n]{0,160}?level\s*\**\s*(\d{1,3})\b/gi)) {
      const level = Number(m[2]);
      if (level >= 1 && level <= MAX_LEVEL) found.push({ id: m[1], level });
    }
  }
  return found;
}
// A leaderboard Arcane posted with reaction totals: "@member ... 1,234 reactions".
function parseReactionCounts(message) {
  const texts = [message.content || '', ...(message.embeds || []).map(e => `${e.description || ''}\n${(e.fields || []).map(f => `${f.name}\n${f.value}`).join('\n')}`)];
  const found = [];
  for (const text of texts) {
    for (const m of text.matchAll(/<@!?(\d{17,20})>[^\n]{0,120}?\b(\d[\d,.]{0,11})\**\s*reactions?\b/gi)) {
      const count = Number(m[2].replace(/[,.]/g, ''));
      if (Number.isFinite(count) && count > 0) found.push({ id: m[1], count });
    }
  }
  return found;
}
async function importLevels(guild, { maxMessages = 20000 } = {}) {
  const best = new Map();
  const reactionHints = new Map();
  const raise = (id, level) => { if (level > (best.get(id) || 0)) best.set(id, level); };
  const report = { members: 0, fromRoles: 0, messages: 0, fromHistory: 0, raised: 0, channel: null };
  // 1. the level roles members already wear
  const members = await guild.members.fetch().catch(() => guild.members.cache);
  for (const member of members.values()) {
    if (member.user?.bot) continue;
    report.members++;
    const held = TIERS.filter((tier) => { const role = roleFor(tier, guild); return role && member.roles.cache.has(role.id); });
    if (held.length) { raise(member.id, Math.max(...held.map(t => t.level))); report.fromRoles++; }
  }
  // 2. the old level-up messages
  const ch = guild.channels.cache.get(importChannelId());
  if (ch && ch.isTextBased?.() && ch.permissionsFor(guild.members.me)?.has([P.ViewChannel, P.ReadMessageHistory])) {
    report.channel = ch.id;
    const seen = new Set();
    let before;
    while (report.messages < maxMessages) {
      const page = await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
      if (!page || !page.size) break;
      for (const message of page.values()) {
        report.messages++;
        if (!message.author?.bot) continue;
        for (const hit of parseLevelUps(message)) { raise(hit.id, hit.level); seen.add(hit.id); }
        for (const hit of parseReactionCounts(message)) if (hit.count > (reactionHints.get(hit.id) || 0)) reactionHints.set(hit.id, hit.count);
      }
      before = page.last().id;
      if (page.size < 100) break;
    }
    report.fromHistory = seen.size;
  }
  for (const [id, level] of best) if (setLevel(id, level, { atLeast: true }).changed) report.raised++;
  load().imported = { at: Date.now(), members: report.members, raised: report.raised };
  save({ now: true });
  report.profiles = best.size;
  report.reactionHints = reactionHints;
  return report;
}

// Reaction history: counts who reacted on the messages that are still in the server (the newest messages of every
// channel the bot can read), plus any reaction totals Arcane posted. A member's count is only ever raised to what
// was found, so reactions counted live are not added twice and running it again is safe.
async function importReactions(guild, { hints = null, perChannel = Math.min(5000, Math.max(100, number('LEVEL_REACTION_SCAN_MESSAGES', 1000))), budgetMs = 8 * 60000 } = {}) {
  const counts = new Map();
  const report = { channels: 0, messages: 0, reacted: 0, members: 0, raised: 0, partial: false };
  const started = Date.now();
  const me = guild.members.me;
  const skip = ignoredChannels();
  const channels = [...guild.channels.cache.values()].filter(c => (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement)
    && !skip.has(c.id) && c.permissionsFor(me)?.has([P.ViewChannel, P.ReadMessageHistory]));
  scan: for (const ch of channels) {
    report.channels++;
    let before; let read = 0;
    while (read < perChannel) {
      if (Date.now() - started > budgetMs) { report.partial = true; break scan; }
      const page = await ch.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
      if (!page || !page.size) break;
      for (const message of page.values()) {
        read++; report.messages++;
        if (!message.reactions?.cache?.size) continue;
        report.reacted++;
        for (const reaction of message.reactions.cache.values()) {
          let after;
          for (let pages = 0; pages < 50; pages++) {
            const users = await reaction.users.fetch({ limit: 100, ...(after ? { after } : {}) }).catch(() => null);
            if (!users || !users.size) break;
            for (const u of users.values()) if (!u.bot) counts.set(u.id, (counts.get(u.id) || 0) + 1);
            if (users.size < 100) break;
            after = [...users.keys()].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1)).at(-1);
          }
        }
      }
      before = page.last().id;
      if (page.size < 100) break;
    }
  }
  for (const [id, count] of hints || []) if (count > (counts.get(id) || 0)) counts.set(id, count);
  for (const [id, count] of counts) if (setReactions(id, count, { atLeast: true }).changed) report.raised++;
  report.members = counts.size;
  // full: every message the bot can read was looked at (the once-only start-up count), not just the newest ones.
  const was = load().reactionsImported || {};
  load().reactionsImported = { at: Date.now(), members: report.members, raised: report.raised, full: !!was.full || (perChannel === Infinity && !report.partial) };
  save({ now: true });
  return report;
}

// Gives every member who has XP the role for their level (only when an admin asks: /leveladmin sync).
async function syncAll(guild) {
  let changed = 0; let checked = 0;
  for (const [id, r] of Object.entries(load().users)) {
    const member = guild.members.cache.get(id) || await guild.members.fetch(id).catch(() => null);
    if (!member) continue;
    checked++;
    const result = await syncRoles(member, levelOf(r.xp || 0));
    if (result.added || result.removed.length) changed++;
  }
  return { checked, changed };
}

const size = () => Object.keys(load().users).length;
// For tests: forget who earned XP in the last minute.
const clearCooldowns = () => lastGain.clear();

module.exports = {
  TIERS, MAX_LEVEL, BOARDS, enabled, channelId, roadmapChannelId, leaderboardChannelId, importChannelId, xpMin, xpMax, cooldownMs, boostWeekday, boostWeekend,
  xpFor, levelOf, tierFor, nextTier, roleName, profile, addXp, setLevel, reset, flush, takeBoardDirty, markBoardDirty, boardDrawn, boardStatus, periodKeys,
  isWeekend, isBooster, multiplier, exemptRole, isOut, setOut, roleFor, emojiFor, usableEmoji, ensureEmojis, repairBadges, withoutBadge, refreshBadges, ensureIcons, ensureRoles, colorsFor, canGive, syncRoles, syncAll,
  memberIds, delivery, announce, announceOn, onMessage, countMessage, countHistory, historyStatus, levelUp, board, rankOf, parseLevelUps, importLevels, size, clearCooldowns,
  reactionsCounted: () => !!(load().reactionsImported || {}).full,
  lines, nextLine, addReaction, setReactions, onReaction, parseReactionCounts, importReactions,
};
