// Keeps a copy of what members write, so a deleted message can still be shown in the message log after a
// restart (utils/messageMemory.js). The copy is refreshed when a message is edited.
const { Events } = require('discord.js');
const Memory = require('../utils/messageMemory');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    client.on(Events.MessageCreate, (message) => { Memory.remember(message); });
    // After the edit log has read the old text.
    client.on(Events.MessageUpdate, (before, after) => { setImmediate(() => { if (after && !after.partial) Memory.remember(after); }); });
  },
};
