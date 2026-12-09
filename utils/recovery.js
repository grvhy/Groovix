// Server recovery. Three parts:
//  1. Approval: when a member verifies they approve Groovix on Discord's own page ("add me back to servers").
//     Discord hands the bot a pass for that member, kept on the host only (storage/recoverytokens.json, locked
//     with the client secret, never part of the Discord backup or the update zip).
//  2. Rebuild: the saved layout (utils/snapshot.js) is put back: roles, categories, channels and permissions that
//     are missing are created again, in the same server after a nuke or in a new server the owner made.
//  3. Add back: every member who approved is added to the server again. Discord tells each of them
//     "An application, Groovix, has added you to the server ...".
// The small web page Discord sends members back to runs on the port the host gives the bot (Wispbyte: 9301).
// Everything is off until CLIENT_SECRET is set in .env. Nothing here ever throws into the rest of the bot.
const http = require('http');
const crypto = require('crypto');
const { ChannelType, PermissionsBitField, ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js');
const store = require('./store');
const { botLog } = require('./logger');

const P = PermissionsBitField.Flags;
const MAP_STORE = 'recoverymap'; // old ID -> new ID after a rebuild, plus when the web page was last reached (backed up)
const TOKEN_STORE = 'recoverytokens'; // members' approvals (host only, outside the backup)
const API = 'https://discord.com/api/v10';
const SCOPES = ['identify', 'guilds.join'];
const LINK_MINUTES = 30;
const SELFTEST_MS = 10 * 60000;
const OUTSIDE_OK_MS = 7 * 86400000;
// Roles holding any of these are never handed back automatically: the owner gives staff roles by hand.
const POWER = [P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageWebhooks, P.BanMembers, P.KickMembers, P.ModerateMembers, P.MentionEveryone, P.ManageMessages, P.ManageGuildExpressions];

const env = (key, fallback = '') => String(process.env[key] || fallback).trim();
// The line as it ships in .env.example ("paste_your_client_secret_here") counts as not set.
const secret = () => { const v = env('CLIENT_SECRET'); return /^paste[_ ]/i.test(v) ? '' : v; };
const enabled = () => secret().length > 0 && env('SERVER_RECOVERY', 'on').toLowerCase() !== 'off';
// Wispbyte's subdomain is proxied over HTTPS without the allocated port. Port 9301 is only the bot's listener.
const baseUrl = () => {
  const typed=env('RECOVERY_URL','https://your-bot.example.com').replace(/\/+$/,'');
  return typed==='http://your-bot.example.com:9301' ? 'https://your-bot.example.com' : typed;
};
const redirectUri = () => `${baseUrl()}/callback`;
const port = () => { const n = Number(env('WEB_PORT') || env('SERVER_PORT') || env('PORT') || 9301); return Number.isInteger(n) && n > 0 && n < 65536 ? n : 9301; };
// required = Member is given after approving (falls back to instant verification while the web page cannot be reached);
// forced = the same without the fallback; optional = verified at once, approval offered; off = never asked.
function mode() {
  if (!enabled()) return 'off';
  const m = env('VERIFY_APPROVAL', 'required').toLowerCase();
  return ['required', 'forced', 'optional', 'off'].includes(m) ? m : 'required';
}

// ---------- saved state ----------
let mapState = null;
function state() {
  if (!mapState) {
    const s = store.exists(MAP_STORE) ? store.read(MAP_STORE, () => ({})) : {};
    mapState = { guildId: null, map: {}, spares: {}, outsideAt: 0, rebuiltAt: 0, ...(s && typeof s === 'object' ? s : {}) };
    if (!mapState.map || typeof mapState.map !== 'object') mapState.map = {};
    if (!mapState.spares || typeof mapState.spares !== 'object') mapState.spares = {};
  }
  return mapState;
}
function saveState() { try { store.write(MAP_STORE, state()); } catch (error) { botLog('WARN', `Recovery: could not save the ID list: ${error.message}`); } }

const key = () => crypto.createHash('sha256').update(`groovix-recovery:${secret()}`).digest();
function lock(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map(b => b.toString('base64')).join('.');
}
function unlock(packed) {
  try {
    const [iv, tag, body] = String(packed).split('.').map(s => Buffer.from(s, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch { return null; }
}
let tokenState = null;
function tokens() {
  if (!tokenState) {
    const s = store.exists(TOKEN_STORE) ? store.read(TOKEN_STORE, () => ({})) : {};
    tokenState = s && typeof s === 'object' && s.users && typeof s.users === 'object' ? s : { users: {} };
  }
  return tokenState;
}
function saveTokens() { try { store.writeQuiet(TOKEN_STORE, tokens()); } catch (error) { botLog('WARN', `Recovery: could not save an approval: ${error.message}`); } }
const approved = userId => !!tokens().users[String(userId)];
const approvedCount = () => Object.keys(tokens().users).length;
function remember(userId, grant) {
  tokens().users[String(userId)] = { a: lock(grant.access_token), r: lock(grant.refresh_token || ''), exp: Date.now() + (Number(grant.expires_in) || 604800) * 1000, at: Date.now() };
  saveTokens();
}
function forget(userId) { if (tokens().users[String(userId)]) { delete tokens().users[String(userId)]; saveTokens(); } }
function reload() { mapState = null; tokenState = null; }

// ---------- Discord's approval page ----------
const sign = text => crypto.createHmac('sha256', secret()).update(text).digest('hex').slice(0, 40);
// purpose: v = finishing verification (Member is given on return), l = an existing member approving.
function makeState(userId, guildId, purpose = 'v', minutes = LINK_MINUTES) {
  const body = `${purpose}.${userId}.${guildId}.${Date.now() + minutes * 60000}`;
  return `${body}.${sign(body)}`;
}
function readState(text) {
  const parts = String(text || '').split('.');
  if (parts.length !== 5) return null;
  const [purpose, userId, guildId, until, mac] = parts;
  const expected = sign(`${purpose}.${userId}.${guildId}.${until}`);
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
  if (!/^[vl]$/.test(purpose) || !/^\d{15,22}$/.test(userId) || !/^\d{15,22}$/.test(guildId) || Number(until) < Date.now()) return null;
  return { purpose, userId, guildId };
}
const clientId = client => env('CLIENT_ID') || client?.application?.id || client?.user?.id || '';
function approvalUrl(client, userId, guildId, purpose = 'v') {
  const q = new URLSearchParams({ client_id: clientId(client), response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES.join(' '), state: makeState(userId, guildId, purpose), prompt: 'consent' });
  return `https://discord.com/oauth2/authorize?${q}`;
}
const approvalRow = (client, userId, guildId, purpose = 'v') => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Approve Groovix').setURL(approvalUrl(client, userId, guildId, purpose)));

// The calls to Discord's sign-in service. Tests swap these out.
const net = {
  async grant(params) {
    const body = new URLSearchParams({ client_id: clientId(net.client), client_secret: secret(), ...params });
    const res = await fetch(`${API}/oauth2/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error_description || data.error || `Discord answered ${res.status}`); e.status = res.status; e.code = data.error; throw e; }
    return data;
  },
  async me(accessToken) {
    const res = await fetch(`${API}/users/@me`, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`Discord answered ${res.status}`);
    return res.json();
  },
  async ping(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    return res.ok ? res.text() : '';
  },
  client: null,
};

// A working pass for this member, renewed when it has run out. null = the approval is no longer good.
async function passFor(userId) {
  const row = tokens().users[String(userId)];
  if (!row) return null;
  const access = unlock(row.a);
  if (access && row.exp - Date.now() > 60000) return access;
  const refresh = unlock(row.r);
  if (!refresh) { forget(userId); return null; }
  try {
    const grant = await net.grant({ grant_type: 'refresh_token', refresh_token: refresh });
    remember(userId, grant);
    return grant.access_token;
  } catch (error) {
    if (error.code === 'invalid_grant' || error.status === 400 || error.status === 401) forget(userId); // the member took the approval away
    return null;
  }
}

// ---------- the web page ----------
const bootNonce = crypto.randomBytes(12).toString('hex');
let server = null;
let listening = false;
let listenError = '';
let selfTest = { at: 0, ok: false };
const hits = new Map(); // ip -> [times]
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function page(title, text, good = true) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Groovix | ${esc(title)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1e1f22;color:#f2f3f5;font:16px/1.5 system-ui,sans-serif}main{max-width:26rem;margin:1rem;padding:2rem;border-radius:14px;background:#2b2d31;border-top:4px solid ${good ? '#5865f2' : '#ed4245'}}h1{margin:0 0 .6rem;font-size:1.3rem}p{margin:0;color:#dbdee1}small{display:block;margin-top:1.2rem;color:#949ba4}</style></head>
<body><main><h1>${esc(title)}</h1><p>${esc(text)}</p><small>Groovix | Verification</small></main></body></html>`;
}
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter(t => now - t < 60000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 30;
}

// What happens when Discord sends a member back. Returns { status, title, text, good }.
async function handleCallback(client, query) {
  const bad = (title, text, status = 400) => ({ status, title, text, good: false });
  if (!enabled()) return bad('Not available', 'Approval is switched off.', 503);
  if (query.error) return bad('Approval cancelled', 'You pressed Cancel on Discord\'s page, so nothing was saved. Go back to Discord and press Verify again when you are ready.');
  const st = readState(query.state);
  if (!st || !query.code) return bad('This link has run out', 'Go back to Discord and press Verify again to get a new link.');
  let grant; let who;
  try {
    grant = await net.grant({ grant_type: 'authorization_code', code: String(query.code), redirect_uri: redirectUri() });
    who = await net.me(grant.access_token);
  } catch (error) {
    botLog('WARN', `Recovery: Discord refused an approval: ${error.message}`);
    return bad('Discord did not confirm the approval', 'Go back to Discord and press Verify again. If this keeps happening, tell a staff member.', 502);
  }
  if (!who || String(who.id) !== st.userId) return bad('Wrong Discord account', 'Your browser is signed in to a different Discord account than the one that pressed Verify. Sign in to the right account in the browser, then press Verify again.');
  if (!String(grant.scope || '').split(/\s+/).includes('guilds.join')) return bad('Approval incomplete', 'The approval did not include joining servers. Press Verify again and approve everything on Discord\'s page.');
  remember(st.userId, grant);
  state().outsideAt = Date.now(); saveState();
  const guild = client?.guilds?.cache?.get(st.guildId);
  if (st.purpose === 'v' && guild) {
    try {
      const Verify = require('./verify');
      const member = await guild.members.fetch(st.userId);
      if (require('./protect').raidActive(guild.id)) return bad('Verification is paused', 'Your approval is saved, but verification is paused for a few minutes while a raid is dealt with. Press Verify again shortly.', 200);
      const problem = await Verify.verifyMember(member, 'Passed verification and approved Groovix');
      if (problem) return bad('Almost there', 'Your approval is saved, but I could not give you the Member role. Please tell a staff member.', 200);
      return { status: 200, title: 'You are verified', text: `Welcome to ${guild.name}. You can close this page and go back to Discord.`, good: true };
    } catch (error) {
      botLog('WARN', `Recovery: could not finish verifying ${st.userId}: ${error.message}`);
      return bad('Almost there', 'Your approval is saved, but I could not find you in the server. Join again and press Verify.', 200);
    }
  }
  return { status: 200, title: 'Approval saved', text: 'Thank you. If the server ever has to be rebuilt, Groovix can add you back. You can close this page.', good: true };
}

function startServer(client) {
  net.client = client;
  if (!enabled() || server) return server;
  server = http.createServer(async (req, res) => {
    const send = (status, body, type = 'text/html; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
      res.end(body);
    };
    try {
      if (req.method !== 'GET') return send(405, 'Method not allowed', 'text/plain');
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/health') return send(200, `ok:${bootNonce}`, 'text/plain');
      if (limited(req.socket.remoteAddress || '?')) return send(429, page('Slow down', 'Too many tries. Wait a minute and press Verify again.', false));
      if (url.pathname === '/') return send(200, page('Groovix is online', 'This page finishes verification for the Discord server. Press Verify in Discord to begin.'));
      if (url.pathname === '/callback') {
        const out = await handleCallback(client, Object.fromEntries(url.searchParams));
        return send(out.status, page(out.title, out.text, out.good));
      }
      return send(404, page('Page not found', 'Press Verify in Discord to begin.', false));
    } catch (error) {
      botLog('ERROR', `Recovery web page failed: ${error.message}`);
      try { send(500, page('Something went wrong', 'Go back to Discord and press Verify again.', false)); } catch { /* already answered */ }
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.maxHeadersCount = 50;
  server.on('error', (error) => {
    listening = false;
    listenError = error.code === 'EADDRINUSE' ? `port ${port()} is already in use` : error.message;
    botLog('WARN', `Recovery web page could not start: ${listenError}. Verification carries on without the approval step.`);
  });
  server.on('clientError', (_e, socket) => { try { socket.destroy(); } catch { /* gone */ } });
  server.listen(port(), '0.0.0.0', () => { listening = true; listenError = ''; botLog('INFO', `Recovery web page is listening on port ${port()} (${baseUrl()}).`); });
  if (server.unref) server.unref();
  return server;
}
function stopServer() { return new Promise((resolve) => { if (!server) return resolve(); const s = server; server = null; listening = false; s.close(() => resolve()); s.closeAllConnections?.(); }); }

// Can members reach the web page? Yes when the bot can load its own public address, or when a member came back
// through it during the last week (some hosts do not let a server load its own public address).
async function reachable({ fresh = false } = {}) {
  if (!enabled() || !listening) return false;
  if (!fresh && Date.now() - selfTest.at < SELFTEST_MS) return selfTest.ok || Date.now() - (state().outsideAt || 0) < OUTSIDE_OK_MS;
  let ok = false;
  try { ok = (await net.ping(`${baseUrl()}/health`)) === `ok:${bootNonce}`; } catch { ok = false; }
  selfTest = { at: Date.now(), ok };
  return ok || Date.now() - (state().outsideAt || 0) < OUTSIDE_OK_MS;
}
// The same answer without waiting: what the last test said, and a fresh test started in the background when that
// one is old. Used while a button press is waiting for its reply, where a slow web check would make Discord say
// "This interaction failed".
function reachableNow() {
  if (!enabled() || !listening) return false;
  if (Date.now() - selfTest.at >= SELFTEST_MS) reachable({ fresh: true }).catch(() => {});
  return selfTest.ok || Date.now() - (state().outsideAt || 0) < OUTSIDE_OK_MS;
}
// Approval never stands between a member and the Member role (v1.6.6): passing the check verifies them at once
// and the Approve Groovix button is offered afterwards. Kept so older callers get a plain "no".
async function mustApprove() { return false; }
const webStatus = () => ({ enabled: enabled(), listening, listenError, port: port(), url: baseUrl(), redirect: redirectUri(), selfTestOk: selfTest.ok, selfTestAt: selfTest.at, outsideAt: state().outsideAt || 0, mode: mode() });

// ---------- IDs after a rebuild ----------
// A rebuilt channel or role has a new ID. Settings in .env still name the old one, so every old ID found in a
// setting is swapped for its new one when the bot starts and straight after a rebuild.
// The swap is only right when the rebuilt server is the one Groovix works in. Rebuilding the layout inside a
// second server (a backup kept ready) while the home server is still there must change nothing: before v1.6.8
// it pointed every setting at the backup server, and commands, panels and logs stopped working at home.
// `active` in the saved list says whether the swap is in use; `settle` decides it before the bot logs in.
const KEEP_KEYS = new Set(['BOT_TOKEN', 'CLIENT_SECRET', 'CLIENT_ID', 'OPERATOR', 'RECOVERY_URL', 'GUILD_ID']);
const swapped = new Map(); // setting name -> value as written in .env
function applyIdMap() {
  const st = state();
  const map = st.map;
  // Saved before v1.6.8 there is no `active` mark: a list made in the home server itself counts as in use.
  const legacyHome = st.active === undefined && !!st.guildId && st.guildId === String(process.env.GUILD_ID ?? require('./home').DEFAULT_HOME).trim();
  if ((st.active !== true && !legacyHome) || !Object.keys(map).length) return 0;
  let changedKeys = 0;
  for (const [name, value] of Object.entries(process.env)) {
    if (KEEP_KEYS.has(name) || !/\d{15,22}/.test(String(value)) || !/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
    const next = String(value).replace(/\d{15,22}/g, id => map[id] || id);
    if (next !== value) { if (!swapped.has(name)) swapped.set(name, value); process.env[name] = next; changedKeys++; }
  }
  return changedKeys;
}
// Puts every swapped setting back as it is written in .env.
function revertIdMap() {
  const count = swapped.size;
  for (const [name, value] of swapped) process.env[name] = value;
  swapped.clear();
  return count;
}
const mapId = id => (state().active === true && state().map[String(id)]) || String(id);
const mapInUse = () => state().active === true && Object.keys(state().map).length > 0;
// Decides whether the saved ID list is in use, from the servers the bot is in. `guildIds` is that list.
//   the rebuilt server is the home server ............ in use
//   the home server is gone, the rebuilt one is here .. in use (the rebuilt server takes over)
//   the home server is still here ..................... not in use (the rebuilt one is a spare)
function decide(guildIds) {
  const st = state();
  const here = new Set((guildIds || []).map(String));
  const homeWanted = String(process.env.GUILD_ID ?? require('./home').DEFAULT_HOME).trim();
  const homeHere = !!homeWanted && here.has(homeWanted);
  const before = st.active === true && Object.keys(st.map).length > 0;
  let moved = null;
  // A list made in another server while the home server is still here belongs to a spare server.
  if (homeHere && st.guildId && st.guildId !== homeWanted && Object.keys(st.map).length) {
    st.spares[st.guildId] = { ...(st.spares[st.guildId] || {}), ...st.map };
    moved = st.guildId; st.guildId = null; st.map = {}; st.active = false;
  }
  // The home server is gone and a spare server is here: the spare takes over.
  if (!homeHere && !(st.guildId && here.has(st.guildId))) {
    const spare = Object.keys(st.spares).find(id => here.has(id) && Object.keys(st.spares[id]).length);
    if (spare) { st.guildId = spare; st.map = st.spares[spare]; delete st.spares[spare]; }
  }
  const use = !!st.guildId && here.has(st.guildId) && Object.keys(st.map).length > 0;
  const changed = before !== use || moved !== null || st.active !== use;
  st.active = use;
  if (changed) saveState();
  if (use) applyIdMap(); else revertIdMap();
  try { require('./protect').loadOverrides(); } catch { /* settings load on demand */ }
  return { use, changed: before !== use || moved !== null, spare: moved, rebuilt: st.guildId };
}
// Before logging in: asks Discord which servers the bot is in and settles the saved ID list. Never throws.
async function settle(token, { rest } = {}) {
  try {
    if (!Object.keys(state().map).length && !Object.keys(state().spares).length) return null;
    const { REST, Routes } = require('discord.js');
    const api = rest || new REST({ version: '10' }).setToken(token);
    const guilds = await api.get(Routes.userGuilds());
    const out = decide((Array.isArray(guilds) ? guilds : []).map(g => g.id));
    if (out && out.spare) botLog('WARN', 'Recovery: the saved layout was rebuilt in another server while the home server is still here. Settings point at the home server again; the other server keeps what was made.');
    else if (out && out.changed && out.use) botLog('INFO', 'Recovery: settings now follow the rebuilt server.');
    return out;
  } catch (error) {
    botLog('WARN', `Recovery: could not check which server the rebuilt layout belongs to: ${error.message}`);
    return null;
  }
}

// ---------- rebuild ----------
const restoringUntil = new Map(); // guildId -> time; joins made by the bot are not treated as a raid meanwhile
const restoring = guildId => (restoringUntil.get(guildId) || 0) > Date.now();
const holdGuards = (guildId, ms) => restoringUntil.set(guildId, Date.now() + ms);
let busy = false;
const isBusy = () => busy;

// The old ID -> new ID list of one server: the server Groovix works in, or a spare one.
const mapFor = guildId => { const st = state(); return st.guildId === guildId ? st.map : st.spares[guildId] || {}; };
function plan(guild, snap) {
  const same = snap.guildId === guild.id;
  const map = mapFor(guild.id);
  const roleNow = old => (same && guild.roles.cache.has(old) ? old : (map[old] && guild.roles.cache.has(map[old]) ? map[old] : null));
  const channelNow = old => (same && guild.channels.cache.has(old) ? old : (map[old] && guild.channels.cache.has(map[old]) ? map[old] : null));
  return {
    same, map, roleNow, channelNow,
    roles: snap.roles.filter(r => !roleNow(r.id)),
    channels: snap.channels.filter(c => !channelNow(c.id)),
  };
}

async function rebuild(guild, { progress = async () => {} } = {}) {
  const Snapshot = require('./snapshot');
  const snap = Snapshot.latest();
  if (!snap) throw new Error('No server layout has been saved yet, so there is nothing to rebuild from.');
  if (busy) throw new Error('A rebuild or add-back is already running.');
  busy = true;
  const out = { roles: 0, channels: 0, rolesGiven: 0, failed: [], same: snap.guildId === guild.id, envKeys: 0 };
  try {
    const st = state();
    // In the server Groovix works in the list becomes the one settings follow. Anywhere else (a spare server
    // made ready while the home server is still there) it is kept aside and no setting changes.
    const atHome = require('./home').isHome(guild);
    if (atHome && st.guildId !== guild.id) { st.guildId = guild.id; st.map = st.spares[guild.id] || {}; delete st.spares[guild.id]; }
    if (!atHome && !st.spares[guild.id]) st.spares[guild.id] = {};
    const made = atHome ? st.map : st.spares[guild.id];
    const p = plan(guild, snap);
    const me = guild.members.me;
    const admin = me.permissions.has(P.Administrator);
    const mine = BigInt(me.permissions.bitfield);
    const reason = 'Server recovery: rebuilding the saved layout';
    holdGuards(guild.id, 30 * 60000);

    // Roles, highest first: each new role starts at the bottom, so this leaves them in the saved order.
    for (const r of p.roles) {
      try {
        const wanted = BigInt(r.permissions || 0);
        const base = { name: r.name, hoist: !!r.hoist, mentionable: !!r.mentionable, permissions: admin ? wanted : wanted & mine, reason };
        // A gradient colour needs a boosted server: fall back to the first colour when Discord refuses it.
        const created = await guild.roles.create({ ...base, colors: r.colors || { primaryColor: r.color || 0 } })
          .catch(error => (r.colors ? guild.roles.create({ ...base, colors: { primaryColor: r.color || 0 } }) : Promise.reject(error)));
        made[r.id] = created.id; out.roles++; saveState();
        if (out.roles % 10 === 0) await progress(`Roles: ${out.roles} of ${p.roles.length} made…`);
      } catch (error) { out.failed.push(`role ${r.name}: ${error.message}`); }
    }
    if (!p.same && snap.everyone) {
      const wanted = BigInt(snap.everyone);
      await guild.roles.everyone.setPermissions(admin ? wanted : wanted & mine, reason).catch(error => out.failed.push(`@everyone permissions: ${error.message}`));
    }

    const overwritesFor = c => (c.overwrites || []).map((o) => {
      if (o.type === 0) { const id = o.id === snap.guildId ? guild.id : p.roleNow(o.id) || (made[o.id] && guild.roles.cache.has(made[o.id]) ? made[o.id] : null); return id ? { id, type: 0, allow: BigInt(o.allow), deny: BigInt(o.deny) } : null; }
      return guild.members.cache.has(o.id) ? { id: o.id, type: 1, allow: BigInt(o.allow), deny: BigInt(o.deny) } : null;
    }).filter(Boolean);
    const parentOf = c => (c.parentId ? p.channelNow(c.parentId) || (made[c.parentId] && guild.channels.cache.has(made[c.parentId]) ? made[c.parentId] : null) : null);
    const make = async (c) => {
      const voice = c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice;
      const base = { name: c.name, type: c.type, parent: parentOf(c), permissionOverwrites: overwritesFor(c), reason,
        ...(c.type !== ChannelType.GuildCategory && !voice && c.topic ? { topic: c.topic } : {}),
        ...(c.type !== ChannelType.GuildCategory ? { nsfw: !!c.nsfw } : {}),
        ...(!voice && c.slowmode ? { rateLimitPerUser: c.slowmode } : {}),
        ...(voice && c.bitrate ? { bitrate: Math.min(c.bitrate, guild.maximumBitrate || 96000) } : {}),
        ...(voice && c.userLimit ? { userLimit: c.userLimit } : {}) };
      try { return await guild.channels.create(base); }
      catch (error) {
        // An announcement channel needs a Community server: make it a normal text channel instead.
        if (c.type === ChannelType.GuildAnnouncement) return guild.channels.create({ ...base, type: ChannelType.GuildText });
        throw error;
      }
    };
    const ordered = [...p.channels.filter(c => c.type === ChannelType.GuildCategory), ...p.channels.filter(c => c.type !== ChannelType.GuildCategory)];
    for (const c of ordered) {
      try {
        const created = await make(c);
        made[c.id] = created.id; out.channels++; saveState();
        if (out.channels % 10 === 0) await progress(`Channels: ${out.channels} of ${ordered.length} made…`);
      } catch (error) { out.failed.push(`channel ${c.name}: ${error.message}`); }
    }

    // Same server: members are still here, so the roles that had to be made again are handed back to them.
    if (p.same && snap.members) out.rolesGiven = await giveRolesBack(guild, snap, out.failed);

    // Settings follow the new IDs only when this is the server Groovix works in (see "IDs after a rebuild").
    st.active = atHome ? true : st.active === true && !!st.guildId;
    out.spare = !atHome;
    st.rebuiltAt = Date.now(); saveState();
    if (atHome) out.envKeys = applyIdMap();
    try { require('./protect').loadOverrides(); } catch { /* settings load on demand */ }
    return out;
  } finally { busy = false; holdGuards(guild.id, 60000); }
}

// The ordinary roles a member had in the saved layout, as IDs in this server. Staff roles are left out.
function rolesToGive(guild, snap, userId, { onlyRemade = false } = {}) {
  const st = state();
  const top = guild.members.me.roles.highest.position;
  const out = [];
  for (const old of (snap.members && snap.members[userId]) || []) {
    const id = guild.roles.cache.has(old) && snap.guildId === guild.id ? old : mapFor(guild.id)[old];
    if (!id || (onlyRemade && id === old)) continue;
    const role = guild.roles.cache.get(id);
    if (!role || role.managed || role.position >= top) continue;
    if (POWER.some(flag => role.permissions.has(flag))) continue;
    out.push(id);
  }
  return [...new Set(out)];
}
async function giveRolesBack(guild, snap, failed = []) {
  let given = 0;
  for (const userId of Object.keys(snap.members || {})) {
    const member = guild.members.cache.get(userId);
    if (!member) continue;
    const add = rolesToGive(guild, snap, userId, { onlyRemade: true }).filter(id => !member.roles.cache.has(id));
    if (!add.length) continue;
    try { await member.roles.add(add, 'Server recovery: roles that were made again'); given += add.length; }
    catch (error) { if (failed.length < 40) failed.push(`roles for ${member.user?.tag || userId}: ${error.message}`); }
  }
  return given;
}

// ---------- add members back ----------
async function addMembers(guild, { progress = async () => {}, limit = Infinity, pauseMs = 350 } = {}) {
  if (!enabled()) throw new Error('Server recovery is switched off: CLIENT_SECRET is not set in .env.');
  if (busy) throw new Error('A rebuild or add-back is already running.');
  busy = true;
  const out = { added: 0, already: 0, expired: 0, banned: 0, failed: 0, total: 0 };
  try {
    const snap = require('./snapshot').latest() || { members: {}, guildId: null };
    const CFG = require('./protect').CFG;
    const memberRole = guild.roles.cache.get(mapId(CFG.memberRole())) || guild.roles.cache.get(CFG.memberRole());
    const ids = Object.keys(tokens().users);
    out.total = ids.length;
    holdGuards(guild.id, 6 * 3600000);
    let done = 0;
    for (const userId of ids) {
      if (out.added >= limit) break;
      done++;
      if (guild.members.cache.has(userId)) { out.already++; continue; }
      const access = await passFor(userId);
      if (!access) { out.expired++; continue; }
      const roles = [...new Set([...(memberRole && memberRole.position < guild.members.me.roles.highest.position ? [memberRole.id] : []), ...rolesToGive(guild, snap, userId)])];
      try {
        const member = await guild.members.add(userId, { accessToken: access, roles, fetchWhenExisting: false });
        if (member) out.added++; else out.already++;
      } catch (error) {
        if (error.code === 40007) out.banned++; // banned from this server
        else if (error.status === 401 || error.status === 403 || error.code === 50025) { forget(userId); out.expired++; }
        else { out.failed++; botLog('WARN', `Recovery: could not add ${userId} back: ${error.message}`); }
      }
      if (done % 25 === 0) await progress(`Added ${out.added} of ${ids.length} so far…`);
      if (pauseMs) await new Promise(resolve => setTimeout(resolve, pauseMs));
    }
    return out;
  } finally { busy = false; holdGuards(guild.id, 120000); }
}

// ---------- backup server notice ----------
// The owner keeps a second server ready and saves its invite with /recovery backup. If the main server is lost,
// /recovery notify sends every member a short private message with that link. It is only ever sent when the
// owner runs the command: a false alarm must never message the whole server.
const INVITE = /^https:\/\/(discord\.gg\/|discord(app)?\.com\/invite\/)[A-Za-z0-9-]{2,64}$/;
const validInvite = url => INVITE.test(String(url || '').trim());
// The owner's backup server invite is the built-in default, so it needs no line in .env. /recovery backup replaces it
// (or clears it), and that choice is saved and wins.
const DEFAULT_BACKUP_INVITE = 'https://discord.gg/your-backup-invite';
const backupInvite = () => {
  try {
    const P2 = require('./protect');
    const saved = P2.loadOverrides().BACKUP_INVITE_URL;
    const url = (saved !== undefined && saved !== null ? String(saved) : (process.env.BACKUP_INVITE_URL ?? DEFAULT_BACKUP_INVITE)).trim();
    return validInvite(url) ? url : '';
  } catch { return ''; }
};
function setBackupInvite(url) { const P2 = require('./protect'); if (url) P2.setSetting('BACKUP_INVITE_URL', String(url).trim()); else P2.setSetting('BACKUP_INVITE_URL', ''); }
const NOTIFY_AGAIN_MS = 24 * 3600000;
const pauseSetting = () => { const n = Number(env('RECOVERY_NOTIFY_PAUSE_MS', '1200')); return Number.isFinite(n) && n >= 0 ? n : 1200; };

function noticePayload(client, { serverName, invite, note = '' }) {
  const { EmbedBuilder } = require('discord.js');
  const { footer } = require('./branding');
  const lines = [`**${serverName}** is having problems, so we have moved to our backup server.`, 'Your place is waiting for you. Press the button or use this link:', invite];
  if (note) lines.push('', note);
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle(`${serverName}: join the backup server`).setDescription(lines.join('\n').slice(0, 3500))
    .setFooter(footer(client, 'Notice')).setTimestamp();
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Join the backup server').setURL(invite));
  return { embeds: [embed], components: [row] };
}

// Who would be written to: everyone in the saved layout and everyone still in the main server, without bots,
// without people already in the server the command is run in (when that is the backup server), and without
// anyone who was sent this link during the last day.
async function noticeTargets(guild) {
  const snap = require('./snapshot').latest();
  const ids = new Set(Object.keys((snap && snap.members) || {}));
  const main = snap ? guild.client.guilds.cache.get(snap.guildId) : null;
  for (const g of new Set([main, guild].filter(Boolean))) {
    if (g !== guild || !snap || snap.guildId === guild.id) {
      if (g.members.cache.size < g.memberCount) await g.members.fetch().catch(() => {});
      for (const m of g.members.cache.values()) if (!m.user?.bot) ids.add(m.id);
    }
  }
  if (snap && snap.guildId !== guild.id) for (const id of guild.members.cache.keys()) ids.delete(id); // already in the backup server
  ids.delete(guild.client.user.id);
  const st = state();
  const invite = backupInvite();
  const sent = st.notifiedInvite === invite && st.notified ? st.notified : {};
  const fresh = [...ids].filter(id => !(sent[id] && Date.now() - sent[id] < NOTIFY_AGAIN_MS));
  return { ids: fresh, skipped: ids.size - fresh.length, serverName: (snap && snap.name) || guild.name };
}

async function notify(guild, { progress = async () => {}, pauseMs = pauseSetting(), note = '' } = {}) {
  const invite = backupInvite();
  if (!invite) throw new Error('No backup server link is saved. Set it with `/recovery backup`.');
  if (busy) throw new Error('A rebuild, add-back or notice is already running.');
  busy = true;
  const out = { sent: 0, closed: 0, failed: 0, skipped: 0, total: 0, stopped: '' };
  try {
    const targets = await noticeTargets(guild);
    out.skipped = targets.skipped; out.total = targets.ids.length;
    const st = state();
    if (st.notifiedInvite !== invite) { st.notifiedInvite = invite; st.notified = {}; }
    const payload = noticePayload(guild.client, { serverName: targets.serverName, invite, note });
    let done = 0; let failsInARow = 0;
    for (const id of targets.ids) {
      done++;
      try { await guild.client.users.send(id, payload); out.sent++; failsInARow = 0; st.notified[id] = Date.now(); }
      catch (error) {
        if (error.code === 50007) out.closed++; // private messages closed, or no server shared with the bot any more
        else if (error.code === 40003 || error.code === 20026 || error.code === 40002) { out.stopped = 'Discord asked me to slow down, so I stopped. Run the command again in an hour: nobody is written to twice.'; break; }
        else { out.failed++; failsInARow++; if (failsInARow >= 15) { out.stopped = `Stopped after 15 failures in a row (${error.message}).`; break; } }
      }
      if (done % 20 === 0) { saveState(); await progress(`Sent ${out.sent} of ${targets.ids.length} so far…`); }
      if (pauseMs) await new Promise(resolve => setTimeout(resolve, pauseMs));
    }
    saveState();
    return out;
  } finally { busy = false; }
}

module.exports = {
  validInvite, backupInvite, setBackupInvite, noticePayload, noticeTargets, notify,
  MAP_STORE, TOKEN_STORE, SCOPES, POWER, net, enabled, mode, baseUrl, redirectUri, port, state, reload,
  approved, approvedCount, remember, forget, passFor, makeState, readState, approvalUrl, approvalRow,
  handleCallback, startServer, stopServer, reachable, reachableNow, mustApprove, webStatus,
  applyIdMap, revertIdMap, mapId, mapInUse, decide, settle, plan, rebuild, rolesToGive, giveRolesBack, addMembers, restoring, holdGuards, isBusy,
};
