// /lockdown: stop members writing in one channel, or in every channel, while staff deal with a raid or an argument.
// /unlock puts everything back exactly as it was. Staff only: Owner, Co-Owner, Admin and Moderator.
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder } = require('discord.js');
const Lock = require('../utils/lockdown');
const { modOnly } = require('../utils/access');
const { reasonOf, withReason, logModeration } = require('../utils/modlog');
const { footer } = require('../utils/branding');

const eph = { flags: 64 };
const data = new SlashCommandBuilder()
  .setName('lockdown')
  .setDescription('Stop members sending messages in a channel, or in the whole server.')
  .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
  .setDMPermission(false)
  .addChannelOption(o => o.setName('channel').setDescription('The channel to lock (default: this one)'))
  .addStringOption(o => o.setName('scope').setDescription('Lock one channel or every channel members can write in')
    .addChoices({ name: 'This channel', value: 'channel' }, { name: 'Whole server', value: 'server' }));
withReason(data, 'locking it');

function notice(client, reason) {
  const embed = new EmbedBuilder().setColor(0xed4245).setTitle('Channel Locked')
    .setDescription(`**Chat is paused here for now.** Staff are dealing with something and will open the channel again shortly.\n**Reason:** ${reason}\n-# You do not need to do anything. Please do not message staff about it.`);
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
      const channels = Lock.serverChannels(guild).filter(ch => !Lock.isLocked(ch.id));
      if (!channels.length) return interaction.editReply('Every channel members can write in is already locked.');
      let done = 0; const failed = [];
      for (const ch of channels) {
        const out = await Lock.lock(ch, { by: interaction.user.id, reason });
        if (out.ok) { done++; if (ch.isTextBased?.()) await ch.send(notice(interaction.client, reason)).catch(() => {}); } else failed.push(`<#${ch.id}>`);
      }
      await logModeration(guild, { action: 'lock', type: 'mod', title: 'Server locked down', color: 0xed4245, moderator: interaction.user, reason,
        fields: [{ name: 'Channels locked', value: String(done) }], say: `locked down the server (${done} channel${done === 1 ? '' : 's'})` });
      return interaction.editReply(`**Server locked down:** ${done} channel${done === 1 ? '' : 's'} locked.${failed.length ? `\nI could not lock ${failed.slice(0, 15).join(' ')}.` : ''}\nOpen it again with \`/unlock scope:Whole server\`.`);
    }

    const channel = interaction.options.getChannel('channel') || interaction.channel;
    const target = guild.channels.cache.get(channel.id) || channel;
    const out = await Lock.lock(target, { by: interaction.user.id, reason });
    if (!out.ok) return interaction.editReply(out.why === 'already' ? `<#${target.id}> is already locked. Open it with \`/unlock\`.` : out.why);
    if (target.isTextBased?.()) await target.send(notice(interaction.client, reason)).catch(() => {});
    await logModeration(guild, { action: 'lock', title: 'Channel locked', color: 0xed4245, moderator: interaction.user, reason,
      fields: [{ name: 'Channel', value: `<#${target.id}>` }], say: `locked the channel <#${target.id}>` });
    return interaction.editReply(`**Locked:** <#${target.id}>. Members can read but not write. Open it again with \`/unlock\`.`);
  },
};
