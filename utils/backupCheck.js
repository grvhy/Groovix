// A read-only restore rehearsal. Never calls store.read/restore/write or creates a Discord channel.
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { PermissionsBitField } = require('discord.js');
const store = require('./store');
const { CHANNEL_NAME, MARK, mine } = require('./backup');

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
function validateSnapshot(name, text) {
  const data = JSON.parse(text);
  if (!object(data)) throw new Error('Backup is not an object.');
  if (name === 'vouches') {
    if (!object(data.counts) || !Object.values(data.counts).every(count)) throw new Error('Invalid vouch totals.');
    if (data.manual !== undefined && (!object(data.manual) || !Object.values(data.manual).every(count))) throw new Error('Invalid manual totals.');
    if (data.cursors !== undefined && (!object(data.cursors) || !Object.values(data.cursors).every(value => typeof value === 'string'))) throw new Error('Invalid vouch cursors.');
    return { total: Object.values(data.counts).reduce((sum, value) => sum + value, 0), records: Object.keys(data.counts).length };
  }
  if (!object(data.counters) || !Object.values(data.counters).every(count) || !object(data.tickets) || !Array.isArray(data.history)) throw new Error('Invalid ticket data.');
  for (const ticket of [...Object.values(data.tickets), ...data.history]) {
    if (!object(ticket) || typeof ticket.type !== 'string' || !/^\d+$/.test(String(ticket.number)) || !count(Number(ticket.number))) throw new Error('Invalid ticket record.');
  }
  return { total: Object.values(data.counters).reduce((sum, value) => sum + value, 0), records: Object.keys(data.tickets).length + data.history.length };
}
function result(name, text, source, at) {
  try { return { name, source, at, ok: true, ...validateSnapshot(name, text) }; }
  catch (error) { return { name, source, at, ok: false, error: error.message }; }
}
function localLatest(name) {
  const candidates = [path.join(store.DIR, `${name}.json.bak`)];
  const daily = path.join(store.DIR, 'backups');
  try { candidates.push(...fs.readdirSync(daily).filter(file => file.startsWith(`${name}-`) && file.endsWith('.json')).map(file => path.join(daily, file))); } catch { /* no daily backups */ }
  const available = candidates.flatMap(file => { try { return [{ file, at: fs.statSync(file).mtimeMs }]; } catch { return []; } }).sort((a, b) => b.at - a.at);
  const latest = available[0];
  if (!latest) return { name, source: 'Local', ok: false, error: 'No local backup found.' };
  return result(name, fs.readFileSync(latest.file, 'utf8'), `Local: ${path.basename(latest.file)}`, latest.at);
}
async function checkLatest(guild, { download } = {}) {
  const rows = ['vouches', 'tickets'].map(localLatest);
  const fixed = (process.env.BACKUP_CHANNEL_ID || '').trim();
  const channel = guild.channels.cache.get(fixed) || guild.channels.cache.find(ch => ch.name === CHANNEL_NAME && ch.isTextBased());
  if (!channel) return { rows, discordError: 'Backup channel not found. No channel was created.' };
  const permissions = channel.permissionsFor(guild.members.me);
  const P = PermissionsBitField.Flags;
  if (!permissions?.has([P.ViewChannel, P.ReadMessageHistory])) return { rows, discordError: 'Missing View Channel or Read Message History.' };
  let messages;
  try { messages = await channel.messages.fetch({ limit: 100 }); }
  catch { return { rows, discordError: 'Could not read the backup channel.' }; }
  // Backups come through the bot's "Groovix Backup" webhook (older ones were posted by the bot itself). Reading the webhook list changes nothing.
  let hookIds = null;
  try { if (typeof channel.fetchWebhooks === 'function') hookIds = new Set([...(await channel.fetchWebhooks()).values()].filter(hook => hook.owner?.id === guild.client.user.id || hook.applicationId === guild.client.user.id).map(hook => hook.id)); } catch { hookIds = null; }
  const latest = [...messages.values()].filter(message => mine(message, guild.client.user.id, hookIds) && message.content.startsWith(MARK) && message.attachments.size > 0).sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
  if (!latest) return { rows, discordError: 'No bot-authored backup found in the latest 100 messages.' };
  const get = download || (async url => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !['cdn.discordapp.com', 'media.discordapp.net'].includes(parsed.hostname)) throw new Error('Unexpected backup attachment URL.');
    const response = await axios.get(url, { responseType: 'text', transformResponse: value => value, timeout: 20000, maxContentLength: 9 * 1024 * 1024, maxRedirects: 0 });
    return response.data;
  });
  for (const name of ['vouches', 'tickets']) {
    const files = [...latest.attachments.values()].filter(file => file.name === `${name}.json` || file.filename === `${name}.json`);
    if (files.length !== 1) { rows.push({ name, source: 'Discord', ok: false, error: 'Backup attachment missing or duplicated.' }); continue; }
    try {
      if (files[0].size > 9 * 1024 * 1024) throw new Error('Backup attachment is too large.');
      const text = await get(files[0].url);
      rows.push(result(name, typeof text === 'string' ? text : JSON.stringify(text), 'Discord', latest.createdTimestamp));
    } catch (error) { rows.push({ name, source: 'Discord', ok: false, error: error.message }); }
  }
  return { rows, discordError: null, messageId: latest.id };
}
module.exports = { validateSnapshot, checkLatest };
