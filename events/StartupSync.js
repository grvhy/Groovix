// On start-up, in this order: repair the counts from the server, shorten old ticket names, make sure the server log
// channels exist, close polls and end giveaways that ran out while the bot was off, refresh the invite and rules messages,
// post any update that has not been posted yet, the bio (left alone unless BIO_AUTO=on), read the newest messages of every
// channel into the message memory, then run the health check and report anything that needs fixing.
const { Events } = require('discord.js');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    for (const guild of client.guilds.cache.values()) {
      const step = async (label, job) => {
        try { const note = await job(); if (note) xeonLog('INFO', `[${guild.name}] ${note}`); }
        catch (error) { xeonLog('WARN', `[${guild.name}] ${label} skipped: ${error.message}`); }
      };
      await step('Ticket number check', async () => {
        const raised = await require('../utils/tickets').reconcileCounters(guild);
        const names = Object.entries(raised).map(([type, n]) => `${type} continues after #${n}`);
        return names.length ? `Ticket numbers found in the server: ${names.join(', ')}.` : 'Ticket numbers are in step with the server.';
      });
      await step('Ticket names', async () => {
        const renamed = await require('../utils/tickets').renameOldTickets(guild);
        return renamed ? `Renamed ${renamed} open ticket(s) to the short names.` : null;
      });
      await step('Vouch count check', async () => {
        const r = await require('../utils/vouches').syncFromChannel(guild);
        if (r.mode === 'rebuilt') return `Vouch counts were missing, so I rebuilt them from the vouches channel (${r.added} vouches from ${r.scanned} messages).`;
        if (r.mode === 'caught-up') return r.added ? `Counted ${r.added} vouch(es) posted while I was offline.` : 'Vouch counts are up to date.';
        return null;
      });
      await step('Server log channels', () => require('../utils/serverlogs').ensureChannels(guild));
      await step('Polls', async () => { await require('../utils/polls').sweep(client); return null; });
      await step('Giveaways', async () => { await require('../utils/giveaways').sweep(client); return null; });
      await step('Invite message', () => (guild.channels.cache.has(require('../utils/invite').channelId()) ? require('../utils/invite').ensurePanel(guild) : null));
      await step('Rules message', () => (guild.channels.cache.has(require('../utils/rules').channelId()) ? require('../utils/rules').ensurePanel(guild) : null));
      await step('Updates feed', async () => (guild.channels.cache.has(require('../utils/updates').channelId()) ? (await require('../utils/updates').sync(guild)).note : null));
      await step('Webhook messages', async () => { await require('../utils/webhooks').refreshAll(guild, { onlyStale: true }); return null; });
      await step('Bio', () => require('../utils/bio').sync(client, guild));
      await step('Message memory', () => require('../utils/messageMemory').backfill(guild));
      await step('Health check', () => require('../utils/health').reportOnStart(guild));
    }
  },
};
