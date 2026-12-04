// The bot's bio ("About Me" on its profile). It is yours: you type it in the Developer Portal and the bot leaves
// it alone. Only BIO_AUTO=on in .env makes the bot write it itself (on start and then every BIO_SYNC_MINUTES, with
// live numbers and a first line that moves between Watching, Protecting and Reading Tickets). The older BIO_SYNC
// setting is ignored, so an .env from v1.5.7 can't switch the writing back on by accident.
const { Routes } = require('discord.js');

const TITLE = 'Groovix | Old Gen Services';
const LIMIT = 400; // Discord's limit for a bio
const LINES = ['👀 Watching {server}', '🛡️ Protecting {server}', '🎫 Reading Tickets {ticketcount} in {server}'];

const enabled = () => /^(on|true|yes|1)$/i.test((process.env.BIO_AUTO || '').trim());
const minutes = () => { const n = parseInt(process.env.BIO_SYNC_MINUTES, 10); return Number.isFinite(n) ? Math.min(1440, Math.max(10, n)) : 30; };
// Which of the three lines is up: it moves on by one every sync, and carries on in step after a restart.
const turnNow = (now = Date.now()) => Math.floor(now / (minutes() * 60000));

function text(guild, turn = turnNow()) {
  const n = require('./status').numbers(guild);
  const num = v => Number(v || 0).toLocaleString('en-US');
  const invite = (() => { try { return require('./invite').inviteUrl().replace(/^https?:\/\//, ''); } catch { return ''; } })();
  const build = server => [
    TITLE,
    LINES[((turn % LINES.length) + LINES.length) % LINES.length].replace('{server}', server).replace('{ticketcount}', num(n.ticketcount)),
    '',
    `👥 Members: ${num(n.members)}`,
    `🎫 Tickets handled: ${num(n.tickets)}`,
    `⭐ Vouches: ${num(n.vouchcount)}`,
    `🛡️ Raiders trapped: ${num(n.trapped)}`,
    ...(invite ? ['', `🔗 ${invite}`] : []),
  ].join('\n');
  let server = n.server;
  let out = build(server);
  while ([...out].length > LIMIT && [...server].length > 1) { server = [...server].slice(0, -1).join(''); out = build(server); }
  return [...out].slice(0, LIMIT).join('');
}

const last = { ok: null, at: 0, error: null, text: null };
// Writes the bio. Returns a short note for the log. Never throws.
async function sync(client, guild = require('./status').pickGuild(client)) {
  if (!enabled()) return 'The bio is left as typed in the Developer Portal.';
  if (!guild) return null;
  try {
    const description = text(guild);
    if (description === last.text && last.ok) return null;
    await client.rest.patch(Routes.currentApplication(), { body: { description } });
    Object.assign(last, { ok: true, at: Date.now(), error: null, text: description });
    return `Bio updated: "${description.split('\n')[1]}".`;
  } catch (error) {
    Object.assign(last, { ok: false, at: Date.now(), error: error.message });
    return `The bio could not be updated: ${error.message}`;
  }
}
function startTimer(client) {
  const timer = setInterval(async () => {
    const note = await sync(client);
    if (note && last.ok === false) { try { require('./logger').xeonLog('WARN', note); } catch { /* not fatal */ } }
  }, minutes() * 60000);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { TITLE, LIMIT, LINES, enabled, minutes, text, sync, startTimer, last };
