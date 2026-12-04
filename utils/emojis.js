// Turns emoji names typed as :name: into real emojis the bot can show.
// Discord only draws a custom emoji when the message holds its full code (<:name:id>, or <a:name:id> when it
// moves). Typing :name: in a slash command sends just the name, so the bot looks the name up: this server's
// emojis first, then the emojis of any other server the bot is in, then the bot's own emoji collection.
// A name nobody has is left as it was typed.
//
// An emoji picked from a server the bot is NOT in can't be drawn by a bot, whatever its permissions. But its
// picture is public, so the bot copies it into its own emoji collection (application emojis: up to 2,000, they
// belong to the bot, take no slot in any server and work everywhere) and uses that copy. Which emoji became
// which copy is saved in storage/emojis.json, so each one is copied only once.
const MARKUP = /<a?:\w{2,32}:\d{17,20}>/g;
const NAME = /(?<![\w:]):(\w{2,32}):(?![\w:])/g;

function find(name, guild, { collection = true } = {}) {
  const pools = [guild?.emojis?.cache, guild?.client?.emojis?.cache, collection ? guild?.client?.application?.emojis?.cache : null].filter(Boolean);
  for (const exact of [true, false]) {
    for (const pool of pools) {
      const hit = pool.find(e => e.available !== false && (exact ? e.name === name : String(e.name).toLowerCase() === name.toLowerCase()));
      if (hit) return hit;
    }
  }
  return null;
}
const code = e => `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;

const reachable = (id, guild) => [guild?.emojis?.cache, guild?.client?.emojis?.cache, guild?.client?.application?.emojis?.cache]
  .some(pool => pool?.find?.(e => e.id === id && e.available !== false));

// The copy the bot made earlier of an emoji from a server it is not in, or null.
function copyOf(id, guild) {
  const pool = guild?.client?.application?.emojis?.cache;
  if (!pool || typeof pool.find !== 'function') return null;
  try {
    const earlier = require('./store').read('emojis', () => ({ copies: {} })).copies?.[id];
    return (earlier && pool.find(e => e.id === earlier.id && e.available !== false)) || null;
  } catch { return null; }
}

// text: every known :name: swapped. missing: names nobody has. unknown: emojis picked from a server the bot
// is not in and that have no namesake here (Discord shows those as plain :name: text). `copies` maps the id of
// such an emoji to the bot's own copy of it.
function resolve(text, guild, copies = new Map()) {
  const missing = new Set(); const unknown = new Set(); const foreign = new Map();
  const input = String(text ?? '');
  let out = ''; let last = 0;
  const swap = part => part.replace(NAME, (whole, name) => {
    const hit = find(name, guild);
    if (hit) return code(hit);
    missing.add(name);
    return whole;
  });
  for (const m of input.matchAll(MARKUP)) {
    const [, name, id] = /^<a?:(\w+):(\d+)>$/.exec(m[0]);
    let kept = m[0];
    // A full code is kept when the bot can use it. One picked from another server's copy of the emoji is
    // swapped for the emoji of the same name that the bot can use.
    if (!reachable(id, guild)) {
      // Order: the copy made of this very emoji, then a server emoji of the same name. A same-named emoji in the
      // bot's collection is not used here: it may be the copy of a different picture.
      const hit = copies.get(id) || copyOf(id, guild) || find(name, guild, { collection: false });
      if (hit) kept = code(hit); else { unknown.add(name); foreign.set(id, { id, name, animated: m[0].startsWith('<a:') }); }
    }
    out += swap(input.slice(last, m.index)) + kept; last = m.index + m[0].length;
  }
  out += swap(input.slice(last));
  return { text: out, missing: [...missing], unknown: [...unknown], foreign: [...foreign.values()] };
}

// Returns { text, missing }: the text with every known :name: swapped, and the names that could not be found.
function resolveEmojis(text, guild) {
  const { text: out, missing } = resolve(text, guild);
  return { text: out, missing };
}

// ---- the bot's own copies of emojis from servers it is not in ----
const STORE = 'emojis';
const MAX_BYTES = 256 * 1024; // Discord's limit for one emoji
const saved = () => { try { const d = require('./store').read(STORE, () => ({ copies: {} })); return d && d.copies ? d : { copies: {} }; } catch { return { copies: {} }; } };
let listed = false; // the bot's collection is read from Discord once per start

async function download(id, animated) {
  const axios = require('axios');
  const base = `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}`;
  // The full picture first; a smaller one when it is over Discord's size limit.
  for (const url of [base, `${base}?size=128`, `${base}?size=64`]) {
    try {
      const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 8000, maxContentLength: MAX_BYTES });
      const data = Buffer.from(res.data);
      if (data.length && data.length <= MAX_BYTES) return data;
    } catch { /* try the smaller size */ }
  }
  return null;
}
// Copies one emoji into the bot's collection, or finds the copy made earlier. Returns the copy, or null.
async function adopt(emoji, guild) {
  const manager = guild?.client?.application?.emojis;
  if (!manager || typeof manager.create !== 'function') return null;
  if (!listed) { try { await manager.fetch(); listed = true; } catch { /* use what is in memory */ } }
  const data = saved();
  const earlier = data.copies[emoji.id];
  const have = earlier && manager.cache.get(earlier.id);
  if (have) return have;
  const picture = await download(emoji.id, emoji.animated);
  if (!picture) return null;
  // The same name may already be taken by a different emoji in the collection.
  const taken = name => manager.cache.some(e => String(e.name).toLowerCase() === name.toLowerCase());
  let name = emoji.name.slice(0, 32);
  if (taken(name)) name = `${emoji.name.slice(0, 27)}_${emoji.id.slice(-4)}`;
  const copy = await manager.create({ attachment: picture, name });
  try {
    data.copies[emoji.id] = { id: copy.id, name: copy.name, animated: !!copy.animated };
    require('./store').write(STORE, data);
  } catch { /* the copy still works; it is found by name next time */ }
  return copy;
}

// For a message about to be posted: when a name or code is not known, the server's emoji list is read again
// from Discord first (an emoji added while the bot was running may not be in memory yet). An emoji picked from
// a server the bot is not in is then copied into the bot's own collection and used from there.
// Returns { text, missing, unknown, adopted }. Never throws.
async function resolveForSend(text, guild) {
  let result = resolve(text, guild);
  if ((result.missing.length || result.unknown.length) && typeof guild?.emojis?.fetch === 'function') {
    try { await guild.emojis.fetch(); result = resolve(text, guild); } catch { /* keep what we have */ }
  }
  const adopted = [];
  if (result.foreign.length) {
    const copies = new Map();
    for (const emoji of result.foreign.slice(0, 10)) {
      try { const copy = await adopt(emoji, guild); if (copy) { copies.set(emoji.id, copy); adopted.push(emoji.name); } } catch { /* shown as text, and said so */ }
    }
    if (copies.size) result = resolve(text, guild, copies);
  }
  return { text: result.text, missing: result.missing, unknown: result.unknown, adopted };
}

module.exports = { resolveEmojis, resolveForSend };
