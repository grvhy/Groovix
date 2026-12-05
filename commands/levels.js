const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const Levels = require('../utils/levels');

// /levels opt in and /levels opt out: the only level commands members have. Everything else is /leveladmin.
module.exports = {
  data: new SlashCommandBuilder()
    .setName('levels')
    .setDescription('Switch your own XP and levels on or off.')
    .setDMPermission(false)
    .addSubcommandGroup(g => g.setName('opt').setDescription('Switch your own XP and levels on or off.')
      .addSubcommand(s => s.setName('in').setDescription('Earn XP and level up again, right where you left off.'))
      .addSubcommand(s => s.setName('out').setDescription('Stop earning XP and getting level-up messages. What you earned is kept.'))),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!Levels.enabled()) return interaction.reply({ content: 'Levels are switched off on this server.', ...eph });
    const out = interaction.options.getSubcommand() === 'out';
    if (Levels.isOut(interaction.member) === out) return interaction.reply({ content: out ? 'You are already opted out of XP and levels.' : 'You are already earning XP.', ...eph });
    await interaction.deferReply(eph);
    await Levels.setOut(interaction.member, out);
    return interaction.editReply({ content: out
      ? '🚫 You opted out: you no longer earn XP or get level-up messages, and you are off the leaderboard. What you earned so far is kept. `/levels opt in` switches it back on.'
      : '✅ You opted back in: you earn XP and level up again, right where you left off.' });
  },
};
