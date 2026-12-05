// A reaction a member adds counts towards the Reactions leaderboard (utils/levels.js).
const { Events } = require('discord.js');
const Levels = require('../utils/levels');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.MessageReactionAdd,
  async execute(reaction, user) {
    try { await Levels.onReaction(reaction, user, 1); } catch (error) { xeonLog('WARN', `Levels: a reaction was not counted: ${error.message}`); }
  },
};
