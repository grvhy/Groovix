// Timeout appeals: the Appeal button and form in a private message, and staff's Approve, Deny and History
// buttons (utils/appeals.js). Never throws.
const { Events } = require('discord.js');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    const id = typeof interaction.customId === 'string' ? interaction.customId : '';
    if (!id.startsWith('appeal:')) return;
    const A = require('../utils/appeals');
    const [, what, a, b] = id.split(':');
    try {
      if (interaction.isButton()) {
        if (what === 'open') return await A.start(interaction, a);
        if (!interaction.guild) return;
        if (what === 'approve' || what === 'deny') return await A.askDecision(interaction, what, a);
        if (what === 'history') return await A.showHistory(interaction, a);
      } else if (interaction.isModalSubmit()) {
        if (what === 'form') return await A.submit(interaction, a);
        if (what === 'decide' && interaction.guild) return await A.decide(interaction, a, b);
      }
    } catch (error) {
      botLog('ERROR', `Appeal ${what} failed: ${error.message}`);
      try {
        const answer = { content: 'Something went wrong with that appeal. Please try again.', flags: 64 };
        if (interaction.replied || interaction.deferred) await interaction.followUp(answer); else await interaction.reply(answer);
      } catch { /* the interaction has run out */ }
    }
    return undefined;
  },
};
