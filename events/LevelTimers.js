// Keeps the leaderboard message fresh: redrawn every few minutes, and only when somebody's XP changed.
const { Events } = require('discord.js');
const Levels = require('../utils/levels');

const EVERY_MS = 5 * 60000;

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    const timer = setInterval(async () => {
      if (!Levels.enabled() || !Levels.takeBoardDirty()) return;
      for (const guild of client.guilds.cache.values()) await require('../utils/levelPanels').ensureLeaderboard(guild, { onlyIfPosted: true }).catch(() => {});
    }, EVERY_MS);
    if (timer.unref) timer.unref();
  },
};
