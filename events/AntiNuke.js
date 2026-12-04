// Anti-nuke: reads every new audit log entry.
const { Events } = require('discord.js');
const { onAuditEntry } = require('../utils/antinuke');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.GuildAuditLogEntryCreate,
  async execute(entry, guild) {
    await onAuditEntry(entry, guild).catch(error => xeonLog('ERROR', `Anti-nuke check failed: ${error.message}`));
  },
};
