// The "Approve Groovix" button on the message posted with /recovery post: each member gets a link of their own.
const { Events } = require('discord.js');
const Recovery = require('../utils/recovery');
const { xeonLog } = require('../utils/logger');

module.exports = {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (!interaction.isButton() || interaction.customId !== 'rcv:approve' || !interaction.inCachedGuild()) return;
    try {
      const eph = { flags: 64 };
      if (!Recovery.enabled()) return await interaction.reply({ content: 'Approvals are switched off at the moment.', ...eph });
      if (Recovery.approved(interaction.user.id)) return await interaction.reply({ content: '✅ You have already approved Groovix. Nothing more to do.', ...eph });
      return await interaction.reply({ content: 'Press the button below and approve on Discord\'s page. The link is yours alone and works for 30 minutes.',
        components: [Recovery.approvalRow(interaction.client, interaction.user.id, interaction.guildId, 'l')], ...eph });
    } catch (error) {
      xeonLog('ERROR', `Approval button failed: ${error.message}`);
      if (!interaction.replied && !interaction.deferred) await interaction.reply({ content: 'Something went wrong. Please press the button again.', flags: 64 }).catch(() => {});
    }
  },
};
