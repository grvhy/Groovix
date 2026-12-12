// npm run simulate
// Runs the whole bot against a pretend Discord server, twice: a first start on an empty disk where every
// command, button and automatic feature is used, then a restart on the same storage folder to prove that
// the counts are still there. Nothing here logs in to Discord or touches your real storage folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'groovix-sim-'));
const env = { ...process.env, DATA_DIR: path.join(work, 'storage'), LOG_DIR: path.join(work, 'logs'), DISCORD_BACKUP: 'on', TRANSCRIPT_AVATARS: 'off', SIM_STATE: path.join(work, 'pretend-server.json') };
const details = process.argv.includes('--details');

function phase(mode) {
  const reportFile = path.join(work, `${mode}.json`);
  const child = spawnSync(process.execPath, [path.join(__dirname, 'bot-under-test.js'), mode, reportFile], { env, stdio: ['ignore', 'inherit', 'pipe'], timeout: 15 * 60000 });
  const stderr = String(child.stderr || '').trim();
  if (!fs.existsSync(reportFile)) return { crashed: true, stderr, status: child.status, results: [], problems: [{ where: mode, text: `The bot stopped before finishing (exit ${child.status}).\n${stderr}` }] };
  const report = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  report.exit = fs.existsSync(`${reportFile}.exit`) ? fs.readFileSync(`${reportFile}.exit`, 'utf8') : `none (${child.status})`;
  report.stderr = stderr;
  // What is on disk once the bot has stopped (it saves the last few things while stopping).
  report.storage = {};
  for (const f of fs.existsSync(env.DATA_DIR) ? fs.readdirSync(env.DATA_DIR) : []) {
    if (!/^[\w-]+\.json$/.test(f)) continue;
    try { report.storage[f] = JSON.parse(fs.readFileSync(path.join(env.DATA_DIR, f), 'utf8')); } catch (error) { report.problems.push({ where: mode, text: `Saved file ${f} can't be read back: ${error.message}` }); }
  }
  return report;
}

const numbers = (value, prefix = '', out = {}) => {
  if (typeof value === 'number') out[prefix] = value;
  else if (Array.isArray(value)) out[`${prefix}.length`] = value.length;
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) numbers(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
};

console.log('━━ 1/4  First start on an empty disk, then every command and feature ━━');
const first = phase('full');
console.log('\n━━ 2/4  Stop, then start again on the same storage folder ━━');
const second = phase('restart');
console.log('\n━━ 3/4  Delete the storage folder, then start again (counts must come back from the Discord backup) ━━');
fs.rmSync(env.DATA_DIR, { recursive: true, force: true });
const third = phase('wiped');
console.log('\n━━ 4/4  Delete the storage folder AND the Discord backup, then start again (worst case) ━━');
fs.rmSync(env.DATA_DIR, { recursive: true, force: true });
{
  const state = fs.existsSync(env.SIM_STATE) ? JSON.parse(fs.readFileSync(env.SIM_STATE, 'utf8')) : { channels: [], messages: [] };
  const backup = state.channels.find(([, c]) => c.name === 'groovix-backup');
  if (backup) state.messages = state.messages.map(([id, list]) => [id, id === backup[0] ? [] : list]);
  if (fs.existsSync(env.SIM_STATE)) fs.writeFileSync(env.SIM_STATE, JSON.stringify(state));
}
const fourth = phase('nobackup');
const runs = [['first run', first], ['restart', second], ['after losing storage', third], ['after losing storage and backup', fourth]];

const problems = runs.flatMap(([, r]) => r.problems).map(p => `[${p.where}] ${p.text}`);
for (const [name, r] of runs) {
  if (r.exit !== '0') problems.push(`[${name}] The bot did not stop cleanly when told to stop (exit: ${r.exit}).`);
  if (r.stderr) problems.push(`[${name}] Something was printed as an error:\n${r.stderr.slice(0, 1500)}`);
  if (!r.crashed && !r.logFile) problems.push(`[${name}] No log file was written.`);
}
// Saved numbers must be identical after a restart (vouch counts, ticket numbers, trapped count, incidents...).
const TIME = /(^|\.)(at|time|timestamp|updated|savedAt|ts|until|expires|started|since|last\w*|\w+At|\w+Time)$/i;
function compare(name, before, after, only) {
  const a = numbers(before); const b = numbers(after);
  let same = 0; const start = problems.length;
  for (const [key, value] of Object.entries(a)) {
    if (only && !only.test(key)) continue;
    if (/^snapshot\.json\./.test(key)) continue; // the saved layout follows the server: a role removed on purpose leaves it too
    if (/\.length$/.test(key)) { if (b[key] < value || b[key] === undefined) problems.push(`[${name}] Saved list ${key} had ${value} entries before and ${b[key]} after.`); else same++; continue; }
    if (/^logjournal\.json\./.test(key)) continue; // the search record grows with every entry
    if (/^logcounters\.json\.counts\./.test(key)) {if(typeof b[key]!=='number'||b[key]<value) problems.push(`[${name}] Log counter ${key} moved backward from ${value} to ${b[key]}.`);else same++;continue;}
    if (key==='incidents.json.nextId') {if(typeof b[key]!=='number'||b[key]<value) problems.push(`[${name}] Incident counter moved backward from ${value} to ${b[key]}.`);else same++;continue;}
    if (TIME.test(key) || value > 1e11) continue;
    if (b[key] === value) same++;
    else problems.push(`[${name}] Saved value ${key} was ${value} before and is ${b[key]} after.`);
  }
  console.log(`${problems.length === start ? '✓' : '✗'} ${name}: ${same} saved numbers and lists compared${problems.length === start ? ', all identical' : ''}`);
}
// The bot's own messages must not be posted a second time after a restart.
// (#giveaways is left out: a giveaway that ends after a restart is meant to announce its winner there.)
function duplicates(name, before, after) {
  const start = problems.length;
  for (const [channel, list] of Object.entries(before.posted || {})) {
    const now = (after.posted || {})[channel] || [];
    if (now.length > list.length && !/security-log|groovix-backup|detect-log|ticket-logs|-logs$|^#giveaways$/.test(channel)) problems.push(`[${name}] ${channel} had ${list.length} bot message(s) before and ${now.length} after: something was posted twice.`);
  }
  console.log(`${problems.length === start ? '✓' : '✗'} ${name}: no panel, update or note was posted a second time`);
}
if (!first.crashed && !second.crashed) { compare('restart', first.storage, second.storage); duplicates('restart', first, second); }
if (!first.crashed && !third.crashed) {
  // Every file that was saved must be back after the storage folder is lost (the Discord backup holds all of them).
  // (recoverytokens.json holds members' approval passes: host only, never copied into Discord.)
  const lost = Object.keys(first.storage).filter(f => !(f in third.storage) && f !== 'recoverytokens.json');
  if (lost.length) problems.push(`[after losing storage] These saved files did not come back from the Discord backup: ${lost.join(', ')}.`);
  else console.log(`✓ after losing storage: all ${Object.keys(first.storage).length} saved files came back from the Discord backup`);
  compare('after losing storage', first.storage, third.storage, /^(vouches|tickets|honeypot|counts)\.json\./);
  duplicates('after losing storage', second, third);
}
if (!first.crashed && !fourth.crashed) {
  // With nothing saved anywhere, the bot rebuilds from the server itself: the Trapped number from the trap message,
  // ticket numbers from the ticket and transcript channels, and vouch counts from the vouches channel.
  compare('after losing storage and backup', first.storage, fourth.storage, /^(honeypot\.json\.counts|tickets\.json\.counters)\./);
  const rebuilt = Object.values((fourth.storage['vouches.json'] || {}).counts || {}).reduce((n, v) => n + v, 0);
  if (!rebuilt) problems.push('[after losing storage and backup] Vouch counts were not rebuilt from the vouches channel.');
  else console.log(`✓ after losing storage and backup: vouch counts rebuilt from the vouches channel (${rebuilt} vouches found)`);
  duplicates('after losing storage and backup', third, fourth);
}

if (details) {
  for (const r of first.results) { if (r.trail.length) { console.log(`\n${r.name}`); for (const t of r.trail) console.log(t); } }
  console.log('\nWhat is in each channel at the end:');
  for (const [name, list] of Object.entries(first.posted || {})) { console.log(`\n${name} (${list.length})`); for (const m of list.slice(-6)) console.log(`   ${m}`); }
  console.log('\nSaved files:', Object.keys(first.storage || {}).join(', '));
  console.log('\nWarnings and errors the bot logged:'); for (const l of runs.flatMap(([, r]) => r.errorsLogged || [])) console.log(`   ${l.split('\n')[0]}`);
}

// Backups must arrive through the "Groovix Backup" webhook, and the log channels must exist exactly once after four starts.
if (fs.existsSync(env.SIM_STATE)) {
  const state = JSON.parse(fs.readFileSync(env.SIM_STATE, 'utf8'));
  const backup = state.channels.find(([, c]) => c.name === 'groovix-backup');
  const posts = backup ? (state.messages.find(([id]) => id === backup[0]) || [null, []])[1].filter(m => String(m.content).startsWith('**Groovix Backup**')) : [];
  if (!posts.length) problems.push('[backup] No backup was posted in the backup channel.');
  else if (!posts.every(m => m.webhook_id && m.author.username === 'Groovix Backup')) problems.push(`[backup] Backups must be posted by the "Groovix Backup" webhook. Found: ${[...new Set(posts.map(m => m.author.username))].join(', ')}.`);
  else console.log(`✓ backups: ${posts.length} kept in the backup channel, all posted by the "Groovix Backup" webhook`);
  const names = state.channels.map(([, c]) => c.name).filter(n => /-logs?$/.test(n));
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  if (twice.length) problems.push(`[logs] Log channels exist more than once after restarts: ${[...new Set(twice)].join(', ')}.`);
  else console.log(`✓ log channels: ${names.length} log channels, none created twice across four starts`);
}

const all = runs.flatMap(([, r]) => r.results);
const steps = all.length;
const failed = all.filter(r => !r.ok).length;
console.log(`\n${steps} checks run, ${steps - failed} passed, ${failed} failed.`);
if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(` • ${details ? p : p.split('\n').slice(0, 2).join(' ')}`);
  process.exit(1);
}
console.log('No problems found.');
fs.rmSync(work, { recursive: true, force: true });
