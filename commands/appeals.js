// /appeals: staff look at timeout appeals. `list` shows the ones waiting, `view` shows one again with its buttons.
// Staff only: Owner, Co-Owner, Admin and Moderator. Answering is done with the buttons (utils/appeals.js).
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder, MessageFlags } = require('discord.js');
const A = require('../utils/appeals');
const { modOnly } = require('../utils/access');
const { footer } = require('../utils/branding');

const eph = { flags: MessageFlags.Ephemeral };
const stamp = (ms, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('appeals')
    .setDescription('Staff: timeout appeals waiting for an answer.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageMessages)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('list').setDescription('Appeals waiting for an answer, or one member\'s appeals.')
      .addUserOption(o => o.setName('user').setDescription('Show every appeal this member has sent')))
    .addSubcommand(s => s.setName('view').setDescription('Show one appeal again with its Approve and Deny buttons.')
      .addIntegerOption(o => o.setName('id').setDescription('The appeal number').setRequired(true).setMinValue(1))),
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
