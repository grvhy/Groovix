// Picture check for the Memes channel. Every picture a member posts there is looked at by a picture model
// (nsfwjs). When it is confident the picture is pornographic, the message is removed, the member is timed out
// and warned, and the security log gets an entry staff can undo with /incidents undo.
//
// The model is an optional install (it is big). It runs in a separate process that starts with the first picture
// and closes after a few idle minutes. If it is not installed or the host has no room for it, the bot carries on
// and falls back to reading file names and message text only; /healthcheck says which of the two is in use.
// No picture is ever saved or sent anywhere: Discord's own small JPEG copy is read into memory and thrown away.
const path = require('path');
const { fork } = require('child_process');
const { setting } = require('./protect');

const env = (name, fallback) => { const v = setting(name).trim(); return v || fallback; };
const num = (name, fallback, min, max) => { const raw = setting(name).trim(); const n = Number(raw); return raw !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
// Every channel members can chat in: General, PS Chat, Trickshotting, Links, Socials, Memes and Ticket Support.
const CHAT_CHANNELS = '100000000000045000,100000000000143000,100000000000068000,100000000000051000,100000000000052000,100000000000053000,100000000000048000';
const split = text => String(text).split(',').map(x => x.trim()).filter(Boolean);
const channelIds = () => [...new Set([...split(env('MEMES_CHANNEL_ID', '100000000000053000')), ...split(env('NSFW_CHANNEL_IDS', CHAT_CHANNELS))])];
// How sure the model must be before a picture counts as severe (one step further up the ladder).
const severeAt = () => num('NSFW_SEVERE_THRESHOLD', 0.95, 0.6, 1);
const mode = () => { const v = env('MEME_GUARD', 'on').toLowerCase(); return v === 'off' ? 'off' : v === 'names' ? 'names' : 'on'; };
const threshold = () => num('MEME_GUARD_THRESHOLD', 0.8, 0.5, 0.99);
const timeoutMinutes = () => num('MEME_GUARD_TIMEOUT_MINUTES', 60, 0, 40320);
const IDLE_MS = 5 * 60 * 1000;
const JOB_MS = 60000;
const MAX_PICTURES = 4; // per message

// Words in a file name or message that mark a picture as adult. Whole words only.
const WORDS = /(?:^|[^a-z])(?:porn|p0rn|pornhub|xvideos|xnxx|hentai|rule34|nsfw|nudes?|onlyfans|xxx|blowjob|cumshot|r34)(?:[^a-z]|$)/i;

const state = { available: null, error: '', checked: 0, flagged: 0, lastAt: 0 };
let child = null; let idleTimer = null; let seq = 0;
const waiting = new Map();

function installed() {
  if (state.available !== null) return state.available;
  try { require.resolve('nsfwjs'); require.resolve('@tensorflow/tfjs'); require.resolve('jpeg-js'); state.available = true; }
  catch { state.available = false; state.error = 'The picture model is not installed (npm install adds it when the host has room).'; }
  return state.available;
}
function stop() {
  clearTimeout(idleTimer); idleTimer = null;
  if (child) { try { child.kill(); } catch { /* already gone */ } child = null; }
  for (const [, job] of waiting) { clearTimeout(job.timer); job.resolve(null); }
  waiting.clear();
}
function worker() {
  if (child) return child;
  child = fork(path.join(__dirname, 'imageCheckWorker.js'), [], { stdio: 'ignore', execArgv: [] });
  const mine = child;
  mine.on('message', (m) => {
    const job = m && waiting.get(m.id);
    if (!job) return;
    waiting.delete(m.id); clearTimeout(job.timer);
    if (m.error) { state.error = m.error; job.resolve(null); } else { state.error = ''; job.resolve(m.scores || null); }
  });
  const gone = (why) => { if (child === mine) { child = null; if (why) state.error = why; for (const [, job] of waiting) { clearTimeout(job.timer); job.resolve(null); } waiting.clear(); } };
  mine.on('error', e => gone(`The picture checker could not start: ${e.message}`));
  mine.on('exit', code => gone(code ? `The picture checker stopped (code ${code}). The host may be out of memory.` : ''));
  return mine;
}
// The model's scores for one small JPEG, or null when it can't be checked.
function scores(jpeg) {
  if (!installed()) return Promise.resolve(null);
  return new Promise((resolve) => {
    let w;
    try { w = worker(); } catch (error) { state.error = `The picture checker could not start: ${error.message}`; return resolve(null); }
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); state.error = 'The picture checker took too long.'; resolve(null); }, JOB_MS);
    if (timer.unref) timer.unref();
    waiting.set(id, { resolve, timer });
    try { w.send({ id, jpeg: jpeg.toString('base64') }); } catch (error) { waiting.delete(id); clearTimeout(timer); state.error = error.message; resolve(null); }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(stop, IDLE_MS); if (idleTimer.unref) idleTimer.unref();
  });
}

// The pictures in a message, as links to Discord's small JPEG copy.
function pictures(message) {
  const out = [];
  const small = (url) => { try { const u = new URL(url); u.searchParams.set('format', 'jpeg'); u.searchParams.set('width', '320'); u.searchParams.set('height', '320'); return u.toString(); } catch { return null; } };
  for (const a of message.attachments?.values?.() || []) {
    const type = String(a.contentType || '');
    const name = String(a.name || '');
    if (!(type.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif)$/i.test(name))) continue;
    const url = small(a.proxyURL || a.url);
    if (url) out.push({ name, url });
  }
  for (const e of message.embeds || []) {
    const src = e.image?.proxyURL || e.thumbnail?.proxyURL;
    const url = src && small(src);
    if (url) out.push({ name: '', url });
  }
  return out.slice(0, MAX_PICTURES);
}
async function download(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 100 && buf.length < 4 * 1024 * 1024 && buf[0] === 0xff && buf[1] === 0xd8 ? buf : null;
  } catch { return null; } finally { clearTimeout(timer); }
}
// Does the model call this pornographic? Returns a short reason or null.
function verdict(s, limit = threshold()) {
  if (!s) return null;
  const porn = Number(s.Porn) || 0; const hentai = Number(s.Hentai) || 0;
  const top = Math.max(porn, hentai);
  if (top >= limit) return `Explicit picture (${Math.round(top * 100)}% sure)`;
  if (porn + hentai >= Math.min(0.99, limit + 0.1)) return `Explicit picture (${Math.round((porn + hentai) * 100)}% sure)`;
  return null;
}
// What is wrong with this message, or null. deps lets tests supply the download and the model.
async function inspect(message, deps = {}) {
  const pics = pictures(message);
  const names = [message.content || '', ...[...(message.attachments?.values?.() || [])].map(a => a.name || '')].join(' ');
  if (pics.length && WORDS.test(names.replace(/[_\-.]/g, ' '))) return { reason: 'Picture marked as adult content by its name or caption', by: 'name' };
  if (!pics.length || mode() !== 'on') return null;
  const get = deps.download || download; const score = deps.scores || scores;
  for (const pic of pics) {
    const jpeg = await get(pic.url);
    if (!jpeg) continue;
    const s = await score(jpeg);
    if (!s) continue;
    state.checked++; state.lastAt = Date.now();
    const why = verdict(s);
    if (why) { state.flagged++; return { reason: why, by: 'model', severe: Math.max(Number(s.Porn) || 0, Number(s.Hentai) || 0) >= severeAt() }; }
  }
  return null;
}
// For /healthcheck.
function status() {
  const m = mode();
  if (m === 'off') return { level: 'warn', text: 'Picture check is switched off (MEME_GUARD=off).' };
  if (m === 'names' || !installed()) return { level: 'warn', text: `Picture check is only reading file names and captions, not the pictures themselves. ${m === 'names' ? 'MEME_GUARD=names is set.' : state.error}` };
  if (state.error) return { level: 'warn', text: `Picture check had a problem: ${state.error} Until it works again only file names and captions are read.` };
  return { level: 'ok', text: `Picture check is on${state.checked ? ` (${state.checked} checked, ${state.flagged} removed since start)` : ''}.` };
}

module.exports = { CHAT_CHANNELS, severeAt, channelIds, mode, threshold, timeoutMinutes, pictures, verdict, inspect, scores, status, stop, installed, WORDS, state };
