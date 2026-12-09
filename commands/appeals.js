// /appeals: staff look at timeout appeals. `list` shows the ones waiting, `view` shows one again with its buttons,
// `channel` chooses where appeals are posted for staff and proves the bot can post a message with buttons there.
// Staff only: Owner, Co-Owner, Admin and Moderator. Answering is done with the buttons (utils/appeals.js).
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder, MessageFlags, ChannelType } = require('discord.js');
const A = require('../utils/appeals');
const { modOnly } = require('../utils/access');
const { footer } = require('../utils/branding');

const eph = { flags: MessageFlags.Ephemeral };
const stamp = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

// /appeals channel: test the current channel, or test a new one and save it only when the test passes.
async function channel(interaction) {
  const guild = interaction.guild;
  const picked = interaction.options.getChannel('channel');
  const reset = interaction.options.getBoolean('reset') === true;
  if (picked && reset) return interaction.reply({ content: 'Pick a channel **or** use reset, not both.', ...eph });
  await interaction.deferReply(eph);
  const wanted = picked ? guild.channels.cache.get(picked.id) || null
    : reset ? guild.channels.cache.get(A.envChannelId()) || null
      : await A.staffChannel(guild);
  if (!wanted) return interaction.editReply({ content: reset ? 'The channel named in the settings file (`APPEALS_CHANNEL_ID`) is not in this server, so nothing changed.' : 'I could not find that channel, so nothing changed.' });
  const test = await A.testChannel(guild, wanted);
  const lines = [];
  if (test.missing.length) lines.push(`I can't post in <#${wanted.id}>. I am missing: **${test.missing.join('**, **')}**. Give my role those permissions in that channel and run this again.`);
  else if (test.error) lines.push(`The test in <#${wanted.id}> failed: ${test.error}`);
  else lines.push(`Test passed in <#${wanted.id}>: I ${test.steps.join(', ')}.`);
  const changing = picked || reset;
  if (!changing) {
    if (test.seenBy.length) lines.push(`Warning: ${test.seenBy.join(' and ')} can see that channel. Appeals are private, so hide it from members.`);
    lines.push(test.ok ? `Timeout appeals are posted there. ${A.open(guild.id).length} waiting.` : 'Until this is fixed, new appeals can fail to reach staff.');
    return interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
  }
  if (!test.ok) { lines.push('**Nothing was changed.**'); return interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } }); }
  if (test.seenBy.length) {
    lines.push(`**Nothing was changed:** ${test.seenBy.join(' and ')} can see <#${wanted.id}>. Appeals hold what members wrote in private, so hide the channel from members first, then run this again.`);
    return interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
  }
  const { before, after } = A.setChannel(reset ? null : wanted);
  const reason = (interaction.options.getString('reason') || '').trim() || null;
  if (before === after) lines.push(`<#${after}> was already the appeal review channel.`);
  else {
    const waiting = A.open(guild.id).filter(a => a.channelId && a.channelId !== after).length;
    lines.push(`**Saved.** New timeout appeals now go to <#${after}> (before: <#${before}>).${waiting ? ` ${waiting} appeal(s) already waiting stay where they were posted.` : ''}`);
    try { require('../utils/settingsAudit').record({ guildId: guild.id, by: interaction.user.id, byName: interaction.user.tag, area: 'Appeals', key: 'APPEALS_CHANNEL', label: 'Appeal review channel', before, after, reason: reset ? `Reset${reason ? `: ${reason}` : ''}` : reason }); } catch { /* the change is still logged below */ }
    try {
      await require('../utils/modlog').logModeration(guild, { action: 'settings', type: 'settings', title: 'Appeal review channel changed', color: 0x5865f2, moderator: interaction.user, reason,
        fields: [{ name: 'Before', value: `<#${before}>` }, { name: 'After', value: `<#${after}>` }] });
    } catch { /* logging never stops the change */ }
  }
  return interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('appeals')
    .setDescription('Staff: timeout appeals waiting for an answer.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('list').setDescription('Appeals waiting for an answer, or one member\'s appeals.')
      .addUserOption(o => o.setName('user').setDescription('Show every appeal this member has sent')))
    .addSubcommand(s => s.setName('view').setDescription('Show one appeal again with its Approve and Deny buttons.')
      .addIntegerOption(o => o.setName('id').setDescription('The appeal number').setRequired(true).setMinValue(1)))
    .addSubcommand(s => s.setName('channel').setDescription('Choose where timeout appeals are posted for staff, and test that I can post there.')
      .addChannelOption(o => o.setName('channel').setDescription('The new appeal review channel (leave empty to test the current one)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addBooleanOption(o => o.setName('reset').setDescription('Go back to the channel named in the settings file'))
      .addStringOption(o => o.setName('reason').setDescription('Why the channel is changing. Saved in the logs').setMaxLength(300))),
  async execute(interaction) {
    const refused = modOnly(interaction);
    if (refused) return interaction.reply({ content: refused, ...eph });
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    if (sub === 'view') {
      const item = A.get(interaction.options.getInteger('id'));
      if (!item || item.guildId !== guild.id) return interaction.reply({ content: 'There is no appeal with that number.', ...eph });
      return interaction.reply({ ...A.staffPayload(interaction.client, item, guild.members.cache.get(item.userId) || null), ...eph });
    }
    if (sub === 'channel') return channel(interaction);
    const user = interaction.options.getUser('user');
    await A.sweep(guild).catch(() => 0);
    const rows = (user ? A.forUser(guild.id, user.id) : A.open(guild.id)).slice(-20).reverse();
    const link = a => (a.channelId && a.messageId ? ` | [open](https://discord.com/channels/${guild.id}/${a.channelId}/${a.messageId})` : '');
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(user ? 'Appeals from this member' : 'Appeals waiting for an answer')
      .setDescription(rows.length
        ? rows.map(a => `**#${a.id}** | <@${a.userId}> | sent ${stamp(a.at)} | ${a.status === 'open' ? `timeout ends ${stamp(a.until)}` : A.STATUS[a.status] || a.status}${link(a)}`).join('\n').slice(0, 3900)
        : user ? `<@${user.id}> has never sent an appeal.` : 'No appeal is waiting.');
    try { embed.setFooter(footer(interaction.client, 'Appeals')).setTimestamp(); } catch { /* shown without a footer */ }
    return interaction.reply({ embeds: [embed], allowedMentions: { parse: [] }, ...eph });
  },
};
