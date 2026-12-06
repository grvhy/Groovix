// The buttons under a poll: vote, see your own vote, see who voted, take your vote back, end the poll.
const { Events, PermissionsBitField } = require('discord.js');
const Polls = require('../utils/polls');
const { xeonLog } = require('../utils/logger');

const eph = { flags: 64 };

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || !interaction.customId.startsWith('poll:')) return;
    try {
      const [, action, id, index] = interaction.customId.split(':');
      const poll = Polls.get(id);
      if (!poll) return await interaction.reply({ content: 'This poll is no longer saved.', ...eph });
      const isStaff = interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageMessages);
      const mine = () => (poll.votes[interaction.user.id] || []).map(i => `${Polls.emojiOf(poll,i)} **${poll.options[i]}**`).join(', ');

      if (action === 'mine') return await interaction.reply({ content: mine() ? `Your vote: ${mine()}` : 'You have not voted in this poll yet.', ...eph });
      if (action === 'who') {
        if (poll.anonymous) return await interaction.reply({ content: 'This poll is anonymous.', ...eph });
        if (poll.hideResults && !poll.closed && !isStaff) return await interaction.reply({ content: 'The results are hidden until the poll closes.', ...eph });
        return await interaction.reply({ content: `**${poll.question}**\n${Polls.breakdown(poll)}`.slice(0, 2000), allowedMentions: { parse: [] }, ...eph });
      }
      if (action === 'end') {
        if (!isStaff && interaction.user.id !== poll.createdBy) return await interaction.reply({ content: 'Only staff or the person who started the poll can end it.', ...eph });
        if (poll.closed) return await interaction.reply({ content: 'This poll is already closed.', ...eph });
        await interaction.deferUpdate();
        await Polls.close(interaction.client, poll.id, interaction.user);
        return await interaction.followUp({ content: `🔒 Poll closed. ${Polls.resultLine(poll)}`, ...eph });
      }

      // Voting and taking a vote back.
      if (poll.closed || (poll.endsAt && Date.now() >= poll.endsAt)) {
        if (!poll.closed) { await interaction.deferUpdate(); await Polls.close(interaction.client, poll.id); return await interaction.followUp({ content: 'This poll has just closed.', ...eph }); }
        return await interaction.reply({ content: 'This poll is closed.', ...eph });
      }
      if (action === 'clr') {
        if (!Polls.clearVote(poll.id, interaction.user.id)) return await interaction.reply({ content: 'You have no vote to remove.', ...eph });
        await interaction.update(Polls.render(interaction.client, poll));
        return await interaction.followUp({ content: '↩️ Your vote was removed.', ...eph });
      }
      if (action === 'v') {
        if (poll.roleId && !interaction.member.roles.cache.has(poll.roleId)) return await interaction.reply({ content: `Only members with ${require('../utils/mentions').role(poll.roleId,poll.guildId)} can vote in this poll.`, allowedMentions: { parse: [] }, ...eph });
        const result = Polls.vote(poll.id, interaction.user.id, Number(index));
        if (result === 'closed') return await interaction.reply({ content: 'This poll is closed.', ...eph });
        await interaction.update(Polls.render(interaction.client, poll));
        const text = result === 'removed' ? `↩️ Vote removed.${mine() ? ` Your vote is now: ${mine()}` : ''}` : `✅ ${result === 'changed' ? 'Vote changed' : 'Vote counted'}. Your vote: ${mine()}`;
        return await interaction.followUp({ content: text, ...eph });
      }
      return null;
    } catch (error) {
      xeonLog('ERROR', `Poll button failed: ${error.message}`);
      if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'That did not work. Please try again.', ...eph }).catch(() => {});
      return null;
    }
  },
};
