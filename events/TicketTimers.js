// Every 10 minutes: 24h quiet -> reminder ping, 48h quiet -> transcript + automatic close.
const { Events } = require('discord.js');
const T = require('../utils/tickets');

const HOUR = 60 * 60 * 1000;
const REMIND_AFTER = 24 * HOUR;
const CLOSE_AFTER = 48 * HOUR;

async function sweep(client) {
  const d = T.load();
  for (const [cid, t] of Object.entries(d.tickets)) {
    const ch = client.channels.cache.get(cid);
    if (!ch) { T.removeTicket(cid); continue; }
    if (t.closed) continue;
    const idle = Date.now() - (t.lastActivity || t.createdAt);
    try {
      if (idle >= CLOSE_AFTER) {
        await T.sendTranscript(ch, t, null).catch(() => {});
        await ch.send('⏰ This ticket has been inactive for 48 hours and has been closed automatically.').catch(() => {});
        await T.closeTicket(ch, '🟡 No Response (48h inactivity)', null);
      } else if (idle >= REMIND_AFTER && !t.reminded) {
        await ch.send(`👋 Hey <@${t.ownerId}>, just checking in — this ticket has been quiet for 24 hours. Reply if you still need help, otherwise it will close automatically in 24 hours.`).catch(() => {});
        T.updateTicket(cid, { reminded: true });
      }
    } catch (e) { console.error('Ticket timer error:', e); }
  }
}

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    sweep(client);
    setInterval(() => sweep(client), 10 * 60 * 1000);
  },
};
