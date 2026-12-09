// Link guard. Members may not post links: the message is removed at once (also when a link is added by editing)
// and the member alone is warned (a private message; shown in the channel for 15 seconds when those are closed),
// with one of the 50 lines in data/link-warnings.json. A member who keeps posting links is timed out
// (LINK_TIMEOUT_AT links in LINK_STRIKE_MINUTES). Scams, trap links (IP grabber, fake Discord/Steam page, "free
// Nitro") and the same message in several channels are removed and timed out at once: see utils/threats.js.
// Every removal is written to the Threat Defence log.
// Never checked: Owner, Co-Owner, Admin and Moderator. Left alone by the plain link rule: anyone with Manage
// Messages, the hoster roles, ticket channels, GIFs from the GIF picker,
// Discord's own links and invites to this server. LINK_ALLOWED_DOMAINS, LINK_EXEMPT_CHANNEL_IDS and
// LINK_EXEMPT_ROLE_IDS in .env add to that. LINK_GUARD=dodgy goes back to removing only the dangerous links.
const { Events, EmbedBuilder, PermissionsBitField } = require('discord.js');
const { flagUser } = require('../utils/detect');
const { logIncident } = require('../utils/incidents');
const { isTrap } = require('../utils/honeypot');
const { isMod } = require('../utils/access');
const Threats = require('../utils/threats');

const INVITE_RE = /(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg|dsc\.gg|discord\.me|discord\.io|invite\.gg)\/([\w-]{2,})/gi;
const URL_RE = /https?:\/\/([^\s/<>"']+)/gi;
const REAL = ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.new', 'discordstatus.com', 'discord.dev',
  'steamcommunity.com', 'steampowered.com', 'steamstatic.com', 'steamusercontent.com', 'steamgames.com', 'steamdeck.com', 'steamchina.com'];
const GRABBERS = ['grabify.link', 'iplogger.org', 'iplogger.com', 'iplogger.ru', 'iplogger.co', 'iplogger.info', '2no.co', 'yip.su', 'blasze.tk', 'blasze.com',
  'ps3cfw.com', 'bmwforum.co', 'leancoding.co', 'quickmessage.io', 'spottyfly.com', 'stopify.co', 'curiouscat.club', 'catsnthings.fun', 'joinmy.site',
  'headshot.monster', 'gamingfun.me', 'iplis.ru', '02ip.ru', 'ezstat.ru', 'grabify.org', 'lovebird.guru', 'trulove.guru', 'dateing.club', 'shrekis.life',
  'otherhalf.life', 'datasig.io', 'datauth.io', 'xn--yutube-iqc.com', 'ipgrabber.ru', 'iplogger.net', 'canarytokens.com'];
const NITRO_RE = /(free|gift|claim|airdrop|giveaway).{0,40}nitro|nitro.{0,40}(free|gift|claim|giveaway)/i;
const WARNING_MS = 15000;
const FALLBACK_LINE = '{user} **Links are not allowed here.** Your message was removed. **You have been warned.**';
// Hosts members may always link to: the GIF picker, Discord's own files and message links.
const ALLOWED = [...require('../utils/perks').GIF_HOSTS, 'discord.com', 'discordapp.com', 'discordapp.net', 'discord.gg', 'discord.media'];
const WWW_RE = /(?:^|[\s<(])www\.([^\s/<>"']+\.[a-z]{2,})/gi;

const list = name => String(process.env[name] || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const mode = () => { const v = (process.env.LINK_GUARD || 'on').trim().toLowerCase(); return v === 'off' ? 'off' : v === 'dodgy' ? 'dodgy' : 'on'; };
// Invites to other servers that members may post: codes or whole links, comma separated.
const allowedInvites = () => list('LINK_ALLOWED_INVITES').map(x => x.replace(/^(?:https?:\/\/)?(?:www\.)?(?:discord(?:app)?\.com\/invite|discord\.gg)\//, '').replace(/[/?#].*$/, '')).filter(Boolean);
const allowedHosts = () => [...ALLOWED, ...list('LINK_ALLOWED_DOMAINS')];
// Roles that may post links: staff and hosters, the Pic Perms role (unless PIC_PERMS_LINKS=off), plus LINK_EXEMPT_ROLE_IDS.
const picPermsLinks = () => (process.env.PIC_PERMS_LINKS || 'on').trim().toLowerCase() !== 'off';
const exemptRoles = () => new Set([...list('STAFF_ROLE_IDS'), ...list('HOSTER_ROLE_ID'), ...list('OLD_GEN_HOSTER_ROLE_ID'), ...list('NEXT_GEN_HOSTER_ROLE_ID'), ...list('LINK_EXEMPT_ROLE_IDS'),
  ...(picPermsLinks() ? [require('../utils/perks').picRoleId()].filter(Boolean) : [])]);
// Single people who may post links (LINK_EXEMPT_USER_IDS). Scams and trap links are still removed for them.
const exemptUsers = () => new Set(list('LINK_EXEMPT_USER_IDS'));
function exemptChannel(message) {
  const ids = list('LINK_EXEMPT_CHANNEL_IDS');
  const ch = message.channel;
  if (ids.includes(message.channelId) || (ch?.parentId && ids.includes(ch.parentId))) return true;
  try { if (require('../utils/tickets').getTicket(message.channelId)) return true; } catch { /* no ticket data */ }
  return false;
}

// Ordinary links are allowed for this member: an exempt role (Pic Perms included) or their own ID on the list.
const mayPostLinks = member => { const roles = exemptRoles(); return member.roles.cache.some(r => roles.has(r.id)) || exemptUsers().has(member.id); };

const onList = (host, list) => list.some(d => host === d || host.endsWith('.' + d));

async function findProblem(message) {
  const text = message.content || '';
  const embedsText = message.embeds.map(e => [e.url, e.title, e.description].filter(Boolean).join(' ')).join(' ');
  const all = `${text} ${embedsText}`;

  for (const m of all.matchAll(INVITE_RE)) {
    if (allowedInvites().includes(m[1].toLowerCase())) continue; // a partner server the owner allowed (LINK_ALLOWED_INVITES)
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
// Any other link a member may not post, or null. Only what the member typed is read, not the previews Discord adds.
function findLink(message) {
  const text = message.content || '';
  const hosts = [...text.matchAll(URL_RE)].map(m => m[1]).concat([...text.matchAll(WWW_RE)].map(m => m[1]))
    .map(h => h.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '').replace(/[.,!?)\]]+$/, ''));
  const allowed = allowedHosts();
  const hit = hosts.find(host => host && !onList(host, allowed));
  return hit ? `Link (${hit.slice(0, 80)})` : null;
}

async function check(message) {
  if (!message.guild || !message.author || message.author.bot || message.webhookId || message.system) return;
  if (isTrap(message)) return; // the spam trap deals with its own channel: anything posted there is a permanent ban
  const member = message.member || await message.guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return;
  // Owner, Co-Owner, Admin and Moderator may post any link: nothing is checked, removed or logged.
  if (isMod(member, message.guild)) return;
  const P = PermissionsBitField.Flags;
  if (member.permissions.has(P.ManageMessages) || member.permissions.has(P.Administrator)) return;

  // Scams and the same message in several channels come first: removed and timed out (utils/threats.js).
  if (await Threats.inspect(message, member).catch(() => null)) return;
  if (mode() === 'off') return;

  const dodgy = await findProblem(message);
  // A trap link (IP grabber, fake Discord or Steam page, "free Nitro") is a scam, not just a link.
  if (dodgy && !/invite/i.test(dodgy)) { await Threats.punishScam(message, member, dodgy); return; }
  let problem = dodgy;
  if (!problem && mode() === 'on') {
    if (mayPostLinks(member) || exemptChannel(message)) return;
    problem = findLink(message);
  }
  if (!problem) return;

  const content = (message.content || '').slice(0, 1000);
  const removed = await message.delete().then(() => true).catch(() => false);
  if (dodgy) flagUser(member.id, 'Posted a dodgy link');
  // A warning the first times; a member who keeps posting links is timed out.
  const count = Threats.strike(member.id, 'link');
  const minutes = Threats.linkTimeoutMinutes();
  const timedOut = Threats.linkTimeoutAt() > 0 && count >= Threats.linkTimeoutAt() ? await Threats.timeoutFor(member, minutes, 'Link guard: kept posting links') : false;
  const line = require('../utils/rotation').next('linkWarnings', 'link-warnings', [FALLBACK_LINE]).replaceAll('{user}', `<@${member.id}>`);
  const more = timedOut ? `\nYou kept posting links, so you have been timed out for **${Threats.length(minutes)}**.`
    : Threats.linkTimeoutAt() > 0 ? '\n-# Keep posting links and you will be timed out.' : '';
  const how = await Threats.tell(message, member, `${line}${more}`, 'Link Guard');
  await logIncident(message.guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle(timedOut ? 'Link removed, member timed out' : 'Link removed')
    .addFields(
      { name: 'User', value: `<@${member.id}> (${member.id})`, inline: true },
      { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
      { name: 'Reason', value: problem },
      { name: 'Message', value: content || '(empty)' },
      { name: 'Action', value: `Message removed. ${timedOut ? `Timed out for ${Threats.length(minutes)} (${count} links in ${Threats.linkWindowMinutes()} minutes).` : 'No timeout.'} ${Threats.told(how)}` })
    .setTimestamp(), { outcomes: [ ...(removed ? [{ type: 'removed', detail: `Message ${message.id} in channel ${message.channelId}` }] : []), ...(how !== 'none' ? [{ type: 'warning' }] : []), ...(timedOut ? [{ type: 'timeout', detail: Threats.length(minutes) }] : []) ], userId: member.id, userTag: member.user.tag, reason: problem, ...(timedOut ? { action: 'timeout', undo: { kind: 'timeout' } } : {}) });
}

module.exports = {
  name: Events.MessageCreate,
  async execute(message) { await check(message).catch(() => {}); },
  check, findProblem, findLink, mayPostLinks, WARNING_MS,
};
