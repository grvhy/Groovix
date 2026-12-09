// Slash command sync that cannot be stopped by one bad command.
// Discord refuses the whole list ("Invalid Form Body") when a single command breaks one of its rules, and then no
// new command reaches the server. So before the list is sent every command is checked against those rules here,
// a command that breaks one is left out and named in the console, and if Discord still refuses something the
// commands it points at are left out and the rest are sent again. /healthcheck shows the result (utils/health.js).
const { botLog } = require('./logger');

const NAME = /^[-_\u02BC\p{L}\p{N}\p{sc=Deva}\p{sc=Thai}]{1,32}$/u;
const SUB = 1; const GROUP = 2; const STRING = 3; const INTEGER = 4; const NUMBER = 10; const CHANNEL = 7;
const len = v => [...String(v ?? '')].length;

function size(c) {
  let n = len(c.name) + len(c.description);
  for (const ch of c.choices || []) n += len(ch.name) + len(ch.value);
  for (const o of c.options || []) n += size(o);
  return n;
}
function walk(c, where, depth, out) {
  if (!NAME.test(String(c.name ?? ''))) out.push(`${where}: the name must be 1-32 lowercase letters, numbers, - or _`);
  else if (c.name !== c.name.toLowerCase()) out.push(`${where}: the name must be lowercase`);
  if (len(c.description) < 1 || len(c.description) > 100) out.push(`${where}: the description must be 1-100 characters (it is ${len(c.description)})`);
  const options = c.options || [];
  if (options.length > 25) out.push(`${where}: ${options.length} options (limit 25)`);
  const seen = new Set();
  let optional = false;
  const subs = options.filter(o => o.type === SUB || o.type === GROUP).length;
  if (subs && subs !== options.length) out.push(`${where}: subcommands cannot be mixed with other options`);
  for (const o of options) {
    const at = `${where} ${o.name}`;
    if (seen.has(o.name)) out.push(`${where}: the option "${o.name}" is there twice`);
    seen.add(o.name);
    if (o.type === SUB || o.type === GROUP) {
      if (depth >= 2 || (o.type === GROUP && depth >= 1)) out.push(`${at}: subcommands are nested too deep`);
    } else {
      if (o.required && optional) out.push(`${at}: a required option must come before the optional ones`);
      if (!o.required) optional = true;
    }
    const choices = o.choices || [];
    if (choices.length > 25) out.push(`${at}: ${choices.length} choices (limit 25)`);
    if (choices.length && o.autocomplete) out.push(`${at}: choices and autocomplete cannot be used together`);
    if (choices.length && ![STRING, INTEGER, NUMBER].includes(o.type)) out.push(`${at}: only text and number options can have choices`);
    const names = new Set();
    for (const ch of choices) {
      if (len(ch.name) < 1 || len(ch.name) > 100) out.push(`${at}: the choice "${String(ch.name).slice(0, 30)}" must be 1-100 characters`);
      if (names.has(ch.name)) out.push(`${at}: the choice "${ch.name}" is there twice`);
      names.add(ch.name);
      if (o.type === STRING && (typeof ch.value !== 'string' || len(ch.value) < 1 || len(ch.value) > 100)) out.push(`${at}: the value of choice "${ch.name}" must be 1-100 characters of text`);
      if (o.type === INTEGER && !Number.isInteger(ch.value)) out.push(`${at}: the value of choice "${ch.name}" must be a whole number`);
    }
    if (o.autocomplete && ![STRING, INTEGER, NUMBER].includes(o.type)) out.push(`${at}: only text and number options can autocomplete`);
    for (const key of ['min_value', 'max_value']) if (o[key] !== undefined && ![INTEGER, NUMBER].includes(o.type)) out.push(`${at}: ${key} is for number options`);
    for (const key of ['min_length', 'max_length']) if (o[key] !== undefined && o.type !== STRING) out.push(`${at}: ${key} is for text options`);
    if (o.min_value !== undefined && o.max_value !== undefined && o.min_value > o.max_value) out.push(`${at}: the lowest value is above the highest`);
    if (o.max_length !== undefined && (o.max_length < 1 || o.max_length > 6000)) out.push(`${at}: max_length must be 1-6000`);
    if (o.min_length !== undefined && (o.min_length < 0 || o.min_length > 6000)) out.push(`${at}: min_length must be 0-6000`);
    if (o.channel_types !== undefined && o.type !== CHANNEL) out.push(`${at}: channel types are for channel options`);
    walk(o, at, o.type === SUB || o.type === GROUP ? depth + 1 : depth, out);
  }
}
/** What Discord would refuse about one command (its JSON). An empty list means it is fine. */
function problems(command) {
  const out = [];
  try {
    walk(command, `/${command.name}`, 0, out);
    const total = size(command);
    if (total > 8000) out.push(`/${command.name}: names, descriptions and choices add up to ${total} characters (limit 8000)`);
  } catch (error) { out.push(`/${command && command.name}: could not be checked (${error.message})`); }
  return out;
}

// Discord's answer names the refused commands by their place in the list: { "12": { options: { "3": { name: { _errors: [...] } } } } }.
function refused(error, body) {
  const errors = error && error.rawError && error.rawError.errors;
  if (!errors || typeof errors !== 'object') return [];
  const out = [];
  for (const [key, detail] of Object.entries(errors)) {
    const command = /^\d+$/.test(key) ? body[Number(key)] : null;
    if (!command) continue;
    const messages = [];
    (function read(node, at) {
      if (!node || typeof node !== 'object') return;
      for (const e of Array.isArray(node._errors) ? node._errors : []) messages.push(`${at.join('.') || 'command'}: ${e.message || e.code}`);
      for (const [k, v] of Object.entries(node)) if (k !== '_errors') read(v, [...at, k]);
    }(detail, []));
    out.push({ name: command.name, why: messages.join('; ').slice(0, 400) || 'Discord refused it without saying why' });
  }
  return out;
}

const last = new Map();
/**
 * Sends `commands` to `route`. Returns { ok, sent, skipped: [{ name, why }], error }. Never throws.
 * `label` is the server name (or "every server") for the console.
 */
async function sync(rest, route, commands, { label = 'the server', key = null } = {}) {
  const skipped = [];
  let body = commands.filter((c) => {
    const found = problems(c);
    if (found.length) skipped.push({ name: c.name, why: found[0] });
    return !found.length;
  });
  let result = null;
  for (let attempt = 0; attempt < 4 && !result; attempt++) {
    try {
      await rest.put(route, { body });
      result = { ok: true, sent: body.length, skipped, error: null };
    } catch (error) {
      const bad = refused(error, body);
      if (!bad.length) { result = { ok: false, sent: 0, skipped, error: String((error && error.message) || error).replace(/\s*\n\s*/g, ' | ').slice(0, 600) }; break; }
      skipped.push(...bad);
      const names = new Set(bad.map(b => b.name));
      body = body.filter(c => !names.has(c.name));
    }
  }
  if (!result) result = { ok: false, sent: 0, skipped, error: 'Discord kept refusing the command list.' };
  try {
    for (const s of skipped) botLog('ERROR', `Slash command /${s.name} was left out of the sync to ${label}: ${s.why}`);
    if (!result.ok) botLog('ERROR', `Could not sync commands to ${label}: ${result.error}`);
  } catch { /* logging never stops the bot */ }
  result.at = Date.now();
  if (key) last.set(key, result);
  return result;
}
// For /healthcheck: how the last sync to this server went.
function health(guildId) {
  const r = last.get(guildId);
  if (!r) return null;
  if (!r.ok) return { level: 'fail', text: `**Slash commands** were not updated on my last start: ${r.error} New and changed commands are missing until this is fixed.` };
  if (r.skipped.length) return { level: 'fail', text: `**Slash commands:** ${r.sent} updated, but ${r.skipped.map(s => `\`/${s.name}\``).join(', ')} ${r.skipped.length === 1 ? 'was' : 'were'} left out: ${r.skipped[0].why}` };
  return { level: 'ok', text: `Slash commands: all ${r.sent} server commands were accepted by Discord on my last start.` };
}

module.exports = { problems, refused, sync, health, last };
