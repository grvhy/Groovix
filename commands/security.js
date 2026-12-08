// /security status: checks the anti-raid, anti-spam and anti-nuke settings, the log channels and who holds which
// staff permission, and lists what is fine and what needs fixing. Only the person who runs it sees the reply.
// It changes nothing: the limits are changed with /antiraid set and /antinuke set.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const security = require('../utils/security');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('security')
    .setDescription('Security check: anti-raid, anti-nuke, log channels and staff permissions.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('status').setDescription('Check the anti-raid and anti-nuke settings, the log channels and staff permissions.')
      .addBooleanOption(o => o.setName('problems_only').setDescription('Only list what needs attention (default: show everything)'))),

  async execute(interaction) {
    const guild = interaction.guild;
    // Who holds which staff permission is for the people who run the server only.
    const allowed = interaction.user.id === guild.ownerId || interaction.user.id === (process.env.OPERATOR || '').trim() || interaction.member.permissions.has(PermissionsBitField.Flags.Administrator);
    if (!allowed) return interaction.reply({ content: '`/security status` is for Administrators.', flags: 64 });
    await interaction.deferReply({ flags: 64 });
    await guild.roles.fetch().catch(() => {});
    const result = security.report(guild);
    return interaction.editReply({ embeds: security.toEmbeds(interaction.client, result, { problemsOnly: interaction.options.getBoolean('problems_only') ?? false }) });
  },
};
