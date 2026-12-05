// Buttons and menus of the level system: Opt-Out / Opt-In and My Level under the roadmap, the leaderboard
// menu and its pages, and Import / Cancel under /leveladmin import.
const { Events, MessageFlags, PermissionsBitField } = require('discord.js');
const Levels = require('../utils/levels');
const Panels = require('../utils/levelPanels');
const { xeonLog } = require('../utils/logger');

const eph = { flags: MessageFlags.Ephemeral };
const isAdmin = interaction => interaction.user.id === interaction.guild.ownerId || interaction.user.id === process.env.OPERATOR
  || !!interaction.member?.permissions?.has?.(PermissionsBitField.Flags.ManageGuild);
const n = value => Number(value).toLocaleString('en-US');

function importText(r) {
  const lines = [
    '✅ **Import complete.** Nobody was lowered; members only ever move up.',
    `• ${n(r.members)} members checked, ${n(r.fromRoles)} already wearing a level role`,
    r.channel ? `• ${n(r.messages)} messages read in <#${r.channel}>, level-ups found for ${n(r.fromHistory)} members` : '• The old rankings channel was not found (or I can\'t read it), so only the level roles were used. Check LEVELS_IMPORT_CHANNEL_ID.',
    `• ${n(r.profiles)} level profiles in total, ${n(r.raised)} raised just now`,
    'Nobody was added to or removed from a level role. Run `/leveladmin sync` only if you want every name colour checked against its level.',
  ];
  const x = r.reactions;
  if (x) {
    lines.push('', `✅ **Reactions counted.** ${n(x.messages)} messages read in ${n(x.channels)} channels, ${n(x.reacted)} of them had reactions`);
    lines.push(`• ${n(x.members)} members have reacted, ${n(x.raised)} reaction counts raised just now`);
    if (x.partial) lines.push('⚠️ I ran out of time before every channel was read. Run `/leveladmin import` again to carry on; nothing is counted twice.');
  }
  return lines.join('\n');
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!(interaction.isButton() || interaction.isStringSelectMenu()) || !/^lvp?:/.test(interaction.customId) || !interaction.guild) return null;
    try {
      const [, action, ...rest] = interaction.customId.split(':');
      const kept = interaction.customId.startsWith('lvp:');
      if (!Levels.enabled()) return await interaction.reply({ content: 'Levels are switched off on this server.', ...eph });
      if (action === 'opt') {
        const out = !Levels.isOut(interaction.member);
        await Levels.setOut(interaction.member, out);
        return await interaction.reply({ content: out
          ? '🚫 You opted out: you no longer earn XP or get level-up messages, and you are off the leaderboard. What you earned so far is kept. Press the button again to opt back in.'
          : '✅ You opted back in: you earn XP and level up again, right where you left off.', ...eph });
      }
      if (action === 'rank') {
        await interaction.reply({ ...Panels.rankPayload(interaction.guild, interaction.member), content: Panels.closingNote(), ...eph });
        return Panels.closeLater(interaction, '@original');
      }
      if (action === 'board') {
        // On the kept message: redraw it with the newest totals (which also puts its menu back), then answer privately.
        // On a private answer: swap the board in place. Either way the private answer closes by itself.
        const payload = Panels.leaderboardPayload(interaction.guild, { type: interaction.values[0], hidden: true });
        if (!kept) { await interaction.update(payload); return Panels.closeLater(interaction); }
        await interaction.update(Panels.leaderboardPayload(interaction.guild, { kept: true }));
        Levels.boardDrawn();
        const sent = await interaction.followUp({ ...payload, ...eph });
        return Panels.closeLater(interaction, sent.id);
      }
      if (action === 'pg') {
        const hidden = !!interaction.message?.flags?.has?.(MessageFlags.Ephemeral);
        await interaction.update(Panels.leaderboardPayload(interaction.guild, { type: rest[0], page: Number(rest[1]) || 0, hidden }));
        return hidden ? Panels.closeLater(interaction) : null;
      }
      if (action === 'imp') {
        if (!isAdmin(interaction)) return await interaction.reply({ content: '🚫 Only admins can import levels.', ...eph });
        if (rest[0] !== 'go') return await interaction.update({ content: 'Import cancelled. Nothing was changed.', embeds: [], components: [] });
        await interaction.update({ content: '⏳ Importing: reading the level roles, the old level-up messages and the reactions already on messages. This can take a few minutes…', embeds: [], components: [] });
        const report = await Levels.importLevels(interaction.guild);
        report.reactions = await Levels.importReactions(interaction.guild, { hints: report.reactionHints }).catch(() => null);
        await Panels.ensureLeaderboard(interaction.guild, { onlyIfPosted: true }).catch(() => {});
        return await interaction.editReply({ content: importText(report) });
      }
      return null;
    } catch (error) {
      xeonLog('ERROR', `Levels button failed: ${error.message}`);
      if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That did not work. Please try again.', ...eph }).catch(() => {});
      return null;
    }
  },
};
