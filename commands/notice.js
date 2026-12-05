const { SlashCommandBuilder, EmbedBuilder, MessageFlags, PermissionsBitField } = require('discord.js');
const Notices = require('../utils/notices');
const { footer } = require('../utils/branding');

const isAdmin = interaction => interaction.user.id === interaction.guild.ownerId || interaction.user.id === process.env.OPERATOR
  || !!interaction.member?.permissions?.has?.(PermissionsBitField.Flags.ManageGuild);
const choices = Notices.DEFS.map(d => ({ name: d.name, value: d.key }));

module.exports = {
  data: new SlashCommandBuilder()
    .setName('notice')
    .setDescription('Admin: the notices Groovix keeps (Xbox Enforcement Notice, vouch reminder).')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addSubcommand(s => s.setName('list').setDescription('Shows each notice and where it is posted.'))
    .addSubcommand(s => s.setName('refresh').setDescription('Brings every posted notice up to date without pinging anyone.'))
    .addSubcommand(s => s.setName('post').setDescription('Posts a notice again as a new message.')
      .addStringOption(o => o.setName('notice').setDescription('Which notice').setRequired(true).addChoices(...choices))
      .addBooleanOption(o => o.setName('ping').setDescription('Ping the notice role above it (default: no)'))),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!isAdmin(interaction)) return interaction.reply({ content: '🚫 Only admins can manage notices.', ...eph });
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const quiet = { allowedMentions: { parse: [] } };

    if (sub === 'list') {
      const role = guild.roles.cache.get(Notices.pingRoleId());
      const lines = Notices.list().map(x => `**${x.name}** • <#${x.channelId}> • footer \`Groovix | ${x.area}\``);
      lines.push('', `Notices are posted without a ping. \`/notice post ping:True\` pings ${role ? `<@&${role.id}>` : 'nobody (the notice role was not found)'}.`);
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Notices').setDescription(lines.join('\n')).setFooter(footer(guild.client, 'Notice'));
      return interaction.reply({ embeds: [embed], ...eph, ...quiet });
    }
    await interaction.deferReply(eph);
    if (sub === 'refresh') {
      const notes = await Notices.ensureAll(guild, { onlyIfPosted: true });
      return interaction.editReply({ content: notes.map(note => `• ${note}`).join('\n'), ...quiet });
    }
    const key = interaction.options.getString('notice');
    const note = await Notices.ensure(guild, key, { fresh: true, ping: interaction.options.getBoolean('ping') === true }).catch(error => `⚠️ ${error.message}`);
    return interaction.editReply({ content: note, ...quiet });
  },
};
