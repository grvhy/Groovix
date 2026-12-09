// Keeps the leaderboard message fresh: redrawn shortly after somebody's XP or reaction count changed (never more
// often than every LEVELS_BOARD_REFRESH_SECONDS, 30 by default), and not at all while nothing changed.
// A redraw that fails is written to the log and tried again on the next round; /healthcheck reports it.
const { Events } = require('discord.js');
const Levels = require('../utils/levels');
const { botLog } = require('../utils/logger');

const everyMs = () => { const n = Number((process.env.LEVELS_BOARD_REFRESH_SECONDS || '').trim()); return (Number.isFinite(n) && n >= 1 ? Math.min(n, 3600) : 30) * 1000; };
let busy = false;

async function redraw(client) {
  if (busy || !Levels.enabled() || !Levels.takeBoardDirty()) return false;
  busy = true;
  try {
    for (const guild of require('../utils/home').guilds(client)) {
      if (!guild.channels.cache.has(Levels.leaderboardChannelId())) continue;
      try { await require('../utils/levelPanels').ensureLeaderboard(guild, { onlyIfPosted: true }); Levels.boardDrawn(); }
      catch (error) {
        Levels.boardDrawn(error);
        Levels.markBoardDirty();
        try { botLog('WARN', `Levels: the leaderboard message could not be redrawn: ${error.message}`); } catch { /* logging never stops the bot */ }
      }
    }
  } finally { busy = false; }
  return true;
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  redraw,
  execute(client) {
    const timer = setInterval(() => { redraw(client).catch(() => {}); }, everyMs());
    if (timer.unref) timer.unref();
  },
};
