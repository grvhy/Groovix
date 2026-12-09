// The one server Groovix works in. The bot may sit in other servers (a backup server kept ready), but it leaves
// them alone: no start-up work, no panels, no log channels, no event handling, and only /recovery is registered
// there. GUILD_ID names the home server. When the bot is not in that server at all (it was lost, or the ID was
// never set for this bot), every server counts as home, so a rebuilt server works straight away.
const DEFAULT_HOME = '100000000000042000';
const wanted = () => (process.env.GUILD_ID ?? DEFAULT_HOME).trim();
function homeId(client) {
  const id = wanted();
  return id && client?.guilds?.cache?.has?.(id) ? id : null;
}
function isHome(guild) {
  if (!guild) return true;
  const id = homeId(guild.client);
  return id === null || guild.id === id;
}
const guilds = client => [...client.guilds.cache.values()].filter(isHome);
// The server an event is about, read from its arguments (a member, message, channel, reaction, interaction...).
function guildOf(args, client) {
  for (const a of args) {
    if (!a || typeof a !== 'object') continue;
    if (a.guild && a.guild.id) return a.guild;
    if (a.message && a.message.guild && a.message.guild.id) return a.message.guild;
    if (a.guildId && client?.guilds?.cache?.get?.(a.guildId)) return client.guilds.cache.get(a.guildId);
    if (a.ownerId && a.channels && a.roles && a.id) return a; // the server itself
  }
  return null;
}
// What may still run in another server: /recovery and its Approve button.
function recoveryOnly(args) {
  const i = args[0];
  if (!i || typeof i !== 'object') return false;
  if (i.commandName === 'recovery') return true;
  return typeof i.customId === 'string' && i.customId.startsWith('rcv:');
}
// True when an event belongs to a server Groovix leaves alone.
function ignored(args, client) {
  try {
    const guild = guildOf(args, client);
    return !!guild && !isHome(guild) && !recoveryOnly(args);
  } catch { return false; }
}
// The slash commands a server gets: everything at home, only /recovery elsewhere.
const commandsFor = (guild, all) => (isHome(guild) ? all : all.filter(c => c.name === 'recovery'));
module.exports = { DEFAULT_HOME, homeId, isHome, guilds, guildOf, ignored, commandsFor };
