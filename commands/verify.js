// /verify: post the verification message, lock the channels for Unverified people, or verify someone by hand.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const V = require('../utils/verify');
const { setSetting } = require('../utils/protect');

const eph = { flags: 64 };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('verify')
    .setDescription('Verification system tools.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('panel').setDescription('Post a fresh verification message in the verify channel.'))
    .addSubcommand(s => s.setName('lock').setDescription('Set channel permissions so Unverified people only see the verify channel.'))
    .addSubcommand(s => s.setName('emoji').setDescription('Change the emoji on the Verify button.')
      .addStringOption(o => o.setName('emoji').setDescription('Pick the emoji from the emoji picker (it must be in this server)').setRequired(true).setMaxLength(80)))
    .addSubcommand(s => s.setName('user').setDescription('Verify someone by hand.')
      .addUserOption(o => o.setName('target').setDescription('Who to verify').setRequired(true))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    await interaction.deferReply(eph);

    if (sub === 'panel') return interaction.editReply(await V.ensurePanel(interaction.guild, { fresh: true }));

    if (sub === 'emoji') {
      const emoji = interaction.options.getString('emoji').trim();
      const custom = /^<a?:\w{2,32}:\d{15,22}>$/.test(emoji);
      if (!custom && /[\w<>:]/.test(emoji)) {
        return interaction.editReply('Pick the emoji from the emoji picker so it looks like `<a:name:123456789012345678>` when sent, or use a normal emoji such as ✅.');
      }
      setSetting('VERIFY_BUTTON_EMOJI', emoji);
      return interaction.editReply(`Saved. ${await V.ensurePanel(interaction.guild)}`);
    }

    if (sub === 'lock') {
      const me = interaction.guild.members.me;
      if (!me.permissions.has([PermissionsBitField.Flags.ManageChannels, PermissionsBitField.Flags.ManageRoles])) {
        return interaction.editReply('I need Manage Channels and Manage Roles to do that.');
      }
      return interaction.editReply(await V.lockServer(interaction.guild));
    }

    const member = await interaction.guild.members.fetch(interaction.options.getUser('target').id).catch(() => null);
    if (!member) return interaction.editReply("That person isn't in the server.");
    const problem = await V.verifyMember(member, `Verified by ${interaction.user.tag}`);
    return interaction.editReply(problem ? `⚠️ ${problem}` : `✅ <@${member.id}> is now verified.`);
  },
};
