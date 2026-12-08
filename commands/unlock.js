// /unlock: opens a channel (or every channel) locked with /lockdown, putting the permissions back as they were.
// Staff only: Owner, Co-Owner, Admin and Moderator.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const Lock = require('../utils/lockdown');
const { modOnly } = require('../utils/access');
const { reasonOf, withReason, logModeration } = require('../utils/modlog');
const { footer } = require('../utils/branding');

const eph = { flags: 64 };
const data = new SlashCommandBuilder()
  .setName('unlock')
  .setDescription('Open a channel, or the whole server, that was locked with /lockdown.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .setDMPermission(false)
  .addChannelOption(o => o.setName('channel').setDescription('The channel to open (default: this one)'))
  .addStringOption(o => o.setName('scope').setDescription('Open one channel or every locked channel')
    .addChoices({ name: 'This channel', value: 'channel' }, { name: 'Whole server', value: 'server' }));
withReason(data, 'opening it');

function notice(client) {
  const embed = new EmbedBuilder().setColor(0x57f287).setTitle('Channel Unlocked').setDescription('**Chat is open again.** Thank you for waiting.');
  try { embed.setFooter(footer(client, 'Lockdown')).setTimestamp(); } catch { /* shown without a footer */ }
  return { embeds: [embed], allowedMentions: { parse: [] } };
}

module.exports = {
  data, notice,
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const guild = interaction.guild;
    const reason = reasonOf(interaction);
    const scope = interaction.options.getString('scope') || 'channel';
    await interaction.deferReply(eph);

    if (scope === 'server') {
      const ids = Lock.lockedIn(guild);
      if (!ids.length) return interaction.editReply('No channel is locked right now.');
      let done = 0; const failed = [];
      for (const id of ids) {
        const ch = guild.channels.cache.get(id);
        const out = await Lock.unlock(ch, { reason });
        if (out.ok) { done++; if (ch.isTextBased?.()) await ch.send(notice(interaction.client)).catch(() => {}); } else failed.push(`<#${id}>`);
      }
      await logModeration(guild, { action: 'unlock', type: 'mod', title: 'Server lockdown lifted', color: 0x57f287, moderator: interaction.user, reason,
        fields: [{ name: 'Channels opened', value: String(done) }], say: `lifted the server lockdown (${done} channel${done === 1 ? '' : 's'})` });
      return interaction.editReply(`**Lockdown lifted:** ${done} channel${done === 1 ? '' : 's'} opened.${failed.length ? `\nI could not open ${failed.slice(0, 15).join(' ')}.` : ''}`);
    }

    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const target = guild.channels.cache.get(channel.id) || channel;
    if (!Lock.isLocked(target.id)) return interaction.editReply(`<#${target.id}> was not locked with \`/lockdown\`, so I left its permissions alone.`);
    const out = await Lock.unlock(target, { reason });
    if (!out.ok) return interaction.editReply(out.why);
    if (target.isTextBased?.()) await target.send(notice(interaction.client)).catch(() => {});
    await logModeration(guild, { action: 'unlock', title: 'Channel unlocked', color: 0x57f287, moderator: interaction.user, reason,
      fields: [{ name: 'Channel', value: `<#${target.id}>` }], say: `unlocked the channel <#${target.id}>` });
    return interaction.editReply(`**Unlocked:** <#${target.id}>. Its permissions are back as they were.`);
  },
};
