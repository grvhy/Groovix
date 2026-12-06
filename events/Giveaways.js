// The Enter button under a giveaway: press it to enter, press it again to withdraw.
// Publish and Discard under a /giveaway preview are handled here too.
const { Events, MessageFlags } = require('discord.js');
const G = require('../utils/giveaways');
const { xeonLog } = require('../utils/logger');

const eph = { flags: MessageFlags.Ephemeral };

const quiet = { allowedMentions: { parse: [] } };
const closed = text => ({ content: text, embeds: [], components: [], ...quiet });

// Publish posts the previewed giveaway; Discard throws the preview away. Either way the preview is used up.
async function finishPreview(interaction, action, key) {
  if (!G.canManage(interaction.member)) return interaction.reply({ content: '🚫 You can\'t manage giveaways.', ...eph });
  const waiting=G.peekPreview(key);
  if (waiting && waiting.userId!==interaction.user.id) return interaction.reply({content:'Only the person who made this preview can publish it.',...eph});
  const p = G.takePreview(key);
  if (action === 'discard') return interaction.update(closed('🗑️ Preview discarded. Nothing was posted.'));
  if (!p || p.guildId !== interaction.guildId) return interaction.update(closed('This preview is no longer waiting (previews last 15 minutes, and a restart clears them). Run `/giveaway preview` again.'));
  const channel = interaction.guild.channels.cache.get(p.channelId);
  const problem = channel ? G.cannotPost(interaction.guild, channel) : 'The channel this giveaway was going to has been deleted. Run `/giveaway preview` again.';
  if (problem) return interaction.update(closed(problem));
  await interaction.deferUpdate();
  try {
    const host=interaction.guild.members.cache.get(p.hostId)||await interaction.guild.members.fetch(p.hostId).catch(()=>null);
    if (!host || host.user?.bot) return interaction.editReply(closed('The selected host is no longer a member. Make a new preview with another host.'));
    const g = await G.start({ guild: interaction.guild, channel, prize: p.prize, durationMs: p.durationMs, winners: p.winners, host, color:p.color, startedBy:interaction.user.id, roleId:p.roleId });
    return await interaction.editReply(closed(G.liveText(g)));
  } catch (error) {
    return interaction.editReply(closed(`I could not post the giveaway in <#${channel.id}>: ${error.message}`));
  }
}

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('gw:')) return;
    try {
      const [, action, key] = interaction.customId.split(':');
      if (action === 'publish' || action === 'discard') return await finishPreview(interaction, action, key);
      if (action !== 'enter') return null;
      const g = G.get(interaction.message.id);
      if (!g) return await interaction.reply({ content: 'This giveaway is no longer saved.', ...eph });
      const result = G.toggleEntry(g.id, interaction.member);
      if (result === 'ended') {
        if (g.ended) return await interaction.reply({ content: 'This giveaway has ended.', ...eph });
        await interaction.deferUpdate();
        await G.end(interaction.client, g.id);
        return await interaction.followUp({ content: 'This giveaway has just ended.', ...eph });
      }
      if (result === 'role') return await interaction.reply({ content: `You need the ${require('../utils/mentions').role(g.roleId,g.guildId)} role to enter this giveaway.`, allowedMentions: { parse: [] }, ...eph });
      await interaction.update(G.render(g));
      return await interaction.followUp({ content: result === 'entered' ? `You've entered the giveaway for **${g.prize}**!` : `You've withdrawn your entry for **${g.prize}**.`, ...eph });
    } catch (error) {
      xeonLog('ERROR', `Giveaway button failed: ${error.message}`);
      if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That did not work. Please try again.', ...eph }).catch(() => {});
      return null;
    }
  },
};
