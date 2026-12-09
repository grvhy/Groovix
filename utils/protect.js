// Server protection: settings, raid mode (join floods) and shared helpers for anti-spam and anti-nuke.
const { EmbedBuilder } = require('discord.js');
const store = require('./store');
const { logIncident } = require('./incidents');

// Settings changed in Discord (/antiraid set, /verify emoji, /honeypot emoji) are saved in storage/settings.json and win over the .env file.
let overrides = null;
function loadOverrides() {
  if (overrides) return overrides;
  overrides = store.read('settings', () => ({})) || {};
  return overrides;
}
function writeOverrides() { store.write('settings', overrides); }
const setting = key => { const o = loadOverrides(); return o[key] !== undefined && o[key] !== null ? String(o[key]) : (process.env[key] || ''); };
function setSetting(key, value) { loadOverrides()[key] = value; writeOverrides(); }
function resetSettings(keys) { const o = loadOverrides(); for (const k of keys) delete o[k]; writeOverrides(); }

// One-time changes that come with an update. The host keeps its own .env across updates, so a new default would
// never arrive by itself: the old default is raised once, saved like an admin change and written to the audit log.
// A value an admin chose (anything but the old default) is left alone.
function applyUpdateDefaults(guildId = null) {
  const o = loadOverrides();
  const done = Array.isArray(o.UPDATE_DEFAULTS) ? o.UPDATE_DEFAULTS : [];
  const notes = [];
  if (!done.includes('raid-joins-18')) {
    const before = setting('ANTIRAID_JOIN_LIMIT').trim();
    if (before === '8') {
      o.ANTIRAID_JOIN_LIMIT = 18;
      require('./settingsAudit').record({ guildId, by: null, byName: 'Groovix update v1.6.7', area: 'Anti-raid', key: 'ANTIRAID_JOIN_LIMIT', label: 'Join limit', before: '8 joins', after: '18 joins', reason: 'Requested by the owner: 18 joins in 10 seconds.' });
      notes.push('Anti-raid join limit raised from 8 to 18 joins.');
    }
    o.UPDATE_DEFAULTS = [...done, 'raid-joins-18'];
    writeOverrides();
  }
  return notes;
}

const ids = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);
// Reads a number from .env. 0 is allowed (it switches a check off).
const num = (key, fallback) => {
  const raw = setting(key).trim();
  const n = Number(raw);
  return raw !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

// People trusted from Discord with /antinuke trust (saved, on top of ANTINUKE_TRUSTED_IDS in .env).
const extraTrusted = () => { const list = loadOverrides().ANTINUKE_TRUSTED_EXTRA; return Array.isArray(list) ? list.map(String) : []; };
function setExtraTrusted(list) { loadOverrides().ANTINUKE_TRUSTED_EXTRA = [...new Set(list.map(String))]; writeOverrides(); }

const CFG = {
  verifyCategory: () => (process.env.VERIFY_CATEGORY_ID || '100000000000061000').trim(),
  verifyChannel: () => (process.env.VERIFY_CHANNEL_ID || '100000000000063000').trim(),
  memberRole: () => (process.env.MEMBER_ROLE_ID || '100000000000045000').trim(),
  unverifiedRole: () => (process.env.UNVERIFIED_ROLE_ID || '100000000000062000').trim(),
  activityCategory: () => (process.env.MEMBER_ACTIVITY_CATEGORY_ID || '100000000000128000').trim(),
  welcomeChannel: () => (process.env.WELCOME_CHANNEL_ID || '100000000000044000').trim(),
  exitChannel: () => (process.env.EXIT_CHANNEL_ID || '100000000000052000').trim(),

  // Anti-raid: this many joins inside this many seconds switches raid mode on.
  raidJoins: () => num('ANTIRAID_JOIN_LIMIT', 18),
  raidSeconds: () => num('ANTIRAID_JOIN_SECONDS', 10),
  raidMinutes: () => num('ANTIRAID_LOCK_MINUTES', 10),
  raidAction: () => ((setting('ANTIRAID_ACTION') || 'kick').trim().toLowerCase() === 'ban' ? 'ban' : 'kick'),
  minAccountHours: () => num('ANTIRAID_MIN_ACCOUNT_AGE_HOURS', 0),
  // An account this new with no profile picture counts twice towards the join limit (0 = off).
  suspectHours: () => num('ANTIRAID_SUSPECT_ACCOUNT_HOURS', 1),

  // Anti-spam
  spamMessages: () => num('ANTISPAM_MESSAGE_LIMIT', 6),
  spamSeconds: () => num('ANTISPAM_MESSAGE_SECONDS', 5),
  spamRepeats: () => num('ANTISPAM_REPEAT_LIMIT', 4),
  spamMentions: () => num('ANTISPAM_MENTION_LIMIT', 6),
  // Mentions added up over 10 seconds, and @everyone / @here attempts inside 30 seconds (0 = off).
  spamMentionBurst: () => num('ANTISPAM_MENTION_BURST', 10),
  spamEveryone: () => num('ANTISPAM_EVERYONE_LIMIT', 2),
  spamTimeoutMinutes: () => num('ANTISPAM_TIMEOUT_MINUTES', 10),

  // Anti-nuke
  nukeActions: () => num('ANTINUKE_ACTION_LIMIT', 3),
  nukeSeconds: () => num('ANTINUKE_ACTION_SECONDS', 10),
  // Renames and permission changes count too, against this higher limit (0 = off).
  nukeEdits: () => num('ANTINUKE_EDIT_LIMIT', 6),
  // Changes to the server's own name, icon or banner inside the window before they are put back (0 = off).
  nukeIdentity: () => num('ANTINUKE_IDENTITY_LIMIT', 2),
  // What happens to someone untrusted who adds a bot: 'quarantine' (default) or 'log' (only the bot is removed).
  botAddAction: () => ((setting('ANTINUKE_BOT_ADD_ACTION') || 'quarantine').trim().toLowerCase() === 'log' ? 'log' : 'quarantine'),
  nukeAction: () => ((setting('ANTINUKE_ACTION') || 'quarantine').trim().toLowerCase() === 'ban' ? 'ban' : 'quarantine'),
  trusted: () => [...ids(process.env.ANTINUKE_TRUSTED_IDS), ...ids(process.env.OPERATOR), ...extraTrusted()],
};

// The server owner, this bot, the operator and anyone in ANTINUKE_TRUSTED_IDS are never punished by anti-nuke.
function isTrusted(guild, userId) {
  return userId === guild.ownerId || userId === guild.client.user.id || CFG.trusted().includes(userId);
}

// ---- raid mode ----
const showStatus = () => { try { require('./status').refresh(); } catch { /* a status never stops the protection */ } };
const raids = new Map(); // guildId -> { joins: [{ id, t }], until, removed, timer }
const removedByGuard = new Set(); // user IDs the bot removed, so no goodbye message is posted for them

function stateFor(guildId) {
  if (!raids.has(guildId)) raids.set(guildId, { joins: [], until: 0, removed: 0, timer: null });
  return raids.get(guildId);
}
function raidActive(guildId) {
  const s = raids.get(guildId);
  return !!s && s.until > Date.now();
}
function raidEndsAt(guildId) {
  const s = raids.get(guildId);
  return s && s.until > Date.now() ? s.until : 0;
}

function scheduleEnd(guild) {
  const s = stateFor(guild.id);
  if (s.timer) clearTimeout(s.timer);
  s.timer = setTimeout(async () => {
    if (s.until > Date.now()) return scheduleEnd(guild); // a new wave extended it
    s.timer = null;
    const removed = s.removed;
    s.removed = 0; s.joins = [];
    showStatus();
    await logIncident(guild, 'raid', new EmbedBuilder().setColor(0x57f287).setTitle('Raid mode ended')
      .setDescription(`The server is open again. Accounts removed: **${removed}**.`).setTimestamp());
  }, Math.max(1000, s.until - Date.now() + 500));
  if (s.timer.unref) s.timer.unref();
}

async function startRaid(guild, why, minutes = CFG.raidMinutes(), by = null) {
  const s = stateFor(guild.id);
  const already = s.until > Date.now();
  s.until = Math.max(s.until, Date.now() + minutes * 60000);
  scheduleEnd(guild);
  showStatus(); // the status switches to the raid line straight away
  if (already) return;
  await logIncident(guild, 'raid', new EmbedBuilder().setColor(0xed4245).setTitle('Raid mode ON')
    .setDescription(`${why}\n\nUntil <t:${Math.floor(s.until / 1000)}:t>: new joins are ${CFG.raidAction() === 'ban' ? 'banned' : 'kicked'} and verification is paused.\nTurn it off early with \`/antiraid off\`.`)
    .setTimestamp(), { by });
}

async function stopRaid(guild) {
  const s = stateFor(guild.id);
  if (s.until <= Date.now()) return false;
  s.until = Date.now();
  scheduleEnd(guild);
  showStatus();
  return true;
}

async function removeMember(member, why, announce = false) {
  removedByGuard.add(member.id);
  setTimeout(() => removedByGuard.delete(member.id), 10 * 60000).unref?.();
  const reason = `Anti-raid: ${why}`;
  const ok = CFG.raidAction() === 'ban'
    ? await member.ban({ reason, deleteMessageSeconds: 3600 }).then(() => true).catch(() => false)
    : await member.kick(reason).then(() => true).catch(() => false);
  if (ok) {
    stateFor(member.guild.id).removed++;
    // Saved in the incident log only (not posted), so a big raid doesn't flood the log channel.
    await logIncident(member.guild, 'raid', new EmbedBuilder()
      .setColor(0xfee75c).setTimestamp().setTitle(`Account ${CFG.raidAction() === 'ban' ? 'banned' : 'kicked'}: ${member.user.tag}`)
      .setDescription(`Reason: ${why}\nAccount created <t:${Math.floor(member.user.createdTimestamp / 1000)}:R>.`), { userId: member.id, userTag: member.user.tag, reason: why, silent: !announce, undo: { kind: CFG.raidAction() === 'ban' ? 'ban' : 'kick' } });
  } else removedByGuard.delete(member.id);
  return ok;
}

// Runs for every person who joins. Returns true when the bot removed them.
async function checkJoin(member) {
  if (member.user.bot) return false; // bots are handled by anti-nuke (who added them)
  const guild = member.guild;
  const s = stateFor(guild.id);
  const now = Date.now();

  if (raidActive(guild.id)) {
    s.until = Math.max(s.until, now + CFG.raidMinutes() * 60000); // the raid is still going, keep the doors shut
    return removeMember(member, 'joined during raid mode');
  }

  const minHours = CFG.minAccountHours();
  if (minHours > 0 && now - member.user.createdTimestamp < minHours * 3600000) {
    return removeMember(member, `account newer than ${minHours}h`, true);
  }

  const windowMs = CFG.raidSeconds() * 1000;
  s.joins = s.joins.filter(j => now - j.t < windowMs);
  // A brand-new account with no profile picture is what a raid is made of: it counts twice.
  const suspectHours = CFG.suspectHours();
  const suspect = suspectHours > 0 && now - member.user.createdTimestamp < suspectHours * 3600000 && !member.user.avatar;
  s.joins.push({ id: member.id, t: now, w: suspect ? 2 : 1 });
  const limit = CFG.raidJoins();
  if (limit > 0 && s.joins.reduce((sum, j) => sum + (j.w || 1), 0) >= limit) {
    const wave = s.joins.map(j => j.id);
    s.joins = [];
    await startRaid(guild, `**${wave.length} accounts joined within ${CFG.raidSeconds()} seconds.**`);
    for (const id of wave) {
      const m = id === member.id ? member : await guild.members.fetch(id).catch(() => null);
      if (m && !m.roles.cache.has(CFG.memberRole())) await removeMember(m, 'part of a join flood');
    }
    return true;
  }
  return false;
}

module.exports = { CFG, ids, extraTrusted, setExtraTrusted, setting, setSetting, resetSettings, loadOverrides, isTrusted, raidActive, raidEndsAt, startRaid, stopRaid, checkJoin, removedByGuard, applyUpdateDefaults };
