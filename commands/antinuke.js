// /antinuke: see and change the anti-nuke limits and who is trusted, without touching .env.
// Changes are only for the server owner and trusted people, so a rogue admin can't switch the protection down first.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const { CFG, isTrusted, setSetting, resetSettings, loadOverrides, extraTrusted, setExtraTrusted } = require('../utils/protect');
const { logIncident } = require('../utils/incidents');

const SETTINGS = {
  action_limit: { key: 'ANTINUKE_ACTION_LIMIT', label: 'Action limit', show: v => `${v} destructive actions` },
  action_seconds: { key: 'ANTINUKE_ACTION_SECONDS', label: 'Detection window', show: v => `${v} seconds` },
  edit_limit: { key: 'ANTINUKE_EDIT_LIMIT', label: 'Rename and permission change limit', show: v => (Number(v) === 0 ? 'off' : `${v} changes`) },
  identity_limit: { key: 'ANTINUKE_IDENTITY_LIMIT', label: 'Server name, icon and banner change limit', show: v => (Number(v) === 0 ? 'off' : `${v} changes`) },
  action: { key: 'ANTINUKE_ACTION', label: 'What happens to them', show: v => (v === 'ban' ? 'ban' : 'quarantine (all roles removed + timeout)') },
};
const current = () => ({ action_limit: CFG.nukeActions(), action_seconds: CFG.nukeSeconds(), edit_limit: CFG.nukeEdits(), identity_limit: CFG.nukeIdentity(), action: CFG.nukeAction() });
const eph = { flags: 64 };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('antinuke')
    .setDescription('Anti-nuke: stops anyone mass-deleting channels or roles, mass-banning or adding unknown bots.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('status').setDescription('Show the anti-nuke limits, what is watched and who is trusted.'))
    .addSubcommand(s => s.setName('set').setDescription('Change the anti-nuke limits (server owner and trusted people only).')
      .addIntegerOption(o => o.setName('action_limit').setDescription('How many destructive actions stop the person doing them').setMinValue(2).setMaxValue(50))
      .addIntegerOption(o => o.setName('action_seconds').setDescription('Those actions must happen within this many seconds').setMinValue(5).setMaxValue(600))
      .addIntegerOption(o => o.setName('edit_limit').setDescription('How many renames and permission changes stop the person (0 = off)').setMinValue(0).setMaxValue(100))
      .addIntegerOption(o => o.setName('identity_limit').setDescription('How many server name, icon or banner changes are allowed (0 = off)').setMinValue(0).setMaxValue(20))
      .addStringOption(o => o.setName('action').setDescription('What happens to the person')
        .addChoices({ name: 'Quarantine: all roles removed + timeout (can be undone)', value: 'quarantine' }, { name: 'Ban', value: 'ban' })))
    .addSubcommand(s => s.setName('reset').setDescription('Put the anti-nuke limits back to the values in the .env file (server owner and trusted people only).'))
    .addSubcommand(s => s.setName('trust').setDescription('Anti-nuke never touches this person, and they may add bots (server owner only).')
      .addUserOption(o => o.setName('user').setDescription('The person to trust').setRequired(true)))
    .addSubcommand(s => s.setName('untrust').setDescription('Take someone off the trusted list (server owner only).')
      .addUserOption(o => o.setName('user').setDescription('The person to remove').setRequired(true))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    const me = interaction.user;
    const note = (title, lines) => logIncident(guild, 'settings', new EmbedBuilder().setColor(0x5865f2).setTitle(title)
      .setDescription(lines.join('\n')).addFields({ name: 'By', value: `<@${me.id}>` }).setTimestamp(), { by: me.id, byTag: me.tag });

    if (sub === 'set' || sub === 'reset') {
      if (!isTrusted(guild, me.id)) return interaction.reply({ content: 'Only the server owner and trusted people can change the anti-nuke settings.', ...eph });
      const before = current();
      if (sub === 'set') {
        const picked = Object.keys(SETTINGS).filter(name => interaction.options.get(name) !== null);
        if (!picked.length) return interaction.reply({ content: 'Pick at least one setting to change, e.g. `/antinuke set action_limit:4`.', ...eph });
        for (const name of picked) setSetting(SETTINGS[name].key, interaction.options.get(name).value);
      } else {
        resetSettings(Object.values(SETTINGS).map(s => s.key));
      }
      const after = current();
      const changes = Object.keys(SETTINGS).filter(name => String(before[name]) !== String(after[name]))
        .map(name => `**${SETTINGS[name].label}:** ${SETTINGS[name].show(before[name])} → ${SETTINGS[name].show(after[name])}`);
      if (!changes.length) return interaction.reply({ content: 'Nothing changed: those are already the current settings.', ...eph });
      for (const name of Object.keys(SETTINGS).filter(n => String(before[n]) !== String(after[n]))) {
        require('../utils/settingsAudit').record({ guildId: guild.id, by: me.id, byName: me.tag, area: 'Anti-nuke', key: SETTINGS[name].key, label: SETTINGS[name].label, before: SETTINGS[name].show(before[name]), after: SETTINGS[name].show(after[name]), reason: sub === 'reset' ? 'Reset to the .env value' : null });
      }
      await note(sub === 'set' ? 'Anti-nuke settings changed' : 'Anti-nuke settings reset', changes);
      return interaction.reply({ content: `✅ ${sub === 'set' ? 'Saved' : 'Reset'}. This takes effect straight away and stays after a restart.\n${changes.join('\n')}`, ...eph });
    }

    if (sub === 'trust' || sub === 'untrust') {
      const operators = String(process.env.OPERATOR || '').split(',').map(s => s.trim()).filter(Boolean);
      if (me.id !== guild.ownerId && !operators.includes(me.id)) return interaction.reply({ content: 'Only the server owner can change who is trusted.', ...eph });
      const user = interaction.options.getUser('user');
      const list = extraTrusted();
      if (sub === 'trust') {
        if (user.bot) return interaction.reply({ content: 'Bots can\'t be trusted here. A trusted person can add a bot, and that bot is then watched like everyone else.', ...eph });
        if (isTrusted(guild, user.id)) return interaction.reply({ content: `<@${user.id}> is already trusted.`, ...eph });
        setExtraTrusted([...list, user.id]);
        await note('Anti-nuke: trusted person added', [`<@${user.id}> (${user.id}) is now trusted: anti-nuke will not act on them and they may add bots.`]);
        return interaction.reply({ content: `✅ <@${user.id}> is now trusted.`, ...eph });
      }
      if (!list.includes(user.id)) {
        return interaction.reply({ content: isTrusted(guild, user.id)
          ? `<@${user.id}> is trusted through the server owner role or the \`.env\` file, so that can't be changed from Discord.`
          : `<@${user.id}> is not on the trusted list.`, ...eph });
      }
      setExtraTrusted(list.filter(id => id !== user.id));
      await note('Anti-nuke: trusted person removed', [`<@${user.id}> (${user.id}) is no longer trusted.`]);
      return interaction.reply({ content: `✅ <@${user.id}> is no longer trusted.`, ...eph });
    }

    const changed = Object.values(SETTINGS).filter(s => loadOverrides()[s.key] !== undefined).map(s => s.label.toLowerCase());
    const trusted = [...new Set([guild.ownerId, ...CFG.trusted()])].filter(Boolean);
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Anti-nuke')
      .setDescription([
        `**Limit:** ${CFG.nukeActions()} destructive actions within ${CFG.nukeSeconds()} seconds`,
        `**Then:** ${CFG.nukeAction() === 'ban' ? 'the person is banned' : 'the person loses every role and is timed out (quarantine)'}; bots are always banned`,
        '**Counted:** deleting or creating channels and roles, bans, kicks, new webhooks, deleting emojis and stickers',
        '**Stopped at once:** pruning members, giving @everyone dangerous permissions, adding a bot without being trusted',
        '**Put back:** deleted channels and roles are recreated, @everyone permissions are restored',
        `**Trusted (never touched):** ${trusted.map(id => `<@${id}>`).join(' ')}`,
        '',
        '-# Every trigger is posted in the security log and pings the server owner. Review with `/incidents review`, reverse with `/incidents undo`.',
        changed.length ? `-# Changed with \`/antinuke set\`: ${changed.join(', ')}. \`/antinuke reset\` goes back to the .env values.` : '-# Change the limits with `/antinuke set`, and who is trusted with `/antinuke trust`.',
      ].join('\n'));
    return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] }, ...eph });
  },
};
