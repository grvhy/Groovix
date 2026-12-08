// /honeypot: the Groovix Shield spam trap. Post the trap message, set the shield emoji, or check the count.
const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const H = require('../utils/honeypot');
const { setSetting } = require('../utils/protect');

const eph = { flags: 64 };

module.exports = {
  data: new SlashCommandBuilder()
    .setName('honeypot')
    .setDescription('Groovix Shield spam trap tools.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('panel').setDescription('Post a fresh spam trap message in the spam trap channel.'))
    .addSubcommand(s => s.setName('emoji').setDescription('Set the picture on the trap message, or the emoji on its Trapped button.')
      .addStringOption(o => o.setName('emoji').setDescription('Pick the emoji from the emoji picker, or paste its ID').setRequired(true).setMaxLength(80))
      .addStringOption(o => o.setName('place').setDescription('Where it goes (default: the picture on the message)').addChoices({ name: 'Picture on the message', value: 'picture' }, { name: 'Trapped button', value: 'button' })))
    .addSubcommand(s => s.setName('status').setDescription('Show how many accounts the trap has banned and whether it is ready.')),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guild = interaction.guild;
    await interaction.deferReply(eph);

    if (sub === 'panel') return interaction.editReply(await H.ensurePanel(guild, { fresh: true }));

    if (sub === 'emoji') {
      const emoji = interaction.options.getString('emoji').trim();
      if (!/^<a?:\w{2,32}:\d{15,22}>$/.test(emoji) && !/^\d{15,22}$/.test(emoji)) {
        return interaction.editReply('Pick the emoji from the emoji picker so it looks like `<:Groovix_Shield:123456789012345678>` when sent, or paste just the emoji ID.');
      }
      setSetting(interaction.options.getString('place') === 'button' ? 'HONEYPOT_TRAPPED_EMOJI' : 'HONEYPOT_BUTTON_EMOJI', emoji);
      return interaction.editReply(`Saved. ${await H.ensurePanel(guild)}`);
    }

    const ch = guild.channels.cache.get(H.channelId());
    const canBan = guild.members.me.permissions.has(PermissionsBitField.Flags.BanMembers);
    return interaction.editReply([
      `**Trap channel:** ${ch ? `<#${ch.id}>` : '⚠️ not found. Check HONEYPOT_CHANNEL_ID.'}`,
      `**Trapped (banned by Groovix Shield):** ${H.trappedCount(guild.id)}`,
      `**Shield emoji:** ${H.shieldEmoji() ? `<${H.shieldEmoji().animated ? 'a' : ''}:${H.shieldEmoji().name}:${H.shieldEmoji().id}>` : 'not set yet (using 🛡️). Set it with `/honeypot emoji`.'}`,
      `**Ban Members permission:** ${canBan ? '✅' : '⚠️ missing. The trap can\'t ban without it.'}`,
      `**Trapped button emoji:** ${H.buttonEmoji() ? `<${H.buttonEmoji().animated ? 'a' : ''}:${H.buttonEmoji().name}:${H.buttonEmoji().id}>` : 'not set'}`,
      '-# Never banned by the trap: the server owner, the operator and the IDs in ANTINUKE_TRUSTED_IDS.',
    ].join('\n'));
  },
};
