// Rotating lines. A list in data/<file>.json is used in order, one line each time, and starts again from the top
// when it runs out, so nobody sees the same line twice in a row. The place is saved (with the welcome and exit
// places, in storage/greetings.json) and also kept in memory, so the lines keep changing even if it can't be saved.
const fs = require('fs');
const path = require('path');
const store = require('./store');

const DATA = path.join(__dirname, '..', 'data');
const cache = new Map();
const place = {};

function list(file, fallback = []) {
  if (cache.has(file)) return cache.get(file);
  let items = [];
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(DATA, `${file}.json`), 'utf8'));
    items = Array.isArray(raw) ? raw.filter(s => typeof s === 'string' && s.trim()) : [];
  } catch { /* use the fallback */ }
  if (!items.length) items = fallback;
  cache.set(file, items);
  return items;
}

// The next line of data/<file>.json. `key` is the name the place is saved under.
function next(key, file, fallback = ['']) {
  const items = list(file, fallback);
  if (!items.length) return '';
  if (!Number.isInteger(place[key])) {
    let saved;
    try { saved = (store.read('greetings', () => ({})) || {})[key]; } catch { /* start somewhere random */ }
    place[key] = Number.isInteger(saved) && saved >= 0 ? saved : Math.floor(Math.random() * items.length);
  }
  const index = place[key] % items.length;
  place[key] = (index + 1) % items.length;
  try {
    const state = store.read('greetings', () => ({}));
    store.write('greetings', { ...(state && typeof state === 'object' ? state : {}), [key]: place[key] });
  } catch { /* the place is still kept in memory */ }
  return items[index];
}
// For tests: forget the lists and places held in memory.
function reset() { cache.clear(); for (const key of Object.keys(place)) delete place[key]; }

module.exports = { list, next, reset };
