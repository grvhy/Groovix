const COLORS = [
  ['Blurple', '#5865F2'], ['Black', '#000000'], ['White', '#FFFFFF'], ['Red', '#ED4245'], ['Crimson', '#DC143C'], ['Orange', '#E67E22'],
  ['Gold', '#F1C40F'], ['Yellow', '#FEE75C'], ['Green', '#57F287'], ['Emerald', '#2ECC71'], ['Xbox Green', '#107C10'], ['Teal', '#1ABC9C'],
  ['Aqua', '#00FFFF'], ['Sky Blue', '#3498DB'], ['PlayStation Blue', '#0070D1'], ['Navy', '#1F3A93'], ['Purple', '#9B59B6'],
  ['Royal Purple', '#7851A9'], ['Fuchsia', '#EB459E'], ['Pink', '#FF69B4'], ['Grey', '#99AAB5'], ['Dark Slate', '#2B2D31'],
];
// All three commands share this list. Accept names, hex, and the whole autocomplete label (some mobile clients send it).
function parseColor(text) {
  const t = String(text || '').trim().toLowerCase();
  const name = COLORS.find(([n]) => n.toLowerCase() === t);
  const aliases = { blue: '#3498DB', cyan: '#1ABC9C', gray: '#99AAB5', slate: '#334155', magenta: '#FF00FF' };
  const v = name ? name[1] : aliases[t] || t;
  const hex = /^#?([0-9a-f]{6})$/i.exec(v) || /#([0-9a-f]{6})(?![0-9a-f])/i.exec(v);
  if (hex) return parseInt(hex[1], 16);
  const short = /^#?([0-9a-f]{3})$/i.exec(v);
  return short ? parseInt(short[1].split('').map(c => c+c).join(''), 16) : null;
}
function colorChoices(typed) {
  const t = String(typed || '').trim().toLowerCase();
  const out = [];
  const color = parseColor(t);
  if (color !== null && t) out.push({ name: `Your own colour · #${color.toString(16).padStart(6, '0').toUpperCase()}`, value: `#${color.toString(16).padStart(6, '0').toUpperCase()}` });
  for (const [name, code] of COLORS) if (!t || name.toLowerCase().includes(t) || code.toLowerCase().includes(t.replace(/^#/, ''))) out.push({ name: `${name} · ${code}`, value: code });
  return out.slice(0,25);
}
const drawable = n => n === 0 ? 1 : n;
module.exports = { COLORS, parseColor, colorChoices, drawable };
