// Server layout snapshot: the roles, categories, channels and their permissions, saved on the host
// (storage/snapshot.json through utils/store.js) on start and once a day, so the layout exists before anything
// happens to the server. A snapshot taken while the server is being attacked, or of a server that has lost
// most of its channels, never replaces a good one, and neither does a new, emptier server the bot was added to. Messages are not part of it.
const { ChannelType } = require('discord.js');
const store = require('./store');

const STORE = 'snapshot';
const EVERY_MS = 24 * 3600000;
const TICKET = /^(oldgen|nextgen|support)-.+-\d+$/; // ticket channels come and go all day
const enabled = () => (process.env.SERVER_SNAPSHOT || 'on').trim().toLowerCase() !== 'off';

function take(guild) {
  const roles = [...guild.roles.cache.values()].filter(r => !r.managed && r.id !== guild.id)
    .sort((a, b) => b.position - a.position)
    .map(r => ({ id: r.id, name: r.name, color: r.color || 0, ...(r.colors && (r.colors.secondaryColor || r.colors.tertiaryColor) ? { colors: { primaryColor: r.colors.primaryColor || 0, secondaryColor: r.colors.secondaryColor ?? null, tertiaryColor: r.colors.tertiaryColor ?? null } } : {}), hoist: !!r.hoist, mentionable: !!r.mentionable, position: r.position, permissions: String(r.permissions?.bitfield ?? 0) }));
  const channels = [...guild.channels.cache.values()].filter(c => !c.isThread?.())
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map(c => ({
      id: c.id, name: c.name, type: c.type, parentId: c.parentId || null, position: c.rawPosition ?? 0,
      topic: c.topic || null, nsfw: !!c.nsfw, slowmode: c.rateLimitPerUser || 0,
      ...(c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice ? { bitrate: c.bitrate || null, userLimit: c.userLimit || 0 } : {}),
      overwrites: [...(c.permissionOverwrites?.cache?.values?.() || [])].map(o => ({ id: o.id, type: o.type, allow: String(o.allow?.bitfield ?? 0), deny: String(o.deny?.bitfield ?? 0) })),
    }));
  const everyone = guild.roles.cache.get(guild.id);
  // Which saved roles each member holds, so roles that have to be made again can be handed back.
  const kept = new Set(roles.map(r => r.id));
  const members = {};
  for (const m of guild.members?.cache?.values?.() || []) {
    if (m.user?.bot) continue;
    const held = [...(m.roles?.cache?.keys?.() || [])].filter(id => kept.has(id));
    if (held.length) members[m.id] = held;
  }
  return { at: Date.now(), guildId: guild.id, name: guild.name, everyone: String(everyone?.permissions?.bitfield ?? 0), roles, channels, members };
}

// The main server is the one holding the Member role. With one server, or when no server holds it, every server counts.
function isMain(guild) {
  let memberRole = '';
  try { memberRole = require('./protect').CFG.memberRole(); } catch { return true; }
  if (!memberRole || guild.roles.cache.has(memberRole)) return true;
  const others = guild.client?.guilds?.cache;
  return !others || ![...others.values()].some(g => g.id !== guild.id && g.roles.cache.has(memberRole));
}

const latest = () => { const s = store.exists(STORE) ? store.read(STORE, () => null) : null; return s && Array.isArray(s.roles) && Array.isArray(s.channels) ? s : null; };

// Saves a new snapshot unless it would overwrite a good one with a damaged server. Returns a short note.
function save(guild, { force = false } = {}) {
  if (!enabled()) return 'The server layout snapshot is switched off (SERVER_SNAPSHOT=off).';
  if (!force && !isMain(guild)) return null; // a side server (emoji server): only the main server is saved
  const old = latest();
  const fresh = take(guild);
  if (!force) {
    let underAttack = false;
    try { underAttack = require('./protect').raidActive(guild.id); } catch { /* treat as calm */ }
    if (underAttack) return 'Server layout: raid mode is on, so the saved layout was left as it is.';
    // Another server than the saved one: this is the new, empty server during a recovery. The saved layout stays
    // until the owner says this server is the one to keep.
    if (old && old.guildId !== guild.id) return `Server layout: the saved layout belongs to ${old.name || 'another server'}, so it was kept. \`/recovery rebuild\` puts it back here; once everyone is back, \`/recovery save\` makes this server the saved one.`;
    // Same server: three or more roles or channels gone since the last save looks like damage, not housekeeping
    // (closed tickets do not count, and neither does anything /recovery rebuild has made again). The owner
    // confirms a real clean-up with /recovery save.
    if (old) {
      let remade = {};
      try { const st = require('./recovery').state(); if (st.guildId === guild.id) remade = st.map || {}; } catch { /* nothing was rebuilt */ }
      const roleIds = new Set(fresh.roles.map(r => r.id)); const channelIds = new Set(fresh.channels.map(c => c.id));
      const gone = [...old.roles.filter(r => !roleIds.has(r.id) && !roleIds.has(remade[r.id])), ...old.channels.filter(c => !channelIds.has(c.id) && !channelIds.has(remade[c.id]) && !TICKET.test(c.name))];
      if (gone.length >= 3) return `Server layout: ${gone.length} roles or channels of the saved layout are gone (${gone.slice(0, 5).map(x => x.name).join(', ')}${gone.length > 5 ? '…' : ''}), so the saved one was kept. \`/recovery rebuild\` puts them back; if you removed them yourself, \`/recovery save\` saves the server as it is now.`;
      if (fresh.channels.length < old.channels.length * 0.6 || fresh.roles.length < old.roles.length * 0.6) {
        return `Server layout: the server has far fewer channels or roles than the saved layout (${fresh.channels.length} channels and ${fresh.roles.length} roles now, ${old.channels.length} and ${old.roles.length} saved), so the saved one was kept.`;
      }
    }
  }
  store.write(STORE, fresh);
  return `Server layout saved: ${fresh.roles.length} roles and ${fresh.channels.length} channels.`;
}

function startTimer(client) {
  const timer = setInterval(() => { for (const guild of require('./home').guilds(client)) { try { save(guild); } catch { /* next time */ } } }, EVERY_MS);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { STORE, enabled, take, latest, save, startTimer };
