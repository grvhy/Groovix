// Staff: reads the whole vouches channel history, counts @mentions per hoster and shows a board.
// With apply:true it also saves those totals into storage/vouches.json (replacing the old counts for those hosters).
const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, EmbedBuilder } = require('discord.js');
const { getVouchChannel, isHoster, setVouchCount } = require('../utils/vouches');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vouchscan')
    .setDescription('Count every @mention vouch in the vouches channel and show a board.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addBooleanOption(o => o.setName('apply').setDescription('Also save these totals as the bot\'s vouch counts (default: no, just show)'))
    .addBooleanOption(o => o.setName('hosters_only').setDescription('Only count people who have the Hoster role now (default: yes)')),
  async execute(interaction) {
    const perms = interaction.memberPermissions;
    if (!perms || !(perms.has(PermissionFlagsBits.ManageMessages) || perms.has(PermissionFlagsBits.Administrator))) {
      return interaction.reply({ content: 'Only staff can use this command.', flags: MessageFlags.Ephemeral });
    }
    const channel = getVouchChannel(interaction.guild);
    if (!channel) return interaction.reply({ content: "I couldn't find the vouches channel. Set VOUCH_CHANNEL_ID in .env.", flags: MessageFlags.Ephemeral });
    const apply = interaction.options.getBoolean('apply') ?? false;
    const hostersOnly = interaction.options.getBoolean('hosters_only') ?? true;

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const counts = new Map();
    let scanned = 0, before;
    while (true) {
      const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
      if (!batch || batch.size === 0) break;
      for (const msg of batch.values()) {
        scanned++;
        if (msg.author.bot) continue;
        const ids = new Set((msg.content.match(/<@!?(\d{15,22})>/g) || []).map(s => s.match(/\d+/)[0]));
        for (const id of ids) {
          if (id === msg.author.id) continue; // no self-vouches
          counts.set(id, (counts.get(id) || 0) + 1);
        }
      }
      before = batch.last().id;
      if (scanned % 1000 === 0) await interaction.editReply(`Scanning... ${scanned} messages so far.`).catch(() => {});
      if (batch.size < 100) break;
    }

    // Filter out bots and (optionally) anyone who isn't a hoster right now.
    const rows = [];
    for (const [id, n] of counts) {
      const member = await interaction.guild.members.fetch(id).catch(() => null);
      if (member?.user.bot) continue;
      if (hostersOnly && !(member && await isHoster(member))) continue;
      rows.push([id, n]);
    }
    rows.sort((a, b) => b[1] - a[1]);

    if (apply) for (const [id, n] of rows) setVouchCount(id, n);

    const total = rows.reduce((s, [, n]) => s + n, 0);
    const lines = rows.map(([id, n], i) => `**${i + 1}.** <@${id}> — **${n}** vouch${n === 1 ? '' : 'es'}`);
    const embeds = [];
    let chunk = '';
    for (const line of lines) {
      if (chunk.length + line.length + 1 > 3900) { embeds.push(chunk); chunk = ''; }
      chunk += line + '\n';
    }
    if (chunk || !embeds.length) embeds.push(chunk || 'No vouches found.');
    const out = embeds.slice(0, 10).map((d, i) => {
      const e = new EmbedBuilder().setColor(0x7b61ff).setDescription(d);
      if (i === 0) e.setTitle(`📊 Vouch scan — #${channel.name}`);
      return e;
    });
    out[out.length - 1].setFooter({ text: `${scanned} messages scanned • ${rows.length} hosters • ${total} vouches • ${apply ? 'Saved to the bot\'s counts' : 'Preview only — run with apply:true to save'}` });
    return interaction.editReply({ content: '', embeds: out });
  },
};
