// Server Defence: what the bot does about harmful messages from members, in one place.
//
//   Scams      crypto, "MrBeast" and other fake giveaways, fake Nitro and gift links, casino codes, money-for-nothing
//              offers. Removed at once and the sender is timed out (24 hours, then 7 days, then banned).
//   Cross-post the same message, link or picture sent to several channels within a minute. Every copy is removed
//              and the sender is timed out.
//   Strikes    how often a member has been caught (scam, picture, link), remembered for 30 days in
//              storage/threats.json so a restart or an update does not wipe them.
//   Warning    a private message to the sender only. Discord has no "only you can see this" for ordinary chat
//              messages, so it is sent as a direct message; when the member has those closed it is shown in the
//              channel for 15 seconds instead.
//
// Owner, Co-Owner, Admin and Moderator are never checked (the callers skip them). Everything here is logged
// through utils/incidents.js, which files it in the Threat Defence channel. Nothing here may throw.
const { EmbedBuilder } = require('discord.js');
const store = require('./store');
const { setting } = require('./protect');

const STORE = 'threats';
const DAY = 86400000;
const NOTICE_MS = 15000;
const env = (name, fallback) => { const v = setting(name).trim(); return v || fallback; };
const num = (name, fallback, min, max) => { const raw = setting(name).trim(); const n = Number(raw); return raw !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };

const channelId = () => env('THREAT_DEFENCE_CHANNEL_ID', '100000000000171000');
const scamOn = () => env('SCAM_GUARD', 'on').toLowerCase() !== 'off';
const scamMinutes = () => num('SCAM_TIMEOUT_MINUTES', 1440, 1, 40320);
const scamRepeatMinutes = () => num('SCAM_REPEAT_TIMEOUT_MINUTES', 10080, 1, 40320);
const scamRepeatAt = () => num('SCAM_REPEAT_AT', 2, 2, 50);
const scamBanAfter = () => num('SCAM_BAN_AFTER', 3, 0, 50);
const crossOn = () => env('CROSS_POST_GUARD', 'on').toLowerCase() !== 'off';
const crossChannels = () => num('CROSS_POST_CHANNELS', 3, 2, 20);
const crossSeconds = () => num('CROSS_POST_SECONDS', 60, 10, 600);
const crossMinutes = () => num('CROSS_POST_TIMEOUT_MINUTES', 60, 1, 40320);
const linkTimeoutAt = () => num('LINK_TIMEOUT_AT', 3, 0, 50);
const linkTimeoutMinutes = () => num('LINK_TIMEOUT_MINUTES', 10, 1, 40320);
const linkWindowMinutes = () => num('LINK_STRIKE_MINUTES', 10, 1, 1440);
const strikeDays = () => num('STRIKE_DAYS', 30, 1, 365);
const nsfwBanAfter = () => num('NSFW_BAN_AFTER', 4, 0, 50);
const nsfwLongMinutes = () => num('NSFW_REPEAT_TIMEOUT_MINUTES', 1440, 1, 40320);

const length = (minutes) => {
  if (minutes >= 1440 && minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? '' : 's'}`;
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
};

// ---- reading a message ----
// Look-alike letters scammers use to slip past word filters, and invisible characters.
const LOOKALIKE = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ѕ: 's', ԁ: 'd', һ: 'h', ј: 'j', ӏ: 'l', ո: 'n', ս: 'u', ɡ: 'g', ı: 'i', ʀ: 'r', ᴛ: 't', ꜱ: 's', ᴇ: 'e', ᴀ: 'a', ʙ: 'b', ɴ: 'n' };
function plain(text) {
  let s = String(text || '').normalize('NFKC').toLowerCase();
  s = s.replace(/[\u200b-\u200f\u2060-\u2064\ufeff\u00ad]/g, '');
  s = s.replace(/[^\x00-\x7f]/g, ch => LOOKALIKE[ch] || ch);
  return s.replace(/\s+/g, ' ').trim();
}
const LINK_RE = /https?:\/\/|www\.[a-z0-9-]+\.|discord\.gg\/|t\.me\/|wa\.me\/|\b[a-z0-9-]{2,}\.(?:com|net|org|gg|io|xyz|top|ru|shop|site|online|live|club|vip|app|link|cc|pro|fun|bet|win|cash|finance|exchange|gift|gifts)\b|\b[a-z0-9-]{2,}\.[a-z]{2,10}\/\S/i;
const CONTACT_RE = /\b(?:dm|pm|message|msg|text|inbox|add|contact|hmu|hit me up)\b.{0,25}\b(?:me|us|him|her|them|admin|support)\b|\b(?:telegram|whatsapp|whats app|signal|snapchat)\b|\bfirst \d+ (?:people|persons|members|users)\b/i;
const MONEY = '(?:[$£€]\\s?\\d[\\d,.]*\\s?k?|\\d[\\d,.]*\\s?(?:k\\b|usd|usdt|btc|eth|dollars|pounds|euros))';

// Each rule: [what it is called in the log, what the message is about, the lure that makes it a scam].
const RULES = [
  ['"MrBeast" giveaway scam', /mr\.?\s*beast|mrbeast|beast ?(?:giveaway|casino|games)/, new RegExp(`giveaway|giving|gift|claim|free|won\\b|winner|code|promo|casino|bonus|reward|register|sign ?up|${MONEY}`)],
  ['Crypto scam', /crypto|bitcoin|\bbtc\b|ethereum|\beth\b|usdt|tether|solana|\bdoge(?:coin)?\b|airdrop|\bnfts?\b|binance|coinbase|metamask|trust ?wallet|crypto wallet|blockchain|forex|trading (?:signals?|bot)|\bmining\b|presale|memecoin/, new RegExp(`free|giveaway|giving away|claim|profit|earn|invest|double|withdraw|bonus|promo ?code|reward|passive income|guarantee|\\bx\\d+\\b|\\d+ ?%|teach|mentor|${MONEY}`)],
  ['Fake Nitro or gift scam', /n[i1l]tr[o0]|steam ?(?:community)?\.?gift|discord\.?gift|free skins?|\bcs2? skins?\b/, /free|claim|giveaway|airdrop|generator|expire|3 months|1 year|redeem|grab/],
  ['Casino or promo code scam', /casino|\bstake\b|rollbit|promo ?code|bonus code|free spins|deposit bonus|\bbetting\b|jackpot/, new RegExp(`withdraw|bonus|claim|free|activate|register|sign ?up|instant|${MONEY}`)],
  ['Money-for-nothing scam', new RegExp(`\\b(?:earn|earned|earning|make|made|making|get paid|profit|income)\\b.{0,50}${MONEY}`), /\b(?:day|week|hours?|month|daily|weekly|dm|pm|message|ask me|how|teach|learn|interested|telegram|whatsapp)\b/],
  ['Fake giveaway scam', /(?:giving away|give ?away|giveaway|selling cheap|for free).{0,80}(?:macbook|iphone|ps5|playstation 5|xbox series|gaming pc|laptop|ipad|camera|tickets?|graphics card|rtx)|(?:macbook|iphone|ps5|playstation 5|gaming pc|laptop|ipad).{0,80}(?:giving (?:it )?away|for free|give ?away)/, /./],
  ['Account or job scam', /accidentally reported|reported your (?:steam|discord) account|sugar (?:mommy|momma|daddy|baby)|(?:hiring|looking for|need).{0,30}(?:beta ?testers?|game testers?)|test my game|try my game|(?:steam|discord) (?:admin|support|staff).{0,40}(?:appeal|verify|ban)|verify your (?:account|wallet)/, /./],
];
const mentionsIn = (message) => {
  const m = message.mentions || {};
  return (m.users?.size || 0) + (m.roles?.size || 0) + (m.everyone ? 1 : 0);
};
const everyoneIn = message => !!message.mentions?.everyone || /@(?:everyone|here)\b/.test(message.content || '');
// What carries a scam to its victims: a link, a ping, a "message me", a picture. Words alone are just chat.
function carriers(message, text) {
  const out = [];
  if (LINK_RE.test(text)) out.push('link');
  if (mentionsIn(message) > 0 || everyoneIn(message)) out.push('mention');
  if (CONTACT_RE.test(text)) out.push('contact');
  if ((message.attachments?.size || 0) > 0) out.push('picture');
  return out;
}
// Why this message is a scam, or null. Reads what the member typed and what Discord shows under a link.
function scamReason(message) {
  const embeds = (message.embeds || []).map(e => [e.title, e.description, e.author?.name, e.provider?.name].filter(Boolean).join(' ')).join(' ');
  const names = [...(message.attachments?.values?.() || [])].map(a => String(a.name || '').replace(/[_\-.]/g, ' ')).join(' ');
  const text = plain(`${message.content || ''} ${embeds} ${names}`);
  if (!text) return null;
  const carried = carriers(message, text);
  if (!carried.length) return null;
  for (const [label, about, lure] of RULES) {
    if (about.test(text) && lure.test(text)) return `${label} (sent with a ${carried.join(' and a ')})`;
  }
  // A member pinging everyone with a link is how a stolen account spreads one.
  if (everyoneIn(message) && carried.includes('link')) return 'Link sent with an @everyone or @here ping';
  return null;
}

// ---- strikes ----
let db = null;
function load() {
  if (db) return db;
  const d = store.read(STORE, () => ({})) || {};
  db = { users: d.users && typeof d.users === 'object' ? d.users : {} };
  return db;
}
function save() { try { store.write(STORE, load()); } catch { /* kept in memory until the next save */ } }
const windowMs = kind => (kind === 'link' ? linkWindowMinutes() * 60000 : strikeDays() * DAY);
function strikes(userId, kind, now = Date.now()) {
  const list = (load().users[userId] || {})[kind];
  return Array.isArray(list) ? list.filter(t => now - t < windowMs(kind)).length : 0;
}
// Adds one and returns how many this member now has of that kind inside its window.
function strike(userId, kind, now = Date.now()) {
  const d = load();
  const user = d.users[userId] || (d.users[userId] = {});
  user[kind] = (Array.isArray(user[kind]) ? user[kind] : []).filter(t => now - t < windowMs(kind));
  user[kind].push(now);
  // Old members with nothing left on record are dropped so the file stays small.
  for (const [id, kinds] of Object.entries(d.users)) {
    if (id === userId) continue;
    if (!Object.entries(kinds).some(([k, list]) => Array.isArray(list) && list.some(t => now - t < windowMs(k)))) delete d.users[id];
  }
  save();
  return user[kind].length;
}
function clear(userId) { const d = load(); if (d.users[userId]) { delete d.users[userId]; save(); return true; } return false; }
function reset() { db = null; recent.clear(); }

// ---- the private warning ----
function notice(client, text, area = 'Server Defence') {
  const embed = new EmbedBuilder().setColor(0xed4245).setDescription(text.slice(0, 4000));
  try { embed.setFooter(require('./branding').footer(client, area)).setTimestamp(); } catch { /* shown without a footer */ }
  return embed;
}
// Sends the warning to the member alone. Returns 'dm', 'channel' (shown for 15 seconds) or 'none'.
async function tell(message, member, text, area) {
  try {
    const embed = notice(message.client, text, area);
    const direct = typeof member.send === 'function' ? await member.send({ embeds: [embed] }).then(() => true).catch(() => false) : false;
    if (direct) return 'dm';
    const shown = await message.channel.send({ content: `<@${member.id}>`, embeds: [embed], allowedMentions: { users: [member.id] } }).catch(() => null);
    if (!shown) return 'none';
    const t = setTimeout(() => shown.delete().catch(() => {}), NOTICE_MS); if (t.unref) t.unref();
    return 'channel';
  } catch { return 'none'; }
}
const told = how => (how === 'dm' ? 'Warned in a private message.' : how === 'channel' ? 'Private messages closed: warning shown in the channel for 15 seconds.' : 'The warning could not be delivered.');

// ---- the same thing in several channels ----
const recent = new Map(); // userId -> [{ sig, channelId, id, t, carried }]
const sweep = setInterval(() => { const now = Date.now(); for (const [id, list] of recent) if (!list.length || now - list[list.length - 1].t > 600000) recent.delete(id); }, 60000);
if (sweep.unref) sweep.unref();
function signature(message) {
  const text = plain(message.content || '').replace(/<@[!&]?\d+>/g, '@').slice(0, 300);
  const files = [...(message.attachments?.values?.() || [])].map(a => `${a.size || 0}:${String(a.name || '').toLowerCase()}`).sort().join('|');
  return `${text}#${files}`;
}
// Remembers the message and returns its copies when the same thing has now reached too many channels.
function crossPosted(message, now = Date.now()) {
  if (!crossOn()) return null;
  const sig = signature(message);
  if (sig === '#') return null;
  const text = plain(message.content || '');
  const carried = carriers(message, text).length > 0;
  if (!carried && text.length < 12) return null; // "hi" in three channels is not an attack
  const list = (recent.get(message.author.id) || []).filter(m => now - m.t < crossSeconds() * 1000);
  list.push({ sig, channelId: message.channelId, id: message.id, t: now, carried });
  recent.set(message.author.id, list);
  const same = list.filter(m => m.sig === sig);
  const channels = new Set(same.map(m => m.channelId));
  const limit = carried ? Math.max(2, crossChannels() - 1) : crossChannels();
  return channels.size >= limit ? same : null;
}
async function removeCopies(guild, copies) {
  let removed = 0;
  for (const copy of copies) {
    const ch = guild.channels.cache.get(copy.channelId);
    if (!ch || !ch.messages) continue;
    if (await ch.messages.delete(copy.id).then(() => true).catch(() => false)) removed++;
  }
  return removed;
}

// ---- what happens ----
async function timeoutFor(member, minutes, why) {
  if (!(minutes > 0) || !member.moderatable) return false;
  return member.timeout(minutes * 60000, why).then(() => true).catch(() => false);
}
async function banFor(guild, member, why) {
  if (!member.bannable) return false;
  return guild.bans.create(member.id, { reason: why, deleteMessageSeconds: 3600 }).then(() => true).catch(() => false);
}
const userField = member => ({ name: 'User', value: `<@${member.id}> (${member.id})`, inline: true });
const channelField = message => ({ name: 'Channel', value: `<#${message.channelId}>`, inline: true });

// A scam: removed, timed out (longer each time), banned on the third inside 30 days.
async function punishScam(message, member, reason) {
  const { logIncident } = require('./incidents');
  const guild = message.guild;
  const content = (message.content || '').slice(0, 1000);
  const removed = await message.delete().then(() => true).catch(() => false);
  const copies = (recent.get(member.id) || []).filter(m => m.id !== message.id && m.sig === signature(message) && Date.now() - m.t < crossSeconds() * 1000);
  const extra = copies.length ? await removeCopies(guild, copies) : 0;
  recent.delete(member.id);
  const count = strike(member.id, 'scam');
  const minutes = count >= scamRepeatAt() ? scamRepeatMinutes() : scamMinutes();
  let banned = false; let timedOut = false;
  if (scamBanAfter() > 0 && count >= scamBanAfter()) banned = await banFor(guild, member, `Server Defence: ${reason} (caught ${count} times)`);
  if (!banned) timedOut = await timeoutFor(member, minutes, `Server Defence: ${reason}`);
  try { require('./detect').flagUser(member.id, 'Posted a scam'); } catch { /* not fatal */ }
  const did = banned ? 'you have been **banned**' : timedOut ? `you have been timed out for **${length(minutes)}**` : 'staff have been told';
  const how = banned ? 'none' : await tell(message, member, `<@${member.id}> **Your message in ${guild.name} was removed as a scam** and ${did}.\n-# Reason: ${reason}.\n-# If your account was taken over, change your password and switch on two-step login, then open a ticket. [Discord's safety tips](https://discord.com/safety)`);
  const action = banned ? `Message removed and member banned (caught ${count} times in ${strikeDays()} days).` : timedOut ? `Message removed, timed out for ${length(minutes)}.` : 'Message removed. I could not time this member out (their role is above mine).';
  await logIncident(guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle(banned ? 'Scam removed, member banned' : 'Scam removed')
    .addFields(userField(member), channelField(message),
      { name: 'Reason', value: reason },
      { name: 'Message', value: content || '(no text)' },
      { name: 'Action', value: `${action}${extra ? ` ${extra} more cop${extra === 1 ? 'y' : 'ies'} removed from other channels.` : ''}${banned ? '' : ` ${told(how)}`}` },
      { name: 'Strikes', value: `**${count}** scam${count === 1 ? '' : 's'} in ${strikeDays()} days`, inline: true })
    .setTimestamp(), { outcomes: [ ...(removed ? [{ type: 'removed', detail: `Message ${message.id} in channel ${message.channelId}` }] : []), ...(extra > 0 ? [{ type: 'removed', detail: `${extra} other messages removed` }] : []), ...(how !== 'none' ? [{ type: 'warning' }] : []), ...(banned ? [{ type: 'ban' }] : timedOut ? [{ type: 'timeout', detail: length(minutes) }] : []) ], userId: member.id, userTag: member.user?.tag, reason, action: banned ? 'ban' : timedOut ? 'timeout' : 'spam', ...(banned ? { undo: { kind: 'ban' } } : timedOut ? { undo: { kind: 'timeout' } } : {}) });
  return { banned, timedOut, minutes, count };
}
// The same message in several channels: every copy removed, timed out.
async function punishCross(message, member, copies) {
  const { logIncident } = require('./incidents');
  const guild = message.guild;
  const channels = [...new Set(copies.map(c => c.channelId))];
  const content = (message.content || '').slice(0, 1000);
  const removed = await removeCopies(guild, copies);
  recent.delete(member.id);
  const minutes = crossMinutes();
  const timedOut = await timeoutFor(member, minutes, `Server Defence: same message sent to ${channels.length} channels`);
  try { require('./detect').flagUser(member.id, 'Sent the same message to several channels'); } catch { /* not fatal */ }
  const reason = `Same message sent to ${channels.length} channels within ${crossSeconds()} seconds`;
  const how = await tell(message, member, `<@${member.id}> **Sending the same message to several channels is not allowed.** Your messages were removed${timedOut ? ` and you have been timed out for **${length(minutes)}**` : ''}.\n-# Post it once, in the channel it belongs in.`);
  await logIncident(guild, 'spam', new EmbedBuilder().setColor(0xed4245).setTitle('Cross-channel spam stopped')
    .addFields(userField(member),
      { name: 'Channels', value: channels.map(id => `<#${id}>`).join(' ').slice(0, 1000), inline: true },
      { name: 'Reason', value: reason },
      { name: 'Message', value: content || '(no text, pictures only)' },
      { name: 'Action', value: `${removed} message${removed === 1 ? '' : 's'} removed. ${timedOut ? `Timed out for ${length(minutes)}.` : 'I could not time this member out (their role is above mine).'} ${told(how)}` })
    .setTimestamp(), { outcomes: [ ...(removed > 0 ? [{ type: 'removed', detail: `${removed} messages in ${channels.length} channels` }] : []), ...(how !== 'none' ? [{ type: 'warning' }] : []), ...(timedOut ? [{ type: 'timeout', detail: length(minutes) }] : []) ], userId: member.id, userTag: member.user?.tag, reason, action: timedOut ? 'timeout' : 'spam', ...(timedOut ? { undo: { kind: 'timeout' } } : {}) });
  return { timedOut, minutes, removed };
}
// Looks at one member message. Returns what was done, or null when the message is fine.
async function inspect(message, member) {
  if (scamOn()) {
    const reason = scamReason(message);
    if (reason) return { kind: 'scam', reason, ...(await punishScam(message, member, reason)) };
  }
  const copies = crossPosted(message);
  if (copies) return { kind: 'cross', ...(await punishCross(message, member, copies)) };
  return null;
}

module.exports = {
  STORE, NOTICE_MS, channelId, scamOn, scamMinutes, scamRepeatMinutes, scamRepeatAt, scamBanAfter, crossOn, crossChannels, crossSeconds, crossMinutes,
  linkTimeoutAt, linkTimeoutMinutes, linkWindowMinutes, strikeDays, nsfwBanAfter, nsfwLongMinutes, length,
  plain, carriers, scamReason, strikes, strike, clear, reset, notice, tell, told, signature, crossPosted, removeCopies,
  timeoutFor, banFor, punishScam, punishCross, inspect,
};
