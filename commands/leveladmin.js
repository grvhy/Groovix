const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, PermissionsBitField } = require('discord.js');
const Levels = require('../utils/levels');
const Panels = require('../utils/levelPanels');
const { footer } = require('../utils/branding');

const n = value => Number(value).toLocaleString('en-US');
const isAdmin = interaction => interaction.user.id === interaction.guild.ownerId || interaction.user.id === process.env.OPERATOR
  || !!interaction.member?.permissions?.has?.(PermissionsBitField.Flags.ManageGuild);

function statusEmbed(guild) {
  const have = Levels.TIERS.filter(t => Levels.roleFor(t, guild));
  const missing = Levels.TIERS.filter(t => !Levels.roleFor(t, guild));
  const stuck = have.filter(t => !Levels.canGive(guild, Levels.roleFor(t, guild)));
  const noEmoji = Levels.TIERS.filter(t => !Levels.emojiFor(t, guild));
  const exempt = Levels.exemptRole(guild);
  const ch = id => (guild.channels.cache.has(id) ? `<#${id}>` : `not found (${id})`);
  const lines = [
    `**Members with XP:** ${n(Levels.size())}`,
    `**XP per message:** ${Levels.xpMin()}–${Levels.xpMax()}, once every ${Math.round(Levels.cooldownMs() / 1000)} seconds`,
    `**Booster bonus:** x${Levels.boostWeekday()} on weekdays, x${Levels.boostWeekend()} at weekends (${Levels.isWeekend() ? 'weekend' : 'weekday'} rate right now)`,
    `**Level-up messages:** ${Levels.announceOn() ? ch(Levels.channelId()) : 'off (members check the leaderboard)'}`,
    `**Roadmap:** ${ch(Levels.roadmapChannelId())} • **Leaderboard:** ${ch(Levels.leaderboardChannelId())}`,
    `**Level roles:** ${have.length} of ${Levels.TIERS.length} found${missing.length ? ` (missing: ${missing.map(t => t.level).join(', ')}; \`/leveladmin setup\` creates them)` : ''}`,
    stuck.length ? `⚠️ My role is below ${stuck.length} level role(s), so I can't hand them out. Drag my role above them.` : null,
    `**Badge emojis:** ${Levels.TIERS.length - noEmoji.length} of ${Levels.TIERS.length} ready${noEmoji.length ? ` (missing: ${noEmoji.map(t => t.level).join(', ')}; \`/leveladmin setup\` adds them)` : ''}`,
    `**Opt-out role:** ${exempt ? `<@&${exempt.id}>` : 'none (the opt-out button still works)'}`,
  ].filter(Boolean);
  return new EmbedBuilder().setColor(0x5865f2).setTitle('Levels').setDescription(lines.join('\n')).setFooter(footer(guild.client, 'Levels'));
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leveladmin')
    .setDescription('Admin: set up and manage the level system.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .addSubcommand(s => s.setName('status').setDescription('Shows how the level system is set up and what is missing.'))
    .addSubcommand(s => s.setName('setup').setDescription('Creates missing level roles and badge emojis, sets role icons, posts the roadmap and leaderboard.')
      .addBooleanOption(o => o.setName('refresh-icons').setDescription('Set the badge icon on every level role again, even ones that already have one')))
    .addSubcommand(s => s.setName('import').setDescription('Brings levels and reaction counts over: level roles, old Arcane messages, reactions on messages.'))
    .addSubcommand(s => s.setName('set').setDescription('Puts a member on a level.')
      .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true))
      .addIntegerOption(o => o.setName('level').setDescription('The level (0 to 100)').setMinValue(0).setMaxValue(Levels.MAX_LEVEL).setRequired(true)))
    .addSubcommand(s => s.setName('addxp').setDescription('Gives a member extra XP.')
      .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true))
      .addIntegerOption(o => o.setName('amount').setDescription('How much XP to add').setMinValue(1).setMaxValue(500000).setRequired(true)))
    .addSubcommand(s => s.setName('reactions').setDescription('Sets how many reactions a member has on the Reactions leaderboard.')
      .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true))
      .addIntegerOption(o => o.setName('count').setDescription('Their reaction total').setMinValue(0).setMaxValue(10000000).setRequired(true)))
    .addSubcommand(s => s.setName('messages').setDescription('Message counts: shows how the history count is going, or counts every message again.')
      .addBooleanOption(o => o.setName('recount').setDescription('Read the whole message history again from the start')))
    .addSubcommand(s => s.setName('reset').setDescription('Wipes one member\'s XP and level.')
      .addUserOption(o => o.setName('user').setDescription('The member').setRequired(true)))
    .addSubcommand(s => s.setName('sync').setDescription('Checks every member\'s name colour against their level and fixes it.'))
    .addSubcommand(s => s.setName('panels').setDescription('Posts or refreshes the roadmap and the leaderboard messages.')),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!isAdmin(interaction)) return interaction.reply({ content: '🚫 Only admins can manage levels.', ...eph });
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const quiet = { allowedMentions: { parse: [] } };

    if (sub === 'status') return interaction.reply({ embeds: [statusEmbed(guild)], ...eph });

    if (sub === 'messages') {
      const recount = interaction.options.getBoolean('recount') === true;
      const before = Levels.historyStatus(guild);
      if (recount || before.state === 'not started' || before.state === 'paused') {
        Levels.countHistory(guild, { restart: recount }).then(() => Levels.markBoardDirty()).catch(() => {});
        return interaction.reply({ content: `**Message count started.** I am reading the message history of every channel I can see, in the background. New messages keep counting while I do. Run \`/leveladmin messages\` again to see how far I am.${!recount && before.state === 'paused' ? `\nCarrying on from **${before.messages.toLocaleString('en-GB')}** messages.` : ''}`, ...eph });
      }
      const n = v => Number(v || 0).toLocaleString('en-GB');
      const text = before.state === 'done'
        ? `**Message history counted.** ${n(before.messages)} messages from ${n(before.members)} members${before.skipped ? `, ${n(before.skipped)} channel(s) I could not read were left out` : ''}. Every new message is added as it is sent.`
        : `**Reading the message history.** ${n(before.messages)} messages counted so far in ${n(before.channelsDone)} finished channel(s). The Messages leaderboard switches to the full totals when I finish.`;
      return interaction.reply({ content: text, ...eph });
    }
    if (sub === 'import') {
      const source = guild.channels.cache.get(Levels.importChannelId());
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Import levels')
        .setDescription([
          'I will bring every member\'s level over so nobody starts again:',
          '• the highest level role each member already wears',
          '• the reactions already on the server\'s messages, for the Reactions leaderboard',
          source ? `• every level-up message in <#${source.id}>` : `• the old rankings channel (${Levels.importChannelId()}) was **not found**, so only the level roles will be used`,
          '',
          'Members are only ever moved **up**. Nobody is lowered, nobody is added to or removed from a role, and it is safe to run again.',
        ].join('\n')).setFooter(footer(guild.client, 'Levels'));
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('lv:imp:go').setLabel('Import').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('lv:imp:no').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      );
      return interaction.reply({ embeds: [embed], components: [row], ...eph });
    }

    if (sub === 'setup' || sub === 'panels' || sub === 'sync') {
      await interaction.deferReply(eph);
      const lines = [];
      if (sub === 'setup') {
        const roles = await Levels.ensureRoles(guild);
        const emojis = await Levels.ensureEmojis(guild);
        const icons = await Levels.ensureIcons(guild, { all: interaction.options.getBoolean('refresh-icons') === true });
        lines.push(roles.created.length ? `✅ Created ${roles.created.length} level role(s): ${roles.created.join(', ')}.` : '✅ Every level role already exists.');
        for (const text of roles.failed) lines.push(`⚠️ ${text}`);
        if (emojis.added.length) lines.push(`✅ Uploaded ${emojis.added.length} badge emoji(s) to the server: ${emojis.added.join(', ')}.`);
        if (emojis.own.length) lines.push(`✅ Added ${emojis.own.length} badge emoji(s) to my own collection: ${emojis.own.join(', ')}.`);
        if (!emojis.added.length && !emojis.own.length) lines.push('✅ Every badge emoji is ready.');
        for (const text of emojis.failed) lines.push(`⚠️ Emoji ${text}`);
        if (icons.unsupported) lines.push('ℹ️ This server has no role icons (they need boost Level 2), so the level roles have a colour only.');
        else lines.push(icons.set.length ? `✅ Put the badge icon on ${icons.set.length} level role(s): ${icons.set.join(', ')}.` : '✅ Every level role already has its icon.');
        for (const text of icons.failed) lines.push(`⚠️ Icon ${text}`);
        lines.push('ℹ️ Nobody was added to or removed from a level role.');
      }
      if (sub === 'sync') {
        const r = await Levels.syncAll(guild);
        lines.push(`✅ Checked ${n(r.checked)} member(s); ${n(r.changed)} had their name colour corrected.`);
      } else {
        lines.push(await Panels.ensureRoadmap(guild).catch(error => `⚠️ Roadmap: ${error.message}`));
        lines.push(await Panels.ensureLeaderboard(guild).catch(error => `⚠️ Leaderboard: ${error.message}`));
      }
      return interaction.editReply({ content: lines.join('\n'), ...quiet });
    }

    // set, addxp, reactions, reset: one member
    const user = interaction.options.getUser('user');
    if (user.bot) return interaction.reply({ content: 'Bots don\'t earn XP.', ...eph });
    await interaction.deferReply(eph);
    const member = await guild.members.fetch(user.id).catch(() => null);
    let text;
    if (sub === 'set') {
      const r = Levels.setLevel(user.id, interaction.options.getInteger('level'));
      text = `✅ <@${user.id}> is now **Level ${r.after}** (${n(Levels.xpFor(r.after))} XP). It was Level ${r.before}.`;
    } else if (sub === 'addxp') {
      const r = Levels.addXp(user.id, interaction.options.getInteger('amount'));
      text = `✅ Added ${n(r.gain)} XP to <@${user.id}>: ${n(r.xp)} XP, **Level ${r.after}**${r.after > r.before ? ` (up from ${r.before})` : ''}.`;
    } else if (sub === 'reactions') {
      const r = Levels.setReactions(user.id, interaction.options.getInteger('count'));
      text = `✅ <@${user.id}> now has **${n(r.after)}** reactions on the leaderboard. It was ${n(r.before)}.`;
    } else {
      text = Levels.reset(user.id) ? `✅ <@${user.id}>'s XP and level were wiped.` : `<@${user.id}> has no XP to wipe.`;
    }
    Levels.flush();
    if (member && sub !== 'reactions') await Levels.syncRoles(member, Levels.profile(user.id).level).catch(() => {});
    await Panels.ensureLeaderboard(guild, { onlyIfPosted: true }).catch(() => {});
    return interaction.editReply({ content: text, ...quiet });
  },
};
