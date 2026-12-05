// Server layout snapshot: the roles, categories, channels and their permissions, saved on the host
// (storage/snapshot.json through utils/store.js) on start and once a day, so the layout exists before anything
// happens to the server. A snapshot taken while the server is being attacked, or of a server that has lost
// most of its channels, never replaces a good one. Messages are not part of it.
const { ChannelType } = require('discord.js');
const store = require('./store');

const STORE = 'snapshot';
const EVERY_MS = 24 * 3600000;
const enabled = () => (process.env.SERVER_SNAPSHOT || 'on').trim().toLowerCase() !== 'off';

function take(guild) {
  const roles = [...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id)
    .sort((a, b) => b.position - a.position)
    .map(r => ({ id: r.id, name: r.name, color: r.color || 0, hoist: !!r.hoist, mentionable: !!r.mentionable, position: r.position, permissions: String(r.permissions?.bitfield ?? 0) }));
  const channels = [...guild.channels.cache.values()].filter(c => !c.isThread?.())
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map(c => ({
      id: c.id, name: c.name, type: c.type, parentId: c.parentId || null, position: c.rawPosition ?? 0,
      topic: c.topic || null, nsfw: !!c.nsfw, slowmode: c.rateLimitPerUser || 0,
      ...(c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice ? { bitrate: c.bitrate || null, userLimit: c.userLimit || 0 } : {}),
      overwrites: [...(c.permissionOverwrites?.cache?.values?.() || [])].map(o => ({ id: o.id, type: o.type, allow: String(o.allow?.bitfield ?? 0), deny: String(o.deny?.bitfield ?? 0) })),
    }));
  const everyone = guild.roles.cache.get(guild.id);
  return { at: Date.now(), guildId: guild.id, name: guild.name, everyone: String(everyone?.permissions?.bitfield ?? 0), roles, channels };
}

const latest = () => { const s = store.exists(STORE) ? store.read(STORE, () => null) : null; return s && Array.isArray(s.roles) && Array.isArray(s.channels) ? s : null; };

// Saves a new snapshot unless it would overwrite a good one with a damaged server. Returns a short note.
function save(guild, { force = false } = {}) {
  if (!enabled()) return 'The server layout snapshot is switched off (SERVER_SNAPSHOT=off).';
  const old = latest();
  const fresh = take(guild);
  if (!force) {
    let underAttack = false;
    try { underAttack = require('./protect').raidActive(guild.id); } catch { /* treat as calm */ }
    if (underAttack) return 'Server layout: raid mode is on, so the saved layout was left as it is.';
    if (old && old.guildId === guild.id && (fresh.channels.length < old.channels.length * 0.6 || fresh.roles.length < old.roles.length * 0.6)) {
      return `Server layout: the server has far fewer channels or roles than the saved layout (${fresh.channels.length} channels and ${fresh.roles.length} roles now, ${old.channels.length} and ${old.roles.length} saved), so the saved one was kept.`;
    }
  }
  store.write(STORE, fresh);
  return `Server layout saved: ${fresh.roles.length} roles and ${fresh.channels.length} channels.`;
}

function startTimer(client) {
  const timer = setInterval(() => { for (const guild of client.guilds.cache.values()) { try { save(guild); } catch { /* next time */ } } }, EVERY_MS);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { STORE, enabled, take, latest, save, startTimer };
