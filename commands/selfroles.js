const { SlashCommandBuilder, MessageFlags, PermissionsBitField } = require('discord.js');
const SelfRoles = require('../utils/selfroles');
const store = require('../utils/store');

const isAdmin = interaction => interaction.user.id === interaction.guild.ownerId || interaction.user.id === process.env.OPERATOR
  || !!interaction.member?.permissions?.has?.(PermissionsBitField.Flags.ManageGuild);
const choices = SelfRoles.OPTIONS.map(o => ({ name: o.role, value: o.key }));

module.exports = {
  data: new SlashCommandBuilder()
    .setName('selfroles')
    .setDescription('Admin: the self role messages (region, platform, pings, XP opt-out).')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addSubcommand(s => s.setName('post').setDescription('Posts or refreshes the self role messages in the self roles channel.')
      .addBooleanOption(o => o.setName('create-missing').setDescription('Create any of the roles this server does not have yet'))
      .addBooleanOption(o => o.setName('fresh').setDescription('Delete my old self role messages and post new ones')))
    .addSubcommand(s => s.setName('set').setDescription('Point one self role button at a role (and emoji) of your choice.')
      .addStringOption(o => o.setName('option').setDescription('Which button').setRequired(true).addChoices(...choices))
      .addRoleOption(o => o.setName('role').setDescription('The role it gives').setRequired(true))
      .addStringOption(o => o.setName('emoji').setDescription('The emoji on the button')))
    .addSubcommand(s => s.setName('reset').setDescription('Puts one self role button back to its usual role and emoji.')
      .addStringOption(o => o.setName('option').setDescription('Which button').setRequired(true).addChoices(...choices))),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!isAdmin(interaction)) return interaction.reply({ content: '🚫 Only admins can manage self roles.', ...eph });
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply(eph);
    const lines = [];
    if (sub === 'set') {
      const typed = (interaction.options.getString('emoji') || '').trim();
      const emoji = typed ? (await require('../utils/emojis').resolveForSend(typed, guild)).text : null;
      const result = SelfRoles.setOption(guild, interaction.options.getString('option'), interaction.options.getRole('role'), emoji);
      if (result.error) return interaction.editReply({ content: `🚫 ${result.error}`, allowedMentions: { parse: [] } });
      lines.push(`✅ The **${result.option.role}** button now gives <@&${interaction.options.getRole('role').id}>.`);
    } else if (sub === 'reset') {
      const data = store.read('selfroles', () => ({}));
      const key = interaction.options.getString('option');
      if (data && data.map && data.map[key]) { delete data.map[key]; store.write('selfroles', data); }
      lines.push(`✅ The **${SelfRoles.option(key).role}** button is back to its usual role and emoji.`);
    } else {
      const roles = await SelfRoles.missingRoles(guild, { create: interaction.options.getBoolean('create-missing') === true });
      if (roles.made.length) lines.push(`✅ Created: ${roles.made.join(', ')}.`);
      if (roles.missing.length) lines.push(`⚠️ These roles don't exist here, so their buttons are left out: ${roles.missing.join(', ')}. Run \`/selfroles post create-missing:True\` to create them, or \`/selfroles set\` to use roles you already have.`);
    }
    lines.push(await SelfRoles.ensurePanels(guild, { fresh: sub === 'post' && interaction.options.getBoolean('fresh') === true, onlyIfPosted: sub !== 'post' }).catch(error => `⚠️ ${error.message}`));
    return interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
  },
};
