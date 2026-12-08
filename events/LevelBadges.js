// Keeps the level badges on the roadmap. When an emoji is added to, removed from or renamed in the server, the
// badges are checked again a few seconds later: a missing one is made again (in the server when there is room,
// otherwise in the bot's own collection) and the roadmap message is redrawn, so it never shows a blank where a
// badge should be. Nobody's roles are touched.
const { Events } = require('discord.js');
const { botLog } = require('../utils/logger');

const SETTLE_MS = 5000;
const pending = new Map(); // guildId -> timer

async function refresh(guild) {
  const Levels = require('../utils/levels');
  if (!Levels.enabled()) return null;
  const result = await Levels.repairBadges(guild);
  if (guild.channels.cache.has(Levels.roadmapChannelId())) await require('../utils/levelPanels').ensureRoadmap(guild, { onlyIfPosted: true });
  return result;
}
// Only emojis that carry a level badge matter; the bot's own swaps arrive here too and settle into one redraw.
function concerns(emoji) {
  try {
    const Levels = require('../utils/levels');
    return Levels.TIERS.some(t => t.emojiName === emoji.name || (t.emoji && t.emoji.endsWith(`:${emoji.id}>`)));
  } catch { return false; }
}
function schedule(guild) {
  if (!guild || pending.has(guild.id)) return;
  const timer = setTimeout(() => {
    pending.delete(guild.id);
    refresh(guild).catch((error) => { try { botLog('WARN', `Levels: the badges could not be checked: ${error.message}`); } catch { /* logging never stops the bot */ } });
  }, SETTLE_MS);
  if (timer.unref) timer.unref();
  pending.set(guild.id, timer);
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  refresh,
  concerns,
  execute(client) {
    const on = (event, pick) => client.on(event, (...args) => { try { const emoji = pick(...args); if (emoji && concerns(emoji)) schedule(emoji.guild); } catch { /* never stops the bot */ } });
    on(Events.GuildEmojiCreate, emoji => emoji);
    on(Events.GuildEmojiDelete, emoji => emoji);
    on(Events.GuildEmojiUpdate, (before, after) => (concerns(before) ? before : after));
  },
};
