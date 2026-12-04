// Every message a member sends can earn XP (utils/levels.js decides how much, and how often).
const { Events } = require('discord.js');
const Levels = require('../utils/levels');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    try { await Levels.onMessage(message); } catch (error) { xeonLog('WARN', `Levels: XP for a message was skipped: ${error.message}`); }
  },
};
