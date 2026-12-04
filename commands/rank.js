const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const Levels = require('../utils/levels');
const Panels = require('../utils/levelPanels');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('rank')
    .setDescription('Shows your level, XP, rank and name colour (or someone else\'s).')
    .setDMPermission(false)
    .addUserOption(o => o.setName('user').setDescription('Whose level to show (default: you)')),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!Levels.enabled()) return interaction.reply({ content: 'Levels are switched off on this server.', ...eph });
    const picked = interaction.options.getUser('user');
    const member = picked ? await interaction.guild.members.fetch(picked.id).catch(() => null) : interaction.member;
    if (!member) return interaction.reply({ content: 'That person is not in this server.', ...eph });
    if (member.user.bot) return interaction.reply({ content: 'Bots don\'t earn XP.', ...eph });
    return interaction.reply(Panels.rankPayload(interaction.guild, member));
  },
};
