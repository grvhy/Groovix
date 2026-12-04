const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const Levels = require('../utils/levels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('xp')
    .setDescription('Switch your own XP and levels off or back on.')
    .setDMPermission(false)
    .addSubcommand(s => s.setName('optout').setDescription('Stop earning XP and getting level-up messages. What you earned is kept.'))
    .addSubcommand(s => s.setName('optin').setDescription('Earn XP and level up again, right where you left off.')),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!Levels.enabled()) return interaction.reply({ content: 'Levels are switched off on this server.', ...eph });
    const out = interaction.options.getSubcommand() === 'optout';
    if (Levels.isOut(interaction.member) === out) return interaction.reply({ content: out ? 'You are already opted out of XP and levels.' : 'You are already earning XP.', ...eph });
    await interaction.deferReply(eph);
    await Levels.setOut(interaction.member, out);
    return interaction.editReply({ content: out
      ? '🚫 You opted out: you no longer earn XP or get level-up messages, and you are off the leaderboard. What you earned so far is kept. `/xp optin` switches it back on.'
      : '✅ You opted back in: you earn XP and level up again, right where you left off.' });
  },
};
