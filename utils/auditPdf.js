// Builds the security audit PDF: every saved incident, no filters. The paper is a custom size: a fixed width, and
// exactly as tall as the report needs, so there are no half-empty pages. Very long logs continue on another
// page of the same kind (PDF readers can't open pages taller than 200 inches).
// The header shows the bot's current avatar, so a new avatar appears in the next report automatically.
const path = require('path');
const PDFDocument = require('pdfkit');
const { TYPES, ACTIONS, actionOf } = require('./incidents');

const FONT = path.join(__dirname, '..', 'assets', 'fonts', 'DejaVuSans.ttf');
const FONT_BOLD = path.join(__dirname, '..', 'assets', 'fonts', 'DejaVuSans-Bold.ttf');
const W = 1000; // page width in points
const M = 40; // side margin
const INNER = W - M * 2;
const MAX_PAGE = 14000; // tallest page allowed (the PDF limit is 14400)
const FOOTER_H = 54;
const C = {
  ink: '#0F172A', slate800: '#1E293B', slate700: '#334155', slate600: '#475569', slate500: '#64748B', slate400: '#94A3B8',
  slate300: '#CBD5E1', slate200: '#E2E8F0', slate100: '#F1F5F9', slate50: '#F8FAFC', white: '#FFFFFF',
  red: '#DC2626', amber: '#D97706',
};
const LEVEL_COLOR = { 3: C.red, 2: C.amber, 1: C.slate500 };
const DAY = 86400000;

const pad = n => String(n).padStart(2, '0');
const stamp = t => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const day = t => stamp(t).slice(0, 10);

function newDoc(options) {
  const doc = new PDFDocument({ autoFirstPage: false, margin: 0, ...options });
  doc.registerFont('GX', FONT);
  doc.registerFont('GXB', FONT_BOLD);
  return doc;
}

// Turns Discord text into plain text the PDF font can show: mentions become names, markdown and emoji are dropped.
function makeCleaner(doc, names) {
  doc.font('GX');
  const glyphs = doc._font.font;
  // Symbols and pictographs (U+2190 to U+2BFF) are dropped too: they are emoji-like marks from embed titles.
  const known = cp => cp === 0x20 || (!(cp >= 0x2190 && cp <= 0x2bff) && cp !== 0xfe0f && cp < 0x1f000 && glyphs.hasGlyphForCodePoint(cp));
  return (text, limit = 600) => {
    let out = String(text ?? '')
      .replace(/<@!?(\d+)>/g, (_, id) => `@${names.user(id) || id}`)
      .replace(/<@&(\d+)>/g, (_, id) => `@${names.role(id) || 'role'}`)
      .replace(/<#(\d+)>/g, (_, id) => `#${names.channel(id) || 'channel'}`)
      .replace(/<t:(\d+)(?::\w)?>/g, (_, s) => `${stamp(Number(s) * 1000)} UTC`)
      .replace(/<a?:(\w+):\d+>/g, ':$1:')
      .replace(/\*\*|__|`|^-# /gm, '')
      .replace(/\s+/g, ' ');
    out = [...out].filter(ch => known(ch.codePointAt(0))).join('').replace(/ {2,}/g, ' ').trim();
    return out.length > limit ? `${out.slice(0, limit - 1)}…` : out;
  };
}

// options: serverName, guildId, incidents (any order), trapped (Groovix Shield count), avatar (PNG or JPEG buffer, optional),
//          names: { user(id), role(id), channel(id) } returning a name or null, now (time, optional)
// Returns { buffer, pages: [{ width, height }] }.
async function buildAuditPdf(options) {
  const now = options.now || Date.now();
  const lookup = { user: () => null, role: () => null, channel: () => null, ...(options.names || {}) };
  const items = [...(options.incidents || [])].sort((a, b) => b.id - a.id);

  // A scratch document, only used to measure how tall each piece of text will be.
  const ruler = newDoc();
  ruler.addPage({ size: [W, 1000], margin: 0 });
  const clean = makeCleaner(ruler, lookup);
  const heightOf = (text, font, size, width) => ruler.font(font).fontSize(size).heightOfString(text || ' ', { width, lineGap: 1.5 });
  const person = (id, tag) => (id ? clean(tag || lookup.user(id) || 'Unknown user', 60) : '');

  const blocks = []; // { h, draw(doc, y), row?: true }
  const gap = h => blocks.push({ h, draw() {} });

  // ---- header band ----
  const first = items.length ? items[items.length - 1].t : null;
  const last = items.length ? items[0].t : null;
  blocks.push({
    h: 132,
    draw(doc, y) {
      doc.rect(0, y, W, 132).fill(doc.linearGradient(0, y, W, y).stop(0, C.ink).stop(1, C.slate700));
      doc.rect(0, y + 132 - 3, W, 3).fill(C.slate600);
      const cx = M + 40; const cy = y + 66;
      doc.circle(cx, cy, 42).fill(C.slate600);
      let drawn = false;
      if (options.avatar) {
        try {
          doc.save(); doc.circle(cx, cy, 39).clip();
          doc.image(options.avatar, cx - 39, cy - 39, { width: 78, height: 78 });
          doc.restore(); drawn = true;
        } catch { doc.restore(); }
      }
      if (!drawn) {
        doc.circle(cx, cy, 39).fill(C.slate800);
        doc.font('GXB').fontSize(34).fillColor(C.white).text('G', cx - 39, cy - 20, { width: 78, align: 'center' });
      }
      const x = M + 104;
      doc.font('GXB').fontSize(24).fillColor(C.white).text(clean(options.serverName || 'Old Gen / Next Gen Services', 60).toUpperCase(), x, y + 30, { width: INNER - 104, lineBreak: false });
      doc.font('GX').fontSize(11).fillColor(C.slate300).text('SECURITY AUDIT & INCIDENT REPORT', x, y + 64, { characterSpacing: 2.2, lineBreak: false });
      const meta = [`Server ID ${options.guildId || '-'}`, `Generated ${stamp(now)} UTC`, first ? `Covers ${day(first)} to ${day(last)}` : 'No incidents recorded yet'];
      doc.font('GX').fontSize(9).fillColor(C.slate400).text(meta.join('   •   '), x, y + 88, { lineBreak: false });
    },
  });
  gap(26);

  // ---- summary cards ----
  const count = fn => items.filter(fn).length;
  const people = new Set(items.map(i => i.userId).filter(Boolean)).size;
  const cards = [
    ['TOTAL INCIDENTS', items.length, C.ink],
    ['GROOVIX SHIELD TRAPS', Math.max(Number(options.trapped) || 0, count(i => actionOf(i) === 'honeypot')), C.red],
    ['STAFF ACTIONS', count(i => i.type === 'action' || i.type === 'mod'), C.amber],
    ['AUTOMATIC PROTECTION', count(i => ['raid', 'spam', 'nuke'].includes(i.type)), C.slate600],
    ['PEOPLE INVOLVED', people, C.slate600],
    ['LAST 7 DAYS', count(i => now - i.t < 7 * DAY), C.slate600],
  ];
  blocks.push({
    h: 78,
    draw(doc, y) {
      const cw = (INNER - 12 * (cards.length - 1)) / cards.length;
      cards.forEach(([label, value, color], n) => {
        const x = M + n * (cw + 12);
        doc.roundedRect(x, y, cw, 78, 6).fill(C.slate50);
        doc.roundedRect(x, y, cw, 78, 6).lineWidth(0.8).stroke(C.slate200);
        doc.rect(x, y + 14, 3, 50).fill(color);
        doc.font('GX').fontSize(7.5).fillColor(C.slate500).text(label, x + 16, y + 16, { width: cw - 24, characterSpacing: 0.8, lineBreak: false });
        doc.font('GXB').fontSize(24).fillColor(C.ink).text(String(value), x + 16, y + 34, { width: cw - 24, lineBreak: false });
      });
    },
  });
  gap(30);

  // ---- tables ----
  const title = (text, note) => blocks.push({
    h: 30,
    draw(doc, y) {
      doc.font('GXB').fontSize(12.5).fillColor(C.ink).text(text, M, y + 2, { lineBreak: false });
      if (note) doc.font('GX').fontSize(8.5).fillColor(C.slate500).text(note, M, y + 6, { width: INNER, align: 'right', lineBreak: false });
      doc.rect(M, y + 23, INNER, 1).fill(C.slate300);
    },
  });
  const SIZE = 8.5; const PX = 8; const PY = 7;
  // cols: [{ label, w, align }]. Returns the header block.
  const headerRow = cols => ({
    h: 24,
    draw(doc, y) {
      doc.rect(M, y, INNER, 24).fill(C.slate800);
      let x = M;
      for (const c of cols) {
        doc.font('GXB').fontSize(7.5).fillColor(C.white).text(c.label.toUpperCase(), x + PX, y + 8, { width: c.w - PX * 2, align: c.align || 'left', characterSpacing: 0.6, lineBreak: false });
        x += c.w;
      }
    },
  });
  // cells: [{ text, bold, color, sub }] in column order. `sub` is a second, smaller grey line.
  const bodyRow = (cols, cells, index, bar) => {
    const heights = cells.map((cell, n) => {
      const w = cols[n].w - PX * 2;
      return heightOf(cell.text, cell.bold ? 'GXB' : 'GX', SIZE, w) + (cell.sub ? heightOf(cell.sub, 'GX', 7, w) + 1 : 0);
    });
    const h = Math.ceil(Math.max(...heights) + PY * 2);
    return {
      h, row: true,
      draw(doc, y) {
        doc.rect(M, y, INNER, h).fill(index % 2 ? C.white : C.slate50);
        doc.rect(M, y + h - 0.5, INNER, 0.5).fill(C.slate200);
        if (bar) doc.rect(M, y, 3, h).fill(bar);
        let x = M;
        cells.forEach((cell, n) => {
          const w = cols[n].w - PX * 2;
          doc.font(cell.bold ? 'GXB' : 'GX').fontSize(SIZE).fillColor(cell.color || C.slate700)
            .text(cell.text || ' ', x + PX, y + PY, { width: w, align: cols[n].align || 'left', lineGap: 1.5 });
          if (cell.sub) doc.font('GX').fontSize(7).fillColor(C.slate400).text(cell.sub, x + PX, doc.y + 1, { width: w, align: cols[n].align || 'left', lineGap: 1.5 });
          x += cols[n].w;
        });
      },
    };
  };
  const emptyRow = text => ({
    h: 40,
    draw(doc, y) {
      doc.rect(M, y, INNER, 40).fill(C.slate50);
      doc.font('GX').fontSize(9).fillColor(C.slate500).text(text, M, y + 14, { width: INNER, align: 'center', lineBreak: false });
    },
  });

  // Breakdown by action
  const byAction = Object.keys(ACTIONS).map(key => ({ key, list: items.filter(i => actionOf(i) === key) })).filter(a => a.list.length);
  const colsA = [{ label: 'Action', w: 320 }, { label: 'Total', w: 110, align: 'right' }, { label: 'Last 24 hours', w: 120, align: 'right' },
    { label: 'Last 7 days', w: 110, align: 'right' }, { label: 'Last 30 days', w: 110, align: 'right' }, { label: 'Most recent (UTC)', w: 150, align: 'right' }];
  title('Breakdown by action');
  blocks.push(headerRow(colsA));
  if (!byAction.length) blocks.push(emptyRow('No incidents have been recorded yet.'));
  byAction.sort((a, b) => b.list.length - a.list.length).forEach((a, n) => {
    const within = ms => String(a.list.filter(i => now - i.t < ms).length);
    blocks.push(bodyRow(colsA, [
      { text: ACTIONS[a.key].label, bold: true, color: C.ink }, { text: String(a.list.length), bold: true, color: C.ink },
      { text: within(DAY) }, { text: within(7 * DAY) }, { text: within(30 * DAY) }, { text: stamp(a.list[0].t) },
    ], n, LEVEL_COLOR[ACTIONS[a.key].level]));
  });
  gap(30);

  // Actions by staff member
  const staff = new Map();
  for (const i of items) {
    if (!i.by) continue;
    const s = staff.get(i.by) || { id: i.by, tag: i.byTag, n: 0, actions: {}, last: i.t };
    s.n++; s.tag = s.tag || i.byTag; s.actions[actionOf(i)] = (s.actions[actionOf(i)] || 0) + 1;
    staff.set(i.by, s);
  }
  if (staff.size) {
    const colsS = [{ label: 'Staff member', w: 320 }, { label: 'Actions', w: 110, align: 'right' }, { label: 'Most used action', w: 340 }, { label: 'Most recent (UTC)', w: 150, align: 'right' }];
    title('Actions by staff member', staff.size > 15 ? `Top 15 of ${staff.size}` : '');
    blocks.push(headerRow(colsS));
    [...staff.values()].sort((a, b) => b.n - a.n).slice(0, 15).forEach((s, n) => {
      const top = Object.entries(s.actions).sort((a, b) => b[1] - a[1])[0];
      blocks.push(bodyRow(colsS, [
        { text: person(s.id, s.tag), bold: true, color: C.ink, sub: s.id }, { text: String(s.n), bold: true, color: C.ink },
        { text: `${ACTIONS[top[0]].label} (${top[1]})` }, { text: stamp(s.last) },
      ], n));
    });
    gap(30);
  }

  // Full incident log
  const colsI = [{ label: '#', w: 50 }, { label: 'Date (UTC)', w: 104 }, { label: 'Category', w: 100 }, { label: 'Action', w: 132 },
    { label: 'User', w: 142 }, { label: 'By', w: 122 }, { label: 'Reason and details', w: 270 }];
  const logHeader = headerRow(colsI);
  title('Full incident log', `${items.length} incident${items.length === 1 ? '' : 's'}, newest first, nothing filtered out`);
  blocks.push({ ...logHeader, logHeader: true });
  if (!items.length) blocks.push(emptyRow('No incidents have been recorded yet.'));
  items.forEach((i, n) => {
    const action = actionOf(i);
    const skip = new Set(['user', 'by', 'reason', 'who']);
    const extra = (i.fields || []).filter(f => !skip.has(String(f.name).toLowerCase())).map(f => `${f.name}: ${f.value}`);
    const details = clean([i.reason, i.reason ? '' : i.text, ...extra].filter(Boolean).join(' • ') || i.title, 520);
    blocks.push(bodyRow(colsI, [
      { text: String(i.id), bold: true, color: C.ink },
      { text: stamp(i.t) },
      { text: TYPES[i.type]?.label || 'Incident' },
      { text: ACTIONS[action].label, bold: true, color: LEVEL_COLOR[ACTIONS[action].level] === C.slate500 ? C.slate700 : LEVEL_COLOR[ACTIONS[action].level], sub: clean(i.title, 80).toLowerCase() === ACTIONS[action].label.toLowerCase() ? '' : clean(i.title, 80) },
      i.userId ? { text: person(i.userId, i.userTag), color: C.ink, sub: i.userId } : { text: '-', color: C.slate400 },
      i.by ? { text: person(i.by, i.byTag), sub: i.by } : { text: 'Groovix (automatic)', color: C.slate500 },
      { text: details || '-' },
    ], n, LEVEL_COLOR[ACTIONS[action].level]));
  });
  gap(28);

  // ---- split into pages (normally just one) ----
  const pages = [[]];
  let used = 0;
  for (const block of blocks) {
    if (used + block.h + FOOTER_H > MAX_PAGE && block.row) {
      pages.push([{ h: 30, draw() {} }, logHeader]);
      used = 30 + logHeader.h;
    }
    pages[pages.length - 1].push(block);
    used += block.h;
  }

  // ---- draw ----
  const doc = newDoc({
    info: { Title: 'Security Audit & Incident Report', Author: 'Groovix', Subject: clean(options.serverName || '', 80), Creator: 'Groovix' },
  });
  const chunks = [];
  doc.on('data', chunk => chunks.push(chunk));
  const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  const sizes = [];
  pages.forEach((list, n) => {
    const height = Math.ceil(list.reduce((sum, b) => sum + b.h, 0) + FOOTER_H);
    sizes.push({ width: W, height });
    doc.addPage({ size: [W, height], margin: 0 });
    doc.rect(0, 0, W, height).fill(C.white);
    let y = 0;
    for (const block of list) { block.draw(doc, y); y += block.h; }
    const fy = height - FOOTER_H;
    doc.rect(M, fy, INNER, 1).fill(C.slate200);
    doc.font('GXB').fontSize(8.5).fillColor(C.slate700).text('Groovix | Security Audit', M, fy + 20, { lineBreak: false });
    doc.font('GX').fontSize(8).fillColor(C.slate500).text('Confidential. For server staff only.', M, fy + 20.5, { width: INNER, align: 'center', lineBreak: false });
    doc.font('GX').fontSize(8).fillColor(C.slate500).text(`Page ${n + 1} of ${pages.length}`, M, fy + 20.5, { width: INNER, align: 'right', lineBreak: false });
  });
  doc.end();
  await done;
  return { buffer: Buffer.concat(chunks), pages: sizes };
}

module.exports = { buildAuditPdf };

// Full count-correction history, using the same fonts, slate header and fitted paper as the security audit.
async function buildCountHistoryPdf(options) {
  const now = options.now || Date.now();
  const entries = [...(options.entries || [])].sort((a, b) => a.at - b.at);
  const ruler = newDoc(); ruler.addPage({ size: [W, 1000], margin: 0 });
  const clean = makeCleaner(ruler, { user: () => null, role: () => null, channel: () => null, ...(options.names || {}) });
  const widths = [210, 125, 235, 70, 70, 210];
  const labels = ['Actor', 'Timestamp (UTC)', 'Count / target', 'Before', 'After', 'Reason / audit status'];
  const rows = [];
  for (const entry of entries) {
    for (const change of entry.changes) {
      rows.push([
        `${entry.byTag || options.names?.user?.(entry.by) || 'Staff'}\nID: ${entry.by}`,
        stamp(entry.at),
        `${change.kind === 'ticket' ? 'Ticket' : 'Vouch'}: ${change.label || change.key}\nKey: ${change.key}`,
        String(change.from), String(change.to),
        `Correction: ${entry.id}\n${entry.reason || 'No reason recorded'}${entry.undoneAt ? `\nUndo requested by ${entry.undoneBy} at ${stamp(entry.undoneAt)} UTC` : ''}`,
      ]);
    }
  }
  const measure = cells => {
    const text = cells.map(cell => clean(cell, String(cell).length + 1));
    const height = Math.ceil(Math.max(...text.map((cell, index) => ruler.font('GX').fontSize(9).heightOfString(cell, { width: widths[index] - 16, lineGap: 2 }))) + 18);
    return { cells: text, height };
  };
  const measured = rows.map(measure);
  if (measured.length === 0) measured.push(measure(['No count corrections recorded.', '', '', '', '', '']));
  const groups = [[]]; let used = 210 + FOOTER_H;
  for (const row of measured) {
    if (used + row.height > MAX_PAGE) { groups.push([]); used = 210 + FOOTER_H; }
    groups[groups.length - 1].push(row); used += row.height;
  }
  const doc = newDoc({ info: { Title: 'Count Correction History', Author: 'Groovix', Creator: 'Groovix' } });
  const chunks = []; doc.on('data', chunk => chunks.push(chunk));
  const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  const pages = [];
  groups.forEach((group, pageIndex) => {
    const height = Math.ceil(210 + group.reduce((sum, row) => sum + row.height, 0) + FOOTER_H);
    pages.push({ width: W, height }); doc.addPage({ size: [W, height], margin: 0 });
    doc.rect(0, 0, W, height).fill(C.white);
    doc.rect(0, 0, W, 132).fill(doc.linearGradient(0, 0, W, 0).stop(0, C.ink).stop(1, C.slate700));
    doc.rect(0, 129, W, 3).fill(C.slate600);
    doc.circle(80, 66, 42).fill(C.slate600);
    if (options.avatar) {
      doc.save();
      try { doc.circle(80, 66, 39).clip(); doc.image(options.avatar, 41, 27, { width: 78, height: 78 }); }
      catch { /* The report still works if the avatar download is unavailable. */ }
      doc.restore();
    } else { doc.font('GXB').fontSize(34).fillColor(C.white).text('G', 41, 46, { width: 78, align: 'center' }); }
    doc.font('GXB').fontSize(24).fillColor(C.white).text(clean(options.serverName || 'Old Gen / Next Gen Services', 60).toUpperCase(), 144, 30, { width: 816, lineBreak: false });
    doc.font('GX').fontSize(11).fillColor(C.slate300).text('COUNT CORRECTION HISTORY', 144, 64, { characterSpacing: 2.2 });
    doc.font('GX').fontSize(9).fillColor(C.slate400).text(`Server ID ${options.guildId}   •   Generated ${stamp(now)} UTC`, 144, 88);
    doc.font('GXB').fontSize(12).fillColor(C.ink).text('Full saved correction history', M, 155);
    doc.font('GX').fontSize(9).fillColor(C.slate500).text(`${entries.length} corrections • ${rows.length} count changes • No filters • Undo notes are requests, not proof every row was restored`, M, 174, { width: INNER });
    doc.rect(M, 186, INNER, 24).fill(C.slate800);
    let x = M;
    labels.forEach((label, index) => { doc.font('GXB').fontSize(8).fillColor(C.white).text(label, x + 8, 194, { width: widths[index] - 16, lineBreak: false }); x += widths[index]; });
    let y = 210;
    group.forEach((row, index) => {
      doc.rect(M, y, INNER, row.height).fill(index % 2 === 0 ? C.slate50 : C.white);
      doc.rect(M, y + row.height - 1, INNER, 1).fill(C.slate200);
      let cx = M;
      row.cells.forEach((cell, column) => { doc.font('GX').fontSize(9).fillColor(C.slate700).text(cell, cx + 8, y + 9, { width: widths[column] - 16, lineGap: 2 }); cx += widths[column]; });
      y += row.height;
    });
    doc.font('GXB').fontSize(8.5).fillColor(C.slate700).text('Groovix | Counts', M, height - 30);
    doc.font('GX').fontSize(8).fillColor(C.slate500).text('Confidential. For server staff only.', M, height - 30, { width: INNER, align: 'center' });
    doc.text(`Page ${pageIndex + 1} of ${groups.length}`, M, height - 30, { width: INNER, align: 'right' });
  });
  doc.end(); await done;
  return { buffer: Buffer.concat(chunks), pages };
}
module.exports.buildCountHistoryPdf = buildCountHistoryPdf;
