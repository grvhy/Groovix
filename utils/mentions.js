// @everyone is the server's own role. Discord draws a role mention of it as @@everyone, so spell it out instead.
const role = (id, guildId) => String(id) === String(guildId) ? '@everyone' : `<@&${id}>`;
function ping(id, guildId) {
  if (!id) return { content: '', allowedMentions: { parse: [] } };
  return id === guildId ? { content: '@everyone', allowedMentions: { parse: ['everyone'] } }
    : { content: role(id, guildId), allowedMentions: { roles: [id] } };
}
module.exports = { role, ping };
