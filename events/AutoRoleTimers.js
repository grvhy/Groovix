// Ends temp roles when their time is up (/autorole temp). Checked every 30 seconds; the first check after a
// restart is one of the start-up steps in StartupSync.js, so a role that ran out while the bot was off ends at once.
const { Events } = require('discord.js');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    const timer = setInterval(() => { require('../utils/autorole').sweep(client).catch(() => {}); }, 30000);
    if (timer.unref) timer.unref();
  },
};
