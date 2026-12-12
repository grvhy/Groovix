// The Groovix-Updates feed. On every start the bot compares data/changelog.json with what it has already
// posted (storage/updates.json) and posts whatever is missing through a webhook, oldest first. So the first
// start posts the whole history, and after that each new version posts its own update exactly once.
// If the wording of a posted version changes, or the bot's avatar changes, the post is edited in place.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EmbedBuilder } = require('discord.js');
const store = require('./store');
const { footer } = require('./branding');
const W = require('./webhooks');

const FILE = path.join(__dirname, '..', 'data', 'changelog.json');
const NAME = 'Groovix Updates';
const COLOR = 0x5865f2;
const channelId = () => (process.env.UPDATES_CHANNEL_ID || '100000000000153000').trim();
const enabled = () => (process.env.UPDATES_FEED || 'on').trim().toLowerCase() !== 'off';

// [{ version, title, changes: [..] }] oldest first. A broken file posts nothing rather than rubbish.
function changelog() {
  try {
    const items = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(items) ? items.filter(i => i && i.version && Array.isArray(i.changes) && i.changes.length) : [];
  } catch { return []; }
}
// Changes when the wording changes or when the bot's avatar changes, so a posted update is redrawn in both cases.
const hashOf = (entry, client) => crypto.createHash('sha1').update(JSON.stringify([3, entry.version, entry.title, entry.changes, client.user.avatar || 'default'])).digest('hex').slice(0, 12);

// Every line starts with its section in bold ("**Logs:** ..."). A line written without the stars gets them here.
function heading(line) {
  const text = String(line);
  if (text.startsWith('**')) return text;
  const m = /^([^:.*`]{2,45}):\s+(.*)$/s.exec(text);
  return m ? `**${m[1]}:** ${m[2]}` : text;
}
function embedFor(client, entry, at = Date.now()) {
  const lines = entry.changes.map(c => `- ${heading(c)}`).join('\n');
  return new EmbedBuilder().setColor(COLOR)
    .setDescription(`## v${entry.version}${entry.title ? ` — ${entry.title}` : ''}\n${lines}`.slice(0, 4096))
    .setFooter(footer(client, 'Updates')).setTimestamp(at);
}

function load() {
  const d = store.read('updates', () => ({}));
  if (!d.posted || typeof d.posted !== 'object') d.posted = {};
  return d;
}

// Updates this bot already posted in the channel: Map(version -> message). Looks at the newest 300 messages.
async function alreadyPosted(channel) {
  const found = new Map();
  let before;
  for (let page = 0; page < 3; page++) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch || !batch.size) break;
    for (const m of batch.values()) {
      const version = m.webhookId && m.author.username === NAME && /^## v(\d+\.\d+\.\d+)/.exec(m.embeds[0]?.description || '');
      if (version && !found.has(version[1])) found.set(version[1], m);
    }
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  return found;
}

const running = new Set();
// Returns { posted, edited, note }.
async function sync(guild, { redraw = false, pause = 1200 } = {}) {
  const none = note => ({ posted: 0, edited: 0, note });
  if (!enabled()) return none('The updates feed is switched off (UPDATES_FEED=off).');
  const channel = guild.channels.cache.get(channelId());
  if (!channel) return none('I could not find the updates channel. Check UPDATES_CHANNEL_ID.');
  const problem = W.cantUse(channel);
  if (problem) return none(problem);
  if (running.has(guild.id)) return none('Already posting.');
  running.add(guild.id);
  let posted = 0; let edited = 0;
  try {
    const d = load();
    const entries = changelog();
    // Saved list lost (new disk, no backup)? Find the updates already in the channel instead of posting them all again.
    if (entries.some(entry => !d.posted[`${guild.id}:${entry.version}`])) {
      const found = await alreadyPosted(channel);
      let adopted = 0;
      for (const entry of entries) {
        const key = `${guild.id}:${entry.version}`;
        const message = found.get(entry.version);
        if (d.posted[key] || !message) continue;
        d.posted[key] = { messageId: message.id, webhookId: message.webhookId, hash: hashOf(entry, guild.client), at: message.createdTimestamp };
        adopted++;
      }
      if (adopted) store.write('updates', d);
    }
    // A post whose wording changed is posted again as a fresh copy, and so is every post after it, so the feed stays in
    // order. Posts before it are left alone: an update that only adds a version posts that one version and nothing else.
    const firstChanged=redraw ? 0 : entries.findIndex(e=>{const old=d.posted[`${guild.id}:${e.version}`];return old && old.hash && old.hash!==hashOf(e,guild.client);});
    for (const [index,entry] of entries.entries()) {
      const key=`${guild.id}:${entry.version}`, seen=d.posted[key], hash=hashOf(entry,guild.client);
      if (seen && (firstChanged<0 || index<firstChanged)) continue;
      let oldHook=null;
      if (seen) {
        oldHook=await guild.client.fetchWebhook(seen.webhookId).catch(()=>null);
        const exists=oldHook ? await oldHook.fetchMessage(seen.messageId).catch(()=>null) : null;
        if (!exists) continue; // manually deleted messages stay deleted
      }
      const at=seen?.at || Date.now();
      const {message,hook}=await W.sendAs(channel,{name:NAME},{embeds:[embedFor(guild.client,entry,at)]});
      d.posted[key]={messageId:message.id,webhookId:hook.id,hash,at}; store.write('updates',d);
      if (seen) { await oldHook.deleteMessage(seen.messageId).catch(()=>{}); edited++; } else posted++;
      if (pause) await new Promise(resolve=>setTimeout(resolve,pause));
    }
  } finally { running.delete(guild.id); }
  return { posted, edited, note: posted || edited ? `Updates feed: ${posted} posted, ${edited} refreshed in #${channel.name}.` : 'Updates feed is up to date.' };
}

module.exports = { changelog, embedFor, sync, channelId, NAME };
