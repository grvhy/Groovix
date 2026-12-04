// Polls (/poll). A poll is one message with a button per answer. Votes, settings and the closing time are saved
// in storage/polls.json, so a poll carries on after a restart or an update and still closes on time.
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const store = require('./store');
const { footer } = require('./branding');

const NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
const DEFAULT_COLOR = 0x5865f2;
const BAR = 12;
const DURATIONS = [
  ['10 minutes', '10m', 10 * 60000], ['30 minutes', '30m', 30 * 60000], ['1 hour', '1h', 3600000], ['6 hours', '6h', 6 * 3600000],
  ['12 hours', '12h', 12 * 3600000], ['1 day', '1d', 86400000], ['3 days', '3d', 3 * 86400000], ['1 week', '1w', 7 * 86400000],
  ['2 weeks', '2w', 14 * 86400000], ['No time limit (close it with End poll)', 'none', 0],
];
const durationMs = value => { const hit = DURATIONS.find(d => d[1] === value); return hit ? hit[2] : 86400000; };
// Colours offered in the /poll colour list. Any other six-character hex code can be typed instead.
const COLORS = [
  ['Blurple', '#5865F2'], ['Black', '#000000'], ['White', '#FFFFFF'], ['Red', '#ED4245'], ['Crimson', '#DC143C'], ['Orange', '#E67E22'],
  ['Gold', '#F1C40F'], ['Yellow', '#FEE75C'], ['Green', '#57F287'], ['Emerald', '#2ECC71'], ['Xbox Green', '#107C10'], ['Teal', '#1ABC9C'],
  ['Aqua', '#00FFFF'], ['Sky Blue', '#3498DB'], ['PlayStation Blue', '#0070D1'], ['Navy', '#1F3A93'], ['Purple', '#9B59B6'],
  ['Royal Purple', '#7851A9'], ['Fuchsia', '#EB459E'], ['Pink', '#FF69B4'], ['Grey', '#99AAB5'], ['Dark Slate', '#2B2D31'],
];
// Accepts a colour from the list by name ("Gold") or any hex code ("#F1C40F", "f1c40f"). null when it is neither.
const parseColor = (text) => {
  const typed = String(text || '').trim();
  const named = COLORS.find(([name]) => name.toLowerCase() === typed.toLowerCase());
  const m = /^#?([0-9a-f]{6})$/i.exec(named ? named[1] : typed);
  return m ? parseInt(m[1], 16) : null;
};
// What the colour box suggests while typing: the hex code being typed first, then the matching names.
function colorChoices(typed) {
  const text = String(typed || '').trim().toLowerCase();
  const out = [];
  const hex = /^#?([0-9a-f]{6})$/i.exec(text);
  if (hex && !COLORS.some(([, code]) => code.toLowerCase() === `#${hex[1]}`)) out.push({ name: `Your own colour · #${hex[1].toUpperCase()}`, value: `#${hex[1].toUpperCase()}` });
  for (const [name, code] of COLORS) {
    if (!text || name.toLowerCase().includes(text) || code.toLowerCase().includes(text.replace(/^#/, ''))) out.push({ name: `${name} · ${code}`, value: code });
  }
  if (!out.length) out.push({ name: 'Type a hex code like #5865F2, or pick a colour from the list', value: '#5865F2' });
  return out.slice(0, 25);
}
// Discord draws colour 0 as "no colour", so pure black is sent as the nearest black it does draw.
const drawable = color => (color === 0 ? 0x000001 : color);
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
    multiple: !!data.multiple, anonymous: !!data.anonymous, hideResults: !!data.hideResults, roleId: data.roleId || null,
    color: data.color ?? DEFAULT_COLOR, image: data.image || null, createdBy: data.createdBy, createdAt: Date.now(),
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
  if (!p || p.closed || (p.endsAt && Date.now() >= p.endsAt)) return 'closed';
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
  return `🏆 **${p.options[w]}** won with ${plural(t.counts[w], 'vote')} (${t.percent[w]}%).`;
}

function embedFor(client, p) {
  const t = tally(p);
  const hidden = p.hideResults && !p.closed;
  const lines = p.options.map((option, i) => {
    const crown = p.closed && t.winners.includes(i) ? ' 🏆' : '';
    const head = `${NUMBERS[i]} **${option}**${crown}`;
    return hidden ? head : `${head}\n${bar(t.percent[i])} **${t.percent[i]}%** · ${plural(t.counts[i], 'vote')}`;
  });
  const rules = [p.multiple ? 'Pick as many as you like' : 'One vote each', p.anonymous ? 'Anonymous' : 'Votes are visible', hidden ? 'Results shown when it ends' : null,
    p.roleId ? `Only <@&${p.roleId}> can vote` : null].filter(Boolean).join(' · ');
  const when = p.closed ? `🔒 Closed <t:${Math.floor((p.closedAt || Date.now()) / 1000)}:R>` : p.endsAt ? `⏳ Closes <t:${Math.floor(p.endsAt / 1000)}:R>` : '⏳ Open until staff close it';
  const embed = new EmbedBuilder()
    .setColor(p.closed ? 0x99aab5 : drawable(p.color ?? DEFAULT_COLOR))
    .setTitle(`📊 ${p.question}`.slice(0, 256))
    .setDescription(`${lines.join('\n\n')}\n\n${p.closed ? `${resultLine(p)}\n` : ''}${when} · 👥 ${plural(t.voters, 'voter')}\n-# ${rules} · Poll #${p.id}`)
    .setFooter(footer(client, 'Polls'))
    .setTimestamp(p.createdAt);
  if (p.image) embed.setImage(imageRef(p));
  return embed;
}

function rowsFor(p) {
  if (p.closed) {
    return [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`poll:closed:${p.id}`).setLabel(`Poll closed · ${plural(tally(p).voters, 'voter')}`).setEmoji('🔒').setStyle(ButtonStyle.Secondary).setDisabled(true))];
  }
  const rows = [];
  p.options.forEach((option, i) => {
    if (i % 5 === 0) rows.push(new ActionRowBuilder());
    rows.at(-1).addComponents(new ButtonBuilder().setCustomId(`poll:v:${p.id}:${i}`).setLabel(option.slice(0, 75)).setEmoji(NUMBERS[i]).setStyle(ButtonStyle.Secondary));
  });
  const controls = new ActionRowBuilder();
  controls.addComponents(new ButtonBuilder().setCustomId(`poll:mine:${p.id}`).setLabel('My vote').setEmoji('🗳️').setStyle(ButtonStyle.Primary));
  if (!p.anonymous) controls.addComponents(new ButtonBuilder().setCustomId(`poll:who:${p.id}`).setLabel('Who voted').setEmoji('👥').setStyle(ButtonStyle.Primary));
  controls.addComponents(new ButtonBuilder().setCustomId(`poll:clr:${p.id}`).setLabel('Remove my vote').setEmoji('↩️').setStyle(ButtonStyle.Secondary));
  controls.addComponents(new ButtonBuilder().setCustomId(`poll:end:${p.id}`).setLabel('End poll').setEmoji('🔒').setStyle(ButtonStyle.Danger));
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
    return `${NUMBERS[i]} **${option}** — ${plural(t.counts[i], 'vote')} (${t.percent[i]}%)${shown}`;
  }).join('\n').slice(0, 3900);
}

// Ends a poll: the message is redrawn with the result and locked, the result is announced under it and logged.
// `by` is the staff member who pressed End, or null when the time ran out.
async function close(client, id, by = null) {
  const p = get(id);
  if (!p || p.closed) return null;
  update(id, { closed: true, closedAt: Date.now(), closedBy: by ? by.id : null });
  const message = await messageOf(client, p);
  if (message) {
    await message.edit(render(client, p)).catch(() => {});
    const embed = new EmbedBuilder().setColor(drawable(p.color ?? DEFAULT_COLOR)).setTitle('📊 Poll closed')
      .setDescription(`**${p.question}**\n\n${resultLine(p)}\n-# ${plural(tally(p).voters, 'voter')} · [Jump to the poll](${linkOf(p)})`).setFooter(footer(client, 'Polls')).setTimestamp();
    await message.channel.send({ embeds: [embed], reply: { messageReference: message.id, failIfNotExists: false }, allowedMentions: { parse: [], repliedUser: false } }).catch(() => {});
  }
  const guild = client.guilds.cache.get(p.guildId);
  if (guild) {
    const L = require('./serverlogs');
    const e = L.entry(0x99aab5, '📊 Poll closed', `**${p.question}**\n${breakdown(p)}`);
    L.field(e, 'Closed by', by ? `<@${by.id}>` : 'Time ran out'); L.field(e, 'Voters', String(tally(p).voters)); L.field(e, 'Poll', `#${p.id} in <#${p.channelId}>`);
    await L.post(guild, 'messages', 'Poll', e);
  }
  return p;
}

// Every 30 seconds and on start: close the polls whose time is up (also the ones that ran out while the bot was off).
async function sweep(client) {
  for (const p of Object.values(load().polls)) {
    if (p.closed || !p.endsAt || Date.now() < p.endsAt) continue;
    if (!client.guilds.cache.has(p.guildId)) continue;
    await close(client, p.id).catch(() => {});
  }
}

// Redraws every open poll (new bot avatar).
async function refreshAll(guild) {
  for (const p of list(guild.id, { open: true })) {
    const message = await messageOf(guild.client, p);
    if (message) await message.edit(render(guild.client, p)).catch(() => {});
  }
}

module.exports = { NUMBERS, DURATIONS, DEFAULT_COLOR, COLORS, colorChoices, imageRef, drawable, durationMs, parseColor, create, update, get, list, vote, clearVote, tally, resultLine, embedFor, rowsFor, render, breakdown, close, sweep, refreshAll, linkOf, messageOf, _reset: () => { db = null; } };
