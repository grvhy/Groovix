// Closes polls when their time is up. Checked on start (for polls that ran out while the bot was off) and every 30 seconds.
const { Events } = require('discord.js');
const Polls = require('../utils/polls');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    const run = () => Polls.sweep(client).catch(() => {});
    setTimeout(run, 5000);
    setInterval(run, 30000);
    // A poll whose message was deleted is closed quietly, so it is not listed as open for ever.
    client.on(Events.MessageDelete, (message) => {
      const hit = Polls.list(message.guildId, { open: true }).find(p => p.messageId === message.id);
      if (hit) Polls.update(hit.id, { closed: true, closedAt: Date.now() });
    });
  },
};
