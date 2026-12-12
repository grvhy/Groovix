// One copy of Groovix at a time. Two copies logged in with the same bot token each do everything: every command
// answered twice, panels and update posts doubled, log channels made twice.
//  - Same host: a small lock file in the storage folder. A second copy waits until the first one has stopped.
//  - Another host: a copy elsewhere cannot be seen directly, but its messages can. When Discord delivers messages
//    written by this bot that this copy did not send, the console, /healthcheck and the Groovix log say so.
// The lock file is not saved data: it is never backed up and never part of an update zip.
const fs = require('fs');
const path = require('path');
const store = require('./store');

const FILE = path.join(store.DIR, '.instance.json');
const BEAT = 10000;
const STALE = 30000;
let timer = null;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
function other() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (!d || d.pid === process.pid || Date.now() - d.at > STALE || !alive(d.pid)) return null;
    return d;
  } catch { return null; }
}
function beat() { try { fs.mkdirSync(store.DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify({ pid: process.pid, at: Date.now() })); } catch { /* the lock is a safeguard, not a requirement */ } }
// Resolves once this is the only copy on the host. `log` is told (once) when it has to wait.
async function claim({ log = () => {}, wait = 5000, tries = Infinity } = {}) {
  let told = false;
  for (let i = 0; other() && i < tries; i++) {
    if (!told) { told = true; log('Another copy of Groovix is already running on this host. This copy is waiting for it to stop, so nothing is done twice.'); }
    await new Promise(resolve => setTimeout(resolve, wait));
  }
  if (other()) return false;
  beat();
  timer = setInterval(beat, BEAT); if (timer.unref) timer.unref();
  return true;
}
function release() {
  if (timer) clearInterval(timer);
  timer = null;
  try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (d.pid === process.pid) fs.rmSync(FILE, { force: true }); } catch { /* nothing to remove */ }
}

// ---- a copy on another host ----
const sent = new Set(); // IDs of messages this copy sent
const foreign = []; // times a message of ours arrived that this copy did not send
let warnedAt = 0;
const WINDOW = 10 * 60000;
const NEEDED = 3;
function remember(id) { if (!id) return; sent.add(String(id)); if (sent.size > 4000) { const first = sent.values().next().value; sent.delete(first); } }
function strangers() { const now = Date.now(); while (foreign.length && now - foreign[0] > WINDOW) foreign.shift(); return foreign.length; }
const doubled = () => strangers() >= NEEDED;
function noteStranger(log) {
  foreign.push(Date.now());
  if (!doubled() || Date.now() - warnedAt < 60 * 60000) return false;
  warnedAt = Date.now();
  log('A second copy of Groovix is running somewhere else with the same bot token: messages from this bot are appearing that this copy did not send. Stop the other copy, or reset the token in the Discord Developer Portal (Bot > Reset Token) and paste the new one into .env on this host only.');
  return true;
}
function watch(client, { log = () => {}, delay = 8000 } = {}) {
  const rest = client.rest;
  if (rest && typeof rest.post === 'function' && !rest.groovixWatched) {
    const post = rest.post.bind(rest);
    rest.post = async (...args) => { const out = await post(...args); try { if (out && typeof out === 'object') { remember(out.id); if (out.message) remember(out.message.id); } } catch { /* never in the way */ } return out; };
    rest.groovixWatched = true;
  }
  client.on('messageCreate', (message) => {
    try {
      if (!client.user || !message.author || message.author.id !== client.user.id) return;
      if (message.webhookId || message.interaction || message.interactionMetadata) return; // webhook posts and command answers carry no ID we could have kept
      if (message.type !== 0 && message.type !== 19) return; // only ordinary messages and replies
      const check = setTimeout(() => { if (!sent.has(message.id)) noteStranger(log); }, delay);
      if (check.unref) check.unref();
    } catch { /* never in the way */ }
  });
}
// For /healthcheck.
function health() {
  return doubled()
    ? { level: 'fail', text: 'A **second copy of Groovix** is running with the same bot token, so things are done twice. Stop the other copy, or reset the token in the Developer Portal and paste the new one into `.env` on this host only.' }
    : { level: 'ok', text: 'Only one copy of Groovix is running.' };
}

module.exports = { claim, release, other, watch, health, doubled, remember, noteStranger, FILE };
