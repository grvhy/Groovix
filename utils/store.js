// Saved data (vouch counts, ticket numbers, incidents, settings...). Everything the bot must remember lives in
// the "storage" folder, which is never part of an update zip, so uploading a new version can't wipe it.
//  - Files are written safely: a new copy is written first and swapped in, so a crash can't leave half a file.
//  - The previous good copy is kept as <name>.json.bak, plus one copy per day (last 7 days) in storage/backups.
//  - A damaged file is never overwritten with zeros: the bot falls back to the newest good copy and keeps the damaged one.
//  - Old files from data/ (v1.3.0 and earlier) are copied across the first time.
// Set DATA_DIR in .env to keep the folder somewhere else (for example outside the bot folder).
const fs = require('fs');
const path = require('path');

const LEGACY = path.join(__dirname, '..', 'data');
const DIR = (process.env.DATA_DIR || '').trim() ? path.resolve(process.env.DATA_DIR.trim()) : path.join(__dirname, '..', 'storage');
const BACKUPS = path.join(DIR, 'backups');
const KEEP_DAYS = 7;
const NAMES = ['vouches', 'tickets', 'honeypot', 'incidents', 'settings', 'greetings', 'branding', 'webhooks', 'updates', 'counts', 'polls', 'serverlogs', 'rules', 'giveaways', 'emojis', 'levels', 'selfroles', 'notices', 'verifywatch', 'snapshot', 'recoverymap', 'logcounters', 'roster', 'warnings', 'lockdown', 'autorole', 'threats', 'settingsaudit', 'appeals', 'ticketstats'];

const changed = new Set(); // names written since the last Discord backup
const lastBak = new Map(); // name -> time the .bak copy was last refreshed
const file = name => path.join(DIR, `${name}.json`);

function warn(text) {
  try { require('./logger').botLog('WARN', text); } catch { console.warn(text); }
}
function parse(p) {
  const text = fs.readFileSync(p, 'utf8');
  if (!text.trim()) throw new Error('empty file');
  return JSON.parse(text);
}
function dailyCopies(name) {
  try {
    return fs.readdirSync(BACKUPS).filter(f => f.startsWith(`${name}-`) && f.endsWith('.json')).sort().reverse().map(f => path.join(BACKUPS, f));
  } catch { return []; }
}
function setAside(p) {
  try { if (fs.existsSync(p)) fs.renameSync(p, `${p}.damaged-${Date.now()}`); } catch { /* keep going */ }
}

function write(name, value) {
  fs.mkdirSync(DIR, { recursive: true });
  const main = file(name);
  const tmp = `${main}.${process.pid}.tmp`;
  const text = JSON.stringify(value, null, 2);
  const fd = fs.openSync(tmp, 'w');
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  // Keep the last good copy next to the file (refreshed at most once a minute to save disk work).
  if (fs.existsSync(main) && Date.now() - (lastBak.get(name) || 0) > 60000) {
    try { fs.copyFileSync(main, `${main}.bak`); lastBak.set(name, Date.now()); } catch { /* not fatal */ }
  }
  fs.renameSync(tmp, main);
  try {
    const day = path.join(BACKUPS, `${name}-${new Date().toISOString().slice(0, 10)}.json`);
    if (!fs.existsSync(day)) {
      fs.mkdirSync(BACKUPS, { recursive: true });
      fs.writeFileSync(day, text);
      for (const old of dailyCopies(name).slice(KEEP_DAYS)) fs.rmSync(old, { force: true });
    }
  } catch { /* daily copies are a bonus */ }
  changed.add(name);
}

// For a big file that changes all the time and is not part of the Discord backup (the message memory): written
// safely like the others, but compact, with no extra copies, and without asking for a backup.
function writeQuiet(name, value) {
  fs.mkdirSync(DIR, { recursive: true });
  const main = file(name);
  const tmp = `${main}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value));
  fs.renameSync(tmp, main);
}

// Reads a saved file. `fallback` builds the starting value when nothing has ever been saved.
function read(name, fallback = () => ({})) {
  const main = file(name);
  if (fs.existsSync(main)) {
    try { return parse(main); } catch { /* damaged: try the copies below */ }
    for (const copy of [`${main}.bak`, ...dailyCopies(name)]) {
      try {
        const value = parse(copy);
        setAside(main);
        write(name, value);
        warn(`storage/${name}.json was damaged. Restored it from ${path.basename(copy)}; the damaged file was kept.`);
        return value;
      } catch { /* try the next copy */ }
    }
    setAside(main);
    warn(`storage/${name}.json was damaged and no good copy was found. The damaged file was kept so nothing is lost for good.`);
    return fallback();
  }
  for (const copy of [`${main}.bak`, ...dailyCopies(name), path.join(LEGACY, `${name}.json`)]) {
    if (!fs.existsSync(copy)) continue;
    try { const value = parse(copy); write(name, value); return value; } catch { /* try the next one */ }
  }
  return fallback();
}

const exists = name => fs.existsSync(file(name));
// Copies files saved by v1.3.0 and earlier (in data/) into the storage folder. Safe to run on every start.
function migrateLegacy() { for (const name of NAMES) read(name, () => null); }
// A small marker: once it exists, this storage folder has been used before.
const MARKER = path.join(DIR, '.started');
const hasStarted = () => fs.existsSync(MARKER);
function markStarted() { try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(MARKER, new Date().toISOString()); } catch { /* not fatal */ } }
// Used by the Discord backup: which files changed, and the raw text of each saved file.
function takeChanged() { const names = [...changed]; changed.clear(); return names; }
function markChanged(names) { for (const n of names) changed.add(n); }
function rawFiles() {
  const out = [];
  for (const name of NAMES) { try { out.push({ name, text: fs.readFileSync(file(name), 'utf8') }); } catch { /* not saved yet */ } }
  return out;
}
// Puts a file back from a backup, only when there is no local copy.
function restore(name, text) {
  if (!NAMES.includes(name) || exists(name)) return false;
  let value;
  try { value = JSON.parse(text); } catch { return false; }
  write(name, value);
  changed.delete(name);
  return true;
}

module.exports = { DIR, NAMES, read, write, writeQuiet, exists, migrateLegacy, hasStarted, markStarted, takeChanged, markChanged, rawFiles, restore };
