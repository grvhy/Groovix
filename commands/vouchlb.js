const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { sortedCounts } = require('../utils/vouches');

const MEDALS = { 1: '🥇', 2: '🥈', 3: '🥉' };

// Name shown for a hoster: their server nickname, else their username, else null if they left.
async function nameFor(guild, id) {
  const cached = guild.members.cache.get(id);
  if (cached) return cached.displayName || cached.user?.username || null;
  const fresh = await guild.members.fetch({ user: id, force: true }).catch(() => null);
  if (fresh) return fresh.displayName || fresh.user?.username || null;
  return null;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vouchlb')
    .setDescription('Shows hosters ranked by their total vouches.')
    .setDMPermission(false)
    .addIntegerOption(o => o.setName('show')
      .setDescription('How many hosters to list (default 10, max 25)')
      .setMinValue(1)
      .setMaxValue(25)),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });

    const ranked = sortedCounts();
    if (!ranked.length) {
      return interaction.reply({ content: 'No vouches yet. @mention a hoster in the vouches channel to give the first one!', ...eph });
    }

    const limit = interaction.options.getInteger('show') || 10;
    const top = ranked.slice(0, limit);
    const best = top[0][1];
    const total = ranked.reduce((sum, [, n]) => sum + n, 0);

    const lines = [];
    for (let i = 0; i < top.length; i++) {
      const [id, count] = top[i];
      const isRole = String(id).startsWith('r');
      const role = isRole ? interaction.guild.roles.cache.get(String(id).slice(1)) : null;
      const name = isRole ? null : await nameFor(interaction.guild, id);
      const who = isRole ? (role ? `**${role.name}** <@&${role.id}>` : `<@&${String(id).slice(1)}> (role deleted)`) : name ? `**${name}** <@${id}>` : `<@${id}> (left the server)`;
      const bar = '▓'.repeat(Math.max(1, Math.round((count / best) * 8)));
      lines.push(`${MEDALS[i + 1] || `**${i + 1}.**`} ${who} — **${count}** vouch${count === 1 ? '' : 'es'} ${bar}`);
    }

    const extra = ranked.length > top.length ? `\n-# +${ranked.length - top.length} more hoster${ranked.length - top.length === 1 ? '' : 's'} with vouches` : '';

    const embed = new EmbedBuilder()
      .setColor(0x7b61ff)
      .setTitle('🏆 Hoster Vouch Leaderboard')
      .setDescription(lines.join('\n') + extra)
      .setFooter({ text: `${total} vouch${total === 1 ? '' : 'es'} total across ${ranked.length} hoster${ranked.length === 1 ? '' : 's'}` })
      .setTimestamp();

    await interaction.reply({ embeds: [embed], allowedMentions: { users: top.map(([id]) => id), parse: [] } });
  },
};
