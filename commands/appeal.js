// /appeal: for a timed-out member, used in a private chat with Groovix (a timed-out member cannot use commands
// in the server). Opens the same form as the Appeal button (utils/appeals.js). Registered for private chats only.
const { SlashCommandBuilder, InteractionContextType, MessageFlags } = require('discord.js');
const A = require('../utils/appeals');

module.exports = {
  dmOnly: true,
  data: new SlashCommandBuilder()
    .setName('appeal')
    .setDescription('Timed out? Explain what happened and ask staff to lift it.')
    .setContexts(InteractionContextType.BotDM),
  async execute(interaction) {
    if (interaction.guild) return interaction.reply({ content: 'Use `/appeal` in a private chat with me: open my profile and press Message.', flags: MessageFlags.Ephemeral });
    return A.start(interaction);
  },
};
