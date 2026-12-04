// Ends giveaways when their time is up, checked every 10 seconds. Giveaways that ran out while the bot was
// off are ended on start (see events/StartupSync.js).
const { Events } = require('discord.js');
const G = require('../utils/giveaways');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    setInterval(() => G.sweep(client).catch(() => {}), 10000);
    // A giveaway whose message was deleted is closed quietly, so it is not listed as running for ever.
    client.on(Events.MessageDelete, (message) => { G.forget(message.id); });
  },
};
