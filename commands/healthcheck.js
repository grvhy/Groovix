// /healthcheck: tests the bot's permissions, role order, verification channels, the other channels it posts in
// and the saved-data folder, and lists what is ready and what needs fixing. Only the person who runs it sees the reply.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const health = require('../utils/health');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('healthcheck')
    .setDescription('Check the setup: permissions, role order, verification, channels and saved data.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addBooleanOption(o => o.setName('problems_only').setDescription('Only list what needs attention (default: show everything)')),

  async execute(interaction) {
    await interaction.deferReply({ flags: 64 });
    await interaction.guild.roles.fetch().catch(() => {});
    await require('../utils/access').loadOverrides(interaction.guild).catch(() => {});
    await health.prepare(interaction.guild);
    const result = health.run(interaction.guild);
    return interaction.editReply({ embeds: [health.toEmbed(interaction.client, result, { problemsOnly: interaction.options.getBoolean('problems_only') ?? false })] });
  },
};
