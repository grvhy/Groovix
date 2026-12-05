// Notices when another bot hands out the Member role, so /healthcheck can say verification is being done elsewhere.
const { Events } = require('discord.js');
const { onAudit } = require('../utils/verifyWatch');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.GuildAuditLogEntryCreate,
  async execute(entry, guild) {
    try { await onAudit(entry, guild); } catch (error) { xeonLog('WARN', `Verification watch skipped an entry: ${error.message}`); }
  },
};
