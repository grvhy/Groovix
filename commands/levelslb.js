const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const Levels = require('../utils/levels');
const Panels = require('../utils/levelPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('levelslb')
    .setDescription('Shows a level leaderboard privately: overall XP, this week, this month, messages or reactions.')
    .setDMPermission(false)
    .addStringOption(o => o.setName('board').setDescription('Which leaderboard to show (default: Overall XP)')
      .addChoices(...Object.entries(Levels.BOARDS).map(([value, name]) => ({ name, value })))),

  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', flags: MessageFlags.Ephemeral });
    if (!Levels.enabled()) return interaction.reply({ content: 'Levels are switched off on this server.', flags: MessageFlags.Ephemeral });
    // Private, and it closes by itself: the kept message in the leaderboard channel is the one everybody sees.
    await interaction.reply({ ...Panels.leaderboardPayload(interaction.guild, { type: interaction.options.getString('board') || 'xp', hidden: true }), flags: MessageFlags.Ephemeral });
    return Panels.closeLater(interaction, '@original');
  },
};
