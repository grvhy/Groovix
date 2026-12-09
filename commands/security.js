// Administrator-only security review and persistent protection controls.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const security = require('../utils/security');
const limits = require('../utils/defenceSettings');
const { logModeration } = require('../utils/modlog');
const { footer } = require('../utils/branding');
const audit = require('../utils/settingsAudit');
const AREAS = ['Protection limits', 'Anti-raid', 'Anti-nuke', 'Appeals'];
const choices = limits.definitions.map(d => ({ name: d.label, value: d.key }));
const settingOption = s => s.addStringOption(o => o.setName('setting').setDescription('Protection limit').setRequired(true).addChoices(...choices));
module.exports = {
  data: new SlashCommandBuilder().setName('security').setDescription('Check security and configure protection limits.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator).setDMPermission(false)
    .addSubcommand(s => s.setName('status').setDescription('Check anti-raid, anti-nuke, log channels and staff permissions.')
      .addBooleanOption(o => o.setName('problems_only').setDescription('Only list problems')))
    .addSubcommand(s => s.setName('limits').setDescription('Show the active link, scam, picture and warning limits.'))
    .addSubcommand(s => settingOption(s.setName('set').setDescription('Change a saved protection limit immediately.'))
      .addIntegerOption(o => o.setName('value').setDescription('Minutes, days, seconds or strikes, as labelled').setRequired(true).setMinValue(0).setMaxValue(40320))
      .addStringOption(o => o.setName('reason').setDescription('Why this limit is changing').setRequired(true).setMaxLength(500)))
    .addSubcommand(s => settingOption(s.setName('reset').setDescription('Reset one protection limit to the environment default.'))
      .addStringOption(o => o.setName('reason').setDescription('Why this limit is being reset').setRequired(true).setMaxLength(500)))
    .addSubcommand(s => s.setName('audit').setDescription('Who changed which protection setting, when, with the value before and after.')
      .addUserOption(o => o.setName('user').setDescription('Only changes made by this person'))
      .addStringOption(o => o.setName('area').setDescription('Only this group of settings').addChoices(...AREAS.map(a => ({ name: a, value: a }))))
      .addIntegerOption(o => o.setName('page').setDescription('Page number (newest first)').setMinValue(1).setMaxValue(200))),
  async execute(interaction) {
    const guild = interaction.guild;
    const allowed = interaction.user.id === guild.ownerId || interaction.user.id === (process.env.OPERATOR || '').trim() || interaction.member.permissions.has(PermissionsBitField.Flags.Administrator);
    if (!allowed) return interaction.reply({ content: '`/security` is for Administrators.', flags: 64 });
    const sub = interaction.options.getSubcommand();
    if (sub === 'set' || sub === 'reset') {
      const key = interaction.options.getString('setting');
      const reason = (interaction.options.getString('reason') || '').trim();
      if (reason.length === 0) return interaction.reply({ content: 'Give a reason for changing the protection limit.', flags: 64 });
      const result = sub === 'set' ? limits.set(key, interaction.options.getInteger('value')) : limits.reset(key);
      if (result.error !== undefined) return interaction.reply({ content: result.error, flags: 64 });
      const rule = limits.definitions.find(d => d.key === key);
      audit.record({ guildId: guild.id, by: interaction.user.id, byName: interaction.user.tag, area: 'Protection limits', key, label: rule ? rule.label : key, before: result.before, after: result.after, reason: sub === 'reset' ? `Reset: ${reason}` : reason });
      await interaction.reply({ content: `**${key}:** ${result.before} → **${result.after}**. Saved and active now.\n**Reason:** ${reason}`, flags: 64, allowedMentions: { parse: [] } });
      return logModeration(guild, { action: 'settings', type: 'settings', title: 'Protection limit changed', moderator: interaction.user, reason,
        fields: [{ name: 'Setting', value: key }, { name: 'Before', value: String(result.before) }, { name: 'After', value: String(result.after) }] });
    }
    if (sub === 'audit') {
      const user = interaction.options.getUser('user');
      const area = interaction.options.getString('area');
      const found = audit.page({ guildId: guild.id, by: user ? user.id : null, area }, interaction.options.getInteger('page') || 1);
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Settings audit log')
        .setDescription(found.total ? found.rows.map(audit.line).join('\n\n').slice(0, 4000) : 'No setting changes are saved for that search yet. Changes made with `/security set`, `/antiraid set` and `/antinuke set` appear here.')
        .setFooter(footer(interaction.client, `Security | Page ${found.page} of ${found.pages} | ${found.total} change${found.total === 1 ? '' : 's'}`)).setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64, allowedMentions: { parse: [] } });
    }
    if (sub === 'limits') {
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Protection limits')
        .setDescription(limits.definitions.map(d => `**${d.label}:** ${limits.value(d.key)}\n-# ${d.key} | range ${d.min}–${d.max}`).join('\n\n'))
        .setFooter(footer(interaction.client, 'Security')).setTimestamp();
      return interaction.reply({ embeds: [embed], flags: 64 });
    }
    await interaction.deferReply({ flags: 64 });
    await guild.roles.fetch().catch(() => {});
    const result = security.report(guild);
    return interaction.editReply({ embeds: security.toEmbeds(interaction.client, result, { problemsOnly: interaction.options.getBoolean('problems_only') ?? false }) });
  },
};
