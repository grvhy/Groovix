// /giveaway preview | start | edit | end | reroll | cancel | list
// Only Owner, Co-Owner, Admin, Moderator and the Giveaways role may use it (see utils/giveaways.js).
const { SlashCommandBuilder, ChannelType, EmbedBuilder, MessageFlags } = require('discord.js');
const G = require('../utils/giveaways');
const { footer } = require('../utils/branding');
const Colors=require('../utils/colors');

const eph = { flags: MessageFlags.Ephemeral };
const quiet = { allowedMentions: { parse: [] } };
const idOption = (o, what) => o.setName('id').setDescription(`Giveaway ID: pick it from the list (${what})`).setRequired(true).setAutocomplete(true).setMaxLength(25);

// preview and start take the same details, so what you preview is what gets posted.
const details = (s, channelText) => s
  .addStringOption(o => o.setName('prize').setDescription('What is being given away').setRequired(true).setMaxLength(200))
  .addStringOption(o => o.setName('duration').setDescription('How long it runs, for example 30m, 2h, 1d or 1d 12h').setRequired(true).setMaxLength(30))
  .addIntegerOption(o => o.setName('winners').setDescription('How many winners (default: 1)').setMinValue(1).setMaxValue(G.MAX_WINNERS))
  .addUserOption(o => o.setName('host').setDescription('Host this giveaway for a member (default: you)'))
  .addStringOption(o => o.setName('colour').setDescription('Pick a colour, or type a hex code like #ff00ff').setMaxLength(40).setAutocomplete(true))
  .addRoleOption(o => o.setName('role').setDescription('Only members with this role can enter'))
  .addChannelOption(o => o.setName('channel').setDescription(channelText).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));

const data = new SlashCommandBuilder()
  .setName('giveaway')
  .setDescription('Start and manage giveaways')
  .setDMPermission(false)
  .addSubcommand(s => details(s.setName('preview').setDescription('See the giveaway privately first, then Publish or Discard'), 'Where it will be posted (default: this channel)'))
  .addSubcommand(s => details(s.setName('start').setDescription('Start a giveaway with an Enter button'), 'Where to post it (default: this channel)'))
  .addSubcommand(s => s.setName('edit').setDescription('Change a running giveaway')
    .addStringOption(o => idOption(o, 'running giveaways'))
    .addStringOption(o => o.setName('prize').setDescription('New prize').setMaxLength(200))
    .addStringOption(o => o.setName('add-time').setDescription('Extra time, for example 30m or 1d. Put - in front to shorten it, for example -30m').setMaxLength(30))
    .addIntegerOption(o => o.setName('winners').setDescription('New number of winners').setMinValue(1).setMaxValue(G.MAX_WINNERS))
    .addUserOption(o => o.setName('host').setDescription('Host this giveaway for a member (default: you)'))
  .addStringOption(o => o.setName('colour').setDescription('Pick a colour, or type a hex code like #ff00ff').setMaxLength(40).setAutocomplete(true))
  .addRoleOption(o => o.setName('role').setDescription('New role needed to enter'))
    .addStringOption(o=>o.setName('colour').setDescription('New colour: choose or type a hex code').setMaxLength(40).setAutocomplete(true))
    .addBooleanOption(o => o.setName('remove-role').setDescription('Let everyone enter again (removes the role requirement)')))
  .addSubcommand(s => s.setName('end').setDescription('End a giveaway now and draw the winners')
    .addStringOption(o => idOption(o, 'running giveaways')))
  .addSubcommand(s => s.setName('reroll').setDescription('Draw new winners for a finished giveaway')
    .addStringOption(o => idOption(o, 'finished giveaways'))
    .addIntegerOption(o => o.setName('winners').setDescription('How many new winners (default: the same number as before)').setMinValue(1).setMaxValue(G.MAX_WINNERS)))
  .addSubcommand(s => s.setName('cancel').setDescription('Stop a giveaway without drawing a winner')
    .addStringOption(o => idOption(o, 'running giveaways'))
    .addStringOption(o => o.setName('reason').setDescription('Why it was cancelled (saved in the giveaway logs)').setMaxLength(300)))
  .addSubcommand(s => s.setName('list').setDescription('List the giveaways running right now'));

// Reads and checks what was typed. Returns { error } with a message for the user, or the details of the giveaway.
function readDetails(interaction) {
  const o = interaction.options;
  const channel = o.getChannel('channel') || interaction.channel;
  const problem = G.cannotPost(interaction.guild, channel);
  if (problem) return { error: problem };
  const durationMs = G.parseDuration(o.getString('duration'));
  if (!durationMs || durationMs < 0) return { error: 'I can\'t read that duration. Write it like `30m`, `2h`, `1d` or `1d 12h`.' };
  if (durationMs < G.MIN_MS) return { error: 'A giveaway has to run for at least 10 seconds.' };
  if (durationMs > G.MAX_MS) return { error: 'A giveaway can run for 60 days at most.' };
  const prize = o.getString('prize').trim();
  if (!prize) return { error: 'The prize can\'t be empty.' };
  const typed=o.getString('colour'), color=typed ? Colors.parseColor(typed) : null;
  if (typed && color===null) return {error:'Pick a colour or type a six-digit hex code like #ff00ff.'};
  const chosen=o.getUser('host');
  const host=chosen ? o.getMember('host') : interaction.member;
  if (!host || host.user?.bot) return {error:'Choose a member of this server as host, not a bot.'};
  return { color, startedBy:interaction.user.id, guild: interaction.guild, channel, prize, durationMs, winners: o.getInteger('winners') || 1, host, roleId: o.getRole('role')?.id || null };
}

async function start(interaction) {
  const d = readDetails(interaction);
  if (d.error) return interaction.reply({ content: d.error, ...eph });
  await interaction.deferReply(eph);
  let g;
  try {
    g = await G.start(d);
  } catch (error) {
    return interaction.editReply({ content: `I could not post the giveaway in <#${d.channel.id}>: ${error.message}` });
  }
  return interaction.editReply({ content: G.liveText(g), ...quiet });
}

// Nothing is posted here: the message and its button are shown to the person who asked, with Publish and Discard.
async function preview(interaction) {
  const d = readDetails(interaction);
  if (d.error) return interaction.reply({ content: d.error, ...eph });
  return interaction.reply({ ...G.preview(d).payload, ...eph });
}

module.exports = {
  data,
  async autocomplete(interaction) {
    if (!G.canManage(interaction.member)) return interaction.respond([]);
    const focused=interaction.options.getFocused(true);
    if (focused.name==='colour') return interaction.respond(Colors.colorChoices(focused.value));
    const typed = String(focused.value || '').toLowerCase();
    const sub = interaction.options.getSubcommand(false);
    const rows = G.list(interaction.guildId, { active: sub !== 'reroll' }).filter(g => !(sub === 'reroll' && g.cancelled))
      .filter(g => !typed || g.id.includes(typed) || g.prize.toLowerCase().includes(typed)).slice(0, 25);
    return interaction.respond(rows.map((g) => {
      const when = g.ended ? 'ended' : `ends in ${G.human(Math.max(0, g.endsAt - Date.now()))}`;
      const tail = ` · ${when} · ${g.id}`;
      return { name: `${g.prize.slice(0, 100 - tail.length)}${tail}`, value: g.id };
    }));
  },
  async execute(interaction) {
    if (!G.canManage(interaction.member)) {
      return interaction.reply({ content: `🚫 Only the Owner, Co-Owner, Admins, Moderators and members with the <@&${G.giveawaysRoleId()}> role can use \`/giveaway\`.`, ...quiet, ...eph });
    }
    const sub = interaction.options.getSubcommand();
    if (sub === 'preview') return preview(interaction);
    if (sub === 'start') return start(interaction);
    if (sub === 'list') {
      const running = G.list(interaction.guildId, { active: true });
      const embed = new EmbedBuilder().setColor(G.ACTIVE_COLOR).setTitle(`${G.E.gift} Running giveaways`).setFooter(footer(interaction.client, 'Giveaways')).setTimestamp()
        .setDescription(running.length
          ? running.slice(0, 15).map(g => `**[${g.prize.slice(0, 80)}](${G.linkOf(g)})**\n${G.E.entries} ${g.entries.length} · ${G.E.trophy} ${g.winners} · ends <t:${Math.floor(g.endsAt / 1000)}:R> · ID \`${g.id}\``).join('\n\n')
          : 'There are no giveaways running. Start one with `/giveaway start`.');
      return interaction.reply({ embeds: [embed], ...eph });
    }

    const id = String(interaction.options.getString('id') || '').trim();
    const g = G.get(id);
    if (!g || g.guildId !== interaction.guildId) {
      return interaction.reply({ content: 'I can\'t find a giveaway with that ID. Pick it from the list that appears while you type, or copy the ID from the giveaway logs.', ...eph });
    }

    if (sub === 'edit') {
      const o = interaction.options;
      const addText = o.getString('add-time');
      let addMs = 0;
      if (addText) {
        const minus = /^\s*-/.test(addText);
        const ms = G.parseDuration(addText.replace(/^\s*[-+]\s*/, ''));
        if (!ms) return interaction.reply({ content: 'I can\'t read that time. Write it like `30m`, `2h` or `1d`, with `-` in front to shorten the giveaway.', ...eph });
        addMs = minus ? -ms : ms;
      }
      const colorText=o.getString('colour'), color=colorText ? Colors.parseColor(colorText) : null;
      if (colorText && color===null) return interaction.reply({content:'Pick a colour or type #RRGGBB.',...eph});
      const patch = { color, prize: o.getString('prize'), addMs, winners: o.getInteger('winners') };
      if (o.getBoolean('remove-role')) patch.roleId = null;
      else if (o.getRole('role')) patch.roleId = o.getRole('role').id;
      await interaction.deferReply(eph);
      const result = await G.edit(interaction.client, g.id, interaction.user, patch);
      if (result.error) return interaction.editReply({ content: result.error });
      return interaction.editReply({ content: `✏️ Giveaway updated.\n${result.changes.map(c => `• ${c}`).join('\n')}\n[Jump to giveaway](${G.linkOf(g)})`, ...quiet });
    }
    if (sub === 'end') {
      if (g.ended) return interaction.reply({ content: 'That giveaway is already over. `/giveaway reroll` draws new winners.', ...eph });
      await interaction.deferReply(eph);
      const done = await G.end(interaction.client, g.id, interaction.user);
      if (!done) return interaction.editReply({ content: 'That giveaway is being ended right now.' });
      return interaction.editReply({ content: done.winnerIds.length ? `🏁 Giveaway ended. Winner(s): ${done.winnerIds.map(x => `<@${x}>`).join(', ')}` : '🏁 Giveaway ended. There were no valid entrants, so nobody won.', ...quiet });
    }
    if (sub === 'reroll') {
      if (!g.ended) return interaction.reply({ content: 'That giveaway is still running. End it first with `/giveaway end`.', ...eph });
      if (g.cancelled) return interaction.reply({ content: 'That giveaway was cancelled, so there is nothing to reroll.', ...eph });
      await interaction.deferReply(eph);
      const result = await G.reroll(interaction.client, g.id, interaction.user, interaction.options.getInteger('winners'));
      if (!result || !result.winnerIds.length) return interaction.editReply({ content: 'There is nobody left to draw: everyone who entered has already won, left the server or lost the required role.' });
      return interaction.editReply({ content: `🔁 New winner(s): ${result.winnerIds.map(x => `<@${x}>`).join(', ')}`, ...quiet });
    }
    if (sub === 'cancel') {
      if (g.ended) return interaction.reply({ content: 'That giveaway is already over.', ...eph });
      await interaction.deferReply(eph);
      await G.cancel(interaction.client, g.id, interaction.user, interaction.options.getString('reason'));
      return interaction.editReply({ content: `🛑 The giveaway for **${g.prize}** was cancelled. No winner was drawn.`, ...quiet });
    }
    return null;
  },
};
