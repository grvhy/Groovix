// Started by run.js. Boots the real index.js against the pretend Discord in fake-discord.js, then uses the bot
// the way people do: every slash command (with and without its optional settings), every button, menu and
// pop-up those commands show, and the things that happen by themselves (joins, leaves, vouches, spam, the trap).
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const mode = process.argv[2] || 'full';
const reportFile = process.argv[3];
const verbose = process.env.SIM_VERBOSE === '1';

// Settings: the real ones from .env.example, a throwaway token, and the storage/log folders run.js picked.
const example = require('dotenv').parse(fs.readFileSync(path.join(ROOT, '.env.example')));
for (const [key, value] of Object.entries(example)) if (!['BOT_TOKEN', 'DATA_DIR'].includes(key) && value) process.env[key] = value;
process.env.BOT_TOKEN = 'simulated-token-never-sent-anywhere';
// The backup server link starts empty here: the backup scenario saves its own, and no other step may message members.
process.env.BACKUP_INVITE_URL = '';

const S = require('./fake-discord');
const { IDS, GUILD_ID, BOT_ID, GENERAL, VOICE, GIVEAWAYS } = S;
const HOSTER_TWO = '100000000000020000';
const GIVEAWAY_HOST = '100000000000022000';
const noUser = (m) => { const { user, ...rest } = m; return rest; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const results = [];
const botLog = [];
const realLog = console.log.bind(console);
console.log = (...args) => {
  const line = args.map(String).join(' ').replace(/\x1b\[\d+m/g, '').trim();
  botLog.push(line);
  if (verbose) realLog(line);
  if (/\] ERROR \[Groovix\]/.test(line)) S.problem(`The bot logged an error: ${line.replace(/^\[[^\]]*\] ERROR \[Groovix\] /, '').split('\n')[0]}`);
  if (/Could not write to .*Logging to the console only/.test(line)) S.problem('The log file could not be written.');
};
console.error = (...args) => { S.problem(`Console error: ${args.map(a => (a && a.stack) || String(a)).join(' ').slice(0, 400)}`); };
console.warn = console.error;
process.on('warning', (w) => S.problem(`Node warning: ${w.name}: ${w.message}`));
const realExit = process.exit.bind(process);

async function until(check, max = 5000) {
  const start = Date.now();
  while (Date.now() - start < max) { if (check()) break; await sleep(25); }
  await idle(120, 10000);
}
async function idle(quiet = 250, max = 20000) {
  const start = Date.now();
  while (Date.now() - start < max) {
    if (S.inFlight === 0 && Date.now() - S.lastCall > quiet) return;
    await sleep(20);
  }
  S.problem(`Still busy after ${max / 1000} seconds.`);
}

// ----- sending interactions the way Discord does -----
const ALL = (1n << 53n) - 1n;
function permsOf(userId) {
  if (userId === IDS.OWNER) return String(ALL);
  let bits = BigInt(S.roles.get(GUILD_ID).permissions);
  for (const r of S.members.get(userId).roles) bits |= BigInt(S.roles.get(r).permissions);
  return String((bits & 8n) === 8n ? ALL : bits);
}
function send(type, userId, channelId, data, source) {
  const token = `itk${S.snow()}`;
  const id = S.snow();
  const it = { id, type, channelId, at: Date.now(), source: source || null };
  S.interactions.set(token, it);
  const m = S.members.get(userId);
  S.act('InteractionCreate', {
    id, application_id: BOT_ID, type, token, version: 1, guild_id: GUILD_ID, channel_id: channelId, channel: { ...S.channels.get(channelId) },
    member: { ...m, permissions: permsOf(userId) }, data, locale: 'en-GB', guild_locale: 'en-US', app_permissions: String(ALL),
    entitlements: [], authorizing_integration_owners: { 0: GUILD_ID }, context: 0, ...(source ? { message: { ...source } } : {}),
  });
  return it;
}
async function settle(it, what) {
  const start = Date.now();
  while (true) {
    const waited = Date.now() - start;
    const pendingUpdate = it.kind === 6 && !it.edited && waited < 1500; // "deferred update": give the follow-up edit time to arrive
    if (it.acked && !it.deferred && !pendingUpdate && S.inFlight === 0 && Date.now() - S.lastCall > 80) return true;
    if (!it.acked && waited > 3200) { S.problem(`${what}: no answer within 3 seconds. In Discord this shows "The application did not respond".`); return false; }
    if (it.deferred && waited > 20000) { S.problem(`${what}: still "thinking…" after 20 seconds.`); return false; }
    await sleep(15);
  }
}
const describe = (it) => {
  if (it.kind === 9) return `pop-up "${it.modal.title}"`;
  const m = it.reply; if (!m) return it.kind === 8 ? `${(it.choices || []).length} suggestions` : 'no message';
  const e = (m.embeds || [])[0];
  const text = (m.content || (e && (e.title || e.description || (e.author && e.author.name))) || (m.attachments.length ? `file ${m.attachments[0].filename}` : '')).replace(/\s+/g, ' ');
  const extras = [m.embeds.length > 1 ? `${m.embeds.length} embeds` : '', m.attachments.length && m.content ? `+ ${m.attachments.map(a => a.filename).join(', ')}` : ''].filter(Boolean).join(', ');
  return `"${text.slice(0, 90)}${text.length > 90 ? '…' : ''}"${extras ? ` (${extras})` : ''}`;
};
function looksBroken(it) {
  const m = it.reply; if (!m) return;
  const text = `${m.content} ${m.embeds.map(e => `${e.title || ''} ${e.description || ''}`).join(' ')}`;
  if (/there was an error|error executing|something went wrong|undefined|\[object Object\]|\bNaN\b|^\s*null\b/i.test(text)) S.problem(`The reply looks broken: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
}

// ----- filling in pop-ups and clicking things -----
function textFor(input) {
  const hint = `${input.custom_id} ${input.label} ${input.placeholder || ''}`.toLowerCase();
  let value = input.value || 'Checked in the test run';
  if (!input.value) {
    if (/colou?r|hex/.test(hint)) value = '#5865F2';
    else if (/url|image|thumbnail|icon|link|avatar/.test(hint)) value = 'https://cdn.discordapp.com/attachments/1/2/picture.png';
    else if (/minutes|hours|days|seconds|count|number|amount|index|position|how many/.test(hint)) value = '1';
    else if (/user id|member id|\bid\b/.test(hint)) value = IDS.TARGET;
    else if (/inline/.test(hint)) value = 'yes';
    else if (/timestamp/.test(hint)) value = 'yes';
  }
  if (input.max_length && value.length > input.max_length) value = value.slice(0, input.max_length);
  if (input.min_length && value.length < input.min_length) value = value.padEnd(input.min_length, '.');
  return value;
}
function clickables(msg) {
  const out = [];
  for (const row of msg.components || []) for (const c of row.components || []) {
    if (c.disabled || !c.custom_id) continue;
    if (c.type === 2) out.push({ label: c.label || (c.emoji && c.emoji.name) || c.custom_id, data: { custom_id: c.custom_id, component_type: 2 } });
    else if (c.type === 3) out.push({ label: `menu: ${c.options[0].label}`, data: { custom_id: c.custom_id, component_type: 3, values: [c.options[0].value] } });
    else if (c.type === 5 || c.type === 7) out.push({ label: 'member picker', data: { custom_id: c.custom_id, component_type: c.type, values: [IDS.TARGET], resolved: { users: { [IDS.TARGET]: S.users.get(IDS.TARGET) }, members: { [IDS.TARGET]: { ...noUser(S.members.get(IDS.TARGET)), permissions: '0' } } } } });
    else if (c.type === 6) { const r = process.env.MEMBER_ROLE_ID; out.push({ label: 'role picker', data: { custom_id: c.custom_id, component_type: 6, values: [r], resolved: { roles: { [r]: S.roles.get(r) } } } }); }
    else if (c.type === 8) out.push({ label: 'channel picker', data: { custom_id: c.custom_id, component_type: 8, values: [GENERAL], resolved: { channels: { [GENERAL]: { ...S.channels.get(GENERAL), permissions: String(ALL) } } } } });
  }
  return out;
}
/** Follow what one interaction put on screen: fill in its pop-up, press each of its buttons, and repeat. */
async function explore(it, userId, name, state, depth = 0) {
  const steps = [];
  if (it.kind === 9) {
    const data = { custom_id: it.modal.custom_id, components: it.modal.components.map(row => ({ type: 1, components: row.components.map(c => ({ type: 4, custom_id: c.custom_id, value: textFor(c) })) })) };
    steps.push({ label: `fill in pop-up "${it.modal.title}"`, type: 5, data, source: it.source, channelId: it.channelId });
  }
  for (const msg of it.touchedMessages || []) {
    for (const c of clickables(msg)) {
      const key = c.data.custom_id.replace(/\d{6,}/g, '#') + (c.data.values ? `=${c.data.values[0]}` : '');
      if (state.done.has(key) || (state.skip && state.skip.test(`${c.data.custom_id} ${c.label}`))) continue;
      state.done.add(key);
      steps.push({ label: `press "${c.label}"`, type: 3, data: c.data, source: msg, channelId: msg.channel_id });
    }
  }
  for (const step of steps) {
    if (state.clicks >= state.limit) return;
    if (step.type === 3 && !clickables(step.source).some(c => c.data.custom_id === step.data.custom_id)) continue; // the button is gone by now
    state.clicks++;
    S.touched = [];
    const next = send(step.type, userId, step.channelId, step.data, step.source);
    const ok = await settle(next, `${name} ➜ ${step.label}`);
    next.touchedMessages = [...new Set(S.touched)];
    if (ok) looksBroken(next);
    state.trail.push(`${'  '.repeat(depth + 1)}${step.label} → ${ok ? describe(next) : 'NO ANSWER'}`);
    if (ok && depth < state.depth) await explore(next, userId, name, state, depth + 1);
  }
}

async function scenario(name, fn) {
  S.context = name;
  const before = S.problems.length;
  const trail = [];
  let summary = '';
  try { summary = await fn(trail) || ''; } catch (error) { S.problem(`The test step itself failed: ${error.stack}`); }
  await idle(60, 15000);
  const problems = S.problems.slice(before).map(p => p.text);
  results.push({ name, ok: problems.length === 0, summary, trail, problems });
  realLog(`${problems.length ? '✗' : '✓'} ${name}${summary ? ` → ${summary}` : ''}`);
  for (const p of problems) realLog(`    PROBLEM: ${p}`);
}

// ----- slash commands -----
const SAMPLE_EMOJI = `<:Groovix_Shield:${S.SHIELD_EMOJI}>`;
const fixed = {
  'reason': 'Checked in the test run', 'emoji': SAMPLE_EMOJI, 'user_id': IDS.OUTSIDER, 'text': 'Hello from the test run', 'new-name': 'renamed-ticket',
  'from': '2026-01-01', 'to': '2026-12-31', 'name': 'Announcements', 'command': 'ping',
  'vouch.hoster': IDS.HOSTER, 'setvouchcount.hoster': IDS.HOSTER, 'setvouchcount.count': 12, 'vouch.message': 'great service 10/10',
  'poll create.duration': '1d', 'poll create.schedule':'now', 'poll create.scheduled-at':'', 'poll create.question': 'Which service should we add next?', ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`poll create.option${i + 1}`, `Answer ${i + 1}`])),
  'inchannel.channel': VOICE, 'incidents view.id': 1, 'incidents undo.id': 1, 'vouchlb.show': 10, 'ticket add.user': IDS.MOD, 'ticket remove.user': IDS.MOD, 'ticket transfer.user': IDS.MOD,
  'giveaway start.duration': '1h', 'giveaway start.prize': 'Test Prize', 'giveaway preview.duration': '1h', 'giveaway preview.prize': 'Previewed Prize', 'giveaway edit.add-time': '30m', 'giveaway edit.prize': 'Better Test Prize',
  'leveladmin set.level': 6, 'leveladmin addxp.amount': 40, 'selfroles post.fresh': false, 'selfroles post.create-missing': true, 'selfroles set.emoji': '🇬🇧',
};
async function optionValue(cmd, sub, o, siblings, userId, channelId) {
  const key = `${cmd.name}${sub ? ` ${sub}` : ''}.${o.name}`;
  const preset = fixed[key] !== undefined ? fixed[key] : fixed[`${cmd.name}.${o.name}`];
  if (preset !== undefined) return preset;
  if (o.choices && o.choices.length) return o.choices[0].value;
  if (o.autocomplete) {
    const focused = { name: o.name, type: o.type, value: '', focused: true };
    const options = sub ? [{ name: sub, type: 1, options: [...siblings, focused] }] : [...siblings, focused];
    const it = send(4, userId, channelId, { id: cmd.id, name: cmd.name, type: 1, options });
    await settle(it, `/${cmd.name} suggestions for "${o.name}"`);
    if (it.choices && it.choices.length) return it.choices[0].value;
  }
  if (fixed[o.name] !== undefined) return fixed[o.name];
  switch (o.type) {
    case 3: return /colou?r/.test(o.name) ? '#5865F2' : 'Test value';
    case 4: case 10: return Math.min(o.max_value ?? 1e9, Math.max(o.min_value ?? 0, 5));
    case 5: return true;
    case 6: case 9: return IDS.TARGET;
    case 7: return GENERAL;
    case 8: return process.env.MEMBER_ROLE_ID;
    case 11: return 'att1';
    default: return 'x';
  }
}
function resolveInto(resolved, o, value) {
  if (o.type === 6 || o.type === 9) {
    const u = S.users.get(value) || S.user(value, `user${String(value).slice(-4)}`);
    (resolved.users = resolved.users || {})[value] = u;
    if (S.members.has(value)) (resolved.members = resolved.members || {})[value] = { ...noUser(S.members.get(value)), permissions: permsOf(value) };
  } else if (o.type === 7) (resolved.channels = resolved.channels || {})[value] = { ...S.channels.get(value), permissions: String(ALL) };
  else if (o.type === 8) (resolved.roles = resolved.roles || {})[value] = S.roles.get(value);
  else if (o.type === 11) (resolved.attachments = resolved.attachments || {})[value] = { id: value, filename: 'picture.png', size: 12000, url: 'https://cdn.discordapp.com/attachments/1/2/picture.png', proxy_url: 'https://media.discordapp.net/attachments/1/2/picture.png', content_type: 'image/png' };
}
async function runCommand(json, sub, { all, userId = IDS.OWNER, channelId = GENERAL, crawl = {}, label } = {}) {
  // "opt in" = the sub-command "in" inside the group "opt"
  const [group, inner] = sub && sub.includes(' ') ? sub.split(' ') : [null, null];
  const defs = group ? json.options.find(o => o.name === group).options.find(o => o.name === inner).options || [] : sub ? json.options.find(o => o.name === sub).options || [] : (json.options || []).filter(o => o.type > 2);
  const wanted = defs.filter(o => all || o.required);
  const name = label || `/${json.name}${sub ? ` ${sub}` : ''}${defs.some(o => !o.required) ? (all ? ' (every option filled in)' : ' (required options only)') : ''}`;
  await scenario(name, async (trail) => {
    const resolved = {};
    const options = [];
    for (const o of wanted) {
      const value = await optionValue(json, sub, o, options, userId, channelId);
      resolveInto(resolved, o, value);
      options.push({ name: o.name, type: o.type, value });
    }
    S.touched = [];
    const data = { id: S.snow(), name: json.name, type: 1, options: group ? [{ name: group, type: 2, options: [{ name: inner, type: 1, options }] }] : sub ? [{ name: sub, type: 1, options }] : options, resolved };
    const it = send(2, userId, channelId, data);
    const ok = await settle(it, name);
    it.touchedMessages = [...new Set(S.touched)];
    if (!ok) return 'NO ANSWER';
    looksBroken(it);
    const state = { done: new Set(), clicks: 0, limit: crawl.limit ?? 25, depth: crawl.depth ?? 2, trail, skip: crawl.skip };
    if (crawl.limit !== 0) await explore(it, userId, name, state);
    return `${describe(it)}${state.clicks ? `, then ${state.clicks} button/menu/pop-up step(s)` : ''}`;
  });
}

const tidy = () => {
  // put back whoever the last command removed, so the next one has a member to act on
  const memberRole = process.env.MEMBER_ROLE_ID;
  for (const id of [IDS.TARGET, IDS.MEMBER, IDS.SPAMMER]) if (!S.members.has(id)) S.restore(id, [memberRole]);
  const staff = process.env.STAFF_ROLE_IDS.split(',');
  if (!S.members.has(IDS.MOD)) S.restore(IDS.MOD, [staff[3] || staff[0], memberRole]);
  if (!S.members.has(IDS.HOSTER)) S.restore(IDS.HOSTER, [process.env.OLD_GEN_HOSTER_ROLE_ID, memberRole]);
  const t = S.members.get(IDS.TARGET);
  if (t.communication_disabled_until) { t.communication_disabled_until = null; S.client.guilds.cache.get(GUILD_ID).members._add(S.clone(t)); }
  S.bans.delete(IDS.OUTSIDER);
};

function storageSnapshot() {
  const dir = process.env.DATA_DIR;
  const out = {};
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.json') || f.includes('.bak') || f.includes('.tmp')) continue;
    try { out[f] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (error) { S.problem(`Saved file ${f} can't be read back: ${error.message}`); }
  }
  return out;
}

async function finish(extra = {}) {
  await idle(300, 20000);
  const report = { mode, results, problems: S.problems, storage: storageSnapshot(), registered: S.registered || 0, posted: {}, ...extra,
    logFile: fs.existsSync(path.join(process.env.LOG_DIR, 'ticket.log')), errorsLogged: botLog.filter(l => /\] (ERROR|WARN) \[Groovix\]/.test(l)) };
  for (const [id, list] of S.messages) if (list.length && S.channels.has(id)) report.posted[`#${S.channels.get(id).name}`] = list.filter(m => !m.author.bot || m.author.id === BOT_ID || m.webhook_id).map(m => `${m.author.username}: ${(m.content || (m.embeds[0] && (m.embeds[0].title || m.embeds[0].description || '')) || (m.attachments[0] && m.attachments[0].filename) || '').replace(/\s+/g, ' ').slice(0, 70)}${m.components.length ? ' [buttons]' : ''}`);
  fs.writeFileSync(reportFile, JSON.stringify(report, null, 1));
  const save = () => { try { S.saveState(); } catch (error) { realLog(`Could not save the pretend server: ${error.message}`); } };
  // Stop the way the host's Stop button does, so the bot's own "save before stopping" runs.
  process.exit = (code) => { save(); fs.writeFileSync(`${reportFile}.exit`, String(code ?? 0)); realExit(code ?? 0); };
  process.emit('SIGTERM');
  setTimeout(() => { fs.writeFileSync(`${reportFile}.exit`, 'hung'); realExit(3); }, 15000);
}

S.onReady = async (client) => {
  try {
    await scenario(mode === 'full' ? 'Start the bot (first start, empty disk: no logs folder, no storage folder)' : mode === 'restart' ? 'Start the bot again (same storage folder)' : mode === 'wiped' ? 'Start the bot after the storage folder was deleted' : 'Start the bot after the storage folder AND the Discord backup were deleted', async () => {
      await idle(2500, 90000);
      if (!S.registered) S.problem('No slash commands were registered with Discord.');
      if ((S.registeredNames || []).includes('transfer')) S.problem('/transfer is still registered as its own command.');
      if (!(S.registeredNames || []).includes('ticket')) S.problem('/ticket was not registered.');
      // Every loaded command must reach Discord: one refused command used to stop the whole list (v1.6.9).
      for (const name of client.commands.keys()) if (!(S.registeredNames || []).includes(name)) S.problem(`/${name} was not registered with Discord.`);
      // the bio belongs to the owner: the bot must never write it. The status is set on start.
      if (S.bioWrites) S.problem(`The bot wrote its bio ${S.bioWrites} time(s). The bio is typed by hand in the Developer Portal and must be left alone.`);
      if (!(S.statuses || []).length) S.problem('No status was set on start.');
      return `${client.commands.size} commands loaded, ${S.registered} registered, ${[...S.messages.values()].reduce((n, l) => n + l.length, 0)} messages in the server`;
    });
    if (mode === 'restart' || mode === 'wiped') {
      await scenario(mode === 'restart' ? 'A message sent before the restart is deleted: the log still shows its text and who wrote it' : 'Storage was lost: the bot read the channels again on start, so a deleted old message is still logged with its text', async () => {
        const Memory = require(path.join(ROOT, 'utils/messageMemory.js'));
        const text = mode === 'restart' ? 'REMEMBER-ME after the restart' : 'REMEMBER-ME after the storage folder was lost';
        const author = mode === 'restart' ? IDS.MEMBER : IDS.MOD;
        const old = S.messages.get(GENERAL).find(m => m.content === text);
        if (!old) { S.problem('The pretend server lost the test message.'); return ''; }
        if (client.channels.cache.get(GENERAL).messages.cache.has(old.id)) S.problem('The test is not fair: Discord.js still had the message in memory.');
        if (!Memory.recall(old.id)) S.problem(`The message "${text}" is not in the bot's saved copy after the ${mode === 'restart' ? 'restart' : 'loss of the storage folder'}.`);
        S.messages.get(GENERAL).splice(S.messages.get(GENERAL).indexOf(old), 1);
        S.act('MessageDelete', { id: old.id, channel_id: GENERAL, guild_id: GUILD_ID });
        await sleep(900); await idle(300);
        const logs = [...S.channels.values()].find(c => c.name === 'message-logs' && c.parent_id === process.env.SERVER_LOGS_CATEGORY_ID);
        const entry = logs && [...S.messages.get(logs.id)].reverse().map(m => (m.embeds || [])[0]).find(e => e && e.title === 'Message deleted' && String(e.description).endsWith(`\n\n${text}`));
        if (!entry) { S.problem(`The message log has no "Message deleted" entry with the text "${text}".`); return ''; }
        if (!JSON.stringify(entry.fields).includes(`<@${author}>`)) S.problem('The deleted-message entry does not name the author.');
        if (!/^@.+ \| Message Events #\d+ \| /.test(entry.footer.text)) S.problem(`The entry footer is "${entry.footer.text}".`);
        if (!entry.description.startsWith(`A message by <@${author}> was deleted in <#${GENERAL}>. Discord did not say who deleted it`)) S.problem(`The entry does not start with what happened: "${entry.description.slice(0, 120)}".`);
        if (Memory.recall(old.id)) S.problem('A deleted message stayed in the saved copy.');
        return `logged: "${text}" by <@${author}>`;
      });
      await scenario(mode === 'restart' ? 'The giveaway left running is still running after the restart, with its entries, and Enter still works' : 'The giveaway came back from the Discord backup, and ends by itself once its time is up', async () => {
        const G = require(path.join(ROOT, 'utils/giveaways.js'));
        const g = G.list(GUILD_ID, { active: true }).find(x => x.prize === 'Restart Prize');
        if (!g) { S.problem('The giveaway that was running before the bot stopped is gone.'); return ''; }
        const message = () => S.messages.get(GIVEAWAYS).find(m => m.id === g.id);
        const before = g.entries.length;
        if (mode === 'restart') {
          if (before !== 2) S.problem(`The giveaway had 2 entries before the restart and has ${before} after.`);
          const it = send(3, IDS.TARGET, GIVEAWAYS, { custom_id: 'gw:enter', component_type: 2 }, message());
          await settle(it, 'Giveaway ➜ Enter after a restart');
          await idle(200);
          const label = message().components[0].components[0].label;
          if (G.get(g.id).entries.length !== 3 || label !== 'Enter (3)') S.problem(`Entering after a restart did not count: ${G.get(g.id).entries.length} entries saved, button says "${label}".`);
          return `entries before the restart: ${before}, after one more person entered: ${G.get(g.id).entries.length}, button: "${label}"`;
        }
        if (before !== 3) S.problem(`The giveaway had 3 entries before the storage folder was lost and has ${before} after.`);
        G.get(g.id).endsAt = Date.now() - 1000; // its time ran out
        await G.sweep(client);
        await idle(400);
        const m = message();
        const button = m.components[0].components[0];
        if (!G.get(g.id).ended) S.problem('A giveaway whose time ran out was not ended.');
        if (m.embeds[0].color !== 0x9b59b6 || !button.disabled || button.label !== 'Giveaway Ended') S.problem('The ended giveaway is not purple with its button switched off.');
        const won = S.messages.get(GIVEAWAYS).find(x => x.author.id === BOT_ID && /^Congratulations <@\d+>! You won \*\*Restart Prize\*\*!$/.test(x.content));
        if (!won) S.problem('The winner was not announced under the giveaway.');
        return `entries kept: ${before}, ended by itself, ${won ? `"${won.content}"` : 'no announcement'}`;
      });
    }
    if (mode !== 'full') {
      await scenario(mode === 'restart' ? 'Levels after the restart: every level is still there, and no role, badge, icon or message was made twice' : mode === 'wiped' ? 'Levels came back from the Discord backup' : 'Without storage or backup: levels start again, but no role, badge, icon or message is made twice', async () => {
        const Levels = require(path.join(ROOT, 'utils/levels.js'));
        const levels = [IDS.HOSTER, IDS.MEMBER, IDS.MOD].map(id => Levels.profile(id).level);
        if (mode !== 'nobackup' && levels.join(',') !== '12,7,9') S.problem(`The levels should still be 12, 7 and 9; they are ${levels.join(', ')}.`);
        for (const name of ['Solar Flare | Level 80', 'Prismatic | Level 100']) { const n = [...S.roles.values()].filter(r => r.name === name).length; if (n !== 1) S.problem(`There are ${n} "${name}" roles; there must be one.`); }
        if (S.rolesCreated) S.problem(`${S.rolesCreated} role(s) were created on this start; the level roles already exist.`);
        if (S.appEmojiUploads || S.serverEmojiUploads) S.problem(`${(S.appEmojiUploads || 0) + (S.serverEmojiUploads || 0)} emoji(s) were uploaded on this start; the badges already exist.`);
        if (S.roleIcons) S.problem(`${S.roleIcons} role icon(s) were set again on this start.`);
        const count = key => (S.messages.get(process.env[key]) || []).filter(m => m.author.id === BOT_ID).length;
        if (count('LEVELS_ROADMAP_CHANNEL_ID') !== 1) S.problem(`There are ${count('LEVELS_ROADMAP_CHANNEL_ID')} roadmap messages; there must be one.`);
        if (count('LEVELS_LEADERBOARD_CHANNEL_ID') !== 1) S.problem(`There are ${count('LEVELS_LEADERBOARD_CHANNEL_ID')} leaderboard messages; there must be one.`);
        if (count('SELF_ROLES_CHANNEL_ID') !== 4) S.problem(`There are ${count('SELF_ROLES_CHANNEL_ID')} self role messages; there must be four.`);
        if (count('XBOX_NOTICE_THREAD_ID') !== 1) S.problem(`There are ${count('XBOX_NOTICE_THREAD_ID')} Xbox Enforcement Notices in the thread; there must be one.`);
        if (count('SERVER_UPDATES_CHANNEL_ID') !== 1) S.problem(`There are ${count('SERVER_UPDATES_CHANNEL_ID')} vouch reminders in the updates channel; there must be one.`);
        if (mode !== 'nobackup') { const reacts = Levels.profile(IDS.HOSTER).reacts; if (reacts !== 3) S.problem(`The hoster's 3 reactions should still be counted; the count is ${reacts}.`); }
        const map = (S.messages.get(process.env.LEVELS_ROADMAP_CHANNEL_ID) || []).find(m => m.author.id === BOT_ID);
        if (map && map.attachments.filter(a => a.filename === 'groovix-level-roadmap.png').length !== 1) S.problem('After a restart the roadmap banner is not on the message exactly once.');
        return `levels: ${levels.join(', ')}; roadmap ${count('LEVELS_ROADMAP_CHANNEL_ID')}, leaderboard ${count('LEVELS_LEADERBOARD_CHANNEL_ID')}, self roles ${count('SELF_ROLES_CHANNEL_ID')}`;
      });
      return finish();
    }

    const guild = client.guilds.cache.get(GUILD_ID);
    const commands = [...client.commands.values()].map(c => ({ ...c.data.toJSON(), id: S.snow() })).sort((a, b) => a.name.localeCompare(b.name));
    const STAMP = / \| \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/; // the time at the end of a footer
    const label = foot => String((foot || {}).text || '').replace(STAMP, '');
    const stamped = e => !!e && !e.timestamp && STAMP.test(String((e.footer || {}).text || ''));
    const messagesIn = key => S.messages.get(process.env[key]) || [];
    const panelIn = key => [...messagesIn(key)].reverse().find(m => m.author.id === BOT_ID && m.components.length);

    // --- things that happen by themselves ---
    await scenario('A new member joins: gets Unverified and a welcome message', async () => {
      S.user(IDS.NEWBIE, 'newbie', { global_name: 'New Bie' });
      S.join(IDS.NEWBIE);
      await until(() => messagesIn('WELCOME_CHANNEL_ID').length > 0);
      const m = S.members.get(IDS.NEWBIE);
      if (!m.roles.includes(process.env.UNVERIFIED_ROLE_ID)) S.problem('The new member was not given the Unverified role.');
      const welcome = messagesIn('WELCOME_CHANNEL_ID').at(-1);
      if (!welcome) S.problem('No welcome message was posted.');
      else if (/member\s*(count|#)|\b\d+(st|nd|rd|th) member/i.test(JSON.stringify(welcome.embeds))) S.problem('The welcome message still shows a member count.');
      if (welcome && (label(welcome.embeds[0].footer) !== 'New Bie | Welcome' || !stamped(welcome.embeds[0]))) S.problem(`The welcome footer should read "New Bie | Welcome | date time" but says "${(welcome.embeds[0].footer || {}).text}".`);
      if (welcome && !String(welcome.embeds[0].footer.icon_url).includes(IDS.NEWBIE) && !/embed\/avatars/.test(String(welcome.embeds[0].footer.icon_url))) S.problem('The welcome footer does not show the new member\'s avatar.');
      if (welcome && !(welcome.embeds[0].description.includes('**New Bie**') && welcome.embeds[0].description.endsWith(`\n<@${IDS.NEWBIE}> | \`newbie\``))) S.problem(`The welcome message should be the display name in bold, then "@mention | \`username\`" under it, but reads "${welcome.embeds[0].description}".`);
      return welcome ? `welcome: "${(welcome.embeds[0]?.description || welcome.content).replace(/\s+/g, ' ').slice(0, 70)}"` : '';
    });
    await scenario('The new member presses Verify and gets the Member role', async (trail) => {
      const panel = panelIn('VERIFY_CHANNEL_ID');
      if (!panel) { S.problem('There is no verification message in the verify channel.'); return ''; }
      if (!/gain access to other channels/.test(JSON.stringify(panel.embeds))) S.problem('The verification text does not say "gain access to other channels".');
      const state = { done: new Set(), clicks: 0, limit: 1, depth: 0, trail };
      await explore({ touchedMessages: [panel] }, IDS.NEWBIE, 'Verify', state);
      // The check asks for one named emoji out of five: first press a wrong one (must be refused), then the right one.
      const { CHOICES } = require(path.join(ROOT, 'utils/verify.js'));
      const press = async (wrong) => {
        const challenge = [...S.hidden.values()].reverse().find(m => /press the \*\*/.test(m.content) && clickables(m).length);
        if (!challenge) { S.problem('Pressing Verify did not show the quick check.'); return; }
        const asked = challenge.content.match(/press the \*\*(.+?)\*\*/)[1];
        const emoji = (CHOICES.find(c => c[1] === asked) || [])[0];
        const buttons = challenge.components[0].components;
        const right = buttons.find(b => b.emoji && b.emoji.name === emoji);
        if (!right) { S.problem(`The check asked for "${asked}" but no button shows it.`); return; }
        const target = wrong ? buttons.find(b => b !== right) : right;
        const it = send(3, IDS.NEWBIE, challenge.channel_id, { custom_id: target.custom_id, component_type: 2 }, challenge);
        await settle(it, `Verify ➜ press the ${wrong ? 'wrong' : 'right'} emoji`);
        trail.push(`  press the ${wrong ? 'wrong' : 'right'} emoji → ${describe(it)}`);
        S.hidden.delete(challenge.id);
      };
      await press(true);
      await idle(100);
      if (S.members.get(IDS.NEWBIE).roles.includes(process.env.MEMBER_ROLE_ID)) S.problem('A wrong answer to the check still verified the member.');
      const retry = send(3, IDS.NEWBIE, panel.channel_id, clickables(panel)[0].data, panel);
      await settle(retry, 'Verify ➜ press Verify again after a wrong answer');
      await press(false);
      await idle(100);
      const roles = S.members.get(IDS.NEWBIE).roles;
      if (!roles.includes(process.env.MEMBER_ROLE_ID)) S.problem('After verifying, the member does not have the Member role.');
      if (roles.includes(process.env.UNVERIFIED_ROLE_ID)) S.problem('After verifying, the member still has the Unverified role.');
      const again = send(3, IDS.NEWBIE, panel.channel_id, clickables(panel)[0].data, panel);
      await settle(again, 'Verify ➜ press Verify when already verified');
      trail.push(`  press Verify again → ${describe(again)}`);
      if (clickables(again.reply || {}).length) S.problem('An already verified member was offered verification again.');
      return `roles now: ${roles.map(r => S.roles.get(r).name).join(', ')}; pressing Verify again: ${describe(again)}`;
    });
    await scenario('Another verifier bot gives the Member role: Groovix notices, logs it, lets the member in properly and /healthcheck names the bot', async () => {
      const Health = require(path.join(ROOT, 'utils/health.js'));
      const guild = S.client.guilds.cache.get(GUILD_ID);
      const before = Health.checkVerification(guild).map(i => i.text).join(' | ');
      if (!/No other bot is verifying members/.test(before)) S.problem(`With only Groovix verifying, the health check should say so: ${before}`);
      const RIVAL = '100000000000024000'; const SECOND = '100000000000025000';
      S.user(RIVAL, 'Verifier', { bot: true }); S.member(RIVAL, []);
      guild.members._add(S.clone(S.members.get(RIVAL)));
      S.user(SECOND, 'latecomer');
      S.join(SECOND);
      await until(() => S.members.get(SECOND).roles.includes(process.env.UNVERIFIED_ROLE_ID));
      if (!S.members.get(SECOND).roles.includes(process.env.UNVERIFIED_ROLE_ID)) S.problem('Groovix did not give Unverified to a member who joined while another verifier bot is in the server.');
      // the other bot gives Member and leaves Unverified on
      S.members.get(SECOND).roles.push(process.env.MEMBER_ROLE_ID);
      S.emitMemberUpdate(SECOND);
      S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: RIVAL, target_id: SECOND, action_type: 25, changes: [{ key: '$add', new_value: [{ id: process.env.MEMBER_ROLE_ID, name: 'Member' }] }] });
      await until(() => !S.members.get(SECOND).roles.includes(process.env.UNVERIFIED_ROLE_ID));
      await idle(300);
      const roles = S.members.get(SECOND).roles;
      if (roles.includes(process.env.UNVERIFIED_ROLE_ID) || !roles.includes(process.env.MEMBER_ROLE_ID)) S.problem('A member verified by the other bot was left holding Unverified, so they would stay locked out.');
      const after = Health.checkVerification(guild).filter(i => i.level === 'warn').map(i => i.text).join(' | ');
      if (!/\*\*Verifier\*\*.*gave the Member role 1 time/.test(after)) S.problem(`The health check should name the other bot: ${after}`);
      const logged = [...S.messages.values()].flat().some(m => m.author.id === BOT_ID && /Another bot verified a member/.test(JSON.stringify(m.embeds)));
      if (!logged) S.problem('The other bot verifying a member was not logged.');
      // staff giving the role by hand is not reported
      S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: IDS.OWNER, target_id: IDS.TARGET, action_type: 25, changes: [{ key: '$add', new_value: [{ id: process.env.MEMBER_ROLE_ID, name: 'Member' }] }] });
      await idle(200);
      const names = Health.checkVerification(guild).filter(i => i.level === 'warn' && /gave the Member role/.test(i.text)).length;
      if (names !== 1) S.problem(`Only the other bot should be reported, not staff; ${names} were.`);
      S.removeMember(SECOND); S.removeMember(RIVAL);
      await idle(300);
      require(path.join(ROOT, 'utils/store.js')).write('verifywatch', { bots: {}, panels: [] });
      return `Verifier bot reported; member let in with: ${roles.map(r => S.roles.get(r).name).join(', ')}`;
    });
    await scenario('A customer vouches for a hoster in the vouch channel', async () => {
      const vouched = n => messagesIn('VOUCH_CHANNEL_ID').filter(m => m.author.id === BOT_ID && /now has/.test(m.content + JSON.stringify(m.embeds))).length >= n;
      S.userMessage(process.env.VOUCH_CHANNEL_ID, IDS.MEMBER, `<@${IDS.HOSTER}> 10/10 services`);
      await until(() => vouched(1));
      S.userMessage(process.env.VOUCH_CHANNEL_ID, IDS.NEWBIE, `<@${IDS.HOSTER}> fast and friendly`);
      await until(() => vouched(2));
      await sleep(2500); await idle(200); // the note is moved to the bottom a moment after the last vouch
      const counts = require(path.join(ROOT, 'utils/vouches.js')).sortedCounts();
      const mine = counts.find(([id]) => id === IDS.HOSTER);
      if (!mine || mine[1] !== 2) S.problem(`Two vouches were posted but the saved count is ${mine ? mine[1] : 'missing'}.`);
      const sticky = messagesIn('VOUCH_CHANNEL_ID').filter(m => m.author.id === BOT_ID && /How To Vouch/.test(JSON.stringify(m)));
      if (sticky.length !== 1) S.problem(`There should be exactly one "How To Vouch" note at the bottom, found ${sticky.length}.`);
      return `hoster count: ${mine ? mine[1] : '—'}, sticky notes in channel: ${sticky.length}`;
    });
    await scenario('Someone writes in the spam trap: banned for good, counter goes up', async () => {
      S.userMessage(process.env.HONEYPOT_CHANNEL_ID, IDS.SPAMMER, 'free nitro https://scam.example');
      await until(() => { const p = panelIn('HONEYPOT_CHANNEL_ID'); return p && /Trapped: 1\b/.test(p.components[0].components[0].label); });
      if (!S.bans.has(IDS.SPAMMER)) S.problem('The account that wrote in the spam trap was not banned.');
      const banned = messagesIn('EXIT_CHANNEL_ID').at(-1);
      const bannedText = banned ? JSON.stringify(banned.embeds) : '';
      if (!banned) S.problem('No banned message was posted in the exit channel for the trapped account.');
      else if (!/has been banned/.test(bannedText) || !/Reason:\*\* Spam trap/.test(bannedText) || !/Groovix \| Banned/.test(bannedText)) S.problem(`The banned message in the exit channel is wrong: ${bannedText.slice(0, 200)}`);
      const panel = panelIn('HONEYPOT_CHANNEL_ID');
      const button = panel && panel.components[0].components[0];
      if (!button || !/Trapped: 1\b/.test(button.label) || !button.disabled) S.problem(`The trap button should read "Trapped: 1" and not be clickable. It reads: ${button ? button.label : 'no button'}.`);
      if (panel && !/Groovix \| Trapper/.test(JSON.stringify(panel.embeds))) S.problem('The trap message footer is not "Groovix | Trapper".');
      S.userMessage(process.env.HONEYPOT_CHANNEL_ID, IDS.OWNER, 'testing my own trap');
      await idle(200);
      if (S.bans.has(IDS.OWNER)) S.problem('The server owner was banned by the trap.');
      return `button: "${button ? button.label : '—'}"`;
    });
    await scenario('Someone floods a channel with messages: timed out', async () => {
      tidy();
      for (let i = 0; i < 9; i++) { S.userMessage(GENERAL, IDS.TARGET, 'BUY NOW BUY NOW'); await sleep(5); }
      await until(() => S.members.get(IDS.TARGET) && S.members.get(IDS.TARGET).communication_disabled_until);
      const t = S.members.get(IDS.TARGET);
      if (!t || !t.communication_disabled_until) S.problem('The member who flooded the channel was not timed out.');
      return t && t.communication_disabled_until ? 'timed out' : '';
    });
    await scenario('An admin undoes two protective actions: the flood timeout is removed and the trapped account is unbanned', async () => {
      // Harmful attempts are filed in Threat Defence, staff actions in the security log: both are read here.
      const logs = [...S.channels.values()].filter(c => c.name === 'security-log' || c.name === 'threat-defence');
      const log = logs[0];
      const entries = () => logs.flatMap(c => S.messages.get(c.id) || []).sort((x, y) => (BigInt(x.id) < BigInt(y.id) ? -1 : 1));
      const numberOf = title => { const m = [...entries()].reverse().find(x => x.embeds[0] && x.embeds[0].title && x.embeds[0].title.includes(title)); const f = m && (m.embeds[0].fields || []).find(x => x.name === 'Incident ID'); const n = f && /(\d+)/.exec(f.value); return n ? Number(n[1]) : null; };
      const undo = async (id, userId = IDS.OWNER) => {
        const it = send(2, userId, GENERAL, { id: S.snow(), name: 'incidents', type: 1, options: [{ name: 'undo', type: 1, options: [{ name: 'id', type: 4, value: id }, { name: 'reason', type: 3, value: 'False alarm, checked by the owner' }] }], resolved: {} });
        await settle(it, '/incidents undo'); await idle(300); return it;
      };
      const spam = numberOf('Spam stopped'); const trap = numberOf('trapped and banned');
      if (!spam || !trap) { S.problem('The spam and spam trap incidents are not in the security log, so they cannot be undone.'); return ''; }
      await undo(spam, IDS.MEMBER);
      if (!S.members.get(IDS.TARGET).communication_disabled_until) S.problem('A normal member was able to undo a protective action.');
      await undo(spam);
      if (S.members.get(IDS.TARGET).communication_disabled_until) S.problem('/incidents undo did not remove the timeout.');
      await undo(trap);
      if (S.bans.has(IDS.SPAMMER)) S.problem('/incidents undo did not unban the trapped account.');
      const logged = entries().filter(x => x.embeds[0] && /Protective action undone/.test(x.embeds[0].title || '')).length;
      if (logged !== 2) S.problem(`Each undo must be written to the security log once; found ${logged}.`);
      await undo(trap);
      if (entries().filter(x => x.embeds[0] && /Protective action undone/.test(x.embeds[0].title || '')).length !== 2) S.problem('The same incident could be undone twice.');
      return `timeout removed, account unbanned, ${logged} undo entries in the security log`;
    });
    await scenario('A member posts a link and normal chat (must not be punished)', async () => {
      tidy();
      S.userMessage(GENERAL, IDS.MEMBER, 'hello everyone, how are you?');
      S.userMessage(GENERAL, IDS.MOD, 'our invite is https://discord.gg/xb360');
      await idle(200);
      if (!S.members.has(IDS.MEMBER) || S.members.get(IDS.MEMBER).communication_disabled_until) S.problem('A member was punished for a normal message.');
      return 'nobody punished';
    });
    await scenario('A member boosts the server: thank-you in the booster channel only', async () => {
      const before = [...S.messages.values()].reduce((n, l) => n + l.length, 0);
      S.boost(IDS.MEMBER);
      await until(() => messagesIn('BOOSTER_CHANNEL_ID').length > 0);
      const thanks = messagesIn('BOOSTER_CHANNEL_ID').at(-1);
      if (!thanks) S.problem('No thank-you message was posted in the booster channel.');
      const after = [...S.messages.values()].reduce((n, l) => n + l.length, 0);
      if (after - before > 1) S.problem(`The boost produced ${after - before} messages; it should be one, in the booster channel.`);
      return thanks ? `"${(thanks.embeds[0]?.description || thanks.embeds[0]?.title || thanks.content).replace(/\s+/g, ' ').slice(0, 70)}"` : '';
    });
    await scenario('A member leaves: exit message', async () => {
      const exitsBefore = messagesIn('EXIT_CHANNEL_ID').length;
      S.removeMember(IDS.NEWBIE, { by: IDS.NEWBIE });
      await until(() => messagesIn('EXIT_CHANNEL_ID').length > exitsBefore);
      if (messagesIn('EXIT_CHANNEL_ID').length === exitsBefore) S.problem('No exit message was posted.');
      const bye = messagesIn('EXIT_CHANNEL_ID').at(-1);
      if (!bye) S.problem('No exit message was posted.');
      else if (label(bye.embeds[0].footer) !== 'New Bie | Exit' || !stamped(bye.embeds[0])) S.problem(`The exit message footer should read "New Bie | Exit | date time" but says "${(bye.embeds[0].footer || {}).text}".`);
      else if (!(bye.embeds[0].description.includes('**New Bie**') && bye.embeds[0].description.endsWith(`\n<@${IDS.NEWBIE}> | \`newbie\``))) S.problem(`The exit message should be the display name in bold, then "@mention | \`username\`" under it, but reads "${bye.embeds[0].description}".`);
      return bye ? `"${(bye.embeds[0]?.description || bye.content).replace(/\s+/g, ' ').slice(0, 70)}"` : '';
    });
    await scenario('The next person to join and leave gets a different welcome and exit message', async () => {
      const whole = m => m.embeds[0]?.description || '';
      const text = m => whole(m).split('\n')[0]; // the rotating line; who it is sits on the line under it
      const id = S.snow();
      const before = { welcome: messagesIn('WELCOME_CHANNEL_ID').length, exit: messagesIn('EXIT_CHANNEL_ID').length };
      const firstWelcome = text(messagesIn('WELCOME_CHANNEL_ID').at(-1)).replaceAll('New Bie', '');
      const firstExit = text(messagesIn('EXIT_CHANNEL_ID').at(-1)).replaceAll('New Bie', '');
      S.user(id, 'secondguest');
      S.join(id);
      await until(() => messagesIn('WELCOME_CHANNEL_ID').length > before.welcome);
      S.removeMember(id, { by: id });
      await until(() => messagesIn('EXIT_CHANNEL_ID').length > before.exit);
      const welcome = text(messagesIn('WELCOME_CHANNEL_ID').at(-1));
      const bye = text(messagesIn('EXIT_CHANNEL_ID').at(-1));
      if (messagesIn('WELCOME_CHANNEL_ID').length === before.welcome) S.problem('No welcome message for the second person.');
      if (messagesIn('EXIT_CHANNEL_ID').length === before.exit) S.problem('No exit message for the second person.');
      if (welcome.replaceAll('secondguest', '') === firstWelcome) S.problem('The second welcome message has the same wording as the first.');
      if (bye.replaceAll('secondguest', '') === firstExit) S.problem('The second exit message has the same wording as the first.');
      for (const line of [welcome, bye]) {
        if (!line.includes('**secondguest**')) S.problem(`"${line}" does not show the display name in bold.`);
        if (/<@|\{|\d/.test(line)) S.problem(`"${line}" shows something other than the display name.`);
      }
      for (const m of [messagesIn('WELCOME_CHANNEL_ID').at(-1), messagesIn('EXIT_CHANNEL_ID').at(-1)]) {
        if (whole(m).split('\n')[1] !== `<@${id}> | \`secondguest\``) S.problem(`Under the line should be "@mention | \`username\`"; it reads "${whole(m).split('\n')[1]}".`);
      }
      return `welcome: "${welcome.slice(0, 50)}" exit: "${bye.slice(0, 50)}"`;
    });

    // --- levels and self roles ---
    const Levels = require(path.join(ROOT, 'utils/levels.js'));
    const levelMessages = () => messagesIn('LEVELS_CHANNEL_ID').filter(m => m.author.id === BOT_ID);
    const roleNamed = name => [...S.roles.values()].filter(r => r.name === name);
    const levelRolesOf = id => S.members.get(id).roles.filter(r => /Level \d+$/.test(S.roles.get(r).name));
    await scenario('Levels on start: the missing level roles, badge emojis and role icons were made without moving anyone, the roadmap carries the banner and the Opt-Out button, the leaderboard is posted', async () => {
      for (const [level, name] of [[80, 'Solar Flare'], [85, 'Crimson Laser'], [90, 'Aurora'], [95, 'Nebula'], [100, 'Prismatic']]) {
        const made = roleNamed(`${name} | Level ${level}`);
        if (made.length !== 1) S.problem(`There should be exactly one "${name} | Level ${level}" role, found ${made.length}.`);
        else if (BigInt(made[0].permissions) !== 0n) S.problem(`The ${name} role was created with permissions.`);
        if (![...S.serverEmojis.values()].some(e => e.name === name.replace(' ', ''))) S.problem(`No badge emoji was uploaded to the server for level ${level}.`);
        if (made.length === 1 && !made[0].icon) S.problem(`The ${name} role has no badge icon.`);
      }
      if (S.rolesCreated !== 5) S.problem(`Only the 5 missing level roles should be created; ${S.rolesCreated} roles were created.`);
      // 5 missing badges are made, and the 15 older ones (5 to 75) are swapped for the redrawn pictures: old one out, new one in.
      if (S.serverEmojiUploads !== 20 || S.serverEmojiDeletes !== 15 || [...S.appEmojis.values()].some(e => /^gx_lvl/.test(e.name))) S.problem(`20 badge emojis should be uploaded (5 missing, 15 redrawn) and 15 old ones removed; ${S.serverEmojiUploads} uploaded, ${S.serverEmojiDeletes} removed.`);
      for (const tier of require(path.join(ROOT, 'data/level-tiers.json')).tiers) {
        const copies = (await guild.emojis.fetch()).filter(e => e.name === tier.emojiName).size;
        if (copies !== 1) S.problem(`There should be exactly one ${tier.emojiName} badge emoji; found ${copies}.`);
        const old = tier.emoji && /:(\d+)>$/.exec(tier.emoji);
        if (old && guild.emojis.cache.has(old[1])) S.problem(`The old ${tier.emojiName} badge emoji is still in the server.`);
      }
      const levelWrites=Object.entries(S.roleIconsByRole||{}).filter(([id])=>/Level \d+$/.test(S.roles.get(id)?.name||'')).reduce((n,[,count])=>n+count,0);
      if (levelWrites !== 20) S.problem(`All 20 level roles should get their badge icon; ${levelWrites} did.`);
      if (levelRolesOf(IDS.HOSTER).join() !== '100000000000109000' || [IDS.MEMBER, IDS.MOD, IDS.TARGET].some(id => levelRolesOf(id).length)) S.problem('Setting the levels up changed who is in the level roles.');
      const aurora = roleNamed('Aurora | Level 90')[0]; const top = roleNamed('Prismatic | Level 100')[0];
      if (aurora && !aurora.colors.secondary_color) S.problem('Aurora (90) should be a gradient colour on a server with enhanced role colours.');
      if (top && top.colors.tertiary_color !== 16761760) S.problem('Prismatic (100) should be holographic on a server with enhanced role colours.');
      if (top && top.colors.primary_color === 0xffffff) S.problem('Level 100 is white.');
      const maps = messagesIn('LEVELS_ROADMAP_CHANNEL_ID').filter(m => m.author.id === BOT_ID);
      if (maps.length !== 1) { S.problem(`There should be exactly one roadmap message, found ${maps.length}.`); return ''; }
      const map = maps[0]; const text = JSON.stringify(map.embeds);
      if (map.embeds.length !== 2) S.problem(`The roadmap should be two embeds (colours, then how XP works), found ${map.embeds.length}.`);
      if (map.embeds[0].image?.url !== 'attachment://groovix-level-roadmap.png' || map.attachments.filter(a => a.filename === 'groovix-level-roadmap.png').length !== 1) S.problem('The roadmap banner is not inside the embed exactly once.');
      if (label(map.embeds.at(-1).footer) !== 'Groovix | XP & Level Roadmap' || !map.embeds.at(-1).footer.icon_url) S.problem(`The roadmap footer is "${(map.embeds.at(-1).footer || {}).text}".`);
      for (const tier of Levels.TIERS) {
        const role = tier.roleId || (roleNamed(`${tier.name} | Level ${tier.level}`)[0] || {}).id;
        if (!text.includes(`<@&${role}>`)) S.problem(`The roadmap does not show the role for level ${tier.level}.`);
        if (!new RegExp(`<:${tier.emojiName}:\\d+> <@&${role}>`).test(text)) S.problem(`The roadmap does not show the badge emoji for level ${tier.level}.`);
      }
      for (const required of ['1,250 XP', '500,000 XP', 'gives you a slate name colour.', 'no special permissions.', 'x1.5 XP', 'x2.5 XP', '**opt-out**']) if (!text.includes(required)) S.problem(`The roadmap is missing: ${required}`);
      if ((text.match(/no special permissions\./g) || []).length !== 20) S.problem('The roadmap should list 20 colours.');
      const opt = map.components[0].components.find(c => c.custom_id === 'lv:opt');
      if (!opt || !opt.emoji || opt.emoji.id !== '100000000000144000') S.problem('The Opt-Out button with the No_XP emoji is missing under the roadmap.');
      const boards = messagesIn('LEVELS_LEADERBOARD_CHANNEL_ID').filter(m => m.author.id === BOT_ID);
      if (boards.length !== 1 || boards[0].embeds.length !== 3 || label(boards[0].embeds.at(-1).footer) !== 'Groovix | Leaderboards' || !/^-# Reactions\n/.test(boards[0].embeds[1].description) || !/^-# Messages\n/.test(boards[0].embeds[2].description)) S.problem(`There should be one leaderboard message showing Overall XP, Reactions and Messages with the Groovix | Leaderboard footer, found ${boards.length}.`);
      return `5 roles, 5 badge emojis and 20 role icons made, nobody moved; roadmap: ${map.embeds.length} embeds + banner + ${map.components[0].components.length} buttons; leaderboard posted`;
    });
    await scenario('Levels: a message earns XP once a minute, a booster earns more, nothing in the verify channel, and reaching Level 5 gives Slate and a level-up message', async () => {
      const xp = id => Levels.profile(id).xp;
      S.userMessage(GENERAL, IDS.MOD, 'first message of the day');
      await idle(150);
      const first = xp(IDS.MOD);
      if (first < 15 || first > 25) S.problem(`One message should earn 15 to 25 XP; it earned ${first}.`);
      S.userMessage(GENERAL, IDS.MOD, 'a second message straight after');
      await idle(150);
      if (xp(IDS.MOD) !== first) S.problem('A second message inside the same minute earned XP again.');
      S.userMessage(process.env.VERIFY_CHANNEL_ID, IDS.HOSTER, 'hello from the verify channel');
      await idle(150);
      if (xp(IDS.HOSTER) !== 0) S.problem('Writing in the verify channel earned XP.');
      // the booster (boosted earlier in this run), one message short of Level 5
      const rate = Levels.multiplier(S.client.guilds.cache.get(GUILD_ID).members.cache.get(IDS.MEMBER));
      if (rate !== 1.5 && rate !== 2.5) S.problem(`A booster should earn x1.5 or x2.5; the rate is x${rate}.`);
      Levels.setLevel(IDS.MEMBER, 4); Levels.addXp(IDS.MEMBER, Levels.xpFor(5) - Levels.xpFor(4) - 5); Levels.clearCooldowns();
      const before = xp(IDS.MEMBER);
      S.userMessage(GENERAL, IDS.MEMBER, 'one more message 🎉');
      await until(() => S.members.get(IDS.MEMBER).roles.includes('100000000000108000'));
      await idle(300);
      const gained = xp(IDS.MEMBER) - before;
      if (gained < Math.round(15 * rate) || gained > Math.round(25 * rate)) S.problem(`A booster's message should earn ${Math.round(15 * rate)} to ${Math.round(25 * rate)} XP; it earned ${gained}.`);
      if (!S.members.get(IDS.MEMBER).roles.includes('100000000000108000')) S.problem('Reaching Level 5 did not give the Slate role.');
      // Level-up messages are off since v1.6.6: the name colour is given and nothing is posted or pinged.
      if (levelMessages().length !== 0) S.problem(`Level-up messages are off; ${levelMessages().length} were posted.`);
      const everywhere = [...S.messages.values()].flat().filter(m => m.author.id === BOT_ID && (m.embeds || []).some(e => e.footer && /^Groovix \| Levels \|/.test(e.footer.text)));
      if (everywhere.length) S.problem('A level-up message was posted in another channel.');
      return `${first} XP for a message, booster rate x${rate} (+${gained} XP), Slate given, no level-up message`;
    });
    await scenario('Opt-Out under the roadmap: no more XP, off the leaderboard and the exempt role; opting back in keeps what was earned', async (trail) => {
      const map = messagesIn('LEVELS_ROADMAP_CHANNEL_ID').find(m => m.author.id === BOT_ID);
      const exempt = [...S.roles.values()].find(r => r.name === 'XP & Level Exempt').id;
      const press = async () => { const it = send(3, IDS.MEMBER, map.channel_id, { custom_id: 'lv:opt', component_type: 2 }, map); await settle(it, 'Roadmap ➜ Opt-Out'); await idle(200); trail.push(`  press Opt-Out / Opt-In → ${describe(it)}`); return it; };
      const kept = Levels.profile(IDS.MEMBER).xp;
      const out = await press();
      if (!out.ephemeral) S.problem('The answer to Opt-Out should be private.');
      if (!S.members.get(IDS.MEMBER).roles.includes(exempt)) S.problem('Opting out did not give the XP & Level Exempt role.');
      Levels.clearCooldowns();
      S.userMessage(GENERAL, IDS.MEMBER, 'do I still earn XP?');
      await idle(200);
      if (Levels.profile(IDS.MEMBER).xp !== kept) S.problem('An opted-out member still earned XP.');
      if (Levels.board('xp').some(r => r.id === IDS.MEMBER)) S.problem('An opted-out member is still on the leaderboard.');
      await press();
      if (S.members.get(IDS.MEMBER).roles.includes(exempt)) S.problem('Opting back in did not remove the XP & Level Exempt role.');
      if (Levels.profile(IDS.MEMBER).xp !== kept) S.problem(`Opting out and in changed the XP from ${kept} to ${Levels.profile(IDS.MEMBER).xp}.`);
      if (!Levels.board('xp').some(r => r.id === IDS.MEMBER)) S.problem('After opting back in the member is not on the leaderboard.');
      const mine = send(3, IDS.MEMBER, map.channel_id, { custom_id: 'lv:rank', component_type: 2 }, map);
      await settle(mine, 'Roadmap ➜ My Level');
      if (!/\*\*Level 5\*\*/.test(JSON.stringify((mine.reply || {}).embeds || []))) S.problem('My Level does not show Level 5.');
      const board = messagesIn('LEVELS_LEADERBOARD_CHANNEL_ID').find(m => m.author.id === BOT_ID);
      const weekly = send(3, IDS.MEMBER, board.channel_id, { custom_id: 'lvp:board', component_type: 3, values: ['week'] }, board);
      await settle(weekly, 'Leaderboard ➜ Weekly XP');
      const answer = (weekly.followups || [])[0];
      if (!answer || !S.hidden.has(answer.id) || !/Weekly XP/.test(JSON.stringify(answer.embeds || [])) || !/closes by itself/.test(answer.content || '')) S.problem('Picking Weekly XP on the kept leaderboard should answer privately with the weekly board, and say it closes by itself.');
      if (weekly.kind !== 7 || !/Overall XP/.test(JSON.stringify(board.embeds))) S.problem('Picking a board should leave the kept leaderboard message on Overall XP and put its menu back.');
      return `XP kept through opt-out and opt-in: ${kept}`;
    });
    await scenario('/leveladmin import: levels come over from the level roles and the old Arcane messages, nobody is lowered or moved out of a role, and only admins may run it', async (trail) => {
      const ask = async (userId) => { const it = send(2, userId, GENERAL, { id: S.snow(), name: 'leveladmin', type: 1, options: [{ name: 'import', type: 1, options: [] }], resolved: {} }); await settle(it, '/leveladmin import'); return it; };
      const refused = await ask(IDS.MEMBER);
      if (clickables(refused.reply || {}).length || !/is for staff/.test((refused.reply || {}).content || '')) S.problem('A normal member was offered the import.');
      Levels.setLevel(IDS.MOD, 9); // already higher than Arcane's Level 4: must stay
      // reactions that were already on messages before Groovix counted them
      const old1 = S.userMessage(GENERAL, IDS.OWNER, 'an old announcement'); const old2 = S.userMessage(GENERAL, IDS.OWNER, 'another old message');
      await idle(100);
      for (const [m, who, emoji] of [[old1, IDS.HOSTER, '👍'], [old1, IDS.HOSTER, '🔥'], [old2, IDS.HOSTER, '👍'], [old1, IDS.TARGET, '👍'], [old2, BOT_ID, '✅']]) S.react(GENERAL, m.id, who, emoji, { quiet: true });
      const rolesBefore = [IDS.HOSTER, IDS.MEMBER, IDS.MOD].map(id => levelRolesOf(id).join()).join('|');
      const it = await ask(IDS.OWNER);
      const go = clickables(it.reply).find(c => c.data.custom_id === 'lv:imp:go');
      if (!go) { S.problem('/leveladmin import did not show an Import button.'); return ''; }
      const done = send(3, IDS.OWNER, GENERAL, go.data, it.reply);
      await settle(done, '/leveladmin import ➜ Import'); await idle(400);
      trail.push(`  press Import → ${describe(done)}`);
      const level = id => Levels.profile(id).level;
      if (level(IDS.HOSTER) !== 12) S.problem(`The hoster wears Ash (10) and Arcane said Level 12: expected 12, got ${level(IDS.HOSTER)}.`);
      if (level(IDS.MEMBER) !== 7) S.problem(`Arcane said Level 7 for the customer: expected 7, got ${level(IDS.MEMBER)}.`);
      if (level(IDS.MOD) !== 9) S.problem(`The moderator was on Level 9 and Arcane said 4: nobody may be lowered, got ${level(IDS.MOD)}.`);
      if (!/Import complete/.test((done.reply || {}).content || '') || !/Reactions counted/.test((done.reply || {}).content || '')) S.problem(`The import did not report back on levels and reactions: ${(done.reply || {}).content}`);
      if (levelMessages().length !== 0) S.problem('The import posted level-up messages; it should be silent.');
      if ([IDS.HOSTER, IDS.MEMBER, IDS.MOD].map(id => levelRolesOf(id).join()).join('|') !== rolesBefore) S.problem('The import changed who is in the level roles.');
      return `hoster ${level(IDS.HOSTER)}, customer ${level(IDS.MEMBER)}, moderator ${level(IDS.MOD)}; roles untouched`;
    });
    await scenario('Reactions: adding one counts, taking it back does not, bots are ignored, the import counts the reactions already on messages, and the kept leaderboard shows them', async (trail) => {
      const guild = S.client.guilds.cache.get(GUILD_ID);
      const reacts = id => Levels.profile(id).reacts;
      if (reacts(IDS.HOSTER) !== 3) S.problem(`The import should have found the hoster's 3 reactions on old messages; it counted ${reacts(IDS.HOSTER)}.`);
      if (reacts(IDS.TARGET) !== 1) S.problem(`The import should have found 1 old reaction for the other member; it counted ${reacts(IDS.TARGET)}.`);
      const again = await Levels.importReactions(guild);
      if (again.raised !== 0 || reacts(IDS.HOSTER) !== 3) S.problem(`Counting the history a second time changed the totals (${again.raised} raised, hoster ${reacts(IDS.HOSTER)}).`);
      const post = S.userMessage(GENERAL, IDS.OWNER, 'react to this one');
      await idle(100);
      const before = reacts(IDS.MOD);
      S.react(GENERAL, post.id, IDS.MOD, '🔥'); S.react(GENERAL, post.id, IDS.MOD, '👍');
      await until(() => reacts(IDS.MOD) === before + 2);
      if (reacts(IDS.MOD) !== before + 2) S.problem(`Two reactions should add 2; the count went from ${before} to ${reacts(IDS.MOD)}.`);
      S.react(GENERAL, post.id, IDS.MOD, '👍', { remove: true });
      await until(() => reacts(IDS.MOD) === before + 1);
      if (reacts(IDS.MOD) !== before + 1) S.problem(`Taking a reaction back should take 1 off; the count is ${reacts(IDS.MOD)}.`);
      // the message everybody sees must catch up by itself, without an admin command
      await require(path.join(ROOT, 'events/LevelTimers.js')).redraw(S.client); await idle(200);
      const live = messagesIn('LEVELS_LEADERBOARD_CHANNEL_ID').find(m => m.author.id === BOT_ID).embeds[1].description;
      if (!new RegExp(`<@${IDS.MOD}> • \\*\\*${before + 1}\\*\\* reactions`).test(live)) S.problem(`After a member reacted, the kept leaderboard should show their reactions on the next redraw; it shows: ${live.slice(0, 200)}`);
      trail.push(`  kept leaderboard after a reaction → ${live.split('\n').length - 1} member(s) listed under Reactions`);
      S.react(GENERAL, post.id, BOT_ID, '✅');
      await idle(150);
      if (Levels.profile(BOT_ID).reacts) S.problem('A bot\'s reaction was counted.');
      const set = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'leveladmin', type: 1, options: [{ name: 'reactions', type: 1, options: [{ name: 'user', type: 6, value: IDS.MEMBER }, { name: 'count', type: 4, value: 250 }] }], resolved: { users: { [IDS.MEMBER]: S.users.get(IDS.MEMBER) } } });
      await settle(set, '/leveladmin reactions'); await idle(300);
      trail.push(`  /leveladmin reactions → ${describe(set)}`);
      if (reacts(IDS.MEMBER) !== 250) S.problem(`/leveladmin reactions should set the total to 250; it is ${reacts(IDS.MEMBER)}.`);
      const board = messagesIn('LEVELS_LEADERBOARD_CHANNEL_ID').find(m => m.author.id === BOT_ID);
      const shown = board.embeds[1].description;
      if (!shown.startsWith(`-# Reactions\n🥇 **#1** • <@${IDS.MEMBER}> • **250** reactions`)) S.problem(`The kept leaderboard should list the reactions, most first; it shows: ${shown.slice(0, 120)}`);
      const pick = send(3, IDS.MEMBER, board.channel_id, { custom_id: 'lvp:board', component_type: 3, values: ['reacts'] }, board);
      await settle(pick, 'Leaderboard ➜ Reactions');
      const priv = (pick.followups || [])[0];
      if (!priv || !S.hidden.has(priv.id) || !/-# Reactions/.test(JSON.stringify(priv.embeds || []))) S.problem('Picking Reactions on the kept leaderboard should answer privately with the reactions board.');
      process.env.LEVELS_PRIVATE_CLOSE_SECONDS = '1';
      const more = send(3, IDS.MEMBER, board.channel_id, { custom_id: 'lvp:board', component_type: 3, values: ['msgs'] }, board);
      await settle(more, 'Leaderboard ➜ Messages');
      const short = (more.followups || [])[0];
      await until(() => short && short.deleted, 4000);
      delete process.env.LEVELS_PRIVATE_CLOSE_SECONDS;
      if (!short || !short.deleted) S.problem('A private leaderboard should close by itself.');
      if (messagesIn('LEVELS_LEADERBOARD_CHANNEL_ID').filter(m => m.author.id === BOT_ID).length !== 1) S.problem('Using the menu left extra messages in the leaderboard channel.');
      trail.push('  private board → closed by itself, leaderboard channel still has one message');
      Levels.setReactions(IDS.MEMBER, 0); Levels.flush();
      return `hoster ${reacts(IDS.HOSTER)} from history, moderator ${reacts(IDS.MOD)} live, bots ignored`;
    });
    await scenario('Notices: the Xbox Enforcement Notice is in its thread and the vouch reminder in the updates channel, each posted once without a ping, and /notice refresh edits without pinging', async (trail) => {
      const mine = key => messagesIn(key).filter(m => m.author.id === BOT_ID);
      const xbox = mine('XBOX_NOTICE_THREAD_ID'); const vouch = mine('SERVER_UPDATES_CHANNEL_ID');
      if (xbox.length !== 1 || vouch.length !== 1) { S.problem(`There should be one Xbox notice and one vouch reminder; found ${xbox.length} and ${vouch.length}.`); return ''; }
      const role = process.env.NOTICE_PING_ROLE_ID;
      const text = JSON.stringify(xbox[0].embeds);
      if (xbox[0].embeds.length !== 3 || xbox[0].embeds[0].title !== 'Read Before Using Our Services') S.problem(`The Xbox notice should be three embeds titled "Read Before Using Our Services"; it has ${xbox[0].embeds.length}.`);
      if (!/^Groovix \| Notice \| \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(xbox[0].embeds.at(-1).footer.text) || !xbox[0].embeds.at(-1).footer.icon_url) S.problem(`The Xbox notice footer is "${xbox[0].embeds.at(-1).footer.text}".`);
      for (const required of ['[Xbox Enforcement History](https://enforcement.xbox.com/)', '[Xbox Case Review / Appeals](https://support.xbox.com/en-GB/help/family-online-safety/enforcement/how-to-submit-a-case-review)', '[Xbox Support](https://support.xbox.com/contact-us)',
        'Direct Enforcement Portal:** https://enforcement.xbox.com/', `[Available Services](https://discord.com/channels/${GUILD_ID}/${process.env.XBOX_NOTICE_CHANNEL_ID})`, `[Open a Support Ticket](https://discord.com/channels/${GUILD_ID}/${process.env.TICKET_PANEL_CHANNEL_ID})`,
        'where permitted by Xbox’s enforcement rules', 'Our staff cannot remove, reverse or appeal enforcement actions on your behalf.']) if (!text.includes(required)) S.problem(`The Xbox notice is missing: ${required}`);
      if (/\{\w+\}/.test(text)) S.problem('The Xbox notice still has an unfilled {placeholder}.');
      if (!text.includes('### __Account Suspensions & Bans__ <a:exclamation:100000000000127000>.\\n') || text.includes('Bans__ ⚠️')) S.problem('The Xbox notice headline should have one warning sign, in front.');
      if (xbox[0].content !== '' || vouch[0].content !== '' || JSON.stringify([xbox[0].mentions, xbox[0].mention_roles, vouch[0].mention_roles]).includes(role)) S.problem(`A notice should be posted without a ping; the contents are "${xbox[0].content}" and "${vouch[0].content}".`);
      const v = vouch[0].embeds[0];
      if (vouch[0].embeds.length !== 1 || !/^Groovix \| Updates \| /.test(v.footer.text)) S.problem(`The vouch reminder footer is "${v.footer.text}".`);
      for (const required of ['<a:OGServices_Logo:100000000000075000>__**Update!**__ <a:OGServices_Logo:100000000000075000>', `<@&${process.env.OLD_GEN_HOSTER_ROLE_ID}>`, `https://discord.com/channels/${GUILD_ID}/${process.env.VOUCH_CHANNEL_ID}`, 'Your vouches help build trust and support in the community.']) if (!v.description.includes(required)) S.problem(`The vouch reminder is missing: ${required}`);
      const footerBefore = v.footer.text;
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'notice', type: 1, options: [{ name: 'refresh', type: 1, options: [] }], resolved: {} });
      await settle(it, '/notice refresh'); await idle(300);
      trail.push(`  /notice refresh → ${describe(it)}`);
      if (mine('XBOX_NOTICE_THREAD_ID').length !== 1 || mine('SERVER_UPDATES_CHANNEL_ID').length !== 1) S.problem('/notice refresh posted a second copy of a notice.');
      if (mine('SERVER_UPDATES_CHANNEL_ID')[0].id !== vouch[0].id || mine('SERVER_UPDATES_CHANNEL_ID')[0].embeds[0].footer.text !== footerBefore) S.problem('/notice refresh should edit the same message and keep its date.');
      const refused = send(2, IDS.MEMBER, GENERAL, { id: S.snow(), name: 'notice', type: 1, options: [{ name: 'post', type: 1, options: [{ name: 'notice', type: 3, value: 'vouch' }] }], resolved: {} });
      await settle(refused, '/notice post as a member'); await idle(200);
      if (!/is for staff/.test((refused.reply || {}).content || '') || mine('SERVER_UPDATES_CHANNEL_ID')[0].id !== vouch[0].id) S.problem('A normal member could post a notice.');
      return `Xbox notice: ${xbox[0].embeds.length} embeds in the thread; vouch reminder: "${v.footer.text}"`;
    });
    await scenario('Member commands: a member may use /vouchlb, /levelslb, /commands and /levels opt in and out, and is refused /ping, /banner, /info, /rank and every staff command', async (trail) => {
      const run = async (userId, name, options = []) => { const it = send(2, userId, GENERAL, { id: S.snow(), name, type: 1, options, resolved: {} }); await settle(it, `/${name} as ${S.users.get(userId).username}`); await idle(150); return it; };
      const said = it => { const m = it.reply || {}; return `${m.content || ''} ${JSON.stringify(m.embeds || [])}`; };
      for (const name of ['ping', 'banner', 'info', 'rank', 'serverinfo', 'userinfo', 'say', 'poll', 'giveaway', 'ticket', 'notice', 'selfroles', 'healthcheck', 'antinuke', 'antiraid', 'ban', 'kick', 'timeout', 'embedcreator', 'webhook', 'rules', 'counts', 'incidents']) {
        const it = await run(IDS.TARGET, name);
        if (!it.ephemeral || !new RegExp(`\`/${name}\` is for staff`).test(said(it))) S.problem(`A member running /${name} should be told privately it is for staff; got: ${said(it).slice(0, 120)}`);
      }
      for (const name of ['vouchlb', 'levelslb', 'commands']) {
        const it = await run(IDS.TARGET, name);
        if (/is for staff/.test(said(it)) || !(it.reply && (it.reply.embeds.length || it.reply.content))) S.problem(`A member should be able to use /${name}; got: ${said(it).slice(0, 120)}`);
        trail.push(`  member /${name} → ${describe(it)}`);
      }
      const list = await run(IDS.TARGET, 'commands');
      const shown = (list.reply || { embeds: [] }).embeds;
      if (shown.length !== 2 || !/^Groovix \| Commands \| \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test((shown.at(-1).footer || {}).text || '')) S.problem(`A member's /commands should be two embeds ending "Groovix | Commands | date time"; footer: "${((shown.at(-1) || {}).footer || {}).text}".`);
      if (/Banner|__\*\*Info|__\*\*Ping/.test(JSON.stringify(shown))) S.problem('A member\'s /commands still lists Banner, Info or Ping.');
      const out = await run(IDS.TARGET, 'levels', [{ name: 'opt', type: 2, options: [{ name: 'out', type: 1, options: [] }] }]);
      if (!/You opted out/.test(said(out)) || !Levels.isOut(S.client.guilds.cache.get(GUILD_ID).members.cache.get(IDS.TARGET))) S.problem(`/levels opt out did not switch a member's XP off: ${said(out).slice(0, 120)}`);
      const back = await run(IDS.TARGET, 'levels', [{ name: 'opt', type: 2, options: [{ name: 'in', type: 1, options: [] }] }]);
      if (!/You opted back in/.test(said(back)) || Levels.isOut(S.client.guilds.cache.get(GUILD_ID).members.cache.get(IDS.TARGET))) S.problem(`/levels opt in did not switch a member's XP back on: ${said(back).slice(0, 120)}`);
      const admin = await run(IDS.TARGET, 'leveladmin', [{ name: 'status', type: 1, options: [] }]);
      if (!/is for staff/.test(said(admin))) S.problem('A member could open /leveladmin.');
      const hoster = await run(IDS.HOSTER, 'ping');
      if (/is for staff/.test(said(hoster))) S.problem('A hoster was refused /ping; only plain members are limited.');
      const registered = S.registered || [];
      return `23 staff commands refused, 3 member commands and /levels opt in and out work${registered.length ? '' : ''}`;
    });
    await scenario('/security status: anti-raid, anti-spam, anti-nuke, log channels and staff permissions in one private answer, for Administrators only', async (trail) => {
      const run = async (userId, options = []) => { const it = send(2, userId, GENERAL, { id: S.snow(), name: 'security', type: 1, options: [{ name: 'status', type: 1, options }], resolved: {} }); await settle(it, `/security status as ${S.users.get(userId).username}`); await idle(200); return it; };
      const it = await run(IDS.OWNER);
      const shown = (it.reply || { embeds: [] }).embeds;
      const titles = shown.map(e => e.title);
      for (const want of ['Security status', 'Anti-raid', 'Anti-spam, links and spam trap', 'Anti-nuke', 'Log channels', 'Staff permissions']) if (!titles.includes(want)) S.problem(`/security status has no "${want}" section; it shows: ${titles.join(', ')}`);
      if (!it.ephemeral) S.problem('/security status must be private to the person who ran it.');
      const foot = (shown.at(-1) || {}).footer;
      if (!foot || label(foot) !== 'Groovix | Security' || !stamped(shown.at(-1)) || !foot.icon_url) S.problem(`The /security status footer should read "Groovix | Security | date time" with the bot avatar; it says "${(foot || {}).text}".`);
      const all = JSON.stringify(shown);
      if (!/joins in \d+ seconds/.test(all)) S.problem('/security status does not show the anti-raid join limit.');
      if (!/destructive actions in \d+ seconds/.test(all)) S.problem('/security status does not show the anti-nuke action limit.');
      if (!/security-log|Protection alerts/.test(all)) S.problem('/security status does not say where protection alerts go.');
      if (!/No other bot holds Administrator|other bots? hold/.test(all)) S.problem('/security status does not check other bots.');
      for (const e of shown.slice(1)) for (const line of e.description.split('\n').filter(l => !l.startsWith('✅'))) trail.push(`  ${e.title}: ${line.slice(0, 230)}`);
      const short = await run(IDS.OWNER, [{ name: 'problems_only', type: 5, value: true }]);
      if (JSON.stringify((short.reply || {}).embeds || []).includes('✅ Raid mode is off')) S.problem('problems_only still lists what is fine.');
      const mod = await run(IDS.MOD);
      if (!/is for Administrators/.test((mod.reply || {}).content || '')) S.problem('A moderator without Administrator could read /security status.');
      const member = await run(IDS.TARGET);
      if (!/is for staff/.test((member.reply || {}).content || '')) S.problem('A member could read /security status.');
      return `${shown.length} embeds: ${titles.slice(1).join(', ')}; "${shown[0].description.split('\n')[0]}"`;
    });
    await scenario('Perk roles: Pic Perms got Embed Links and /cmd got Use Application Commands on start, a GIF from the picker stays, and a /cmd holder uses the member commands', async () => {
      const pic = S.roles.get(process.env.PIC_PERMS_ROLE_ID || '100000000000077000'); const cmd = S.roles.get(process.env.CMD_ROLE_ID || '100000000000078000');
      if (!pic || !(BigInt(pic.permissions) & (1n << 14n))) S.problem('The Pic Perms role was not given Embed Links, so GIFs from the picker would show as a plain link.');
      if (pic && !(BigInt(pic.permissions) & (1n << 15n))) S.problem('The Pic Perms role lost a permission it already had.');
      if (!cmd || !(BigInt(cmd.permissions) & (1n << 31n))) S.problem('The /cmd role was not given Use Application Commands.');
      const before = [...S.members.get(IDS.MEMBER).roles];
      S.restore(IDS.MEMBER, [...new Set([...before, pic.id, cmd.id])]);
      await idle(300);
      const gif = S.userMessage(GENERAL, IDS.MEMBER, 'https://klipy.com/gifs/happy-dance-123');
      const tenor = S.userMessage(GENERAL, IDS.MEMBER, 'https://tenor.com/view/dance-gif-456');
      await sleep(500); await idle(300);
      for (const m of [gif, tenor]) if (!(S.messages.get(GENERAL) || []).some(x => x.id === m.id)) S.problem(`A GIF from the picker (${m.content}) was removed as a link.`);
      const it = send(2, IDS.MEMBER, GENERAL, { id: S.snow(), name: 'vouchlb', type: 1, options: [], resolved: {} }); await settle(it, '/vouchlb as a /cmd holder'); await idle(200);
      if (/is for staff|need the/.test(`${(it.reply || {}).content || ''}`) || !(it.reply && (it.reply.embeds.length || it.reply.content))) S.problem('A member holding the /cmd role could not use /vouchlb.');
      const staffOnly = send(2, IDS.MEMBER, GENERAL, { id: S.snow(), name: 'ping', type: 1, options: [], resolved: {} }); await settle(staffOnly, '/ping as a /cmd holder'); await idle(200);
      if (!/is for staff/.test((staffOnly.reply || {}).content || '')) S.problem('The /cmd role opened a staff command: it is for the All Users commands only.');
      const lines = require('../../utils/perks').health(S.client.guilds.cache.get(GUILD_ID));
      if (lines.some(i => i.level === 'fail')) S.problem(`/healthcheck reports a perk role problem: ${lines.filter(i => i.level === 'fail').map(i => i.text).join(' | ')}`);
      S.restore(IDS.MEMBER, before); await idle(200);
      return lines.map(i => i.text.replace(/\*\*/g, '')).join(' / ').slice(0, 160);
    });
    await scenario('/autorole: a temp role ends on time, revoke ends one early, bulk add and remove ask first, staff roles are refused and only Owner, Co-Owner, Admin and Moderator may use it', async (trail) => {
      const A = require('../../utils/autorole');
      const ROLE = '100000000000038000';
      const has = id => S.members.get(id).roles.includes(ROLE);
      const said = it => { const m = it.reply || {}; return `${m.content || ''} ${JSON.stringify(m.embeds || [])}`; };
      const run = async (userId, options) => {
        const resolved = {};
        (function walk(list) { for (const o of list) { if (o.options) walk(o.options); else if ([6, 8].includes(o.type)) resolveInto(resolved, o, o.value); } }(options));
        const it = send(2, userId, GENERAL, { id: S.snow(), name: 'autorole', type: 1, options, resolved });
        await settle(it, `/autorole as ${S.users.get(userId).username}`); await idle(250); return it;
      };
      const temp = (mode, userId, role, duration) => [{ name: 'temp', type: 2, options: [{ name: mode, type: 1, options: [{ name: 'user', type: 6, value: userId }, { name: 'role', type: 8, value: role }, { name: 'duration', type: 3, value: duration }, { name: 'reason', type: 3, value: 'Event prize' }] }] }];
      const bulk = (mode, target, role) => [{ name: 'bulk', type: 2, options: [{ name: mode, type: 1, options: [{ name: 'target', type: 3, value: target }, { name: 'role', type: 8, value: role }, { name: 'reason', type: 3, value: 'Event' }] }] }];
      const press = async (it, name) => { const b = clickables(it.reply).find(c => c.label === name); if (!b) { S.problem(`The bulk preview has no ${name} button.`); return null; } const click = send(3, IDS.MOD, GENERAL, b.data, it.reply); await settle(click, `${name} under /autorole bulk`); return click; };
      const logged = text => [...S.messages.values()].flat().some(m => m.author.id === BOT_ID && JSON.stringify(m.embeds || []).includes(text));

      const member = await run(IDS.TARGET, [{ name: 'list', type: 1, options: [] }]);
      if (!/is for staff/.test(said(member))) S.problem('A member could use /autorole.');
      const hoster = await run(IDS.HOSTER, [{ name: 'list', type: 1, options: [] }]);
      if (!/Owner\*\*, \*\*Co-Owner\*\*, \*\*Admin\*\* and \*\*Moderator/.test(said(hoster))) S.problem(`A hoster should be told /autorole is for Owner, Co-Owner, Admin and Moderator; got: ${said(hoster).slice(0, 120)}`);

      // temp add: given now, taken away when the time is up
      const given = await run(IDS.MOD, temp('add', IDS.MEMBER, ROLE, '1h'));
      if (!has(IDS.MEMBER) || A.temps(GUILD_ID).length !== 1 || !/Temp Role Add/.test(said(given)) || !given.ephemeral) S.problem(`/autorole temp add did not give the role and save its end time: ${said(given).slice(0, 140)}`);
      if (!logged('Temp Role Add')) S.problem('The temp role was not posted in the security log.');
      A.load().temps[0].endsAt = Date.now() - 1000;
      await A.sweep(S.client); await idle(300);
      if (has(IDS.MEMBER) || A.temps(GUILD_ID).length) S.problem('The temp role was not taken away when its time ran out.');
      if (!logged('Temp role ended')) S.problem('The end of the temp role was not posted in the security log.');
      trail.push(`  temp add 1h → ${describe(given)}; ended on time`);

      // revoke ends one early
      await run(IDS.MOD, temp('add', IDS.MEMBER, ROLE, '2d'));
      const revoked = await run(IDS.MOD, [{ name: 'revoke', type: 1, options: [{ name: 'user', type: 6, value: IDS.MEMBER }] }]);
      if (has(IDS.MEMBER) || A.temps(GUILD_ID).length || !/taken away now/.test(said(revoked))) S.problem(`/autorole revoke did not end the temp role: ${said(revoked).slice(0, 140)}`);
      const nothing = await run(IDS.MOD, [{ name: 'revoke', type: 1, options: [{ name: 'user', type: 6, value: IDS.MEMBER }] }]);
      if (!/no temp role/.test(said(nothing))) S.problem('Revoking with nothing running should say so.');
      const bad = await run(IDS.MOD, temp('add', IDS.MEMBER, ROLE, 'soon'));
      if (!/could not read that duration/.test(said(bad)) || has(IDS.MEMBER)) S.problem('A duration that can\'t be read must be refused.');

      // bulk add: asks first, then everyone who is not a bot gets it
      const humans = () => [...S.members.values()].filter(m => !m.user.bot);
      const preview = await run(IDS.MOD, bulk('add', 'humans', ROLE));
      if (humans().some(m => m.roles.includes(ROLE))) S.problem('Bulk add changed roles before Confirm was pressed.');
      if (!/Will get it/.test(said(preview)) || !preview.ephemeral) S.problem(`Bulk add should show a private preview first: ${said(preview).slice(0, 140)}`);
      await press(preview, 'Confirm');
      await until(() => !A.running(GUILD_ID) && humans().every(m => m.roles.includes(ROLE)), 15000); await idle(400);
      if (!humans().every(m => m.roles.includes(ROLE))) S.problem(`Bulk add did not reach everyone: ${humans().filter(m => !m.roles.includes(ROLE)).length} members are without the role.`);
      if ([...S.members.values()].some(m => m.user.bot && m.roles.includes(ROLE))) S.problem('Bulk add for members also gave the role to a bot.');
      if (!logged('Bulk Role Add')) S.problem('The bulk add was not posted in the security log.');
      const count = humans().length;

      // temp remove: taken now, given back when the time is up
      const taken = await run(IDS.MOD, temp('remove', IDS.MEMBER, ROLE, '30m'));
      if (has(IDS.MEMBER) || !/Given back/.test(said(taken))) S.problem(`/autorole temp remove did not take the role: ${said(taken).slice(0, 140)}`);
      A.load().temps[0].endsAt = Date.now() - 1000;
      await A.sweep(S.client); await idle(300);
      if (!has(IDS.MEMBER)) S.problem('The role taken for a set time was not given back.');

      // bulk remove, cancelled then confirmed
      const cancel = await run(IDS.MOD, bulk('remove', 'everyone', ROLE));
      const no = await press(cancel, 'Cancel');
      if (!humans().every(m => m.roles.includes(ROLE)) || !/Cancelled/.test(said(no || {}))) S.problem('Cancel under a bulk remove still changed roles.');
      const removal = await run(IDS.MOD, bulk('remove', 'everyone', ROLE));
      await press(removal, 'Confirm');
      await until(() => !A.running(GUILD_ID) && ![...S.members.values()].some(m => m.roles.includes(ROLE)), 15000); await idle(400);
      if ([...S.members.values()].some(m => m.roles.includes(ROLE))) S.problem('Bulk remove left the role on somebody.');

      // roles that must never be handed out or changed in bulk
      const staffRole = (process.env.MOD_ROLE_IDS || '').split(',')[3] || (process.env.STAFF_ROLE_IDS || '').split(',')[0];
      const power = await run(IDS.OWNER, temp('add', IDS.MEMBER, staffRole.trim(), '1h'));
      if (!/staff permissions/.test(said(power)) || S.members.get(IDS.MEMBER).roles.includes(staffRole.trim())) S.problem(`/autorole handed out a staff role: ${said(power).slice(0, 140)}`);
      const verify = await run(IDS.OWNER, bulk('remove', 'everyone', process.env.MEMBER_ROLE_ID));
      if (!/handled by verification/.test(said(verify)) || (verify.reply.components || []).length) S.problem('Bulk remove offered to take the Member role from everyone.');
      const level = await run(IDS.OWNER, bulk('add', 'everyone', require('../../data/level-tiers.json').tiers[0].roleId));
      if (!/level role/.test(said(level))) S.problem('Bulk add offered to hand a level role to everyone.');
      return `temp add, temp remove and revoke work; bulk add reached ${count} members and bulk remove cleared them; staff, Member and level roles refused`;
    });
    await scenario('Self roles: four separate messages, a button gives the role and takes it back, and a role with staff permissions is refused', async (trail) => {
      const SelfRoles = require(path.join(ROOT, 'utils/selfroles.js'));
      const posts = messagesIn('SELF_ROLES_CHANNEL_ID').filter(m => m.author.id === BOT_ID);
      if (posts.length !== 4) { S.problem(`There should be four self role messages, found ${posts.length}.`); return ''; }
      for (const m of posts) if (m.embeds[0].title !== 'Old Gen Services - Self Roles' || m.embeds[0].footer.text !== 'Groovix | Self Roles') S.problem(`A self role message has the title "${m.embeds[0].title}" and footer "${m.embeds[0].footer.text}".`);
      const buttons = posts.map(m => m.components[0].components.length);
      if (buttons.join(',') !== '4,3,2,1') S.problem(`The four messages should have 4, 3, 2 and 1 buttons; they have ${buttons.join(', ')}.`);
      const uk = [...S.roles.values()].find(r => r.name === 'UK').id;
      const press = async (m, id) => { const it = send(3, IDS.TARGET, m.channel_id, { custom_id: id, component_type: 2 }, m); await settle(it, `Self roles ➜ ${id}`); await idle(200); trail.push(`  press ${id} → ${describe(it)}`); return it; };
      const add = await press(posts[0], 'sr:region:uk');
      if (!add.ephemeral) S.problem('The answer to a self role button should be private.');
      if (!S.members.get(IDS.TARGET).roles.includes(uk)) S.problem('Pressing UK did not give the UK role.');
      await press(posts[0], 'sr:region:uk');
      if (S.members.get(IDS.TARGET).roles.includes(uk)) S.problem('Pressing UK again did not take the role back.');
      const exempt = [...S.roles.values()].find(r => r.name === 'XP & Level Exempt').id;
      await press(posts[3], 'sr:levels:exempt');
      if (!S.members.get(IDS.TARGET).roles.includes(exempt) || !Levels.isOut(S.client.guilds.cache.get(GUILD_ID).members.cache.get(IDS.TARGET))) S.problem('The XP & Level Exempt button did not switch XP off.');
      await press(posts[3], 'sr:levels:exempt');
      if (S.members.get(IDS.TARGET).roles.includes(exempt)) S.problem('Pressing XP & Level Exempt again did not switch XP back on.');
      const staff = process.env.STAFF_ROLE_IDS.split(',')[3];
      const bad = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'selfroles', type: 1, options: [{ name: 'set', type: 1, options: [{ name: 'option', type: 3, value: 'uk' }, { name: 'role', type: 8, value: staff }] }], resolved: { roles: { [staff]: S.roles.get(staff) } } });
      await settle(bad, '/selfroles set with a staff role'); await idle(200);
      if (!/staff permissions/.test((bad.reply || {}).content || '')) S.problem(`A role with staff permissions was accepted as a self role: ${(bad.reply || {}).content}`);
      if (SelfRoles.roleOf(SelfRoles.option('uk'), S.client.guilds.cache.get(GUILD_ID)).id !== uk) S.problem('The UK button no longer points at the UK role.');
      return `messages: ${posts.length}, buttons: ${buttons.join('/')}, staff role refused`;
    });
    await scenario('A deleted "pinned a message" notice is logged as what it was', async () => {
      const original = S.userMessage(GENERAL, IDS.OWNER, 'please read the rules');
      const notice = S.systemMessage(GENERAL, IDS.OWNER, 6, original.id);
      await idle(150);
      S.messages.get(GENERAL).splice(S.messages.get(GENERAL).indexOf(notice), 1);
      S.act('MessageDelete', { id: notice.id, channel_id: GENERAL, guild_id: GUILD_ID });
      await sleep(900); await idle(300);
      const logs = [...S.channels.values()].find(c => c.name === 'message-logs' && c.parent_id === process.env.SERVER_LOGS_CATEGORY_ID);
      const entry = logs && [...S.messages.get(logs.id)].reverse().map(m => (m.embeds || [])[0]).find(e => e && e.title === 'Message deleted');
      if (!entry || !/pinned a message to this channel/.test(entry.description || '')) S.problem(`The log does not say a pin notice was deleted: ${entry ? entry.description : 'no entry'}`);
      else if (/No text \(picture/.test(entry.description)) S.problem('The pin notice is still logged as "No text (picture, file…)".');
      if (entry && !JSON.stringify(entry.fields).includes(original.id)) S.problem('The entry does not link the message that was pinned.');
      return entry ? `"${entry.description.split('\n')[0]}"` : '';
    });

    await scenario('Server rules: one clean branded message with every rule', async () => {
      const panels = messagesIn('RULES_CHANNEL_ID').filter(m => m.author.id === BOT_ID && m.embeds.some(e => e.footer?.text === 'Groovix | Rules'));
      if (panels.length !== 1) { S.problem(`There should be exactly one rules message, found ${panels.length}.`); return ''; }
      const embeds = panels[0].embeds;
      if (embeds.length !== 2) S.problem(`The rules message should have two embeds, found ${embeds.length}.`);
      const text = JSON.stringify(embeds);
      for (const required of ['1. Services With Old Gen', '10. Report Rule-Breakers', '12. Follow Discord', '🧠 Reminder', '<#100000000000048000>', '<#100000000000049000>']) {
        if (!text.includes(required)) S.problem(`The rules message is missing: ${required}`);
      }
      const footer = embeds.at(-1)?.footer;
      if (!footer || footer.text !== 'Groovix | Rules' || !footer.icon_url) S.problem('The rules message does not have the bot avatar and Groovix | Rules footer.');
      const fields = embeds.flatMap(e => e.fields || []);
      if (fields.length !== 13) S.problem(`Expected twelve rules plus the reminder, found ${fields.length} fields.`);
      return `${fields.length - 1} rules in ${embeds.length} embeds, footer: ${footer ? footer.text : 'missing'}`;
    });

    // --- tickets: a customer opens one from the panel, staff use every /ticket command in it ---
    let ticketChannel = null;
    await scenario('A customer opens a ticket from the support panel', async (trail) => {
      tidy();
      if (!panelIn('TICKET_PANEL_CHANNEL_ID')) { // the panel is posted once with /ticket panel, in the support channel
        const it = send(2, IDS.OWNER, process.env.TICKET_PANEL_CHANNEL_ID, { id: S.snow(), name: 'ticket', type: 1, options: [{ name: 'panel', type: 1, options: [] }], resolved: {} });
        await settle(it, '/ticket panel');
        trail.push(`  /ticket panel → ${describe(it)}`);
        await idle(200);
      }
      const panel = panelIn('TICKET_PANEL_CHANNEL_ID');
      if (!panel) { S.problem('There is no ticket panel in the support channel.'); return ''; }
      S.created = [];
      const state = { done: new Set(), clicks: 0, limit: 6, depth: 3, trail };
      await explore({ touchedMessages: [panel] }, IDS.MEMBER, 'Ticket panel', state);
      await idle(300);
      ticketChannel = (S.created || []).find(id => S.channels.get(id) && S.channels.get(id).parent_id === process.env.TICKET_CATEGORY_ID) || null;
      if (!ticketChannel) S.problem('Pressing the ticket panel did not create a ticket channel.');
      if (ticketChannel && !/^(oldgen|nextgen|support)-customer-[1-9]\d*$/.test(S.channels.get(ticketChannel).name)) S.problem(`The ticket channel is named #${S.channels.get(ticketChannel).name}, not oldgen-user-count, nextgen-user-count or support-user-count.`);
      return ticketChannel ? `ticket channel #${S.channels.get(ticketChannel).name} created` : '';
    });
    const ticket = commands.find(c => c.name === 'ticket');
    if (ticketChannel && ticket) {
      await scenario('Ticket service separation: repair existing access and refuse a wrong-service hoster', async (trail) => {
        const T = require(path.join(ROOT, 'utils/tickets.js'));
        const ch = guild.channels.cache.get(ticketChannel);
        const type = T.getTicket(ticketChannel).type;
        const wrongRole = type === 'nextgen' ? process.env.OLD_GEN_HOSTER_ROLE_ID : process.env.NEXT_GEN_HOSTER_ROLE_ID;
        const outsider = '999999999999999999';
        S.user(outsider, 'wrong.service'); S.restore(outsider, [wrongRole, process.env.MEMBER_ROLE_ID]);
        await ch.permissionOverwrites.edit(wrongRole, { ViewChannel: true, SendMessages: true });
        await ch.permissionOverwrites.edit(IDS.TARGET, { ViewChannel: true, SendMessages: true });
        await ch.fetch();
        await T.repairTicketAccess(guild);
        await ch.fetch();
        const wrong = ch.permissionOverwrites.cache.get(wrongRole);
        if (!wrong || !wrong.deny.has(T.P.ViewChannel) || wrong.allow.has(T.P.ViewChannel)) S.problem('Repair left the wrong-service hoster able to view the ticket.');
        const guest = ch.permissionOverwrites.cache.get(IDS.TARGET);
        if (!guest || !guest.allow.has(T.P.ViewChannel) || !guest.allow.has(T.P.SendMessages)) S.problem('Repair removed an individually added member.');
        const card = [...S.messages.get(ticketChannel)].reverse().find(m => (m.components || []).some(r => r.components.some(c => c.custom_id === 'tk:claim')));
        const it = send(3, outsider, ticketChannel, { custom_id: 'tk:close', component_type: 2 }, card);
        await settle(it, 'Wrong-service hoster presses Close');
        if (!/Only staff/.test(String(it.reply?.content || '')) || T.getTicket(ticketChannel).closed) S.problem('Wrong-service hoster was not refused Close.');
        const Stats = require(path.join(ROOT, 'utils/ticketStats.js'));
        const hit = Stats.recent('blocked')[0];
        if (!hit || hit.by !== outsider || hit.action !== 'Close' || hit.type !== type) S.problem('The blocked cross-service Close was not recorded in the ticket analytics.');
        if (Stats.summary().opened < 1) S.problem('The opened ticket is missing from the ticket analytics.');
        trail.push('  wrong-service hoster denied and counted; individually added member kept');
        return 'Existing ticket role access repaired; cross-service Close refused';
      });
      await scenario('Staff press the buttons inside the ticket (claim and the rest, not close)', async (trail) => {
        const state = { done: new Set(), clicks: 0, limit: 8, depth: 2, trail, skip: /close|delete/i };
        for (const m of [...S.messages.get(ticketChannel)]) if (m.author.id === BOT_ID) await explore({ touchedMessages: [m] }, IDS.MOD, 'Ticket buttons', state);
        return `${state.clicks} step(s)`;
      });
      await scenario('Claims: a hoster unclaims their own ticket, another hoster can\'t, a moderator can, and /ticket transfer hands it over', async (trail) => {
        const memberRole = process.env.MEMBER_ROLE_ID;
        S.user(HOSTER_TWO, 'hoster.two'); S.restore(HOSTER_TWO, [process.env.OLD_GEN_HOSTER_ROLE_ID, memberRole]);
        const saved = () => require(path.join(ROOT, 'utils/store.js')).read('tickets').tickets[ticketChannel];
        const card = () => [...S.messages.get(ticketChannel)].reverse().find(m => (m.components || []).some(r => r.components.some(c => c.custom_id === 'tk:claim')));
        const press = async (userId, id, what) => {
          const it = send(3, userId, ticketChannel, { custom_id: id, component_type: 2 }, card());
          await settle(it, `Ticket ➜ ${what}`); await idle(150);
          const said = String((it.reply && it.reply.content) || '');
          trail.push(`  ${what} → "${said.slice(0, 90)}"`);
          return said;
        };
        const slash = async (userId, toId, what) => {
          const resolved = { users: { [toId]: S.users.get(toId) }, members: { [toId]: { ...noUser(S.members.get(toId)), permissions: permsOf(toId) } } };
          const it = send(2, userId, ticketChannel, { id: S.snow(), name: 'ticket', type: 1, options: [{ name: 'transfer', type: 1, options: [{ name: 'user', type: 6, value: toId }, { name: 'reason', type: 3, value: 'Going offline' }] }], resolved });
          await settle(it, what); await idle(150);
          const said = String((it.reply && it.reply.content) || '');
          trail.push(`  ${what} → "${said.slice(0, 90)}"`);
          return said;
        };
        if (saved().claimedBy) await press(IDS.OWNER, 'tk:unclaim', 'the owner clears the claim left by the last step');
        await press(IDS.HOSTER, 'tk:claim', 'hoster claims the ticket');
        if (saved().claimedBy !== IDS.HOSTER) S.problem('A hoster could not claim the ticket.');
        const refused = await press(HOSTER_TWO, 'tk:unclaim', 'another hoster presses Unclaim');
        if (saved().claimedBy !== IDS.HOSTER || !/Owner, Co-Owner, Admin, Moderator or Ticket Support/.test(refused)) S.problem('Another hoster was able to unclaim a ticket they did not claim.');
        const blocked = await slash(HOSTER_TWO, HOSTER_TWO, 'another hoster tries /ticket transfer to take the ticket');
        if (saved().claimedBy !== IDS.HOSTER || !/Only they, or an Owner/.test(blocked)) S.problem('Another hoster was able to take a claimed ticket with /ticket transfer.');
        await press(IDS.HOSTER, 'tk:unclaim', 'the hoster unclaims their own ticket');
        if (saved().claimedBy) S.problem('A hoster could not unclaim their own ticket.');
        await press(IDS.HOSTER, 'tk:claim', 'hoster claims it again');
        await slash(IDS.HOSTER, HOSTER_TWO, 'the hoster hands it over with /ticket transfer');
        if (saved().claimedBy !== HOSTER_TWO) S.problem('/ticket transfer did not hand the ticket to the other hoster.');
        if (!/Claimed by/.test(JSON.stringify(card().embeds)) || !JSON.stringify(card().embeds).includes(HOSTER_TWO)) S.problem('The order card does not show the new hoster after /ticket transfer.');
        const logged = messagesIn('TICKET_LOG_CHANNEL_ID').some(m => (m.embeds[0] || {}).title === 'Ticket Transferred' && m.embeds[0].fields.some(f => f.name === 'Reason' && f.value === 'Going offline'));
        if (!logged) S.problem('The transfer and its reason were not written to the ticket logs channel.');
        // Manage: what /ticket does, from buttons, for hosters who do not see /ticket in their command list
        const pickUser = async (userId, id, targetId, what) => {
          const resolved = { users: { [targetId]: S.users.get(targetId) }, members: { [targetId]: { ...noUser(S.members.get(targetId)), permissions: permsOf(targetId) } } };
          const it = send(3, userId, ticketChannel, { custom_id: id, component_type: 5, values: [targetId], resolved }, card());
          await settle(it, `Ticket ➜ ${what}`); await idle(150);
          const said = String((it.reply && it.reply.content) || '');
          trail.push(`  ${what} → "${said.slice(0, 90)}"`);
          return said;
        };
        const menuIt = send(3, HOSTER_TWO, ticketChannel, { custom_id: 'tk:manage', component_type: 2 }, card());
        await settle(menuIt, 'Ticket ➜ hoster presses Manage');
        const menuIds = ((menuIt.reply || {}).components || []).flatMap(r => r.components.map(c => c.custom_id));
        if (!menuIt.ephemeral || JSON.stringify(menuIds) !== JSON.stringify(['tk:m:add', 'tk:m:remove', 'tk:m:transfer', 'tk:rename', 'tk:m:transcript'])) S.problem(`Manage should open privately with add, remove, transfer, rename and transcript; it has ${menuIds.join(', ')}.`);
        trail.push(`  hoster presses Manage → ${menuIds.length} choices, private: ${!!menuIt.ephemeral}`);
        const nope = await press(IDS.TARGET, 'tk:manage', 'a member who is not a hoster presses Manage');
        if (!/Only staff and hosters/.test(nope)) S.problem('Someone who is not a hoster could open Manage.');
        const seesTicket = id => (S.channels.get(ticketChannel).permission_overwrites || []).some(o => o.id === id);
        await pickUser(HOSTER_TWO, 'tk:m:add', IDS.TARGET, 'Manage: add a member');
        if (!seesTicket(IDS.TARGET)) S.problem('Manage ➜ add did not let the picked member into the ticket.');
        await pickUser(HOSTER_TWO, 'tk:m:remove', IDS.TARGET, 'Manage: remove that member');
        if (seesTicket(IDS.TARGET)) S.problem('Manage ➜ remove did not take the member out of the ticket.');
        await pickUser(HOSTER_TWO, 'tk:m:transfer', IDS.HOSTER, 'Manage: hand the ticket back to the first hoster');
        if (saved().claimedBy !== IDS.HOSTER) S.problem('Manage ➜ transfer did not hand the ticket over.');
        const nameBefore = S.channels.get(ticketChannel).name;
        const renameIt = send(3, IDS.HOSTER, ticketChannel, { custom_id: 'tk:rename', component_type: 2 }, card());
        await settle(renameIt, 'Ticket ➜ Manage: Rename');
        if (renameIt.kind !== 9) S.problem('Manage ➜ Rename should open a pop-up.');
        const form = name => ({ custom_id: 'tk:renamemodal', components: [{ type: 1, components: [{ type: 4, custom_id: 'name', value: name }] }] });
        await settle(send(5, IDS.HOSTER, ticketChannel, form('Priority Order')), 'Rename pop-up'); await idle(200);
        if (S.channels.get(ticketChannel).name !== 'priority-order') S.problem(`Manage ➜ Rename should rename the ticket to priority-order; it is ${S.channels.get(ticketChannel).name}.`);
        trail.push(`  Manage: rename → #${S.channels.get(ticketChannel).name}`);
        await settle(send(5, IDS.HOSTER, ticketChannel, form(nameBefore)), 'Rename pop-up (back)'); await idle(200);
        await press(IDS.MOD, 'tk:unclaim', 'a moderator unclaims the other hoster\'s ticket');
        if (saved().claimedBy) S.problem('A moderator could not unclaim someone else\'s ticket.');
        return `ticket logs channel #${S.channels.get(process.env.TICKET_LOG_CHANNEL_ID).name}: ${messagesIn('TICKET_LOG_CHANNEL_ID').length} entries`;
      });
      S.userMessage(ticketChannel, IDS.MEMBER, 'Hi, I would like the old gen service please.');
      S.userMessage(ticketChannel, IDS.MOD, 'Sure, one moment.');
      await idle(150);
      for (const sub of ['add', 'remove', 'rename', 'stats', 'list', 'transfer', 'transcript', 'blacklist', 'panel']) {
        if (!ticket.options.some(o => o.name === sub)) continue;
        await runCommand(ticket, sub, { all: true, channelId: ticketChannel, userId: IDS.OWNER, crawl: { skip: /close|delete/i, limit: 6 } });
        if (sub === 'blacklist') {
          for (const action of ['check', 'remove']) {
            fixed['ticket blacklist.action'] = action;
            await runCommand(ticket, sub, { all: true, channelId: ticketChannel, label: `/ticket blacklist (${action})`, crawl: { limit: 4 } });
          }
          delete fixed['ticket blacklist.action'];
        }
        tidy();
      }
      await runCommand(ticket, 'close', { all: true, channelId: ticketChannel, crawl: { limit: 8, depth: 3, skip: /tk:reopen|tk:delete/ } });
      await scenario('Staff reopen the closed ticket with the Open button', async (trail) => {
        await idle(400, 20000);
        const closed = [...S.messages.get(ticketChannel)].reverse().find(m => clickables(m).some(c => c.data.custom_id === 'tk:reopen'));
        if (!closed) { S.problem('The closed ticket has no Open button.'); return ''; }
        const it = send(3, IDS.OWNER, ticketChannel, { custom_id: 'tk:reopen', component_type: 2 }, closed);
        await settle(it, 'Ticket ➜ press Open');
        await idle(300);
        const saved = require(path.join(ROOT, 'utils/store.js')).read('tickets').tickets[ticketChannel];
        if (!saved || saved.closed) S.problem('Pressing Open did not reopen the ticket.');
        return saved && !saved.closed ? 'ticket is open again' : '';
      });
      await runCommand(ticket, 'close', { all: true, channelId: ticketChannel, label: '/ticket close (again, after reopening)', crawl: { limit: 0 } });
      await scenario('After closing: transcript saved, then staff press Delete and the channel is removed', async (trail) => {
        await idle(600, 20000);
        const transcripts = messagesIn('TICKET_TRANSCRIPT_CHANNEL_ID');
        if (!transcripts.length) S.problem('Closing the ticket did not post a transcript.');
        const withDelete = [...S.messages.get(ticketChannel)].reverse().find(m => clickables(m).some(c => /delete/i.test(`${c.label} ${c.data.custom_id}`)));
        if (!withDelete) { S.problem('The closed ticket has no Delete button.'); return ''; }
        const button = clickables(withDelete).find(c => /delete/i.test(`${c.label} ${c.data.custom_id}`));
        const it = send(3, IDS.OWNER, ticketChannel, button.data, withDelete);
        await settle(it, 'Ticket ➜ press Delete');
        trail.push(`  press "${button.label}" → ${describe(it)}`);
        await until(() => !S.channels.has(ticketChannel), 8000);
        if (S.channels.has(ticketChannel)) S.problem('Pressing Delete did not remove the ticket channel.');
        const T = require(path.join(ROOT, 'utils/store.js')).read('tickets');
        if (Object.keys(T.tickets || {}).includes(ticketChannel)) S.problem('The deleted ticket is still listed as open in the saved data.');
        return `${transcripts.length} transcript message(s), ticket channel ${S.channels.has(ticketChannel) ? 'still there' : 'removed'}, ticket number kept: ${JSON.stringify(T.counters)}`;
      });
    }
    await scenario('A /ticket command used outside a ticket channel is refused politely', async () => {
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'ticket', type: 1, options: [{ name: 'rename', type: 1, options: [{ name: 'new-name', type: 3, value: 'x' }] }], resolved: {} });
      await settle(it, '/ticket rename in #general');
      return describe(it);
    });

    // --- every other slash command, twice where it has optional settings ---
    const sample = S.mkMessage(GENERAL, { embeds: [{ title: 'Sample embed', description: 'Used by /embedextract' }] }, [], S.users.get(BOT_ID));
    S.messages.get(GENERAL).push(sample);
    fixed.message_url = `https://discord.com/channels/${GUILD_ID}/${GENERAL}/${sample.id}`;
    const slow = { embedcreator: { limit: 60, depth: 2 }, inrole: { limit: 30, depth: 3 }, incidents: { limit: 30, depth: 2 }, counts: { limit: 20, depth: 3 }, webhook: { limit: 12, depth: 3 }, poll: { limit: 20, depth: 1 } };
    for (const json of commands) {
      if (json.name === 'ticket') continue;
      const subs = (json.options || []).flatMap(o => (o.type === 1 ? [o.name] : o.type === 2 ? (o.options || []).map(s => `${o.name} ${s.name}`) : []));
      for (const sub of subs.length ? subs : [null]) {
        const defs = sub ? (sub.includes(' ') ? json.options.find(o => o.name === sub.split(' ')[0]).options.find(o => o.name === sub.split(' ')[1]) : json.options.find(o => o.name === sub)).options || [] : json.options || [];
        for (const all of defs.some(o => !o.required) ? [true, false] : [true]) {
          tidy();
          const where = json.name === 'vouch' ? process.env.VOUCH_CHANNEL_ID : GENERAL;
          if (['unmute', 'untimeout'].includes(json.name)) { // someone has to be timed out first
            const t = S.members.get(IDS.TARGET);
            t.communication_disabled_until = new Date(Date.now() + 600000).toISOString();
            S.client.guilds.cache.get(GUILD_ID).members._add(S.clone(t));
          }
          if (json.name === 'counts' && sub === 'check' && all) { // make the saved count disagree with the channel
            const V = require(path.join(ROOT, 'utils/vouches.js'));
            V.addVouch(IDS.HOSTER); V.addVouch(IDS.HOSTER);
          }
          if (json.name === 'unban') { S.user(IDS.OUTSIDER, 'outsider'); S.bans.set(IDS.OUTSIDER, { user: S.users.get(IDS.OUTSIDER), reason: 'test' }); }
          await runCommand(json, sub, { all, channelId: where, crawl: slow[json.name] || {} });
        }
      }
    }
    // The same moderation commands used by a moderator on someone they may not touch.
    for (const name of ['ban', 'kick', 'timeout']) {
      const json = commands.find(c => c.name === name);
      if (!json) continue;
      fixed[`${name}.target`] = IDS.OWNER;
      await runCommand(json, null, { all: true, userId: IDS.MOD, label: `/${name} by a moderator against the owner (must be refused)`, crawl: { limit: 0 } });
      delete fixed[`${name}.target`];
      if (!S.members.has(IDS.OWNER) || S.members.get(IDS.OWNER).communication_disabled_until) S.problem(`/${name} let a moderator punish the server owner.`);
    }

    // --- polls: vote, change a vote, the voters-only role, closing and the result ---
    await scenario('A poll: members vote, change their vote, staff end it and the result is announced', async (trail) => {
      tidy();
      const Polls = require(path.join(ROOT, 'utils/polls.js'));
      const before = new Set(Polls.list(GUILD_ID).map(p => p.id));
      const memberRole = process.env.MEMBER_ROLE_ID;
      const options = [['question', 3, 'Old gen or next gen?'], ['option1', 3, 'Old gen'], ['option2', 3, 'Next gen'], ['voters', 8, memberRole]].map(([name, type, value]) => ({ name, type, value }));
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'poll', type: 1, options: [{ name: 'create', type: 1, options }], resolved: { roles: { [memberRole]: S.roles.get(memberRole) } } });
      await settle(it, '/poll create');
      const poll = Polls.list(GUILD_ID).find(p => !before.has(p.id));
      if (!poll || !poll.messageId) { S.problem('/poll create did not post a poll.'); return ''; }
      const message = () => S.messages.get(GENERAL).find(m => m.id === poll.messageId);
      if (!/\| Polls/.test(JSON.stringify(message().embeds))) S.problem('The poll footer is not "Groovix | Polls".');
      if (!message().embeds[0].footer.icon_url) S.problem('The poll footer has no bot avatar.');
      const press = async (userId, customId, what) => {
        const next = send(3, userId, GENERAL, { custom_id: customId, component_type: 2 }, message());
        await settle(next, `Poll ➜ ${what}`);
        const said = (next.followups || []).at(-1) || next.reply;
        trail.push(`  ${what} → "${String((said && said.content) || '').slice(0, 80)}"`);
        return String((said && said.content) || '');
      };
      await press(IDS.MEMBER, `poll:v:${poll.id}:0`, 'customer votes Old gen');
      await press(IDS.MOD, `poll:v:${poll.id}:1`, 'moderator votes Next gen');
      await press(IDS.MEMBER, `poll:v:${poll.id}:1`, 'customer changes to Next gen');
      let t = Polls.tally(Polls.get(poll.id));
      if (t.counts.join(',') !== '0,2' || t.voters !== 2) S.problem(`Two people voted Next gen (one after changing their mind) but the poll counts ${t.counts.join(' / ')} from ${t.voters} voter(s).`);
      if (!/100%/.test(message().embeds[0].description)) S.problem('The poll message does not show the live result.');
      // someone without the voters role
      S.user(IDS.OUTSIDER, 'outsider'); S.join(IDS.OUTSIDER, [process.env.UNVERIFIED_ROLE_ID]);
      await idle(300);
      const refused = await press(IDS.OUTSIDER, `poll:v:${poll.id}:0`, 'someone without the voters role tries to vote');
      t = Polls.tally(Polls.get(poll.id));
      if (t.voters !== 2 || !/Only members with/.test(refused)) S.problem('Someone without the voters role was able to vote.');
      const denied = await press(IDS.MEMBER, `poll:end:${poll.id}`, 'a customer presses End poll');
      if (Polls.get(poll.id).closed || !/Only staff/.test(denied)) S.problem('A normal member was able to end the poll.');
      await press(IDS.MOD, `poll:end:${poll.id}`, 'a moderator presses End poll');
      await idle(300);
      const closed = message();
      const button = closed.components[0].components[0];
      if (!Polls.get(poll.id).closed) S.problem('Pressing End poll did not close the poll.');
      if (closed.components.length !== 1 || !button.disabled) S.problem('A closed poll still has buttons that can be pressed.');
      if (!/Next gen\*\* won with 2 votes/.test(closed.embeds[0].description)) S.problem('The closed poll does not show the winner.');
      const announced = S.messages.get(GENERAL).some(m => m.author.id === BOT_ID && (m.embeds[0] || {}).title === '📊 Poll closed' && /Next gen/.test(m.embeds[0].description));
      if (!announced) S.problem('The poll result was not announced in the channel.');
      const late = await press(IDS.MEMBER, `poll:v:${poll.id}:0`, 'a vote after closing');
      if (Polls.tally(Polls.get(poll.id)).counts[0] !== 0) S.problem('A vote was counted after the poll closed.');
      S.removeMember(IDS.OUTSIDER, { by: IDS.OUTSIDER });
      return `result: ${Polls.resultLine(Polls.get(poll.id))} · after closing: "${late.slice(0, 40)}"`;
    });
    await scenario('A poll whose time ran out is closed by the bot itself', async () => {
      const Polls = require(path.join(ROOT, 'utils/polls.js'));
      const options = [['question', 3, 'Quick one?'], ['option1', 3, 'Yes'], ['option2', 3, 'No']].map(([name, type, value]) => ({ name, type, value }));
      const before = new Set(Polls.list(GUILD_ID).map(p => p.id));
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'poll', type: 1, options: [{ name: 'create', type: 1, options }], resolved: {} });
      await settle(it, '/poll create');
      const poll = Polls.list(GUILD_ID).find(p => !before.has(p.id));
      if (!poll) { S.problem('/poll create did not post a poll.'); return ''; }
      Polls.update(poll.id, { endsAt: Date.now() - 1000 });
      await Polls.sweep(client);
      await idle(300);
      if (!Polls.get(poll.id).closed) S.problem('A poll that ran out of time was not closed.');
      // every poll left open by the command run is closed too, so nothing closes itself later in the run
      for (const p of Polls.list(GUILD_ID, { open: true })) await Polls.close(client, p.id, null);
      await idle(300);
      return `poll #${poll.id} closed: ${Polls.resultLine(Polls.get(poll.id))}`;
    });

    // --- /say: custom emojis typed by name ---
    await scenario('/say shows a custom emoji typed as :name:', async () => {
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'say', type: 1, options: [{ name: 'text', type: 3, value: 'Welcome :OGServices_Logo: enjoy :not_a_real_emoji:' }], resolved: {} });
      await settle(it, '/say');
      await idle(150);
      const posted = [...S.messages.get(GENERAL)].reverse().find(m => m.author.id === BOT_ID && /^Welcome /.test(m.content));
      if (!posted || !posted.content.includes('<a:OGServices_Logo:100000000000075000>')) S.problem(`/say did not turn :OGServices_Logo: into the emoji. It posted: ${posted ? posted.content : 'nothing'}`);
      if (!/not_a_real_emoji/.test(String(it.reply && it.reply.content))) S.problem('/say did not tell the sender which emoji it could not find.');
      return posted ? `posted: "${posted.content}"` : '';
    });

    await scenario('/say with an emoji picked from another server shows this server\'s emoji of the same name', async () => {
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'say', type: 1, options: [{ name: 'text', type: 3, value: 'TESTING <:CrowLove:1111111111111111111>\n:crowlove:' }], resolved: {} });
      await settle(it, '/say');
      await idle(150);
      const posted = [...S.messages.get(GENERAL)].reverse().find(m => m.author.id === BOT_ID && /^TESTING /.test(m.content));
      if (!posted || posted.content !== 'TESTING <:CrowLove:100000000000175000>\n<:CrowLove:100000000000175000>') S.problem(`/say did not use the server's CrowLove emoji. It posted: ${posted ? posted.content : 'nothing'}`);
      return posted ? `posted: "${posted.content.replace(/\n/g, ' ')}"` : '';
    });

    await scenario('/say with an emoji from a server the bot is not in: the bot copies it into its own emoji collection, once, and shows it', async () => {
      const say = async (value) => {
        const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'say', type: 1, options: [{ name: 'text', type: 3, value }], resolved: {} });
        await settle(it, '/say'); await idle(200);
        return it;
      };
      const posted = start => [...S.messages.get(GENERAL)].reverse().find(m => m.author.id === BOT_ID && m.content.startsWith(start));
      const before = S.appEmojiUploads || 0;
      const first = await say('FARAWAY <:Elsewhere:1222222222222222222> and <a:Spinner:1333333333333333333>');
      const copies = [...S.appEmojis.values()];
      const still = copies.find(e => e.name === 'Elsewhere'); const moving = copies.find(e => e.name === 'Spinner');
      if (!still || !moving) { S.problem(`The emojis were not copied into the bot's collection. It holds: ${copies.map(e => e.name).join(', ') || 'nothing'}.`); return ''; }
      if (!moving.animated || still.animated) S.problem('A moving emoji must be copied as moving and a still one as still.');
      const want = `FARAWAY <:Elsewhere:${still.id}> and <a:Spinner:${moving.id}>`;
      const one = posted('FARAWAY');
      if (!one || one.content !== want) S.problem(`/say should have posted "${want}" but posted "${one ? one.content : 'nothing'}".`);
      if (!/my own copy/.test(String(first.reply && first.reply.content))) S.problem(`/say did not tell the sender it used its own copy: "${first.reply && first.reply.content}".`);
      await say('AGAIN <:Elsewhere:1222222222222222222> :Spinner:');
      const two = posted('AGAIN');
      if (!two || two.content !== `AGAIN <:Elsewhere:${still.id}> <a:Spinner:${moving.id}>`) S.problem(`The second /say should reuse the copies (also by typed name) but posted "${two ? two.content : 'nothing'}".`);
      if ((S.appEmojiUploads || 0) - before !== 2) S.problem(`Each emoji must be copied once, but ${(S.appEmojiUploads || 0) - before} uploads were made for 2 emojis.`);
      return one ? `posted: "${one.content}", copies made: ${(S.appEmojiUploads || 0) - before}` : '';
    });

    // --- message memory: a message is kept on disk so its delete can be logged after a restart ---
    await scenario('Message memory: what members write is saved, an edit refreshes it, and bot messages are left out', async () => {
      const Memory = require(path.join(ROOT, 'utils/messageMemory.js'));
      const kept = S.userMessage(GENERAL, IDS.MEMBER, 'REMEMBER-ME after the restart');
      S.userMessage(GENERAL, IDS.MOD, 'REMEMBER-ME after the storage folder was lost');
      await idle(150);
      const copy = Memory.recall(kept.id);
      if (!copy || copy.text !== 'REMEMBER-ME after the restart' || copy.authorId !== IDS.MEMBER || copy.channelId !== GENERAL) S.problem(`The message was not remembered correctly: ${JSON.stringify(copy)}`);
      const botPost = [...S.messages.get(GENERAL)].reverse().find(m => m.author.id === BOT_ID);
      if (botPost && Memory.recall(botPost.id)) S.problem('A message posted by the bot was remembered; only members\' messages are kept.');
      const logsCategory = process.env.SERVER_LOGS_CATEGORY_ID;
      const inLogs = [...S.channels.values()].filter(c => c.parent_id === logsCategory).map(c => c.id);
      const leaked = fs.existsSync(path.join(process.env.DATA_DIR, 'messages.json')) ? Object.values(JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'messages.json'), 'utf8')).messages).filter(m => inLogs.includes(m.c)) : [];
      if (leaked.length) S.problem('Messages from the log channels were remembered.');
      Memory.flush();
      if (!fs.existsSync(path.join(process.env.DATA_DIR, 'messages.json'))) S.problem('storage/messages.json was not written.');
      return `${Memory.size()} messages remembered`;
    });

    // --- a poll with a picture: the picture must stay inside the poll when people vote ---
    await scenario('A poll with a picture: after a vote the picture is still in the poll, once', async () => {
      const Polls = require(path.join(ROOT, 'utils/polls.js'));
      const before = new Set(Polls.list(GUILD_ID).map(p => p.id));
      const options = [['question', 3, 'Which cover?'], ['option1', 3, 'This one'], ['option2', 3, 'Another'], ['image', 11, 'att1'], ['colour', 3, 'Black']].map(([name, type, value]) => ({ name, type, value }));
      const resolved = {}; resolveInto(resolved, { type: 11 }, 'att1');
      const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'poll', type: 1, options: [{ name: 'create', type: 1, options }], resolved });
      await settle(it, '/poll create with a picture');
      const poll = Polls.list(GUILD_ID).find(p => !before.has(p.id));
      const message = () => S.messages.get(GENERAL).find(m => poll && m.id === poll.messageId);
      if (!poll || !message()) { S.problem('/poll create with a picture did not post a poll.'); return ''; }
      const look = () => `${message().attachments.length} file(s), embed picture ${message().embeds[0].image ? message().embeds[0].image.url : 'missing'}`;
      const first = look();
      for (const [userId, index] of [[IDS.MEMBER, 0], [IDS.MOD, 1], [IDS.MEMBER, 1]]) {
        await settle(send(3, userId, GENERAL, { custom_id: `poll:v:${poll.id}:${index}`, component_type: 2 }, message()), 'Poll with a picture ➜ vote');
        await idle(100);
        const m = message();
        if (m.attachments.length !== 1 || !m.embeds[0].image || m.embeds[0].image.url !== `attachment://${m.attachments[0].filename}`) S.problem(`After a vote the poll picture is wrong: ${look()}.`);
      }
      if (message().embeds[0].color !== 1) S.problem('The colour picked from the list (Black) was not used.');
      await Polls.close(client, poll.id, null);
      await idle(200);
      if (message().attachments.length !== 1 || !/^attachment:/.test(message().embeds[0].image.url)) S.problem(`After closing the poll the picture is wrong: ${look()}.`);
      return `when posted: ${first}; after three votes and closing: ${look()}`;
    });

    // --- giveaways ---
    await scenario('A giveaway: who may start one, the host in the footer, entering and withdrawing, editing, ending, the winner and a reroll', async (trail) => {
      tidy();
      const G = require(path.join(ROOT, 'utils/giveaways.js'));
      const memberRole = process.env.MEMBER_ROLE_ID;
      S.user(GIVEAWAY_HOST, 'gary', { avatar: 'abcdefabcdefabcdefabcdefabcdefab' });
      S.restore(GIVEAWAY_HOST, [memberRole, process.env.GIVEAWAYS_ROLE_ID]);
      { const m = S.members.get(GIVEAWAY_HOST); m.nick = 'Giveaway Gary'; guild.members._add(S.clone(m)); }
      const slash = async (userId, sub, opts, what, channelId = GENERAL) => {
        const resolved = {};
        for (const [, type, value] of opts) resolveInto(resolved, { type }, value);
        const it = send(2, userId, channelId, { id: S.snow(), name: 'giveaway', type: 1, options: [{ name: sub, type: 1, options: opts.map(([name, type, value]) => ({ name, type, value })) }], resolved });
        await settle(it, what); await idle(200);
        const said = String((it.reply && it.reply.content) || '');
        trail.push(`  ${what} → "${said.replace(/\s+/g, ' ').slice(0, 100)}"`);
        return said;
      };
      const count = () => G.list(GUILD_ID).length;
      const start = count();
      for (const [userId, who] of [[IDS.MEMBER, 'a normal member'], [IDS.HOSTER, 'a hoster without the Giveaways role']]) {
        const said = await slash(userId, 'start', [['prize', 3, 'Free Stuff'], ['duration', 3, '1h']], `${who} tries /giveaway start`);
        if (count() !== start || !/Only the Owner, Co-Owner, Admins, Moderators|is for staff/.test(said)) S.problem(`${who} was able to use /giveaway.`);
      }
      await slash(GIVEAWAY_HOST, 'start', [['prize', 3, 'Modded Account'], ['duration', 3, '1h'], ['winners', 4, 1]], 'a member with the Giveaways role starts one');
      const g = G.list(GUILD_ID).find(x => x.prize === 'Modded Account');
      if (!g) { S.problem('A member with the Giveaways role could not start a giveaway.'); return ''; }
      const message = () => S.messages.get(GENERAL).find(m => m.id === g.id);
      const embed = () => message().embeds[0];
      const button = () => message().components[0].components[0];
      if (embed().color !== 0x9b59b6) S.problem('A running giveaway is not purple.');
      if (embed().title !== '<a:DWC:100000000000125000> **Modded Account**') S.problem(`The giveaway title is wrong: ${embed().title}`);
      for (const part of ['⏳ Ends: <t:', `<:pb_user:100000000000163000> Hosted by: <@${GIVEAWAY_HOST}>`, '<:pb_users:100000000000164000> Entries: **0**', '<a:Trophy:100000000000126000> Winners: 1']) {
        if (!embed().description.includes(part)) S.problem(`The giveaway message is missing "${part}".`);
      }
      if (/Verified giveaway|greentick|Role Required/.test(embed().description)) S.problem('A giveaway with no role should not show the green tick, Role Required or "Verified giveaway".');
      if (!embed().description.endsWith('<a:Trophy:100000000000126000> Winners: 1')) S.problem('Winners should be the last line of the giveaway message.');
      const foot = embed().footer || {};
      if (label(foot) !== 'Giveaway Gary | Giveaways') S.problem(`The giveaway footer should name the host ("Giveaway Gary | Giveaways") but says "${foot.text}".`);
      if (!String(foot.icon_url).includes(`/avatars/${GIVEAWAY_HOST}/`)) S.problem(`The giveaway footer should show the host's avatar, not ${foot.icon_url}.`);
      if (!stamped(embed())) S.problem('The giveaway footer does not end with "| date time".');
      if (message().components.length !== 1 || message().components[0].components.length !== 1 || button().label !== 'Enter (0)') S.problem('The giveaway should have exactly one button, "Enter (0)".');
      const press = async (userId, what) => {
        const it = send(3, userId, GENERAL, { custom_id: 'gw:enter', component_type: 2 }, message());
        await settle(it, `Giveaway ➜ ${what}`); await idle(100);
        const said = (it.followups || []).at(-1) || it.reply;
        trail.push(`  ${what} → "${String((said && said.content) || '').slice(0, 80)}", button: ${button().label}`);
        return { text: String((said && said.content) || ''), hidden: !!(said && (said.flags & 64)) };
      };
      const entered = await press(IDS.MEMBER, 'customer presses Enter');
      if (entered.text !== "You've entered the giveaway for **Modded Account**!" || !entered.hidden) S.problem(`Entering should privately say "You've entered the giveaway for **Modded Account**!" but said "${entered.text}".`);
      if (button().label !== 'Enter (1)' || !/Entries: \*\*1\*\*/.test(embed().description)) S.problem('The entry count did not go up to 1.');
      await press(IDS.MOD, 'moderator presses Enter');
      const out = await press(IDS.MEMBER, 'customer presses Enter again (withdraws)');
      if (button().label !== 'Enter (1)' || !/withdrawn/.test(out.text)) S.problem('Pressing Enter a second time did not withdraw the entry.');
      await press(IDS.MEMBER, 'customer enters again');
      if (G.get(g.id).entries.length !== 2) S.problem(`Two people are entered but ${G.get(g.id).entries.length} entries are saved.`);

      await slash(IDS.MOD, 'edit', [['id', 3, g.id], ['prize', 3, 'Modded Account + DLC'], ['add-time', 3, '30m'], ['winners', 4, 1]], 'a moderator edits the prize and adds 30 minutes');
      if (embed().title !== '<a:DWC:100000000000125000> **Modded Account + DLC**') S.problem('/giveaway edit did not change the prize on the giveaway message.');
      const logs = () => messagesIn('GIVEAWAY_LOG_CHANNEL_ID').map(m => m.embeds[0]).filter(Boolean);
      for (const title of ['Giveaway started', 'Giveaway edited']) {
        const hit = logs().find(e => e.title === title && e.fields.some(f => f.name === 'Giveaway ID' && f.value === `\`${g.id}\``));
        if (!hit) S.problem(`"${title}" with the Giveaway ID was not written to the giveaway logs channel.`);
        else if (!/^@.+ \| Giveaway Events #\d+ \| /.test(hit.footer.text) || !hit.footer.icon_url) S.problem(`The giveaway log footer should read "@name | Giveaway Events #N | time": "${hit.footer.text}".`);
        else if (!/^<@\d+> (started|edited|ended|rerolled|cancelled) the giveaway \*\*/.test(hit.description || '')) S.problem(`The giveaway log entry does not say who did what: "${String(hit.description).slice(0, 120)}".`);
      }

      G.get(g.id).endsAt = Date.now() - 1000; // the time is up
      await G.sweep(client);
      await idle(400);
      const done = G.get(g.id);
      if (!done.ended || done.winnerIds.length !== 1 || ![IDS.MEMBER, IDS.MOD].includes(done.winnerIds[0])) S.problem('The giveaway did not end with one winner drawn from the people who entered.');
      if (embed().color !== 0x9b59b6) S.problem('An ended giveaway is not purple.');
      if (embed().title !== '**GIVEAWAY ENDED** <a:DWC:100000000000125000>') S.problem(`The ended giveaway title is wrong: ${embed().title}`);
      for (const part of ['Prize: **Modded Account + DLC**', `<a:Trophy:100000000000126000> Winner: <@${done.winnerIds[0]}>`, `<:pb_user:100000000000163000> Hosted by: <@${GIVEAWAY_HOST}>`, '<:pb_users:100000000000164000> Total Entries: **2**', '<a:midnight_time:100000000000165000> Ended: <t:']) {
        if (!embed().description.includes(part)) S.problem(`The ended giveaway is missing "${part}".`);
      }
      if (label(embed().footer) !== 'Giveaway Gary | Giveaways') S.problem('The ended giveaway lost the host footer.');
      if (!button().disabled || button().label !== 'Giveaway Ended') S.problem('The button of an ended giveaway can still be pressed.');
      const wanted = `Congratulations <@${done.winnerIds[0]}>! You won **Modded Account + DLC**!`;
      if (!S.messages.get(GENERAL).some(m => m.author.id === BOT_ID && m.content === wanted)) S.problem(`The winner announcement "${wanted}" was not posted.`);
      if (!logs().some(e => e.title === 'Giveaway ended')) S.problem('The end of the giveaway was not logged.');
      const late = await press(IDS.TARGET, 'someone presses the button after it ended');
      if (G.get(g.id).entries.length !== 2) S.problem('Someone entered after the giveaway ended.');

      const firstWinner = done.winnerIds[0];
      await slash(GIVEAWAY_HOST, 'reroll', [['id', 3, g.id]], 'the host rerolls');
      const second = G.get(g.id).winnerIds[0];
      if (!second || second === firstWinner) S.problem('The reroll did not draw a different winner.');
      if (!logs().some(e => e.title === 'Giveaway rerolled')) S.problem('The reroll was not logged.');

      // --- /giveaway preview: private, posts nothing, Publish posts it once ---
      {
        const roleId = process.env.MEMBER_ROLE_ID;
        const posted = () => S.messages.get(GENERAL).length;
        const beforeMessages = posted(); const beforeSaved = count(); const beforeLogs = logs().length;
        const it = send(2, GIVEAWAY_HOST, GENERAL, { id: S.snow(), name: 'giveaway', type: 1, options: [{ name: 'preview', type: 1, options: [{ name: 'prize', type: 3, value: 'Preview Prize' }, { name: 'duration', type: 3, value: '2h' }, { name: 'winners', type: 4, value: 2 }, { name: 'role', type: 8, value: roleId }] }], resolved: { roles: { [roleId]: S.roles.get(roleId) } } });
        await settle(it, '/giveaway preview'); await idle(200);
        const shown = it.reply || {};
        if (!it.ephemeral) S.problem('/giveaway preview was not private.');
        if (posted() !== beforeMessages || count() !== beforeSaved || logs().length !== beforeLogs) S.problem('/giveaway preview posted, saved or logged something before Publish was pressed.');
        const d = ((shown.embeds || [])[0] || {}).description || '';
        if (!d.endsWith(`<a:greentick:100000000000167000> Role Required: <@&${roleId}>\n<a:Trophy:100000000000126000> Winners: 2`)) S.problem(`The preview should end with the green tick + Role Required, then Winners. It reads: ${d.replace(/\n/g, ' / ')}`);
        if (/Verified giveaway/.test(d)) S.problem('The preview still says "Verified giveaway".');
        const rows = (shown.components || []).map(r => r.components);
        const enter = rows[0] && rows[0][0];
        if (!enter || enter.label !== 'Enter (0)' || !enter.disabled) S.problem('The preview should show the Enter (0) button, switched off.');
        const publish = rows[1] && rows[1].find(c => c.label === 'Publish');
        const discard = rows[1] && rows[1].find(c => c.label === 'Discard');
        if (!publish || !discard) { S.problem('The preview has no Publish and Discard buttons.'); }
        else {
          const outsider = send(3, IDS.MEMBER, GENERAL, { custom_id: publish.custom_id, component_type: 2 }, shown);
          await settle(outsider, 'Preview ➜ Publish pressed by a normal member'); await idle(150);
          if (posted() !== beforeMessages) S.problem('A normal member could publish a giveaway preview.');
          const go = send(3, GIVEAWAY_HOST, GENERAL, { custom_id: publish.custom_id, component_type: 2 }, shown);
          await settle(go, 'Preview ➜ Publish'); await idle(300);
          const live = G.list(GUILD_ID, { active: true }).find(x => x.prize === 'Preview Prize');
          if (!live || posted() !== beforeMessages + 1) S.problem('Publish did not post the previewed giveaway exactly once.');
          else {
            const m = S.messages.get(GENERAL).find(x => x.id === live.id);
            if (!m || m.embeds[0].description.split('\n').slice(2).join('|') !== d.split('\n').slice(2).join('|')) S.problem('The published giveaway does not match its preview.');
            if (m && (m.components.length !== 1 || m.components[0].components[0].custom_id !== 'gw:enter' || m.components[0].components[0].disabled)) S.problem('The published giveaway should have one working Enter button.');
            if (live.winners !== 2 || live.roleId !== roleId || live.hostId !== GIVEAWAY_HOST) S.problem('The published giveaway lost its winners, role or host.');
          }
          const again = send(3, GIVEAWAY_HOST, GENERAL, { custom_id: publish.custom_id, component_type: 2 }, shown);
          await settle(again, 'Preview ➜ Publish pressed twice'); await idle(200);
          if (posted() !== beforeMessages + 1) S.problem('Pressing Publish twice posted the giveaway twice.');
          trail.push(`  /giveaway preview → private, nothing posted; Publish → "${String((go.reply && go.reply.content) || '').replace(/\s+/g, ' ').slice(0, 70)}"; second press → "${String((again.reply && again.reply.content) || '').slice(0, 50)}"`);
        }
      }

      // every giveaway left running by the command run is cancelled, then one is left running for the restart checks
      for (const x of G.list(GUILD_ID, { active: true })) await G.cancel(client, x.id, S.client.users.cache.get(IDS.OWNER), 'End of the test run');
      await idle(300);
      if (!logs().some(e => e.title === 'Giveaway cancelled')) S.problem('A cancelled giveaway was not logged.');
      await slash(GIVEAWAY_HOST, 'start', [['prize', 3, 'Restart Prize'], ['duration', 3, '2h'], ['channel', 7, GIVEAWAYS]], 'a giveaway is left running in #giveaways for the restart checks');
      const kept = G.list(GUILD_ID, { active: true }).find(x => x.prize === 'Restart Prize');
      if (!kept) { S.problem('The giveaway for the restart checks was not started.'); return ''; }
      for (const userId of [IDS.MEMBER, IDS.MOD]) {
        await settle(send(3, userId, GIVEAWAYS, { custom_id: 'gw:enter', component_type: 2 }, S.messages.get(GIVEAWAYS).find(m => m.id === kept.id)), 'Giveaway ➜ Enter');
        await idle(100);
      }
      return `footer: "${foot.text}", winner <@${firstWinner}>, reroll <@${second}>, after it ended: "${late.text}", giveaway log entries: ${logs().length}`;
    });

    // --- status: lines, no command tips, raid alert ---
    await scenario('Status: every line stays in the bubble over the avatar (no Discord "Watching" activity), no command tips, and the raid line the moment raid mode goes on', async (trail) => {
      const Status = require(path.join(ROOT, 'utils/status.js'));
      const RAID = '🚨 RAID MODE ACTIVE — Gates locked in';
      const slash = async (sub) => { const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'antiraid', type: 1, options: [{ name: sub, type: 1, options: [] }], resolved: {} }); await settle(it, `/antiraid ${sub}`); await idle(150); };
      const last = () => S.statuses.at(-1) || {};
      const lines = Array.from({ length: 150 }, (_, i) => Status.pick(i, guild)).map(p => ({ type: p.activity.type, text: p.activity.state || p.activity.name }));
      const tip = lines.find(l => /\/[a-z]{3,}/i.test(l.text.replace(/discord\.gg\/\S+/g, '')) && !l.text.includes(' / '));
      if (tip) S.problem(`A status line tells people to use a command: "${tip.text}".`);
      const native = lines.find(l => l.type !== 4);
      if (native) S.problem(`A status line is not in the bubble over the avatar (activity type ${native.type}): "${native.text}".`);
      if (!lines.some(l => l.text.startsWith('👀 Watching '))) S.problem('The watching lines are missing from the status rotation.');
      if (!lines.some(l => l.type === 4)) S.problem('No plain (witty) line in the status rotation.');
      if (lines.some(l => l.type === 1)) S.problem('The purple LIVE status showed without a stream link.');
      if (lines.some(l => /[{}]/.test(l.text))) S.problem('A status line has a placeholder that was not filled in.');
      if (!lines.some(l => /Trapped \d+ raiders/.test(l.text))) S.problem('The status never shows how many raiders were trapped, although the trap has caught someone.');
      if (lines.some(l => l.text.startsWith(RAID))) S.problem('The raid line shows although no raid is on.');
      await sleep(5200); // the status is sent at most once every 5 seconds
      await slash('on');
      await until(() => String(last().text).startsWith(RAID), 6000); // a routine status turn may have gone out a moment before: Discord allows one every 5 seconds
      if (!String(last().text).startsWith(RAID)) S.problem(`With raid mode on the status should be the raid line, but it is "${last().text}".`);
      if (!Array.from({ length: 12 }, (_, i) => Status.pick(i, guild)).every(p => String(p.activity.state).startsWith(RAID))) S.problem('The raid line does not hold for the whole raid.');
      const during = last().text;
      await slash('off');
      await sleep(5300);
      if (String(last().text).startsWith(RAID)) S.problem('The status still shows the raid line after raid mode was switched off.');
      trail.push(`  raid on → "${during}"`, `  raid off → "${last().text}"`);
      return `${new Set(lines.map(l => l.text)).size} different lines in 150 turns, ${S.statuses.length} status updates sent`;
    });

    // --- attack drills: a join flood, a member wrecking channels, a rogue bot, @everyone given Administrator ---
    await scenario('Raid drill: a flood of new accounts switches raid mode on, every raider is removed, late joiners are turned away and real members are untouched', async () => {
      const Protect = require(path.join(ROOT, 'utils/protect.js'));
      const limit = Protect.CFG.raidJoins();
      const before = new Set(S.members.keys());
      const wave = Array.from({ length: limit + 2 }, (_, i) => `9000000000000002${String(i).padStart(2, '0')}`);
      for (const [i, id] of wave.entries()) { S.user(id, `raider${i}`); S.join(id); }
      await until(() => Protect.raidActive(GUILD_ID), 8000);
      if (!Protect.raidActive(GUILD_ID)) { S.problem(`${wave.length} accounts joined at once and raid mode did not switch on (the limit is ${limit}).`); return ''; }
      await until(() => wave.every(id => !S.members.has(id)), 10000);
      const left = wave.filter(id => S.members.has(id));
      if (left.length) S.problem(`${left.length} of the ${wave.length} raiders are still in the server.`);
      const late = '100000000000030000'; S.user(late, 'latecomer-raider'); S.join(late);
      await until(() => !S.members.has(late), 6000);
      if (S.members.has(late)) S.problem('An account that joined while raid mode was on was let in.');
      for (const id of before) if (!S.members.has(id)) S.problem(`A real member (${S.users.get(id).username}) was removed by the raid protection.`);
      const logged = [...messagesIn('SECURITY_LOG_CHANNEL_ID'), ...messagesIn('THREAT_DEFENCE_CHANNEL_ID')].some(m => /Raid mode ON/.test(JSON.stringify(m.embeds)));
      if (!logged) S.problem('Raid mode switching on was not reported in the security log.');
      const verifyPanel = panelIn('VERIFY_CHANNEL_ID');
      const tryVerify = send(3, IDS.SPAMMER, verifyPanel.channel_id, clickables(verifyPanel)[0].data, verifyPanel);
      await settle(tryVerify, 'Verify during a raid');
      await Protect.stopRaid(guild);
      await idle(1800);
      if (Protect.raidActive(GUILD_ID)) S.problem('Raid mode did not switch off.');
      return `${wave.length} raiders removed (limit ${limit}), late joiner turned away, ${before.size} members untouched`;
    });
    await scenario('Nuke drill: a member deleting channels is stopped at the limit, quarantined, the channels are put back and the owner is alerted; the owner doing the same is left alone', async () => {
      const Protect = require(path.join(ROOT, 'utils/protect.js'));
      const limit = Protect.CFG.nukeActions();
      const attack = async (userId, names) => {
        const made = [];
        for (const name of names) made.push(await guild.channels.create({ name }));
        await idle(300);
        for (const ch of made) {
          const raw = S.channels.get(ch.id);
          S.channels.delete(ch.id);
          S.act('ChannelDelete', { ...raw });
          S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: userId, target_id: ch.id, action_type: 12, changes: [] });
        }
      };
      const names = Array.from({ length: limit }, (_, i) => `drill-channel-${i + 1}`);
      const alerts = () => [...messagesIn('SECURITY_LOG_CHANNEL_ID'), ...messagesIn('THREAT_DEFENCE_CHANNEL_ID')].filter(m => /Anti-nuke triggered/.test(JSON.stringify(m.embeds)));
      const alertsBefore = alerts().length;
      const rolesBefore = S.members.get(IDS.TARGET).roles.length;
      await attack(IDS.TARGET, names);
      await until(() => alerts().length > alertsBefore, 12000);
      await idle(500);
      const t = S.members.get(IDS.TARGET);
      if (alerts().length !== alertsBefore + 1) S.problem(`${limit} channel deletes by a member did not trip anti-nuke.`);
      else if (!alerts().at(-1).content.includes(`<@${IDS.OWNER}>`)) S.problem('The owner was not pinged about the nuke.');
      if (!t) S.problem('The attacker should be quarantined, not gone (the action is quarantine).');
      else if (t.roles.length || !t.communication_disabled_until) S.problem(`The attacker should have lost every role and be timed out; roles: ${t.roles.length} (had ${rolesBefore}), timeout: ${t.communication_disabled_until}.`);
      const back = names.filter(name => [...S.channels.values()].some(c => c.name === name));
      if (back.length !== names.length) S.problem(`Only ${back.length} of the ${names.length} deleted channels were put back.`);
      for (const c of [...S.channels.values()].filter(c => /^drill-channel-/.test(c.name))) { S.channels.delete(c.id); S.act('ChannelDelete', { ...c }); }
      // the owner tidying up channels is not an attack
      await attack(IDS.OWNER, names.map(n => `owner-${n}`));
      await idle(3200);
      if (alerts().length !== alertsBefore + 1) S.problem('The server owner deleting channels tripped anti-nuke.');
      S.restore(IDS.TARGET, [process.env.MEMBER_ROLE_ID]);
      return `stopped after ${limit} deletes: roles removed + timeout, ${back.length} channels put back, owner pinged`;
    });
    await scenario('Rogue bot drill: a bot added by someone who is not trusted is removed at once, a bot that starts banning members is banned, and @everyone given Administrator is undone', async () => {
      const Protect = require(path.join(ROOT, 'utils/protect.js'));
      const limit = Protect.CFG.nukeActions();
      const log = () => JSON.stringify([...messagesIn('SECURITY_LOG_CHANNEL_ID'), ...messagesIn('THREAT_DEFENCE_CHANNEL_ID')].map(m => m.embeds));
      const addBot = (id, name) => { S.user(id, name, { bot: true }); S.member(id, []); guild.members._add(S.clone(S.members.get(id))); };
      const ROGUE = '100000000000031000'; const BANNER = '100000000000032000';
      addBot(ROGUE, 'FreeNitroBot');
      const modRolesBefore = [...S.members.get(IDS.MOD).roles];
      S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: IDS.MOD, target_id: ROGUE, action_type: 28, changes: [] });
      await until(() => !S.members.has(ROGUE), 6000);
      if (S.members.has(ROGUE)) S.problem('A bot added by a moderator (not trusted) was left in the server.');
      if (!/Bot add blocked/.test(log())) S.problem('The blocked bot was not reported in the security log.');
      if (!S.bans.has(ROGUE)) S.problem('The unknown bot should be banned, so it cannot simply be invited again.');
      // whoever let the bot in is stopped too (a stolen staff account is how a rogue bot gets added)
      await until(() => { const m = S.members.get(IDS.MOD); return m && !m.roles.length && !!m.communication_disabled_until; }, 8000);
      const inviter = S.members.get(IDS.MOD);
      if (!inviter || inviter.roles.length || !inviter.communication_disabled_until) S.problem('The member who added the unknown bot was not quarantined.');
      S.bans.delete(ROGUE);
      S.restore(IDS.MOD, modRolesBefore);
      await idle(300);
      // a bot that is already in the server starts banning members
      addBot(BANNER, 'CompromisedBot');
      for (let i = 0; i < limit; i++) S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: BANNER, target_id: `9000000000000004${String(i).padStart(2, '0')}`, action_type: 22, changes: [] });
      await until(() => !S.members.has(BANNER), 8000);
      if (S.members.has(BANNER) || !S.bans.has(BANNER)) S.problem(`A bot that banned ${limit} members in a row should be banned itself; in server: ${S.members.has(BANNER)}, banned: ${S.bans.has(BANNER)}.`);
      // @everyone is given Administrator
      const everyone = S.roles.get(GUILD_ID); const safe = everyone.permissions;
      everyone.permissions = String(BigInt(safe) | 8n);
      S.act('GuildRoleUpdate', { guild_id: GUILD_ID, role: { ...everyone } });
      S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: IDS.SPAMMER, target_id: GUILD_ID, action_type: 31, changes: [{ key: 'permissions', old_value: safe, new_value: everyone.permissions }] });
      await until(() => S.roles.get(GUILD_ID).permissions === safe, 6000);
      if (S.roles.get(GUILD_ID).permissions !== safe) S.problem('Administrator on @everyone was not undone.');
      await until(() => { const m = S.members.get(IDS.SPAMMER); return m && !m.roles.length && !!m.communication_disabled_until; }, 8000);
      const sp = S.members.get(IDS.SPAMMER);
      if (!sp || sp.roles.length || !sp.communication_disabled_until) S.problem('The member who gave @everyone Administrator was not quarantined.');
      await idle(3200);
      S.bans.delete(BANNER);
      S.restore(IDS.SPAMMER, [process.env.MEMBER_ROLE_ID]);
      return 'unknown bot banned and its inviter quarantined, banning bot banned, @everyone permissions put back, attacker quarantined';
    });

    // --- /ping footer ---
    await scenario('/ping ends with the bot avatar, Groovix | Ping Status and the date', async () => {
      const it = send(2, IDS.MOD, GENERAL, { id: S.snow(), name: 'ping', type: 1, options: [], resolved: {} });
      await settle(it, '/ping');
      const e = it.reply && it.reply.embeds[0];
      if (!e || !e.footer || label(e.footer) !== 'Groovix | Ping Status' || !e.footer.icon_url) S.problem('The /ping footer is not the bot avatar with "Groovix | Ping Status".');
      if (!stamped(e)) S.problem('The /ping footer does not end with "| date time".');
      return e && e.footer ? `footer: ${e.footer.text}, date: ${stamped(e) ? 'in the footer' : 'missing'}` : '';
    });

    // --- server logs: one entry of each kind must land in the right channel with the right footer ---
    await scenario('Server logs: each kind of activity is written to its own log channel', async () => {
      const logsCategory = process.env.SERVER_LOGS_CATEGORY_ID;
      const logChannel = name => [...S.channels.values()].find(c => c.name === name && c.parent_id === logsCategory);
      const raw = id => noUser(S.members.get(id));
      const msg = S.userMessage(GENERAL, IDS.MEMBER, 'this message will be edited');
      await idle(100);
      { // discord.js announces an edit from its connection code, so the pretend server announces it the same way
        const { old, updated } = S.act('MessageUpdate', { ...msg, content: 'this message was edited', edited_timestamp: new Date().toISOString(), guild_id: GUILD_ID, member: raw(IDS.MEMBER) });
        if (old && updated) client.emit('messageUpdate', old, updated);
      }
      const gone = S.userMessage(GENERAL, IDS.MEMBER, 'this message will be deleted');
      await idle(100);
      S.messages.get(GENERAL).splice(S.messages.get(GENERAL).indexOf(gone), 1);
      S.act('MessageDelete', { id: gone.id, channel_id: GENERAL, guild_id: GUILD_ID });
      S.act('VoiceStateUpdate', { guild_id: GUILD_ID, channel_id: VOICE, user_id: IDS.MEMBER, member: { ...S.members.get(IDS.MEMBER) }, session_id: 'sim', deaf: false, mute: false, self_deaf: false, self_mute: false, self_video: false, suppress: false, request_to_speak_timestamp: null });
      const roleId = S.snow();
      S.act('GuildRoleCreate', { guild_id: GUILD_ID, role: { id: roleId, name: 'Event Winner', color: 0, colors: { primary_color: 0, secondary_color: null, tertiary_color: null }, hoist: false, position: 1, permissions: '0', managed: false, mentionable: false, flags: 0 } });
      S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: IDS.OWNER, target_id: roleId, action_type: 30, changes: [] });
      S.act('InviteCreate', { guild_id: GUILD_ID, channel_id: GENERAL, code: 'simInvite', inviter: S.users.get(IDS.MOD), max_age: 0, max_uses: 0, uses: 0, temporary: false, created_at: new Date().toISOString() });
      S.act('ThreadCreate', { id: S.snow(), guild_id: GUILD_ID, parent_id: GENERAL, owner_id: IDS.MEMBER, name: 'Giveaway chat', type: 11, newly_created: true, message_count: 0, member_count: 1, rate_limit_per_user: 0, thread_metadata: { archived: false, auto_archive_duration: 1440, archive_timestamp: new Date().toISOString(), locked: false } });
      S.act('GuildAuditLogEntryCreate', { guild_id: GUILD_ID, id: S.snow(), user_id: IDS.MOD, target_id: S.snow(), action_type: 50, changes: [{ key: 'name', new_value: 'Captain Hook' }, { key: 'channel_id', new_value: GENERAL }] });
      await sleep(1200); await idle(300);
      const expected = [
        ['member-logs', 'Groovix | New Member Logs'], ['member-logs', 'Groovix | User Logs'], ['role-logs', 'Groovix | Role Logs'],
        ['message-logs', 'Groovix | Message Logs'], ['message-logs', 'Groovix | Poll Logs'], ['channel-logs', 'Groovix | Channel Logs'], ['channel-logs', 'Groovix | Thread Logs'],
        ['voice-logs', 'Groovix | Voice Channel Logs'], ['server-logs', 'Groovix | Invite Logs'], ['server-logs', 'Groovix | Webhook Logs'], ['command-logs', 'Groovix | Admin Command Logs'],
      ];
      const seen = [];
      for (const [name, footerText] of expected) {
        const ch = logChannel(name);
        if (!ch) { S.problem(`The #${name} log channel was not created in the Server Logs category.`); continue; }
        const entries = S.messages.get(ch.id).filter(m => m.author.id === BOT_ID && m.embeds.some(e => e.footer && /^@.+ \| [A-Z][a-z]+ Events #\d+ \| /.test(e.footer.text) && e.footer.icon_url && stamped(e)));
        if (!entries.length) S.problem(`#${name} has no entry with the bot avatar and "${footerText}".`);
        else if (!entries.some(m => m.embeds.some(e => /^(<@\d+> [a-z]|Discord did not say who |A message |Discord's AutoMod )/.test(e.description || '')))) S.problem(`No entry in #${name} starts with a sentence saying who did what.`);
        else seen.push(`${footerText.replace('Groovix | ', '')}: ${entries.length}`);
        const everyone = (ch.permission_overwrites || []).find(o => o.id === GUILD_ID);
        if (!everyone || !(BigInt(everyone.deny) & 1024n)) S.problem(`#${name} is not hidden from @everyone.`);
      }
      const text = name => JSON.stringify(S.messages.get(logChannel(name).id).map(m => m.embeds));
      if (logChannel('message-logs')) {
        if (!/this message was edited/.test(text('message-logs')) || !/this message will be deleted/.test(text('message-logs'))) S.problem('The message log is missing the edited or deleted message text.');
        if (/Groovix \| Message Logs[^]*How To Vouch/.test(text('message-logs'))) S.problem('The bot logged its own messages in the message log.');
      }
      if (logChannel('role-logs') && !new RegExp(`Role created[^]*<@${IDS.OWNER}>`).test(text('role-logs'))) S.problem('The role log does not say who created the role.');
      const all = [...S.channels.values()].filter(c => c.parent_id === logsCategory).map(c => c.name);
      const twice = all.filter((n, i) => all.indexOf(n) !== i);
      if (twice.length) S.problem(`Log channels were created twice: ${twice.join(', ')}.`);
      return seen.join(', ');
    });

    await scenario('An admin adds a rule from Discord: the rules message shows it, and reset puts the original back', async () => {
      const rulesText = () => JSON.stringify(messagesIn('RULES_CHANNEL_ID').filter(m => m.author.id === BOT_ID).map(m => m.embeds));
      const modal = { custom_id: 'rules:add:12', components: [['name', '13. No Spoilers'], ['value', '> **13.1** Use spoiler tags for new releases.']].map(([custom_id, value]) => ({ type: 1, components: [{ type: 4, custom_id, value }] })) };
      await settle(send(5, IDS.OWNER, GENERAL, modal), '/rules add form');
      await idle(300);
      const added = /13\. No Spoilers/.test(rulesText()) && /Use spoiler tags for new releases/.test(rulesText());
      if (!added) S.problem('A rule added with /rules add does not appear in the rules message.');
      const panels = messagesIn('RULES_CHANNEL_ID').filter(m => m.author.id === BOT_ID);
      if (panels.length !== 1) S.problem(`Changing the rules left ${panels.length} rules messages; there must be one.`);
      const refused = send(5, IDS.MEMBER, GENERAL, { ...modal, custom_id: 'rules:add:0' });
      await settle(refused, '/rules add form sent by a normal member');
      if (!/Only admins|is for staff/.test((refused.reply || {}).content || '')) S.problem('A normal member was able to change the rules.');
      await settle(send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'rules', type: 1, options: [{ name: 'reset', type: 1, options: [{ name: 'confirm', type: 5, value: true }] }], resolved: {} }), '/rules reset');
      await idle(300);
      if (/No Spoilers/.test(rulesText()) || !/1\. Services With Old Gen/.test(rulesText())) S.problem('/rules reset did not put the original rules back.');
      return `rule shown after adding: ${added ? 'yes' : 'no'}, original back after reset: ${/No Spoilers/.test(rulesText()) ? 'no' : 'yes'}`;
    });

    // --- server recovery ---
    await scenario('Server recovery: a category, its channels and a role are destroyed, and /recovery rebuild makes them again with their permissions and hands the role back', async (trail) => {
      const Recovery = require(path.join(ROOT, 'utils/recovery.js'));
      const Snapshot = require(path.join(ROOT, 'utils/snapshot.js'));
      const guild = S.client.guilds.cache.get(GUILD_ID);
      const role = await guild.roles.create({ name: 'Regular', colors: { primaryColor: 0x00aa88 }, permissions: 1024n });
      const cat = await guild.channels.create({ name: 'lounge', type: 4 });
      const chat = await guild.channels.create({ name: 'lounge-chat', type: 0, parent: cat.id, topic: 'Relax here', permissionOverwrites: [{ id: role.id, type: 0, allow: 2048n, deny: 0n }, { id: GUILD_ID, type: 0, allow: 0n, deny: 1024n }] });
      const pics = await guild.channels.create({ name: 'lounge-pics', type: 0, parent: cat.id });
      await idle(300);
      await guild.members.cache.get(IDS.MEMBER).roles.add(role.id);
      await idle(300);
      trail.push(`  layout saved → ${Snapshot.save(guild, { force: true })}`);
      if (!(Snapshot.latest().members[IDS.MEMBER] || []).includes(role.id)) S.problem('The saved layout does not remember which member holds which role.');
      process.env.SIM_RECOVERY_CHANNEL_ID = chat.id;
      const rolesBefore = S.roles.size; const channelsBefore = S.channels.size;
      // The attack: everything just made is destroyed.
      for (const id of [chat.id, pics.id, cat.id]) { const c = S.channels.get(id); S.channels.delete(id); S.act('ChannelDelete', { ...c }); }
      S.roles.delete(role.id);
      for (const m of S.members.values()) if (m.roles.includes(role.id)) { m.roles = m.roles.filter(r => r !== role.id); }
      S.act('GuildRoleDelete', { guild_id: GUILD_ID, role_id: role.id });
      S.emitMemberUpdate(IDS.MEMBER);
      await idle(300);
      const kept = Snapshot.save(guild);
      trail.push(`  daily save while damaged → ${kept}`);
      if (!/so the saved one was kept/.test(kept) || !Snapshot.latest().channels.some(c => c.id === chat.id)) S.problem(`A save made while roles and channels were missing replaced the good layout: ${kept}`);
      const run = async (userId, confirm) => { const it = send(2, userId, GENERAL, { id: S.snow(), name: 'recovery', type: 1, options: [{ name: 'rebuild', type: 1, options: confirm ? [{ name: 'confirm', type: 5, value: true }] : [] }], resolved: {} }); await settle(it, '/recovery rebuild'); await idle(300); return it; };
      const refused = await run(IDS.MEMBER, true);
      if (!/is for staff/.test((refused.reply || {}).content || '') || S.channels.size !== channelsBefore - 3) S.problem('A normal member could start a rebuild.');
      const look = await run(IDS.OWNER, false);
      trail.push(`  /recovery rebuild → ${describe(look)}`);
      if (!/\*\*1\*\* role\(s\) and \*\*3\*\* channel\(s\)/.test((look.reply || {}).content || '') || S.channels.size !== channelsBefore - 3) S.problem(`Without confirm, /recovery rebuild should only list what is missing (1 role, 3 channels): ${((look.reply || {}).content || '').slice(0, 160)}`);
      const done = await run(IDS.OWNER, true);
      trail.push(`  /recovery rebuild confirm → ${describe(done)}`);
      const byName = name => [...S.channels.values()].find(c => c.name === name);
      const newRole = [...S.roles.values()].find(r => r.name === 'Regular');
      const newCat = byName('lounge'); const newChat = byName('lounge-chat'); const newPics = byName('lounge-pics');
      if (!newRole || !newCat || !newChat || !newPics) { S.problem(`The rebuild did not make everything again: ${((done.reply || {}).content || '').slice(0, 200)}`); return ''; }
      if (S.roles.size !== rolesBefore || S.channels.size !== channelsBefore) S.problem(`The rebuild should make exactly what was lost; roles ${rolesBefore} → ${S.roles.size}, channels ${channelsBefore} → ${S.channels.size}.`);
      if (newRole.color !== 0x00aa88 || newRole.permissions !== '1024') S.problem('The rebuilt role lost its colour or permissions.');
      if (newChat.parent_id !== newCat.id || newPics.parent_id !== newCat.id || newChat.topic !== 'Relax here') S.problem('The rebuilt channels are not inside the rebuilt category, or the topic was lost.');
      const ow = newChat.permission_overwrites;
      if (!ow.some(o => o.id === newRole.id && String(o.allow) === '2048') || !ow.some(o => o.id === GUILD_ID && String(o.deny) === '1024')) S.problem(`The rebuilt channel lost its permissions: ${JSON.stringify(ow)}`);
      if (!S.members.get(IDS.MEMBER).roles.includes(newRole.id)) S.problem('The member who held the destroyed role was not given the rebuilt one.');
      if (process.env.SIM_RECOVERY_CHANNEL_ID !== newChat.id) S.problem('A setting that named the destroyed channel does not point at the rebuilt one.');
      if (require(path.join(ROOT, 'utils/protect.js')).raidActive(GUILD_ID)) S.problem('The bot\'s own rebuild set off raid mode.');
      const again = await run(IDS.OWNER, true);
      if (!/Nothing is missing/.test((again.reply || {}).content || '') || S.channels.size !== channelsBefore) S.problem('Running the rebuild a second time made things twice.');
      delete process.env.SIM_RECOVERY_CHANNEL_ID;
      if (!Recovery.state().map[chat.id]) S.problem('The old-to-new ID list was not saved.');
      return `1 role and 3 channels destroyed and made again; permissions, topic and the member's role are back; a second run made nothing`;
    });
    await scenario('Server recovery: a new member must approve Groovix to finish verifying, the wrong account and a forged link are refused, and /recovery addmembers brings an approved member back without a raid alarm or a welcome', async (trail) => {
      const Recovery = require(path.join(ROOT, 'utils/recovery.js'));
      const guild = S.client.guilds.cache.get(GUILD_ID);
      const APPROVER = '100000000000020000';
      const port = 20000 + Math.floor(Math.random() * 20000);
      Object.assign(process.env, { CLIENT_SECRET: 'sim-client-secret', VERIFY_APPROVAL: 'required', WEB_PORT: String(port), RECOVERY_URL: `http://127.0.0.1:${port}` });
      const real = { grant: Recovery.net.grant, me: Recovery.net.me };
      let signedInAs = APPROVER;
      Recovery.net.grant = async params => (params.grant_type === 'authorization_code' && params.code !== 'good-code' ? Promise.reject(new Error('invalid code')) : { access_token: `pass-${APPROVER}`, refresh_token: 'refresh-1', expires_in: 604800, scope: 'identify guilds.join' });
      Recovery.net.me = async () => ({ id: signedInAs });
      try {
        Recovery.startServer(S.client);
        await until(() => Recovery.webStatus().listening);
        if (!await Recovery.reachable({ fresh: true })) S.problem('The bot could not load its own approval page.');
        S.user(APPROVER, 'approver'); S.join(APPROVER);
        await until(() => (S.members.get(APPROVER) || { roles: [] }).roles.includes(process.env.UNVERIFIED_ROLE_ID));
        const panel = panelIn('VERIFY_CHANNEL_ID');
        const start = send(3, APPROVER, panel.channel_id, { custom_id: 'vf:start', component_type: 2 }, panel);
        await settle(start, 'Verify');
        const { CHOICES } = require(path.join(ROOT, 'utils/verify.js'));
        const asked = start.reply.content.match(/press the \*\*(.+?)\*\*/)[1];
        const right = start.reply.components[0].components.find(b => b.emoji && b.emoji.name === CHOICES.find(c => c[1] === asked)[0]);
        const pick = send(3, APPROVER, panel.channel_id, { custom_id: right.custom_id, component_type: 2 }, start.reply);
        await settle(pick, 'Verify ➜ right emoji');
        trail.push(`  right emoji → ${describe(pick)}`);
        // v1.7.0: verifying shows no Approve button, only an optional pointer. The link itself is the one on the approval message.
        if (((pick.reply || {}).components || []).length || !/Optional/.test(String((pick.reply || {}).content || ''))) S.problem(`After the check the member should see no Approve button, only the optional pointer: ${describe(pick)}`);
        const link = require(path.join(ROOT, 'utils/recovery.js')).approvalRow(client, APPROVER, GUILD_ID, 'l').toJSON().components[0];
        if (!link || link.style !== 5 || link.label !== 'Approve Groovix') { S.problem('The approval message has no Approve Groovix link button.'); return ''; }
        const url = new URL(link.url);
        if (url.origin + url.pathname !== 'https://discord.com/oauth2/authorize' || url.searchParams.get('scope') !== 'identify guilds.join' || url.searchParams.get('redirect_uri') !== `http://127.0.0.1:${port}/callback` || url.searchParams.get('response_type') !== 'code') S.problem(`The approval link is wrong: ${link.url}`);
        if (/sim-client-secret/.test(link.url)) S.problem('The approval link contains the client secret.');
        // v1.6.6: approval is never a condition. The member is verified the moment the check is passed.
        if (!S.members.get(APPROVER).roles.includes(process.env.MEMBER_ROLE_ID) || S.members.get(APPROVER).roles.includes(process.env.UNVERIFIED_ROLE_ID)) S.problem('Passing the check should give the Member role at once, before any approval.');
        const visit = async (query) => { const res = await fetch(`http://127.0.0.1:${port}/callback?${new URLSearchParams(query)}`); return { status: res.status, text: await res.text() }; };
        const state = url.searchParams.get('state');
        const forged = await visit({ code: 'good-code', state: state.replace(APPROVER, IDS.OUTSIDER) });
        if (forged.status !== 400 || !/run out/.test(forged.text) || Recovery.approved(IDS.OUTSIDER)) S.problem('A forged approval link was accepted.');
        signedInAs = IDS.OUTSIDER;
        const wrong = await visit({ code: 'good-code', state });
        if (!/Wrong Discord account/.test(wrong.text) || Recovery.approved(APPROVER)) S.problem('An approval from a different Discord account was accepted.');
        signedInAs = APPROVER;
        const badCode = await visit({ code: 'stolen', state });
        if (badCode.status !== 502 || Recovery.approved(APPROVER)) S.problem('An approval Discord did not confirm was saved.');
        const ok = await visit({ code: 'good-code', state });
        await idle(300);
        trail.push(`  approval page → ${ok.status} ${(ok.text.match(/<h1>(.*?)<\/h1>/) || [])[1]}`);
        const roles = S.members.get(APPROVER).roles;
        if (ok.status !== 200) S.problem(`The approval page should load after approving: ${ok.status}`);
        if (!roles.includes(process.env.MEMBER_ROLE_ID) || roles.includes(process.env.UNVERIFIED_ROLE_ID)) S.problem('After approving, the member should hold Member and no longer Unverified.');
        if (!Recovery.approved(APPROVER)) S.problem('The approval was not saved.');
        const file = fs.readFileSync(path.join(process.env.DATA_DIR, 'recoverytokens.json'), 'utf8');
        if (file.includes(`pass-${APPROVER}`) || file.includes('refresh-1')) S.problem('The member\'s pass is saved as readable text.');
        if (require(path.join(ROOT, 'utils/store.js')).NAMES.includes('recoverytokens')) S.problem('Members\' passes would be copied into the Discord backup.');
        // The member is gone (server lost), then added back.
        S.removeMember(APPROVER);
        await idle(400);
        const welcomes = messagesIn('WELCOME_CHANNEL_ID').length;
        const cmd = confirm => send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'recovery', type: 1, options: [{ name: 'addmembers', type: 1, options: confirm ? [{ name: 'confirm', type: 5, value: true }] : [] }], resolved: {} });
        const mod = send(2, IDS.MOD, GENERAL, { id: S.snow(), name: 'recovery', type: 1, options: [{ name: 'addmembers', type: 1, options: [{ name: 'confirm', type: 5, value: true }] }], resolved: {} });
        await settle(mod, '/recovery addmembers as a moderator');
        if (S.members.has(APPROVER)) S.problem('Someone other than the owner could add members back.');
        const look = cmd(false); await settle(look, '/recovery addmembers');
        if (!/\*\*1\*\* member\(s\) have approved/.test((look.reply || {}).content || '') || S.members.has(APPROVER)) S.problem(`Without confirm, /recovery addmembers should only say how many: ${((look.reply || {}).content || '').slice(0, 120)}`);
        const add = cmd(true); await settle(add, '/recovery addmembers confirm'); await idle(500);
        trail.push(`  /recovery addmembers confirm → ${describe(add)}`);
        const back = S.members.get(APPROVER);
        if (!back || !back.roles.includes(process.env.MEMBER_ROLE_ID) || back.roles.includes(process.env.UNVERIFIED_ROLE_ID)) S.problem(`The approved member should be back with the Member role: ${JSON.stringify(back && back.roles)}`);
        if (!/Added \*\*1\*\* member/.test((add.reply || {}).content || '')) S.problem(`/recovery addmembers should report one member added: ${((add.reply || {}).content || '').slice(0, 160)}`);
        if (messagesIn('WELCOME_CHANNEL_ID').length !== welcomes) S.problem('A member added back by the bot got a welcome message.');
        if (require(path.join(ROOT, 'utils/protect.js')).raidActive(GUILD_ID)) S.problem('Adding members back set off raid mode.');
        const status = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'recovery', type: 1, options: [{ name: 'status', type: 1, options: [] }], resolved: {} });
        await settle(status, '/recovery status');
        const shown = JSON.stringify((status.reply || {}).embeds || []);
        if (!/Approval page\*\* is running/.test(shown) || !/\*\*1\*\* member\(s\) have approved/.test(shown) || !/Groovix \| Recovery/.test(shown) || /sim-client-secret/.test(shown)) S.problem(`/recovery status is wrong: ${shown.slice(0, 300)}`);
        return 'approval needed before Member; forged link, wrong account and unconfirmed approval refused; the pass is saved locked; the member was added back with Member, no welcome, no raid alarm';
      } finally {
        Recovery.net.grant = real.grant; Recovery.net.me = real.me;
        await Recovery.stopServer();
        for (const k of ['CLIENT_SECRET', 'VERIFY_APPROVAL', 'WEB_PORT', 'RECOVERY_URL']) delete process.env[k];
        Recovery.holdGuards(GUILD_ID, 0);
      }
    });

    await scenario('Backup server: the owner saves the invite, sees the message first, and /recovery notify sends every member one private message with the link, once', async (trail) => {
      const run = async (userId, sub, options = []) => { const it = send(2, userId, GENERAL, { id: S.snow(), name: 'recovery', type: 1, options: [{ name: sub, type: 1, options }], resolved: {} }); await settle(it, `/recovery ${sub}`); await idle(300); return it; };
      const text = it => (it.reply || {}).content || '';
      const LINK = 'https://discord.gg/ogbackup';
      process.env.RECOVERY_NOTIFY_PAUSE_MS = '0';
      S.dmMessages = new Map(); // private messages from earlier steps (/warn tells the member privately) are not counted here
      const dms = () => [...(S.dmMessages || new Map()).values()].flat().length;
      const early = await run(IDS.OWNER, 'notify', [{ name: 'confirm', type: 5, value: true }]);
      if (!/No backup server link is saved/.test(text(early)) || dms()) S.problem('Without a saved link, /recovery notify must send nothing.');
      const mod = await run(IDS.MOD, 'backup', [{ name: 'link', type: 3, value: LINK }]);
      const bad = await run(IDS.OWNER, 'backup', [{ name: 'link', type: 3, value: 'https://free-nitro.example/discord.gg/x' }]);
      if (!/not a Discord invite link/.test(text(bad))) S.problem(`A link that is not a Discord invite was accepted: ${text(bad).slice(0, 100)}`);
      if (/Saved/.test(text(mod))) S.problem('Someone other than the owner could set the backup server link.');
      const saved = await run(IDS.OWNER, 'backup', [{ name: 'link', type: 3, value: LINK }]);
      trail.push(`  /recovery backup → ${describe(saved)}`);
      if (!text(saved).includes(LINK)) S.problem('/recovery backup did not save the link.');
      const look = await run(IDS.OWNER, 'notify', [{ name: 'message', type: 3, value: 'See you there!' }]);
      trail.push(`  /recovery notify → ${describe(look)}`);
      const preview = ((look.reply || {}).embeds || [])[0];
      if (!preview || !preview.description.includes(LINK) || !preview.description.includes('See you there!') || dms()) S.problem('Without confirm, /recovery notify should show the message and send nothing.');
      const modSend = await run(IDS.MOD, 'notify', [{ name: 'confirm', type: 5, value: true }]);
      if (dms() || !/Only the server owner|Only admins/.test(text(modSend))) S.problem('Someone other than the owner could message every member.');
      S.dmClosed = new Set([IDS.TARGET]);
      const people = [...S.members.values()].filter(m => !m.user.bot).map(m => m.user.id);
      const sent = await run(IDS.OWNER, 'notify', [{ name: 'message', type: 3, value: 'See you there!' }, { name: 'confirm', type: 5, value: true }]);
      trail.push(`  /recovery notify confirm → ${describe(sent)}`);
      const got = id => (S.dmMessages.get(id) || []);
      for (const id of people) {
        if (id === IDS.TARGET) { if (got(id).length) S.problem('A member with private messages closed was marked as reached.'); continue; }
        if (got(id).length !== 1) { S.problem(`${S.users.get(id).username} got ${got(id).length} private messages; it must be one.`); continue; }
        const e = got(id)[0].embeds[0]; const button = got(id)[0].components[0].components[0];
        if (!e.description.includes(LINK) || button.url !== LINK || button.style !== 5) S.problem('The private message does not carry the backup server link and button.');
        if (label(e.footer) !== 'Groovix | Notice' || !stamped(e) || !e.footer.icon_url) S.problem(`The private message footer should read "Groovix | Notice | date time": "${(e.footer || {}).text}"`);
      }
      for (const [id, list] of S.dmMessages) if (S.users.get(id).bot && list.length) S.problem('A bot was sent the backup server link.');
      if (!new RegExp(`\\*\\*${people.length - 1}\\*\\* member`).test(text(sent)) || !/closed or no shared server\): 1\./.test(text(sent))) S.problem(`The result should say ${people.length - 1} sent and 1 not reached: ${text(sent).slice(0, 200)}`);
      const total = dms();
      const again = await run(IDS.OWNER, 'notify', [{ name: 'confirm', type: 5, value: true }]);
      if (dms() !== total + 0 && dms() !== total) S.problem('Running /recovery notify again wrote to members a second time.');
      if (dms() !== total) S.problem(`A second /recovery notify sent ${dms() - total} more message(s).`);
      trail.push(`  /recovery notify confirm (again) → ${describe(again)}`);
      await run(IDS.OWNER, 'backup', [{ name: 'link', type: 3, value: 'off' }]);
      delete process.env.RECOVERY_NOTIFY_PAUSE_MS; S.dmClosed = new Set();
      return `${people.length - 1} members got one private message with ${LINK}; 1 with closed messages was counted; a second run sent nothing`;
    });

    // --- timeout appeals ---
    await scenario('Timeout appeals: a timed-out member gets a private message, appeals from there, a member cannot answer it, and a moderator approves it with a reason, which lifts the timeout', async (trail) => {
      tidy(); S.dmClosed = new Set();
      const WHO = IDS.MEMBER;
      const got = () => (S.dmMessages && S.dmMessages.get(WHO)) || [];
      const before = got().length;
      const all = () => [...S.channels.values()].flatMap(c => S.messages.get(c.id) || []);
      // A private-message interaction: no server, the user instead of a member.
      const sendDm = (type, data, source) => {
        const token = `itk${S.snow()}`; const id = S.snow();
        const dmId = [...S.dms].find(([, u]) => u === WHO)[0];
        const it = { id, type, channelId: dmId, at: Date.now(), source: source || null };
        S.interactions.set(token, it);
        S.act('InteractionCreate', { id, application_id: BOT_ID, type, token, version: 1, channel_id: dmId, channel: { id: dmId, type: 1, recipients: [{ ...S.users.get(WHO) }] },
          user: { ...S.users.get(WHO) }, data, locale: 'en-GB', entitlements: [], authorizing_integration_owners: { 1: WHO }, context: 1, ...(source ? { message: { ...source } } : {}) });
        return it;
      };
      const timeout = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'timeout', type: 1, options: [{ name: 'target', type: 6, value: WHO }, { name: 'duration', type: 3, value: '3600' }, { name: 'reason', type: 3, value: 'Arguing with a hoster' }],
        resolved: { users: { [WHO]: { ...S.users.get(WHO) } }, members: { [WHO]: noUser(S.members.get(WHO)) } } });
      await settle(timeout, '/timeout'); await idle(400);
      await until(() => got().length > before, 5000);
      const offer = got()[got().length - 1];
      if (!S.members.get(WHO).communication_disabled_until) { S.problem(`/timeout did not time the member out: ${describe(timeout)}`); return ''; }
      if (!offer || got().length !== before + 1) { S.problem(`A timed-out member should get exactly one private message with an Appeal button; got ${got().length - before}.`); return ''; }
      const e = offer.embeds[0]; const button = offer.components[0].components[0];
      trail.push(`  private message → "${e.title}" with button "${button.label}"`);
      if (!/Arguing with a hoster/.test(e.description)) S.problem(`The private message should carry the reason for the timeout: ${String(e.description).slice(0, 200)}`);
      if (label(e.footer) !== 'Groovix | Appeals' || !stamped(e)) S.problem(`The appeal message footer should read "Groovix | Appeals | date time": "${(e.footer || {}).text}"`);
      const pressed = sendDm(3, { custom_id: button.custom_id, component_type: 2 }, offer); await settle(pressed, 'Appeal button');
      if (!pressed.modal) { S.problem(`The Appeal button should open a form: ${describe(pressed)}`); return ''; }
      trail.push(`  Appeal → ${describe(pressed)}`);
      const formData = text => ({ custom_id: pressed.modal.custom_id, components: [{ type: 1, components: [{ type: 4, custom_id: 'text', value: text }] }] });
      const sent = sendDm(5, formData('We disagreed about a price, I was rude and I am sorry. It will not happen again.')); await settle(sent, 'Appeal form'); await idle(400);
      trail.push(`  form sent → ${describe(sent)}`);
      const staffMessage = () => all().find(m => m.author.id === BOT_ID && m.embeds[0] && /^Timeout appeal #\d+$/.test(m.embeds[0].title || ''));
      const posted = staffMessage();
      if (!posted) { S.problem('The appeal was not posted for staff.'); return ''; }
      const where = S.channels.get(posted.channel_id);
      const field = name => (posted.embeds[0].fields.find(f => f.name === name) || {}).value || '';
      if (!/disagreed about a price/.test(field('Their explanation')) || !/Arguing with a hoster/.test(field('Reason for the timeout')) || !field('Timed out by').includes(IDS.OWNER)) S.problem(`The staff message should show the explanation, the reason and who gave the timeout: ${JSON.stringify(posted.embeds[0].fields).slice(0, 400)}`);
      if (posted.components[0].components.map(c => c.label).join(',') !== 'Approve,Deny,History') S.problem('The staff message needs Approve, Deny and History buttons.');
      const again = sendDm(3, { custom_id: button.custom_id, component_type: 2 }, offer); await settle(again, 'Appeal button (again)');
      if (again.modal || !/already sent appeal/.test((again.reply || {}).content || '')) S.problem('A second appeal for the same timeout must be refused.');
      const idOf = l => posted.components[0].components.find(c => c.label === l).custom_id;
      const nosy = send(3, IDS.HOSTER, where.id, { custom_id: idOf('Approve'), component_type: 2 }, posted); await settle(nosy, 'Approve as a hoster');
      if (nosy.modal || !/answered by staff/.test((nosy.reply || {}).content || '')) S.problem('Someone who is not staff could answer an appeal.');
      const history = send(3, IDS.MOD, where.id, { custom_id: idOf('History'), component_type: 2 }, posted); await settle(history, 'History');
      trail.push(`  History → ${describe(history)}`);
      const ask = send(3, IDS.MOD, where.id, { custom_id: idOf('Approve'), component_type: 2 }, posted); await settle(ask, 'Approve');
      if (!ask.modal) { S.problem(`Approve should ask for a reason: ${describe(ask)}`); return ''; }
      const dmsBefore = got().length;
      const done = send(5, IDS.MOD, where.id, { custom_id: ask.modal.custom_id, components: [{ type: 1, components: [{ type: 4, custom_id: 'reason', value: 'Apologised, first time' }] }] }, posted);
      await settle(done, 'Approve form'); await idle(500);
      trail.push(`  Approve → ${describe(done)}`);
      if (S.members.get(WHO).communication_disabled_until) S.problem('Approving the appeal did not lift the timeout.');
      const after = staffMessage();
      if (!after.components[0].components.slice(0, 2).every(c => c.disabled)) S.problem('Approve and Deny should be switched off once the appeal is answered.');
      if (!/Approved: timeout lifted/.test(after.embeds[0].description)) S.problem('The staff message should show the appeal as approved.');
      const told = got()[got().length - 1];
      if (got().length !== dmsBefore + 1 || !/approved/.test(told.embeds[0].title) || !/Apologised, first time/.test(told.embeds[0].description)) S.problem('The member should be told the outcome and the staff note in a private message.');
      const logged = all().some(m => m.author.id === BOT_ID && (m.embeds || []).some(x => /Appeal #\d+ approved: timeout lifted/.test(x.title || '') && JSON.stringify(x.fields || []).includes('Apologised, first time')));
      if (!logged) S.problem('The approval and its reason were not logged.');
      const list = send(2, IDS.MOD, GENERAL, { id: S.snow(), name: 'appeals', type: 1, options: [{ name: 'list', type: 1, options: [{ name: 'user', type: 6, value: WHO }] }], resolved: { users: { [WHO]: { ...S.users.get(WHO) } } } });
      await settle(list, '/appeals list');
      if (!/Approved: timeout lifted/.test(((list.reply || {}).embeds || [{}])[0].description || '')) S.problem('/appeals list should show the answered appeal for that member.');
      return `private message with the reason, form sent, posted in #${where.name}, hoster refused, moderator approved with a reason: timeout lifted, member told, logged`;
    });

    await scenario('/appeals channel: a moderator tests the review channel, a channel members can see is refused, a hidden one is saved after a real test post, and the change is logged', async (trail) => {
      tidy();
      const A = require('../../utils/appeals');
      const run = async (who, options, resolved) => { const it = send(2, who, GENERAL, { id: S.snow(), name: 'appeals', type: 1, options: [{ name: 'channel', type: 1, options }], ...(resolved ? { resolved } : {}) }); await settle(it, '/appeals channel'); await idle(300); return it; };
      const text = it => String((it.reply || {}).content || '');
      const leftovers = () => [...S.messages.values()].flat().filter(m => m.embeds && m.embeds[0] && m.embeds[0].title === 'Appeal channel test').length;
      const pick = id => [[{ name: 'channel', type: 7, value: id }, { name: 'reason', type: 3, value: 'Moving appeals' }], { channels: { [id]: { ...S.channels.get(id), permissions: String(ALL) } } }];
      const before = A.channelId();
      const nosy = await run(IDS.HOSTER, []);
      if (/Test passed|Saved/.test(text(nosy))) S.problem('Someone who is not staff could use /appeals channel.');
      const check = await run(IDS.MOD, []);
      trail.push(`  /appeals channel → ${text(check).slice(0, 160)}`);
      if (!/Test passed in <#\d+>: I posted a message with buttons, changed it, removed it\./.test(text(check)) || !check.ephemeral) S.problem(`/appeals channel should test the current channel and answer privately: ${text(check).slice(0, 200)}`);
      if (leftovers()) S.problem('The appeal channel test message was left behind.');
      const open = await run(IDS.MOD, ...pick(GENERAL));
      trail.push(`  channel:#general → ${text(open).slice(0, 160)}`);
      if (!/Nothing was changed/.test(text(open)) || A.channelId() !== before) S.problem(`A channel every member can see must be refused: ${text(open).slice(0, 200)}`);
      const hidden = process.env.DETECT_LOG_CHANNEL_ID;
      const raw = S.channels.get(hidden); const keep = raw.permission_overwrites;
      raw.permission_overwrites = [{ id: GUILD_ID, type: 0, allow: '0', deny: '1024' }]; S.act('ChannelUpdate', { ...raw }); await idle(200);
      const saved = await run(IDS.MOD, ...pick(hidden));
      trail.push(`  channel:#${raw.name} → ${text(saved).slice(0, 200)}`);
      if (!/\*\*Saved\.\*\*/.test(text(saved)) || A.channelId() !== hidden) S.problem(`A hidden channel that passes the test should be saved: ${text(saved).slice(0, 240)}`);
      if (leftovers()) S.problem('The appeal channel test message was left behind in the new channel.');
      if ((await A.staffChannel(client.guilds.cache.get(GUILD_ID))).id !== hidden) S.problem('New appeals would not go to the chosen channel.');
      const logged = [...S.messages.values()].flat().some(m => m.author.id === BOT_ID && (m.embeds || []).some(x => x.title === 'Appeal review channel changed' && JSON.stringify(x.fields || []).includes('Moving appeals')));
      if (!logged) S.problem('The appeal channel change and its reason were not logged.');
      const audit = require('../../utils/settingsAudit').list({ area: 'Appeals' })[0];
      if (!audit || audit.after !== hidden || audit.by !== IDS.MOD) S.problem('The appeal channel change is missing from the settings audit log.');
      A.setChannel(null); raw.permission_overwrites = keep; S.act('ChannelUpdate', { ...raw }); await idle(200);
      return 'hoster refused, current channel tested with a real post, #general refused, hidden channel saved, logged and in the audit log';
    });

    await scenario('Server statistics update the five existing counters without changing member roles',async()=>{
      const guild=client.guilds.cache.get(GUILD_ID), Stats=require('../../utils/serverStats');
      const before=JSON.stringify([...S.members.values()].map(m=>[m.user.id,m.roles]));
      await Stats.refresh(guild); await idle(200);
      const expected=Stats.counts(guild.members.cache);
      for (const d of Stats.definitions()) { const ch=S.channels.get(d.channel);if(ch?.name!==`${d.label}: ${expected[d.key]}`) S.problem(`Statistics ${d.key} did not update.`); }
      if(before!==JSON.stringify([...S.members.values()].map(m=>[m.user.id,m.roles]))) S.problem('Statistics changed role membership.');
      return 'all five existing channels updated; roles unchanged';
    });
    await scenario('Hoster icons apply to the three named roles without moving members; the panel is kept once',async()=>{
      const H=require('../../utils/hosterIcons'),guild=client.guilds.cache.get(GUILD_ID);
      const before=JSON.stringify([...S.members.values()].map(m=>[m.user.id,m.roles]));
      await H.ensureIcons(guild);await H.ensurePanel(guild);await H.ensurePanel(guild);await idle(200);
      for(const d of H.definitions)if(!guild.roles.cache.get(d.roleId)?.icon)S.problem(`${d.name} hoster icon not applied.`);
      if(before!==JSON.stringify([...S.members.values()].map(m=>[m.user.id,m.roles])))S.problem('Hoster icon setup changed members.');
      const panels=(S.messages.get(H.channelId())||[]).filter(m=>m.author.id===BOT_ID&&m.embeds.some(e=>e.title==='Hoster Roles'));
      if(panels.length!==1)S.problem(`Expected one Hoster Roles panel, got ${panels.length}.`);
      return 'three roles have their icons; one read-only message; member roles unchanged';
    });
    await scenario('Hoster Roles buttons: a member is refused, a hoster takes Cipher and clears it again', async () => {
      const H = require('../../utils/hosterIcons');
      const panel = () => (S.messages.get(H.channelId()) || []).filter(m => m.author.id === BOT_ID && m.embeds.some(e => e.title === 'Hoster Roles')).at(-1);
      const labels = panel().components[0].components.map(c => c.label);
      if (labels.join(',') !== 'Cipher,xbG,XBLX') S.problem(`The Hoster Roles buttons should be Cipher, xbG and XBLX with no Clear Roles; they are "${labels.join(', ')}".`);
      const press = async (userId, id) => { const it = send(3, userId, H.channelId(), { custom_id: id, component_type: 2 }, panel()); await settle(it, `Hoster Roles button ${id}`); await idle(200); return String((it.reply && it.reply.content) || ''); };
      const cipher = H.definitions.find(d => d.name === 'Cipher').roleId;
      const refused = await press(IDS.MEMBER, 'hr:cipher');
      if (!/Hosters only/.test(refused) || S.members.get(IDS.MEMBER).roles.includes(cipher)) S.problem(`A member who is not a hoster was not refused: ${refused.slice(0, 120)}`);
      const added = await press(IDS.HOSTER, 'hr:cipher');
      if (!/Added/.test(added) || !S.members.get(IDS.HOSTER).roles.includes(cipher)) S.problem(`A hoster could not take the Cipher role: ${added.slice(0, 120)}`);
      const cleared = await press(IDS.HOSTER, 'hr:cipher');
      if (!/Removed/.test(cleared) || S.members.get(IDS.HOSTER).roles.includes(cipher)) S.problem(`Pressing Cipher again did not take the role off: ${cleared.slice(0, 120)}`);
      return 'member refused; hoster added Cipher, then pressed it again to take it off';
    });
    await scenario('A member posts a link: removed at once, a private warning to them alone, no timeout, and a Link entry in Threat Defence', async () => {
      const log = [...S.channels.values()].find(c => c.name === 'threat-defence');
      const warnings = () => [...(S.dmMessages || new Map()).values()].flat().filter(m => m.author.id === BOT_ID && m.embeds.some(e => e.footer && /^Groovix \| Link Guard/.test(e.footer.text)));
      const before = warnings().length; const mutedBefore = S.members.get(IDS.MEMBER).communication_disabled_until;
      const msg = S.userMessage(GENERAL, IDS.MEMBER, 'cheap accounts at https://example.com/shop');
      await until(() => warnings().length > before);
      await idle(300);
      if ((S.messages.get(GENERAL) || []).some(m => m.id === msg.id)) S.problem('The message with the link was not removed.');
      const warning = warnings().at(-1);
      const text = warning ? warning.embeds[0].description.split('\n')[0] : '';
      if ((S.messages.get(GENERAL) || []).some(m => m.author.id === BOT_ID && (m.embeds || []).some(e => e.footer && /^Groovix \| Link Guard/.test(e.footer.text)))) S.problem('The link warning was shown in the channel; it should go to the member alone.');
      const lines = require('../../utils/rotation').list('link-warnings').map(l => l.replaceAll('{user}', `<@${IDS.MEMBER}>`));
      if (!lines.includes(text)) S.problem(`The warning is not one of the 50 lines: "${text}".`);
      if (S.members.get(IDS.MEMBER).communication_disabled_until !== mutedBefore) S.problem('The member was timed out for one link; the first link is a warning only.');
      const entry = log && [...(S.messages.get(log.id) || [])].reverse().map(m => (m.embeds || [])[0]).find(e => e && e.title === 'Link removed');
      if (!entry) S.problem('Threat Defence has no "Link removed" entry.');
      else if (!/^Groovix \| Server Defence #\d{3} \| /.test(entry.footer.text)) S.problem(`The link entry should carry the Server Defence number; the footer is "${entry.footer.text}".`);
      const gif = S.userMessage(GENERAL, IDS.MEMBER, 'https://tenor.com/view/happy-cat-12345');
      const staff = S.userMessage(GENERAL, IDS.MOD, 'the guide is at https://example.com/guide');
      await sleep(600); await idle(200);
      for (const [m, who] of [[gif, 'A GIF from the GIF picker'], [staff, 'A link from a moderator']]) if (!(S.messages.get(GENERAL) || []).some(x => x.id === m.id)) S.problem(`${who} was removed.`);
      const Logbook = require(path.join(ROOT, 'utils/logbook.js'));
      S.linkEvent = Logbook.label('Link', Logbook.current('security', 'Link'));
      return `removed, warned with "${text.slice(0, 60)}…", no timeout`;
    });
    await scenario('/logs search finds the link entry by type and by user, and /logs counters lists the counts', async () => {
      const run = async (options) => { const it = send(2, IDS.OWNER, GENERAL, { id: S.snow(), name: 'logs', type: 1, options, resolved: { users: { [IDS.MEMBER]: S.users.get(IDS.MEMBER) } } }); await settle(it, '/logs'); await idle(150); return `${(it.reply && it.reply.content) || ''} ${JSON.stringify((it.reply && it.reply.embeds) || [])}`; };
      const byType = await run([{ name: 'search', type: 1, options: [{ name: 'type', type: 3, value: 'Link' }, { name: 'from', type: 3, value: 'today' }] }]);
      if (!byType.includes(S.linkEvent)) S.problem(`/logs search type:Link did not list the link entry: ${byType.slice(0, 200)}`);
      const byUser = await run([{ name: 'search', type: 1, options: [{ name: 'user', type: 6, value: IDS.MEMBER }, { name: 'type', type: 3, value: 'Link' }] }]);
      if (!byUser.includes(S.linkEvent)) S.problem('/logs search by user did not list the link entry.');
      const none = await run([{ name: 'search', type: 1, options: [{ name: 'type', type: 3, value: 'Link' }, { name: 'to', type: 3, value: '01/01/2020' }] }]);
      if (!/Nothing logged matches/.test(none)) S.problem('/logs search with an old time range should find nothing.');
      const counters = await run([{ name: 'counters', type: 1, options: [] }]);
      if (!counters.includes(`**Link:** ${Number(S.linkEvent.split('#')[1])}`)) S.problem(`/logs counters does not show the Link count: ${counters.slice(0, 200)}`);
      const member = send(2, IDS.TARGET, GENERAL, { id: S.snow(), name: 'logs', type: 1, options: [{ name: 'counters', type: 1, options: [] }], resolved: {} }); await settle(member, '/logs as a member');
      if (!/is for staff/.test(String(member.reply && member.reply.content))) S.problem('A member could open /logs.');
      return 'found by type and user; empty for an old range; counters listed; members refused';
    });
    await scenario('Ticket Support channel: a member who writes there gets one of the 50 replies; a moderator gets none', async () => {
      const ch = process.env.TICKET_SUPPORT_CHANNEL_ID;
      const replies = () => (S.messages.get(ch) || []).filter(m => m.author.id === BOT_ID);
      S.userMessage(ch, IDS.MEMBER, 'hello, how do I order?');
      await until(() => replies().length > 0);
      const text = replies().at(-1).embeds[0].description.split('\n\n')[0];
      const lines = require('../../utils/rotation').list('ticket-support-replies').map(l => l.replaceAll('{panel}', `<#${process.env.TICKET_PANEL_CHANNEL_ID}>`));
      if (!lines.includes(text)) S.problem(`The reply is not one of the 50 lines: "${text}".`);
      S.userMessage(ch, IDS.MEMBER, 'anyone?'); S.userMessage(ch, IDS.MOD, 'I will take a look');
      await sleep(600); await idle(200);
      if (replies().length !== 1) S.problem(`One reply a minute per member and none for staff; found ${replies().length}.`);
      return `"${text.slice(0, 70)}…"`;
    });
    await scenario('Scam drill: a crypto scam is removed and the sender timed out for a day, the same message in two channels is removed everywhere, a moderator is left alone, and Threat Defence carries its overview', async () => {
      const SCAMMER = '100000000000027000'; const CROSSER = '100000000000028000';
      S.user(SCAMMER, 'scammer'); S.member(SCAMMER, [process.env.MEMBER_ROLE_ID]);
      S.user(CROSSER, 'crosser'); S.member(CROSSER, [process.env.MEMBER_ROLE_ID]);
      const defence = () => messagesIn('THREAT_DEFENCE_CHANNEL_ID');
      const titled = title => defence().some(m => (m.embeds[0] || {}).title === title);
      const gone = (channelId, msg) => !(S.messages.get(channelId) || []).some(m => m.id === msg.id);
      const hoursOut = (id) => { const t = S.members.get(id).communication_disabled_until; return t ? (new Date(t) - Date.now()) / 3600000 : 0; };
      const scam = S.userMessage(GENERAL, SCAMMER, `hey <@${IDS.MEMBER}> free crypto airdrop, claim your bonus at https://airdrop-claims.example/now`);
      await until(() => titled('Scam removed'));
      await idle(300);
      if (!gone(GENERAL, scam)) S.problem('The scam was not removed.');
      if (hoursOut(SCAMMER) < 23 || hoursOut(SCAMMER) > 25) S.problem(`The scammer should be timed out for a day; it is ${hoursOut(SCAMMER).toFixed(1)} hours.`);
      const told = ((S.dmMessages || new Map()).get(SCAMMER) || []).some(m => /removed as a scam/.test(JSON.stringify(m.embeds)));
      if (!told) S.problem('The scammer was not told in a private message.');
      const same = `everyone look at this <@${IDS.MEMBER}> right now please`;
      const one = S.userMessage(GENERAL, CROSSER, same);
      await sleep(300);
      const two = S.userMessage(process.env.MEMES_CHANNEL_ID, CROSSER, same);
      await until(() => titled('Cross-channel spam stopped'));
      await idle(300);
      if (!gone(GENERAL, one) || !gone(process.env.MEMES_CHANNEL_ID, two)) S.problem('A copy of the cross-posted message was left in a channel.');
      if (hoursOut(CROSSER) < 0.9 || hoursOut(CROSSER) > 1.1) S.problem(`Cross-posting should be a one hour timeout; it is ${hoursOut(CROSSER).toFixed(1)} hours.`);
      const staff = S.userMessage(GENERAL, IDS.MOD, 'testing: free crypto airdrop, claim at https://airdrop-claims.example/now');
      await sleep(600); await idle(200);
      if (gone(GENERAL, staff)) S.problem('A moderator\'s message with a link was removed; staff are never checked.');
      const panel = defence().find(m => m.author.id === BOT_ID && /__Threat Defence__/.test((m.embeds[0] || {}).description || ''));
      if (!panel) S.problem('The Threat Defence overview message is missing.');
      else if (!/^Groovix \| Server Defence #\d{3} \| /.test(panel.embeds.at(-1).footer.text)) S.problem(`The overview footer should read Groovix | Server Defence #N | time; it is "${panel.embeds.at(-1).footer.text}".`);
      const numbered = defence().filter(m => m.embeds[0] && /^Groovix \| Server Defence #\d{3} \| /.test((m.embeds[0].footer || {}).text || '')).length;
      return `scam removed (${hoursOut(SCAMMER).toFixed(0)}h timeout), cross-post removed in 2 channels, moderator untouched, ${numbered} numbered entries in Threat Defence`;
    });
    await scenario('Saved protection controls: admin changes link limits, member is timed out at that limit, moderators review warnings/removals/timeouts and bans privately', async () => {
      const REVIEWED = '100000000000029000';
      S.user(REVIEWED, 'reviewed-member'); S.member(REVIEWED, [process.env.MEMBER_ROLE_ID]);
      const security = async (who, sub, setting, value) => {
        const options = setting ? [{ name: 'setting', type: 3, value: setting }, ...(value !== undefined ? [{ name: 'value', type: 4, value }] : []), { name: 'reason', type: 3, value: 'Protection tuning rehearsal' }] : [];
        const it = send(2, who, GENERAL, { id: S.snow(), name: 'security', type: 1, options: [{ name: sub, type: 1, options }], resolved: {} });
        await settle(it, `/security ${sub}`); await idle(150); return it;
      };
      const T = require('../../utils/threats');
      const before = T.linkTimeoutAt();
      await security(IDS.MOD, 'set', 'LINK_TIMEOUT_AT', 1);
      if (T.linkTimeoutAt() !== before) S.problem('A moderator changed admin-only protection limits.');
      await security(IDS.OWNER, 'set', 'LINK_TIMEOUT_AT', 2);
      await security(IDS.OWNER, 'set', 'LINK_TIMEOUT_MINUTES', 7);
      const limits = await security(IDS.OWNER, 'limits');
      if (!limits.ephemeral || !JSON.stringify(limits.reply).includes('LINK_TIMEOUT_MINUTES')) S.problem('Active protection limits were not shown privately.');
      const one = S.userMessage(GENERAL, REVIEWED, 'https://example.com/first-link');
      await sleep(350); await idle(200);
      if (S.members.get(REVIEWED).communication_disabled_until) S.problem('The member was timed out before the configured second link.');
      const two = S.userMessage(GENERAL, REVIEWED, 'https://example.com/second-link');
      await until(() => !!S.members.get(REVIEWED).communication_disabled_until);
      const minutes = (new Date(S.members.get(REVIEWED).communication_disabled_until) - Date.now()) / 60000;
      if (minutes < 6.8 || minutes > 7.1) S.problem(`Expected configured 7 minute timeout; got ${minutes}.`);
      for (const msg of [one, two]) if ((S.messages.get(GENERAL) || []).some(m => m.id === msg.id)) S.problem('A link was left after protection applied.');
      const history = async (who, event) => {
        const it = send(2, who, GENERAL, { id: S.snow(), name: 'modhistory', type: 1,
          options: [{ name: 'user', type: 6, value: REVIEWED }, ...(event ? [{ name: 'event', type: 3, value: event }] : [])],
          resolved: { users: { [REVIEWED]: S.users.get(REVIEWED) } } });
        await settle(it, '/modhistory'); await idle(100); return it;
      };
      const shown = await history(IDS.MOD);
      if (!shown.ephemeral || !JSON.stringify(shown.reply).includes('Link (example.com)')) S.problem('Moderator history is missing reasons or is not private.');
      const timeout = await history(IDS.MOD, 'timeout');
      if (!JSON.stringify(timeout.reply).includes('7 minutes')) S.problem('History lost the configured timeout duration.');
      const refused = await history(IDS.MEMBER);
      if (!/is for staff/.test(String(refused.reply?.content))) S.problem('A member read staff moderation history.');
      await security(IDS.OWNER, 'set', 'SCAM_BAN_AFTER', 1);
      S.userMessage(GENERAL, REVIEWED, `free crypto airdrop claim https://example.com/scam <@${IDS.MEMBER}>`);
      await until(() => S.bans.has(REVIEWED));
      const ban = await history(IDS.MOD, 'ban');
      if (!JSON.stringify(ban.reply).includes('Crypto scam')) S.problem('A banned former member could not be reviewed with the ban reason.');
      const all = await history(IDS.MOD);
      const next = clickables(all.reply).find(c => c.data.custom_id === 'modhistory:next');
      if (!next) S.problem('Member history has no next-page button for more than five events.');
      else {
        const click = send(3, IDS.MOD, GENERAL, next.data, all.reply); await settle(click, 'Member history next page');
        if (!JSON.stringify(click.reply).includes('2/')) S.problem('Member history did not advance to the second page.');
      }
      for (const key of ['LINK_TIMEOUT_AT', 'LINK_TIMEOUT_MINUTES', 'SCAM_BAN_AFTER']) await security(IDS.OWNER, 'reset', key);
      return 'admin settings saved; second link = 7m timeout; warnings/removals/timeout/ban reviewed with reasons; private pages; member refused';
    });
    await scenario('Everything is saved to disk', async () => {
      await idle(400);
      const files = Object.keys(storageSnapshot());
      if (!files.length) S.problem('Nothing was saved in the storage folder.');
      return files.join(', ');
    });
    await finish();
  } catch (error) {
    S.problem(`The run stopped early: ${error.stack}`);
    await finish();
  }
};

require(path.join(ROOT, 'index.js'));
