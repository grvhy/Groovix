// /antiraid: see or switch raid mode by hand, and change the anti-raid limits without touching .env.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const { CFG, raidActive, raidEndsAt, startRaid, stopRaid, setSetting, resetSettings, loadOverrides } = require('../utils/protect');
const { logIncident } = require('../utils/incidents');

// Option name -> the setting it changes and how to describe it.
const SETTINGS = {
  join_limit: { key: 'ANTIRAID_JOIN_LIMIT', label: 'Join limit', show: v => (Number(v) === 0 ? 'off' : `${v} joins`) },
  join_seconds: { key: 'ANTIRAID_JOIN_SECONDS', label: 'Detection window', show: v => `${v} seconds` },
  lock_minutes: { key: 'ANTIRAID_LOCK_MINUTES', label: 'Raid mode length', show: v => `${v} minutes` },
  action: { key: 'ANTIRAID_ACTION', label: 'Action on raiders', show: v => v },
  min_account_age_hours: { key: 'ANTIRAID_MIN_ACCOUNT_AGE_HOURS', label: 'Minimum account age', show: v => (Number(v) === 0 ? 'off' : `${v} hours`) },
};
const current = () => ({
  join_limit: CFG.raidJoins(), join_seconds: CFG.raidSeconds(), lock_minutes: CFG.raidMinutes(),
  action: CFG.raidAction(), min_account_age_hours: CFG.minAccountHours(),
});

module.exports = {
  data: new SlashCommandBuilder()
    .setName('antiraid')
    .setDescription('Raid mode: remove new joins and pause verification.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('status').setDescription('Show whether raid mode is on and the current limits.'))
    .addSubcommand(s => s.setName('on').setDescription('Switch raid mode on now.')
      .addIntegerOption(o => o.setName('minutes').setDescription('How long for (default 30)').setMinValue(1).setMaxValue(1440)))
    .addSubcommand(s => s.setName('off').setDescription('Switch raid mode off.'))
    .addSubcommand(s => s.setName('set').setDescription('Change the anti-raid limits (Administrators only). Fill in only what you want to change.')
      .addIntegerOption(o => o.setName('join_limit').setDescription('How many joins switch raid mode on (0 = never switch on by itself)').setMinValue(0).setMaxValue(100))
      .addIntegerOption(o => o.setName('join_seconds').setDescription('Those joins must happen within this many seconds').setMinValue(1).setMaxValue(600))
      .addIntegerOption(o => o.setName('lock_minutes').setDescription('How long raid mode stays on, in minutes').setMinValue(1).setMaxValue(1440))
      .addStringOption(o => o.setName('action').setDescription('What happens to accounts caught in a raid')
        .addChoices({ name: 'Kick', value: 'kick' }, { name: 'Ban', value: 'ban' }))
      .addIntegerOption(o => o.setName('min_account_age_hours').setDescription('Remove accounts newer than this many hours on join (0 = off)').setMinValue(0).setMaxValue(8760)))
    .addSubcommand(s => s.setName('reset').setDescription('Put the anti-raid limits back to the values in the .env file (Administrators only).')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const eph = { flags: 64 };

    if (sub === 'set' || sub === 'reset') {
      const isAdmin = interaction.user.id === guild.ownerId || interaction.member.permissions.has(PermissionsBitField.Flags.Administrator);
      if (!isAdmin) return interaction.reply({ content: 'Only Administrators can change the anti-raid settings.', ...eph });
      const before = current();

      if (sub === 'set') {
        const picked = Object.keys(SETTINGS).filter(name => interaction.options.get(name) !== null);
        if (!picked.length) return interaction.reply({ content: 'Pick at least one setting to change, e.g. `/antiraid set join_limit:10`.', ...eph });
        for (const name of picked) setSetting(SETTINGS[name].key, interaction.options.get(name).value);
      } else {
        resetSettings(Object.values(SETTINGS).map(s => s.key));
      }

      const after = current();
      const changes = Object.keys(SETTINGS).filter(name => String(before[name]) !== String(after[name]))
        .map(name => `**${SETTINGS[name].label}:** ${SETTINGS[name].show(before[name])} → ${SETTINGS[name].show(after[name])}`);
      if (!changes.length) return interaction.reply({ content: 'Nothing changed: those are already the current settings.', ...eph });
      for (const name of Object.keys(SETTINGS).filter(n => String(before[n]) !== String(after[n]))) {
        require('../utils/settingsAudit').record({ guildId: guild.id, by: interaction.user.id, byName: interaction.user.tag, area: 'Anti-raid', key: SETTINGS[name].key, label: SETTINGS[name].label, before: SETTINGS[name].show(before[name]), after: SETTINGS[name].show(after[name]), reason: sub === 'reset' ? 'Reset to the .env value' : null });
      }
      await logIncident(guild, 'settings', new EmbedBuilder().setColor(0x5865f2)
        .setTitle(sub === 'set' ? 'Anti-raid settings changed' : 'Anti-raid settings reset')
        .setDescription(changes.join('\n')).addFields({ name: 'By', value: `<@${interaction.user.id}>` }).setTimestamp(), { by: interaction.user.id });
      return interaction.reply({ content: `✅ ${sub === 'set' ? 'Saved' : 'Reset'}. This takes effect straight away and stays after a restart.\n${changes.join('\n')}`, ...eph });
    }

    if (sub === 'on') {
      const minutes = interaction.options.getInteger('minutes') || 30;
      await startRaid(guild, `**Switched on by ${interaction.user.tag}.**`, minutes, interaction.user.id);
      return interaction.reply({ content: `Raid mode is ON until <t:${Math.floor(raidEndsAt(guild.id) / 1000)}:t>. New joins are removed and verification is paused.`, ...eph });
    }
    if (sub === 'off') {
      const was = await stopRaid(guild);
      return interaction.reply({ content: was ? '✅ Raid mode is OFF. People can join and verify again.' : 'Raid mode was not on.', ...eph });
    }
    const on = raidActive(guild.id);
    const changed = Object.values(SETTINGS).filter(s => loadOverrides()[s.key] !== undefined).map(s => s.label.toLowerCase());
    return interaction.reply({
      content: [
        `**Raid mode:** ${on ? `ON until <t:${Math.floor(raidEndsAt(guild.id) / 1000)}:t>` : '✅ off'}`,
        `**Join flood:** ${CFG.raidJoins() > 0 ? `${CFG.raidJoins()} joins in ${CFG.raidSeconds()}s switches it on` : 'does not switch on by itself; when on, it lasts'} for ${CFG.raidMinutes()} minutes (new joins are ${CFG.raidAction() === 'ban' ? 'banned' : 'kicked'})`,
        `**New accounts:** ${CFG.minAccountHours() > 0 ? `removed on join if newer than ${CFG.minAccountHours()} hours` : 'no age limit'}`,
        `**Spam:** ${CFG.spamMessages()} messages in ${CFG.spamSeconds()}s, the same message ${CFG.spamRepeats()} times, or ${CFG.spamMentions()}+ pings = ${CFG.spamTimeoutMinutes()} minute timeout`,
        `**Anti-nuke:** ${CFG.nukeActions()} destructive actions in ${CFG.nukeSeconds()}s = ${CFG.nukeAction() === 'ban' ? 'ban' : 'all roles removed + timeout'}`,
        changed.length ? `-# Changed with \`/antiraid set\`: ${changed.join(', ')}. \`/antiraid reset\` goes back to the .env values.` : '-# Change the anti-raid limits with `/antiraid set`.',
      ].join('\n'),
      ...eph,
    });
  },
};
