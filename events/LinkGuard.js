// Dodgy link catcher: deletes outside invites, fake/expired invites, fake Discord/Steam links,
// IP grabbers and "free Nitro" scams (also on edits). Poster gets a 60 minute timeout. Staff are skipped.
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const { flagUser } = require('../utils/detect');
const { logIncident } = require('../utils/incidents');
const { isTrap } = require('../utils/honeypot');

const INVITE_RE = /(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg|discord\.me|discord\.io|invite\.gg)\/([\w-]{2,})/gi;
const URL_RE = /https?:\/\/([^\s/<>"']+)/gi;
const REAL = ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.new', 'discordstatus.com', 'discord.dev',
  'steamcommunity.com', 'steampowered.com', 'steamstatic.com', 'steamusercontent.com', 'steamgames.com', 'steamdeck.com', 'steamchina.com'];
const GRABBERS = ['grabify.link', 'iplogger.org', 'iplogger.com', 'iplogger.ru', 'iplogger.co', 'iplogger.info', '2no.co', 'yip.su', 'blasze.tk', 'blasze.com',
  'ps3cfw.com', 'bmwforum.co', 'leancoding.co', 'quickmessage.io', 'spottyfly.com', 'stopify.co', 'curiouscat.club', 'catsnthings.fun', 'joinmy.site',
  'headshot.monster', 'gamingfun.me', 'iplis.ru', '02ip.ru', 'ezstat.ru', 'grabify.org', 'lovebird.guru', 'trulove.guru', 'dateing.club', 'shrekis.life',
  'otherhalf.life', 'datasig.io', 'datauth.io', 'xn--yutube-iqc.com', 'ipgrabber.ru', 'iplogger.net', 'canarytokens.com'];
const NITRO_RE = /(free|gift|claim|airdrop|giveaway).{0,40}nitro|nitro.{0,40}(free|gift|claim|giveaway)/i;
const TIMEOUT_MS = 60 * 60 * 1000;

const onList = (host, list) => list.some(d => host === d || host.endsWith('.' + d));

async function findProblem(message) {
  const text = message.content || '';
  const embedsText = message.embeds.map(e => [e.url, e.title, e.description].filter(Boolean).join(' ')).join(' ');
  const all = `${text} ${embedsText}`;

  for (const m of all.matchAll(INVITE_RE)) {
    const invite = await message.client.fetchInvite(m[1]).catch(() => null);
    if (!invite) return 'Fake or expired invite';
    if (invite.guild?.id !== message.guild.id) return `Invite to another server (${invite.guild?.name || 'unknown'})`;
  }
  const hosts = [...all.matchAll(URL_RE)].map(m => m[1].toLowerCase().replace(/:\d+$/, '').replace(/^www\./, ''));
  for (const host of hosts) {
    if (onList(host, GRABBERS)) return `IP grabber link (${host})`;
    if (!onList(host, REAL) && /d[il1i]s[ck]+[o0]r[dcl]|steam|stearn|sterm|stean/i.test(host)) return `Fake Discord/Steam link (${host})`;
  }
  if (hosts.length && NITRO_RE.test(all)) return '"Free Nitro" scam';
  return null;
}

async function check(message) {
  if (!message.guild || !message.author || message.author.bot) return;
  if (isTrap(message)) return; // the spam trap deals with its own channel
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return;
  const P = PermissionsBitField.Flags;
  if (member.permissions.has(P.ManageMessages) || member.permissions.has(P.Administrator)) return;

  const problem = await findProblem(message);
  if (!problem) return;

  const content = (message.content || '').slice(0, 1000);
  await message.delete().catch(() => {});
  let timedOut = false;
  if (member.moderatable) timedOut = await member.timeout(TIMEOUT_MS, `Link blocked: ${problem}`).then(() => true).catch(() => false);
  flagUser(member.id, 'Posted a dodgy link');
  await message.channel.send({ content: `<@${member.id}> that link isn't allowed here.${timedOut ? ' You have been timed out for 60 minutes.' : ''}`, allowedMentions: { users: [member.id] } })
    .then(m => setTimeout(() => m.delete().catch(() => {}), 10000)).catch(() => {});
  await logIncident(message.guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle('🔗 Link blocked')
    .addFields(
      { name: 'User', value: `<@${member.id}> (${member.id})`, inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Reason', value: problem },
      { name: 'Message', value: content || '(empty)' },
      { name: 'Timeout', value: timedOut ? '60 minutes' : 'Could not time out (role above mine)' })
    .setTimestamp(), { userId: member.id, userTag: member.user.tag, reason: problem });
}

module.exports = {
  name: Events.MessageCreate,
  async execute(message) { await check(message).catch(() => {}); },
  check, findProblem,
};
