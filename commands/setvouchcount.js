// Staff/admin: set a hoster's vouch count by hand (e.g. 69, so the next vouch makes 70). Saved in storage/vouches.json.
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder } = require('discord.js');
const { setVouchCount } = require('../utils/vouches');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('setvouchcount')
    .setDescription("Set a hoster's current vouch count.")
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addUserOption(o => o.setName('hoster').setDescription('The hoster').setRequired(true))
    .addIntegerOption(o => o.setName('count').setDescription('Their vouch count right now').setRequired(true).setMinValue(0).setMaxValue(1000000)),
  async execute(interaction) {
    const perms = interaction.memberPermissions;
    if (!perms || !(perms.has(PermissionFlagsBits.ManageMessages) || perms.has(PermissionFlagsBits.Administrator))) {
      return interaction.reply({ content: 'Only staff can use this command.', flags: MessageFlags.Ephemeral });
    }
    const user = interaction.options.getUser('hoster', true);
    if (user.bot) return interaction.reply({ content: "Bots can't have vouches.", flags: MessageFlags.Ephemeral });
    const count = interaction.options.getInteger('count', true);
    const old = setVouchCount(user.id, count);
    const embed = new EmbedBuilder().setColor(0x7b61ff)
      .setDescription(`<@${user.id}> now has **${count}** vouch${count === 1 ? '' : 'es'} (was ${old}). Their next vouch will make **${count + 1}**.`);
    return interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  },
};
