// Polls (/poll). A poll is one message with a button per answer. Votes, settings and the closing time are saved
// in storage/polls.json, so a poll carries on after a restart or an update and still closes on time.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const store = require('./store');
const { footer, look, personFooter } = require('./branding');
const Mentions = require('./mentions');

const NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
const DEFAULT_COLOR = 0x5865f2;
const BAR = 12;
const DURATIONS = [
  ['10 minutes', '10m', 10 * 60000], ['30 minutes', '30m', 30 * 60000], ['1 hour', '1h', 3600000], ['6 hours', '6h', 6 * 3600000],
  ['12 hours', '12h', 12 * 3600000], ['1 day', '1d', 86400000], ['3 days', '3d', 3 * 86400000], ['1 week', '1w', 7 * 86400000],
  ['2 weeks', '2w', 14 * 86400000], ['No time limit (close it with End poll)', 'none', 0],
];
const durationMs = value => { const hit = DURATIONS.find(d => d[1] === value); return hit ? hit[2] : 86400000; };
const { COLORS, parseColor, colorChoices, drawable } = require('./colors');
// The picture of a poll is a file on the poll's own message. It has to be named as attachment://<file> every
// time the message is redrawn: a web address for the same file makes Discord show the picture twice
// (once in the poll and once loose above it). Polls saved by v1.5.5 hold the web address, so it is converted here.
function imageRef(p) {
  if (!p.image) return null;
  if (String(p.image).startsWith('attachment://')) return p.image;
  const m = /\/(poll-\d+\.(?:png|jpe?g|gif|webp))(?:\?|$)/i.exec(String(p.image));
  return m ? `attachment://${m[1]}` : p.image;
}

let db = null;
function load() {
  if (db) return db;
  db = store.read('polls', () => ({})) || {};
  if (!db.polls || typeof db.polls !== 'object') db.polls = {};
  db.nextId = Math.max(Number(db.nextId) || 1, ...Object.keys(db.polls).map(id => Number(id) + 1));
  return db;
}
const save = () => { try { store.write('polls', load()); } catch { /* not fatal */ } };
const get = id => load().polls[String(id)] || null;
const list = (guildId, { open } = {}) => Object.values(load().polls).filter(p => p.guildId === guildId && (open === undefined || !p.closed === open)).sort((a, b) => b.id - a.id);

// data: guildId, channelId, question, options[], multiple, anonymous, hideResults, roleId, color, image, createdBy, endsAt
function create(data) {
  const d = load();
  const poll = {
    id: d.nextId++, guildId: data.guildId, channelId: data.channelId, messageId: null,
    question: String(data.question).trim().slice(0, 240), options: data.options.map(o => String(o).trim().slice(0, 80)).filter(Boolean).slice(0, 10),
    multiple: !!data.multiple, anonymous: !!data.anonymous, hideResults: !!data.hideResults, roleId: data.roleId === data.guildId ? null : data.roleId || null,
    emojis: data.emojis || null, creatorName: data.creatorName || null, creatorAvatar: data.creatorAvatar || null, postAt: data.postAt || null, pending: !!data.postAt, durationMs: data.durationMs || 0, pingRoleId: data.pingRoleId || null, color: data.color ?? DEFAULT_COLOR, image: data.image || null, createdBy: data.createdBy, createdAt: Date.now(),
    endsAt: data.endsAt || null, closed: false, closedAt: null, closedBy: null, votes: {},
  };
  d.polls[poll.id] = poll;
  // Finished polls are kept for the record; only the newest 200 polls stay on disk.
  const ids = Object.keys(d.polls).map(Number).sort((a, b) => a - b);
  for (const old of ids.slice(0, Math.max(0, ids.length - 200))) if (d.polls[old].closed) delete d.polls[old];
  save();
  return poll;
}
function update(id, patch) { const p = get(id); if (!p) return null; Object.assign(p, patch); save(); return p; }

// One vote per person, or one per answer when the poll allows several. Pressing your own answer again takes it back.
// Returns 'added', 'removed' or 'changed', or 'closed' when the poll is over.
function vote(id, userId, index) {
  const p = get(id);
  if (!p || p.closed || p.pending || (p.endsAt && Date.now() >= p.endsAt)) return 'closed';
  if (!(index >= 0 && index < p.options.length)) return 'closed';
  const mine = p.votes[userId] || [];
  let result;
  if (mine.includes(index)) { p.votes[userId] = mine.filter(i => i !== index); result = 'removed'; }
  else if (p.multiple) { p.votes[userId] = [...mine, index].sort((a, b) => a - b); result = 'added'; }
  else { p.votes[userId] = [index]; result = mine.length ? 'changed' : 'added'; }
  if (!p.votes[userId].length) delete p.votes[userId];
  save();
  return result;
}
function clearVote(id, userId) {
  const p = get(id);
  if (!p || p.closed || !p.votes[userId]) return false;
  delete p.votes[userId]; save();
  return true;
}

// counts per answer, number of people who voted, percentages (of all votes cast) and the leading answer(s).
function tally(p) {
  const counts = p.options.map(() => 0);
  for (const picks of Object.values(p.votes)) for (const i of picks) if (counts[i] !== undefined) counts[i]++;
  const total = counts.reduce((a, b) => a + b, 0);
  const percent = counts.map(c => (total ? Math.round((c / total) * 100) : 0));
  const top = Math.max(0, ...counts);
  const winners = top ? counts.map((c, i) => (c === top ? i : -1)).filter(i => i >= 0) : [];
  return { counts, total, voters: Object.keys(p.votes).length, percent, winners };
}
const bar = pct => { const full = Math.round((pct / 100) * BAR); return `${'▰'.repeat(full)}${'▱'.repeat(BAR - full)}`; };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function resultLine(p) {
  const t = tally(p);
  if (!t.total) return 'Nobody voted.';
  if (t.winners.length > 1) return `It's a tie between ${t.winners.map(i => `**${p.options[i]}**`).join(' and ')} with ${plural(t.counts[t.winners[0]], 'vote')} each.`;
  const w = t.winners[0];
  return `**${p.options[w]}** won with ${plural(t.counts[w], 'vote')} (${t.percent[w]}%).`;
}

function embedFor(client, p) {
  const t = tally(p);
  const hidden = p.hideResults && !p.closed;
  const lines = p.options.map((option, i) => {
    const crown = '';
    const head = `${emojiOf(p, i)} **${option}**${crown}`.trim();
    return hidden ? head : `${head}\n${bar(t.percent[i])} **${t.percent[i]}%** · ${plural(t.counts[i], 'vote')}`;
  });
  const rules = [p.multiple ? 'Pick as many as you like' : 'One vote each', p.anonymous ? 'Anonymous' : 'Votes are visible', hidden ? 'Results shown when it ends' : null,
    p.roleId ? `Only ${Mentions.role(p.roleId, p.guildId)} can vote` : null].filter(Boolean).join(' · ');
  const when = p.closed ? `**Closed** <t:${Math.floor((p.closedAt || Date.now()) / 1000)}:R>` : p.endsAt ? `Closes <t:${Math.floor(p.endsAt / 1000)}:R>` : 'Open until staff close it';
  const embed = new EmbedBuilder()
    .setColor(p.closed ? 0x99aab5 : drawable(p.color ?? DEFAULT_COLOR));
  if (!p.closed) require('./branding').ownColor(embed, p.color);
  embed
    .setTitle(p.question.slice(0, 256))
    .setDescription(`${p.closed ? 'Final results' : p.multiple ? 'Select one or more answers' : 'Select one answer'}\n\n${lines.join('\n\n')}\n\n${p.closed ? `${resultLine(p)}\n` : ''}${when} | **Vote Count:** ${t.total}${p.closed ? '' : `\n-# ${rules} · Poll #${p.id}`}`)
    .setFooter(personFooter(creatorOf(client, p), 'Polls', client))
    .setTimestamp(p.createdAt);
  if (p.image) embed.setImage(imageRef(p));
  return embed;
}

function rowsFor(p) {
  if (p.closed) {
    return [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`poll:closed:${p.id}`).setLabel(`Poll closed · ${plural(tally(p).voters, 'voter')}`).setStyle(ButtonStyle.Secondary).setDisabled(true))];
  }
  const rows = [];
  p.options.forEach((option, i) => {
    if (i % 5 === 0) rows.push(new ActionRowBuilder());
    const button = new ButtonBuilder().setCustomId(`poll:v:${p.id}:${i}`).setLabel(option.slice(0,75)).setStyle(ButtonStyle.Secondary);
    const emoji = emojiOf(p,i); if (emoji) button.setEmoji(emoji); rows.at(-1).addComponents(button);
  });
  const controls = new ActionRowBuilder();
  controls.addComponents(new ButtonBuilder().setCustomId(`poll:mine:${p.id}`).setLabel('My vote').setStyle(ButtonStyle.Primary));
  if (!p.anonymous) controls.addComponents(new ButtonBuilder().setCustomId(`poll:who:${p.id}`).setLabel('Who voted').setStyle(ButtonStyle.Primary));
  controls.addComponents(new ButtonBuilder().setCustomId(`poll:clr:${p.id}`).setLabel('Remove my vote').setStyle(ButtonStyle.Secondary));
  controls.addComponents(new ButtonBuilder().setCustomId(`poll:end:${p.id}`).setLabel('End poll').setStyle(ButtonStyle.Danger));
  rows.push(controls);
  return rows;
}
const render = (client, p) => ({ embeds: [embedFor(client, p)], components: rowsFor(p) });

async function messageOf(client, p) {
  const channel = client.channels.cache.get(p.channelId);
  if (!channel || !p.messageId) return null;
  return channel.messages.fetch(p.messageId).catch(() => null);
}
const linkOf = p => `https://discord.com/channels/${p.guildId}/${p.channelId}/${p.messageId}`;

// Who voted for what, as text for the private "Who voted" and /poll results replies.
function breakdown(p, { names = !p.anonymous } = {}) {
  const t = tally(p);
  return p.options.map((option, i) => {
    const voters = Object.entries(p.votes).filter(([, picks]) => picks.includes(i)).map(([id]) => `<@${id}>`);
    const shown = names && voters.length ? `\n${voters.slice(0, 30).join(' ')}${voters.length > 30 ? ` and ${voters.length - 30} more` : ''}` : '';
    return `${emojiOf(p, i)} **${option}** — ${plural(t.counts[i], 'vote')} (${t.percent[i]}%)${shown}`;
  }).join('\n').slice(0, 3900);
}

// Ends a poll: the message is redrawn with the result and locked, the result is announced under it and logged.
// `by` is the staff member who pressed End, or null when the time ran out.
async function close(client, id, by = null) {
  const p = get(id);
  if (!p || p.closed) return null;
  const pending = p.pending;
  update(id, { pending: false, cancelled: !!pending, closed: true, closedAt: Date.now(), closedBy: by ? by.id : null });
  const message = await messageOf(client, p);
  if (message) {
    await message.edit(render(client, p)).catch(() => {});
    const embed = new EmbedBuilder().setColor(drawable(p.color ?? DEFAULT_COLOR)).setTitle('📊 Poll closed')
      .setDescription(`**${p.question}**\n\n${resultLine(p)}\n-# ${plural(tally(p).voters, 'voter')} · [Jump to the poll](${linkOf(p)})`).setFooter(personFooter(creatorOf(client, p), 'Polls', client)).setTimestamp();
    await message.channel.send({ embeds: [embed], reply: { messageReference: message.id, failIfNotExists: false }, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  }
  const guild = client.guilds.cache.get(p.guildId);
  if (guild) {
    const L = require('./serverlogs');
    const e = L.entry(0x99aab5, '📊 Poll closed', `**${p.question}**\n${breakdown(p)}`);
    L.field(e, 'Closed by', by ? `<@${by.id}>` : 'Time ran out'); L.field(e, 'Voters', String(tally(p).voters)); L.field(e, 'Poll', `#${p.id} in <#${p.channelId}>`);
    await L.post(guild, 'messages', 'Poll', e, { actor: by ? by.id : null });
  }
  return p;
}

// Every 30 seconds and on start: close the polls whose time is up (also the ones that ran out while the bot was off).
async function sweep(client) {
  for (const p of Object.values(load().polls)) {
    if (p.closed) continue;
    if (p.pending) {
      if (Date.now() >= p.postAt && client.guilds.cache.has(p.guildId)) {
        try { await publish(client, p); } catch (e) { update(p.id,{lastError:String(e.message),failedAt:Date.now()}); }
      }
      continue;
    }
    if (!p.endsAt || Date.now() < p.endsAt) continue;
    if (!client.guilds.cache.has(p.guildId)) continue;
    await close(client, p.id).catch(() => {});
  }
}

// Redraws every open poll (new bot avatar).
async function refreshAll(guild) {
  for (const p of list(guild.id, { open: true }).filter(x => !x.pending)) {
    const message = await messageOf(guild.client, p);
    if (message) await message.edit(render(guild.client, p)).catch(() => {});
  }
}


const emojiOf = (p, i) => Array.isArray(p.emojis) ? p.emojis[i] || '' : NUMBERS[i];
function creatorOf(client, p) {
  const member = client.guilds?.cache?.get(p.guildId)?.members?.cache?.get(p.createdBy);
  const person = look(member, { name: p.creatorName, avatar: p.creatorAvatar });
  if (person.name) { p.creatorName = person.name; p.creatorAvatar = person.avatar; }
  return person;
}
const SCHEDULES = [['Now','now'],['In 10 minutes','10m'],['In 30 minutes','30m'],['In 1 hour','1h'],['In 6 hours','6h'],['In 12 hours','12h'],['In 1 day','1d'],['In 1 week','1w']];
// Custom dates use UK/server footer time. Validate every part and reject nonexistent clock times on DST transitions.
function wall(ms) {
  const tz = process.env.FOOTER_TIMEZONE || 'Europe/London';
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(new Date(ms)).map(p => [p.type, Number(p.value)]));
}
function parseWhen(text, now = Date.now()) {
  const t=String(text || '').trim().toLowerCase();
  if (!t || t==='now') return 0;
  const rel=/^(\d+)\s*(m|h|d|w)$/.exec(t);
  let at=null;
  if (rel) at=now+Number(rel[1])*({m:60000,h:3600000,d:86400000,w:604800000})[rel[2]];
  else {
    const date=/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})$/.exec(t);
    if (!date) return null;
    const [,d,mo,y,h,mi]=date.map(Number);
    if (mo<1 || mo>12 || d<1 || d>new Date(Date.UTC(y,mo,0)).getUTCDate() || h>23 || mi>59) return null;
    const want=Date.UTC(y,mo-1,d,h,mi); at=want;
    for (let i=0;i<3;i++) { const w=wall(at); at+=want-Date.UTC(w.year,w.month-1,w.day,w.hour,w.minute); }
    const w=wall(at); if (w.year!==y || w.month!==mo || w.day!==d || w.hour!==h || w.minute!==mi) return null;
  }
  return at>now+20000 && at-now<=60*86400000 ? at : null;
}
function scheduleChoices(text) {
  const t=String(text || '').trim();
  const choices=SCHEDULES.map(([name,value])=>({name,value}));
  if (t && !SCHEDULES.some(([,v])=>v===t)) choices.unshift({name: parseWhen(t)!==null ? `Custom: ${t}` : 'Custom date/time: DD/MM/YYYY HH:MM',value:t.slice(0,40)});
  return choices;
}
// Exactly one emoji, not arbitrary text. resolveForSend handles custom emoji names before this is called.
const EMOJI=/^(?:<a?:\w{2,32}:\d{15,22}>|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*)$/u;
const cleanEmoji = t => EMOJI.test(String(t || '').trim()) ? String(t).trim() : null;
// Scheduled images are saved privately on the host until posting; they never go into a Discord backup.
function imageStore() { return store.read('pollimages',()=>({})); }
function keepImage(id, picture) { const d=imageStore(); d[id]=picture; store.writeQuiet('pollimages',d); }
function takeImage(id) { const d=imageStore(), p=d[id]; delete d[id]; store.writeQuiet('pollimages',d); return p || null; }
const publishing = new Set();
async function publish(client, p) {
  if (p.closed || p.messageId || publishing.has(p.id)) return null;
  publishing.add(p.id);
  try {
    const channel=client.channels.cache.get(p.channelId); if (!channel) throw new Error('channel missing');
    const picture=imageStore()[p.id], files=[];
    if (picture) { const {AttachmentBuilder}=require('discord.js'); files.push(new AttachmentBuilder(Buffer.from(picture.data,'base64'),{name:picture.name})); }
    const live={...p,pending:false,createdAt:Date.now(),endsAt:p.durationMs ? Date.now()+p.durationMs : null,image:picture ? `attachment://${picture.name}` : null};
    const msg=await channel.send({...Mentions.ping(p.pingRoleId,p.guildId), ...render(client,live), files});
    update(p.id,{pending:false,createdAt:live.createdAt,endsAt:live.endsAt,image:live.image,messageId:msg.id,lastError:null});
    if (picture) takeImage(p.id);
    const guild=client.guilds.cache.get(p.guildId), L=require('./serverlogs');
    await L.post(guild,'messages','Poll',L.entry(DEFAULT_COLOR,'Scheduled poll posted',p.question),{actor:p.createdBy});
    return msg;
  } finally { publishing.delete(p.id); }
}

module.exports = { emojiOf, cleanEmoji, parseWhen, SCHEDULES, scheduleChoices, keepImage, takeImage, publish, NUMBERS, DURATIONS, DEFAULT_COLOR, COLORS, colorChoices, imageRef, drawable, durationMs, parseColor, create, update, get, list, vote, clearVote, tally, resultLine, embedFor, rowsFor, render, breakdown, close, sweep, refreshAll, linkOf, messageOf, _reset: () => { db = null; } };
