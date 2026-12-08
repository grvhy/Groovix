const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { sortedCounts } = require('../utils/vouches');



// Name shown for a hoster: their server nickname, else their username, else null if they left.
async function nameFor(guild, id) {
  const cached = guild.members.cache.get(id);
  if (cached) return cached.displayName || cached.user?.username || null;
  const fresh = await guild.members.fetch({ user: id, force: true }).catch(() => null);
  if (fresh) return fresh.displayName || fresh.user?.username || null;
  return null;
}

async function payload(guild,{page=0,per=10}={}) {
    const ranked=sortedCounts(guild.id);
    const limit = Math.min(25,Math.max(1,Number(per)||10));
    const pages=Math.max(1,Math.ceil(ranked.length/limit)), at=Math.min(Math.max(0,page),pages-1);
    const top = ranked.slice(at*limit,(at+1)*limit);

    const lines = [];
    for (let i = 0; i < top.length; i++) {
      const [id, count] = top[i];
      const isRole = String(id).startsWith('r');
      const role = isRole ? guild.roles.cache.get(String(id).slice(1)) : null;
      const name = isRole ? null : await nameFor(guild, id);
      const who = isRole ? (role ? `**${role.name}** ${require("../utils/mentions").role(role.id,guild.id)}` : `${require("../utils/mentions").role(String(id).slice(1),guild.id)} (role deleted)`) : name ? `**${name}** <@${id}>` : `<@${id}> (left the server)`;
      lines.push(`${`**${at*limit+i+1}.**`} ${who} — **${count}** vouch${count === 1 ? '' : 'es'}`);
    }

    const embed = new EmbedBuilder()
      .setColor(0x7b61ff)
      .setTitle('Hoster Vouch Leaderboard')
      .setDescription(lines.join('\n') || 'No vouches yet.')
      .setFooter(require('../utils/branding').footer(guild.client,'Vouches'))
;


    const components=pages>1 ? [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`vlb:${limit}:${at-1}`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(at===0),
      new ButtonBuilder().setCustomId('vlb:page').setLabel(`Page ${at+1}/${pages}`).setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder().setCustomId(`vlb:${limit}:${at+1}`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(at===pages-1),
    )] : [];
    return {embeds:[embed],components,allowedMentions:{parse:[]}};
}
module.exports={payload,
  data:new SlashCommandBuilder().setName('vouchlb').setDescription('Shows hosters ranked by total vouches.').setDMPermission(false)
    .addIntegerOption(o=>o.setName('show').setDescription('Hosters per page (default 10)').setMinValue(1).setMaxValue(25)),
  async execute(interaction) {
    if (!interaction.guild) return interaction.reply({content:'Use this in a server.',flags:64});
    if (!sortedCounts(interaction.guild.id).length) return interaction.reply({content:'No vouches yet.',flags:64});
    return interaction.reply(await payload(interaction.guild,{per:interaction.options.getInteger('show')||10}));
  },
};
