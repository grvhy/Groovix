// /detect scan: list bot and suspicious accounts, pick some, then choose an action.
// /detect user: act on one account straight away.
const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, StringSelectMenuBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, ComponentType } = require('discord.js');
const { reasonsFor, runAction, ACTIONS } = require('../utils/detect');

function actionButtons(prefix) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`${prefix}:kick`).setLabel('Kick').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`${prefix}:ban`).setLabel('Ban').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`${prefix}:banwipe`).setLabel('Ban + wipe messages').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`${prefix}:wipe`).setLabel('Wipe messages only').setStyle(ButtonStyle.Primary),
  );
}

async function runMany(interaction, action, ids, reason) {
  await interaction.update({ content: `Working on ${ids.length} account(s): ${ACTIONS[action]}…`, embeds: [], components: [] });
  const lines = [];
  for (const id of ids) {
    try { lines.push(await runAction(interaction.guild, action, id, interaction.user, reason)); }
    catch (e) { lines.push(`<@${id}>: failed (${e.message})`); }
  }
  await interaction.editReply({ content: lines.join('\n').slice(0, 1900) || 'Nothing to do.' });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('detect')
    .setDescription('Find bot and suspicious accounts and deal with them.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addSubcommand(s => s.setName('scan').setDescription('List bot and suspicious accounts to pick from.')
      .addBooleanOption(o => o.setName('include_bots').setDescription('Include bot accounts (default: yes)'))
      .addStringOption(o => o.setName('reason').setDescription('Why? Saved with every action you take from this list').setMaxLength(500)))
    .addSubcommand(s => s.setName('user').setDescription('Deal with one account straight away.')
      .addUserOption(o => o.setName('target').setDescription('The account').setRequired(true))
      .addStringOption(o => o.setName('action').setDescription('What to do').setRequired(true)
        .addChoices(...Object.entries(ACTIONS).map(([value, name]) => ({ name, value }))))
      .addStringOption(o => o.setName('reason').setDescription('Why? Saved and posted in the server logs').setMaxLength(500))),

  async execute(interaction) {
    const eph = MessageFlags.Ephemeral;
    const reason = interaction.options.getString('reason');
    if (interaction.options.getSubcommand() === 'user') {
      const target = interaction.options.getUser('target');
      if (target.id === interaction.user.id || target.id === interaction.client.user.id) {
        return interaction.reply({ content: "You can't use that on yourself or me.", flags: eph });
      }
      await interaction.deferReply({ flags: eph });
      try { return interaction.editReply(await runAction(interaction.guild, interaction.options.getString('action'), target.id, interaction.user, reason)); }
      catch (e) { return interaction.editReply(`Failed: ${e.message}`); }
    }

    await interaction.deferReply({ flags: eph });
    const includeBots = interaction.options.getBoolean('include_bots') ?? true;
    const members = await interaction.guild.members.fetch();
    const hits = members
      .filter(m => m.id !== interaction.client.user.id && m.id !== interaction.guild.ownerId && (includeBots || !m.user.bot))
      .map(m => ({ m, r: reasonsFor(m) })).filter(x => x.r.length)
      .sort((a, b) => b.r.length - a.r.length);
    if (!hits.length) return interaction.editReply('No bot or suspicious accounts found. 🎉');

    const shown = hits.slice(0, 25);
    const embed = new EmbedBuilder().setColor(0xfee75c).setTitle(`🔍 ${hits.length} account(s) found`)
      .setDescription(shown.map(x => `<@${x.m.id}> — ${x.r.join(', ')}`).join('\n').slice(0, 4000))
      .setFooter({ text: hits.length > 25 ? 'Showing the 25 most suspicious. Deal with these, then scan again.' : 'Pick accounts, then choose an action.' });
    const menu = new StringSelectMenuBuilder().setCustomId('detect:pick').setPlaceholder('Pick accounts')
      .setMinValues(1).setMaxValues(shown.length)
      .addOptions(shown.map(x => ({ label: x.m.user.tag.slice(0, 100), value: x.m.id, description: x.r.join(', ').slice(0, 100) })));
    const msg = await interaction.editReply({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu), actionButtons('detect:act')] });

    let picked = [];
    const collector = msg.createMessageComponentCollector({ time: 10 * 60 * 1000 });
    collector.on('collect', async i => {
      if (i.user.id !== interaction.user.id) return i.reply({ content: 'This menu is not yours.', flags: eph });
      if (i.componentType === ComponentType.StringSelect) {
        picked = i.values;
        return i.update({ content: `Selected ${picked.length} account(s). Now choose an action.` });
      }
      if (!picked.length) return i.reply({ content: 'Pick at least one account first.', flags: eph });
      collector.stop();
      await runMany(i, i.customId.split(':')[2], picked, reason);
    });
    collector.on('end', (_, why) => { if (why === 'time') interaction.editReply({ components: [] }).catch(() => {}); });
  },
};
