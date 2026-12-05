// A reaction a member takes back is taken off their count again, so adding and removing gains nothing.
const { Events } = require('discord.js');
const Levels = require('../utils/levels');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.MessageReactionRemove,
  async execute(reaction, user) {
    try { await Levels.onReaction(reaction, user, -1); } catch (error) { xeonLog('WARN', `Levels: a removed reaction was not counted: ${error.message}`); }
  },
};
