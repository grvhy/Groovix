// /counts: for the server owner and admins.
//   /counts check    compares the saved vouch counts and ticket numbers with the server and offers to correct them
//   /counts undo     puts back the numbers of the last correction
//   /counts history  shows who corrected what
const { SlashCommandBuilder, PermissionsBitField, AttachmentBuilder, EmbedBuilder } = require('discord.js');
const axios = require('axios');
const { avatarPng, footer } = require('../utils/branding');
const { buildCountHistoryPdf } = require('../utils/auditPdf');
const { checkLatest } = require('../utils/backupCheck');
const C = require('../utils/counts');
const { logModeration, withReason, reasonOf } = require('../utils/modlog');

const eph = { flags: 64 };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('counts')
    .setDescription('Compare saved vouch and ticket totals with the server and correct mismatches.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.Administrator)
    .setDMPermission(false)
    .addSubcommand(s => withReason(s.setName('check').setDescription('Compare what I saved with the server. Nothing changes until you choose.'), 'correcting the counts'))
    .addSubcommand(s => withReason(s.setName('undo').setDescription('Put back the numbers from before the last correction.'), 'undoing the correction'))
    .addSubcommand(s => s.setName('history').setDescription('Show who corrected which counts, and when.'))
    .addSubcommand(s => s.setName('export').setDescription('Export the full saved count correction history as a PDF.'))
    .addSubcommand(s => s.setName('backupcheck').setDescription('Test latest vouch and ticket backups without changing live data.')),

  async execute(interaction) {
    const guild = interaction.guild;
    if (!C.mayManage(guild, interaction.member)) {
      return interaction.reply({ content: 'Only the server owner and admins can check and correct the counts.', ...eph });
    }
    const sub = interaction.options.getSubcommand();

    if (sub === 'export') {
      await interaction.deferReply(eph);
      const entries = C.history(guild.id);
      const avatar = await axios.get(avatarPng(interaction.client, 256), { responseType: 'arraybuffer', timeout: 10000, maxContentLength: 2 * 1024 * 1024 }).then(response => Buffer.from(response.data)).catch(() => null);
      const report = await buildCountHistoryPdf({
        serverName: (process.env.REPORT_SERVER_NAME || '').trim() || guild.name,
        guildId: guild.id, entries, avatar,
        names: { user: id => guild.members.cache?.get(id)?.user?.tag || interaction.client.users?.cache?.get(id)?.tag || null },
      });
      if (report.buffer.length > 9.5 * 1024 * 1024) return interaction.editReply('The PDF is too large to attach in Discord.');
      const name = `groovix-count-corrections-${new Date().toISOString().slice(0, 10)}.pdf`;
      return interaction.editReply({ content: `Full saved correction history: ${entries.length} corrections, no filters.`, files: [new AttachmentBuilder(report.buffer, { name })] });
    }

    if (sub === 'backupcheck') {
      await interaction.deferReply(eph);
      const report = await checkLatest(guild);
      const embed = new EmbedBuilder().setColor(report.rows.every(row => row.ok) && !report.discordError ? 0x57f287 : 0xfee75c)
        .setTitle('Backup restore check').setFooter(footer(interaction.client, 'Counts'))
        .setDescription('Read-only rehearsal: live counts, tickets, files and backups were not changed. A valid backup may be older than your live totals.');
      for (const row of report.rows) embed.addFields({ name: `${row.source} — ${row.name}`, value: row.ok ? `Restorable: ${row.total} total across ${row.records} records.\nBackup date: <t:${Math.floor(row.at / 1000)}:f>` : `Not verified: ${row.error}` });
      if (report.discordError) embed.addFields({ name: 'Discord backup', value: report.discordError });
      return interaction.editReply({ embeds: [embed] });
    }

    if (sub === 'history') return interaction.reply({ embeds: [C.historyEmbed(interaction.client, C.history(guild.id))], ...eph });

    if (sub === 'undo') {
      const result = C.undo(guild, interaction.user);
      if (!result) return interaction.reply({ content: 'There is no correction to put back.', ...eph });
      await interaction.deferReply(eph);
      await logModeration(guild, {
        action: 'settings', type: 'settings', title: 'Count correction put back', emoji: '🧮', color: 0x95a5a6, moderator: interaction.user, reason: reasonOf(interaction),
        fields: [{ name: 'Put back', value: result.restored.map(c => C.changeLine({ ...c, from: c.to, to: c.from })).join('\n') || 'Nothing', inline: false }],
      });
      const skipped = result.skipped.length ? `\n${result.skipped.length} number(s) had already moved on since the correction, so I left them alone.` : '';
      return interaction.editReply(`↩️ Put back ${result.restored.length} number(s) from the correction by <@${result.entry.by}>.${skipped}`);
    }

    await interaction.deferReply(eph);
    const report = await C.compare(guild);
    report.reason = interaction.options.getString('reason');
    return interaction.editReply(C.reportPayload(interaction.client, report, C.hold(report)));
  },
};
