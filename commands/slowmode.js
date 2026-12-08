// /slowmode: set how long members wait between messages in a channel. 0 switches it off.
// Staff only: Owner, Co-Owner, Admin and Moderator.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const { modOnly } = require('../utils/access');
const { reasonOf, auditReason, withReason, logModeration } = require('../utils/modlog');

const eph = { flags: 64 };
const data = new SlashCommandBuilder()
  .setName('slowmode')
  .setDescription('Set the wait between messages in a channel. 0 switches slow mode off.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .setDMPermission(false)
  .addIntegerOption(o => o.setName('seconds').setDescription('Seconds between messages, 0 to 21600 (6 hours)').setRequired(true).setMinValue(0).setMaxValue(21600))
  .addChannelOption(o => o.setName('channel').setDescription('The channel to change (default: this one)'));
withReason(data, 'changing slow mode');

const human = (s) => {
  if (!s) return 'off';
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  return [h ? `${h} hour${h === 1 ? '' : 's'}` : '', m ? `${m} minute${m === 1 ? '' : 's'}` : '', sec ? `${sec} second${sec === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ');
};

module.exports = {
  data, human,
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const seconds = interaction.options.getInteger('seconds');
    const picked = interaction.options.getChannel('channel') || interaction.channel;
    const channel = interaction.guild.channels.cache.get(picked.id) || picked;
    const reason = reasonOf(interaction);
    if (!channel || typeof channel.setRateLimitPerUser !== 'function') return interaction.reply({ content: 'Slow mode can only be set on a text channel.', ...eph });
    const before = channel.rateLimitPerUser || 0;
    if (before === seconds) return interaction.reply({ content: `Slow mode in <#${channel.id}> is already **${human(seconds)}**.`, ...eph });
    try { await channel.setRateLimitPerUser(seconds, auditReason(interaction.user, reason, 'Slow mode')); }
    catch (error) { return interaction.reply({ content: `I could not change slow mode (${error.message}). I need Manage Channels there.`, ...eph }); }
    await interaction.reply({ content: `**Slow mode in <#${channel.id}>:** ${human(before)} to **${human(seconds)}**.`, ...eph });
    return logModeration(interaction.guild, { action: 'settings', type: 'settings', title: 'Slow mode changed', color: 0x5865f2, moderator: interaction.user, reason,
      fields: [{ name: 'Channel', value: `<#${channel.id}>` }, { name: 'Before', value: human(before) }, { name: 'After', value: human(seconds) }],
      say: `set slow mode in <#${channel.id}> to ${human(seconds)}` });
  },
};
