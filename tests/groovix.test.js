// Run with: npm test
// These tests use fake Discord objects and a temporary storage folder. They never log in or touch real data.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Collection } = require('discord.js');

const ROOT = path.join(__dirname, '..');
const TRAP = '100000000000059000';

// A clean copy of the bot's code pointed at an empty storage folder (like starting the bot on a fresh disk).
function fresh(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'groovix-'))) {
  process.env.DATA_DIR = dir;
  process.env.DISCORD_BACKUP = 'on';
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(ROOT) && !key.includes('node_modules')) delete require.cache[key];
  }
  return dir;
}
const bot = file => require(path.join(ROOT, file));

// A footer that carries its time after a "|": "Groovix | Welcome | 04/12/2026 14:57".
const timed = label => new RegExp(`^${label.replace(/[|]/g, '\\|')} \\| \\d{2}/\\d{2}/\\d{4} \\d{2}:\\d{2}$`);

function fakeGuild(extraChannels = {}) {
  const bans = [];
  const channels = new Collection(Object.entries(extraChannels));
  channels.create = async () => null;
  const guild = {
    id: 'guild1', ownerId: 'owner1', name: 'Test', memberCount: 4242, bansMade: bans,
    client: { user: { id: 'bot1', displayAvatarURL: () => 'https://cdn.test/avatar.png' } },
    bans: { create: async (id, options) => { bans.push({ id, ...options }); } },
    members: { fetch: async () => null, me: { id: 'bot1', permissions: { has: () => true } } },
    roles: { everyone: { id: 'guild1' }, cache: new Collection() },
    channels: { cache: channels, create: async () => null },
  };
  return guild;
}
function fakeMessage(guild, authorId, channelId = TRAP) {
  const message = {
    guild, channelId, content: 'free nitro https://scam.example', system: false, webhookId: null, member: null, deleted: 0,
    attachments: { size: 0 },
    author: { id: authorId, tag: `${authorId}#0`, username: authorId, bot: false, createdTimestamp: Date.now() - 86400000, displayAvatarURL: () => 'https://cdn.test/u.png' },
    delete: async () => { message.deleted++; },
  };
  return message;
}

test('vouch counts survive a restart, an update and a damaged file', () => {
  const dir = fresh();
  let V = bot('utils/vouches.js');
  assert.strictEqual(V.addVouch('hoster1'), 1);
  assert.strictEqual(V.addVouch('hoster1'), 2);
  V.setVouchCount('r100000000000048000', 40); // a role that collects vouches

  fresh(dir); // restart
  V = bot('utils/vouches.js');
  assert.strictEqual(V.addVouch('hoster1'), 3);
  assert.deepStrictEqual(V.sortedCounts(), [['r100000000000048000', 40], ['hoster1', 3]]);

  fs.writeFileSync(path.join(dir, 'vouches.json'), '{"counts": {"hoster1": 3, "r14'); // power cut half-way through a save
  fresh(dir);
  V = bot('utils/vouches.js');
  assert.ok(V.addVouch('hoster1') >= 3, 'the count must come back from the last good copy, not restart at 1');
  assert.ok(fs.readdirSync(dir).some(f => f.includes('.damaged-')), 'the damaged file is kept, not thrown away');
});

test('an update zip cannot reset counts: no saved-data file ships with the bot', () => {
  for (const name of ['vouches', 'tickets', 'honeypot', 'incidents', 'settings', 'greetings', 'branding', 'webhooks', 'updates']) {
    assert.ok(!fs.existsSync(path.join(ROOT, 'data', `${name}.json`)), `data/${name}.json must not be in the package`);
  }
});

test('ticket numbers carry on after a restart', () => {
  const dir = fresh();
  let T = bot('utils/tickets.js');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0001');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0002');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '0001');
  fresh(dir);
  T = bot('utils/tickets.js');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0003');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '0002');
});

test('spam trap: writing in the trap channel is a permanent ban and adds one to Trapped', async () => {
  fresh();
  const H = bot('utils/honeypot.js');
  const guild = fakeGuild();
  assert.strictEqual(H.channelId(), TRAP);

  const messages = [fakeMessage(guild, 'spammer1'), fakeMessage(guild, 'spammer1'), fakeMessage(guild, 'spammer1')];
  await Promise.all(messages.map(m => H.onMessage(m)));
  assert.strictEqual(guild.bansMade.length, 1, 'three quick messages from one account are one ban');
  assert.strictEqual(guild.bansMade[0].id, 'spammer1');
  assert.match(guild.bansMade[0].reason, /spam trap/);
  assert.ok(messages.every(m => m.deleted === 1), 'every message is removed');
  assert.strictEqual(H.trappedCount('guild1'), 1);

  await H.onMessage(fakeMessage(guild, 'spammer2'));
  assert.strictEqual(H.trappedCount('guild1'), 2);

  const owner = fakeMessage(guild, 'owner1');
  await H.onMessage(owner);
  assert.strictEqual(guild.bansMade.length, 2, 'the server owner is never banned');
  assert.strictEqual(owner.deleted, 1);

  const elsewhere = fakeMessage(guild, 'member9', '999');
  assert.strictEqual(await H.onMessage(elsewhere), false);
  assert.strictEqual(elsewhere.deleted, 0, 'other channels are left alone');
  assert.strictEqual(H.trappedCount('guild1'), 2);
});

test('spam trap message: text, non-clickable "Trapped" button and footer', () => {
  const dir = fresh();
  let H = bot('utils/honeypot.js');
  const client = fakeGuild().client;
  let payload = H.panelPayload(client, 'guild1');
  const embed = payload.embeds[0].toJSON();
  assert.strictEqual(embed.title, undefined);
  assert.ok(embed.description.startsWith('### Spam Trap! <a:exclaim:100000000000098000>\n'), 'the headline is the first line of the text');
  assert.match(embed.description, /IMMEDIATELY AND AUTOMATICALLY BANNED/);
  assert.strictEqual(embed.footer.text, 'Groovix | Trapper');
  assert.strictEqual(embed.footer.icon_url, 'https://cdn.test/avatar.png');
  let button = payload.components[0].toJSON().components[0];
  assert.strictEqual(button.label, 'Trapped: 0');
  assert.strictEqual(button.disabled, true);
  assert.strictEqual(button.emoji.name, '🛡️');
  assert.strictEqual(embed.thumbnail.url, 'attachment://groovix-shield.png');

  bot('utils/protect.js').setSetting('HONEYPOT_BUTTON_EMOJI', '<:Groovix_Shield:123456789012345678>');
  fresh(dir);
  H = bot('utils/honeypot.js');
  payload = H.panelPayload(client, 'guild1');
  button = payload.components[0].toJSON().components[0];
  assert.deepStrictEqual({ id: button.emoji.id, name: button.emoji.name }, { id: '123456789012345678', name: 'Groovix_Shield' });
  assert.match(payload.embeds[0].toJSON().thumbnail.url, /emojis\/123456789012345678\.png/);
});

test('welcome and exit messages: no member count, exit footer says Exit', async () => {
  fresh();
  const G = bot('utils/greetings.js');
  const { CFG } = bot('utils/protect.js');
  const sent = [];
  const channel = { isTextBased: () => true, send: async (payload) => { sent.push(payload.embeds[0].toJSON()); } };
  const guild = fakeGuild({ [CFG.welcomeChannel()]: channel, [CFG.exitChannel()]: channel });
  const member = { id: '42', guild, client: guild.client, user: { username: 'newbie', displayAvatarURL: () => 'https://cdn.test/u.png' } };
  await G.sendWelcome(member);
  await G.sendExit(member);
  const [welcome, exit] = sent;
  for (const embed of sent) {
    assert.ok(!JSON.stringify(embed).includes('4242'), 'the member count must not appear');
    assert.ok(!/member \*\*#|We now have/i.test(embed.description));
  }
  assert.match(welcome.footer.text, timed('Groovix | Welcome'));
  assert.match(exit.footer.text, timed('Groovix | Exit'));
  assert.match(welcome.description, /newbie/);
  assert.ok(!/<@|\{user(name)?\}/.test(welcome.description + exit.description), 'only the username is filled in');
  assert.match(exit.description, /newbie/);
});

test('moderation commands take a reason, and the reason is saved in the server log', async () => {
  fresh();
  const names = ['timeout', 'mute', 'untimeout', 'unmute', 'kick', 'ban', 'hackban', 'unban', 'kickrole'];
  for (const name of names) {
    const json = bot(`commands/${name}.js`).data.toJSON();
    assert.ok(json.options.some(o => o.name === 'reason' && o.type === 3), `/${name} needs a reason option`);
  }
  const sub = (cmd, name) => bot(`commands/${cmd}.js`).data.toJSON().options.find(o => o.name === name);
  assert.ok(sub('ticket', 'blacklist').options.some(o => o.name === 'reason'));
  assert.ok(sub('detect', 'user').options.some(o => o.name === 'reason'));

  const M = bot('utils/modlog.js');
  const I = bot('utils/incidents.js');
  assert.strictEqual(M.reasonOf({ options: { getString: () => null } }), 'No reason given');
  assert.strictEqual(M.reasonOf({ options: { getString: () => '  Scamming in tickets ' } }), 'Scamming in tickets');
  const guild = fakeGuild();
  await M.logModeration(guild, {
    action: 'timeout', title: 'Member timed out', target: { id: 'u1', tag: 'bad.guy' }, moderator: { id: 'm1', tag: 'alpha.xex' },
    reason: 'Spamming the vouch channel', fields: [{ name: 'Length', value: '1 hour' }],
  });
  const [saved] = I.listIncidents('guild1');
  assert.strictEqual(saved.reason, 'Spamming the vouch channel');
  assert.strictEqual(saved.action, 'timeout');
  assert.deepStrictEqual([saved.userId, saved.by, saved.byTag], ['u1', 'm1', 'alpha.xex']);
});

test('incident review filters by user, moderation action and date', async () => {
  fresh();
  const I = bot('utils/incidents.js');
  const M = bot('utils/modlog.js');
  const guild = fakeGuild();
  const mod = { id: 'm1', tag: 'alpha.xex' };
  await M.logModeration(guild, { action: 'ban', title: 'Member banned', target: { id: 'u1', tag: 'a' }, moderator: mod, reason: 'x' });
  await M.logModeration(guild, { action: 'kick', title: 'Member kicked', target: { id: 'u2', tag: 'b' }, moderator: mod, reason: 'y' });
  await M.logModeration(guild, { action: 'ban', title: 'Member banned', target: { id: 'u2', tag: 'b' }, moderator: { id: 'm2', tag: 'c' }, reason: 'z' });
  const all = I.listIncidents('guild1');
  all[2].t = Date.UTC(2026, 10, 1, 12); // the first ban happened on 1 November
  assert.strictEqual(all.length, 3);
  assert.strictEqual(I.listIncidents('guild1', { action: 'ban' }).length, 2);
  assert.strictEqual(I.listIncidents('guild1', { userId: 'u2' }).length, 2);
  assert.strictEqual(I.listIncidents('guild1', { userId: 'm1' }).length, 2, 'the staff member who did it also matches');
  assert.strictEqual(I.listIncidents('guild1', { userId: 'u2', action: 'ban' }).length, 1);
  const C = bot('commands/incidents.js');
  const day = C.parseDate('2026-11-01');
  assert.strictEqual(day, Date.UTC(2026, 10, 1));
  assert.strictEqual(C.parseDate('2026-02-31'), null);
  assert.strictEqual(I.listIncidents('guild1', { from: day, to: day + 86400000 - 1 }).length, 1);
  assert.strictEqual(I.listIncidents('guild1', { action: 'kick', from: day, to: day + 86400000 - 1 }).length, 0);
  assert.strictEqual(I.listIncidents('other-guild').length, 0);
  // an incident saved by v1.3.0 (no action) still filters correctly
  assert.strictEqual(I.actionOf({ type: 'spam' }), 'spam');
  const panel = C.panel('guild1', { action: 'ban', period: 'all' });
  assert.ok(panel.components.length <= 5);
  assert.match(panel.embeds[0].toJSON().footer.text, /^2 incidents/);
});

test('PDF audit: one custom-size page exactly as tall as its content, with every incident', async () => {
  fresh();
  const { buildAuditPdf } = bot('utils/auditPdf.js');
  const make = n => Array.from({ length: n }, (_, k) => ({
    id: k + 1, t: Date.now() - k * 3600000, guildId: 'g', type: 'action', action: k % 2 ? 'ban' : 'timeout', title: '🔨 Member banned',
    userId: `90000000000000000${k % 10}`, userTag: `user${k}`, by: '111111111111111111', byTag: 'alpha.xex', reason: `Reason number ${k + 1} 😀`, fields: [],
  }));
  const small = await buildAuditPdf({ serverName: 'Old Gen / Next Gen Services', guildId: '1', incidents: make(3), trapped: 2 });
  const big = await buildAuditPdf({ serverName: 'Old Gen / Next Gen Services', guildId: '1', incidents: make(60), trapped: 2 });
  for (const out of [small, big]) {
    assert.strictEqual(out.buffer.subarray(0, 5).toString(), '%PDF-');
    assert.strictEqual(out.pages.length, 1);
    assert.ok(out.pages[0].height <= 14400, 'PDF readers cannot open taller pages');
    const box = out.buffer.toString('latin1').match(/\/MediaBox \[0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)\]/);
    assert.deepStrictEqual([Number(box[1]), Number(box[2])], [out.pages[0].width, out.pages[0].height]);
  }
  assert.ok(big.pages[0].height > small.pages[0].height + 57 * 20, 'the page grows with the content');
  const huge = await buildAuditPdf({ serverName: 'x', guildId: '1', incidents: make(900) });
  assert.ok(huge.pages.length > 1 && huge.pages.every(p => p.height <= 14400), 'very long logs continue on another custom-size page');
});

test('lost storage folder: counts are put back from the Discord backup, existing files are never overwritten', async () => {
  const dir = fresh();
  let B = bot('utils/backup.js');
  const backupMessage = {
    author: { id: 'bot1' }, content: `${B.MARK} • now`,
    attachments: [{ filename: 'vouches.json', url: 'mem://vouches' }, { filename: 'tickets.json', url: 'mem://tickets' }],
  };
  const rest = {
    get: async (route) => {
      if (route === '/users/@me') return { id: 'bot1' };
      if (route === '/users/@me/guilds') return [{ id: 'guild1' }];
      if (route === '/guilds/guild1/channels') return [{ id: 'c1', type: 0, name: 'groovix-backup' }];
      if (route === '/channels/c1/messages') return [backupMessage];
      throw new Error(`unexpected ${route}`);
    },
  };
  const files = { 'mem://vouches': '{"counts":{"hoster1":57},"stickyId":null}', 'mem://tickets': '{"counters":{"guild1:oldgen":12}}' };
  const restored = await B.restoreIfNeeded('token', { rest, download: async url => files[url] });
  assert.deepStrictEqual(restored.sort(), ['tickets', 'vouches']);
  assert.strictEqual(bot('utils/vouches.js').addVouch('hoster1'), 58);
  assert.strictEqual(bot('utils/tickets.js').nextNumber('guild1', 'oldgen'), '0013');

  // Second start: the folder is there, so nothing is fetched and nothing is replaced.
  fresh(dir);
  B = bot('utils/backup.js');
  const again = await B.restoreIfNeeded('token', { rest: { get: async () => { throw new Error('must not be called'); } } });
  assert.deepStrictEqual(again, []);
  assert.strictEqual(bot('utils/vouches.js').addVouch('hoster1'), 59);
});

test('counts saved by v1.3.0 in data/ are carried over on the first start', () => {
  const dir = fresh();
  const legacy = path.join(ROOT, 'data', 'vouches.json');
  fs.writeFileSync(legacy, '{"counts":{"hoster7":21},"stickyId":null}');
  try {
    bot('utils/store.js').migrateLegacy();
    assert.strictEqual(bot('utils/vouches.js').addVouch('hoster7'), 22);
    assert.ok(fs.existsSync(path.join(dir, 'vouches.json')));
  } finally { fs.rmSync(legacy, { force: true }); }
});

test('every command and event loads, and Discord will accept the command list', () => {
  fresh();
  const names = new Set();
  for (const file of fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.js'))) {
    const command = bot(`commands/${file}`);
    if (!command.data) continue;
    const json = command.data.toJSON();
    assert.ok(!names.has(json.name), `duplicate command /${json.name}`);
    names.add(json.name);
    assert.strictEqual(typeof command.execute, 'function');
  }
  assert.ok(names.size <= 100);
  for (const name of ['honeypot', 'incidents', 'mute', 'unmute', 'untimeout', 'healthcheck', 'webhook']) assert.ok(names.has(name), `/${name} is missing`);
  for (const file of fs.readdirSync(path.join(ROOT, 'events')).filter(f => f.endsWith('.js'))) {
    const event = bot(`events/${file}`);
    assert.ok(event.name && typeof event.execute === 'function', `events/${file}`);
  }
});

// ---- v1.5.0 ----
const SNOW = n => String(1000000000000000000n + BigInt(n));
function fakeTextChannel(guild, id, name = 'channel') {
  const messages = []; // oldest first
  const channel = {
    id, name, guild, client: guild.client, parentId: null, sent: messages,
    isTextBased: () => true, isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: {
      fetch: async ({ limit = 100, before } = {}) => {
        const older = messages.filter(m => !before || BigInt(m.id) < BigInt(before)).sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1)).slice(0, limit);
        const page = new Collection(older.map(m => [m.id, m]));
        return page;
      },
    },
    send: async (payload) => channel.add(guild.client.user.id, payload, { bot: true }),
    add: (authorId, payload, { bot = false, reference = null } = {}) => {
      const message = {
        id: SNOW(messages.length + 1), channelId: id, guild, system: false, content: payload.content || '',
        embeds: (payload.embeds || []).map(e => (e.toJSON ? e.toJSON() : e)), components: payload.components || [],
        author: { id: authorId, bot, tag: `${authorId}#0`, username: authorId }, reference,
        attachments: new Collection(), mentions: { members: new Collection() },
        reply: async p => channel.add(guild.client.user.id, p, { bot: true, reference: { messageId: message.id } }),
        edit: async (p) => { message.embeds = (p.embeds || []).map(e => (e.toJSON ? e.toJSON() : e)); message.edits = (message.edits || 0) + 1; return message; },
        delete: async () => { messages.splice(messages.indexOf(message), 1); },
      };
      messages.push(message);
      return message;
    },
  };
  guild.channels.cache.set(id, channel);
  return channel;
}
const HOSTER = '222222222222222222';
const HOSTER2 = '333333333333333333';
const CUSTOMER = '444444444444444444';
function vouchGuild() {
  process.env.VOUCH_CHANNEL_ID = '100000000000004000';
  process.env.HOSTER_ROLE_ID = '555555555555555555';
  const guild = fakeGuild();
  const member = id => ({ id, user: { id, bot: false }, guild, roles: { cache: new Collection([['555555555555555555', { id: '555555555555555555', name: 'Hoster' }]]) } });
  guild.members.fetch = async (arg) => { const id = typeof arg === 'string' ? arg : arg.user; return [HOSTER, HOSTER2].includes(id) ? member(id) : null; };
  return { guild, channel: fakeTextChannel(guild, '100000000000004000', 'vouches') };
}

test('vouches posted while the bot was off are counted on the next start', async () => {
  const dir = fresh();
  let { guild, channel } = vouchGuild();
  let V = bot('utils/vouches.js');
  await V.handleVouchMessage(channel.add(CUSTOMER, { content: `<@${HOSTER}> 10/10` }));
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 1]]);

  // The bot is off: two more vouches arrive, one of them for another hoster. A self-vouch must not count.
  channel.add(CUSTOMER, { content: `<@${HOSTER}> great again` });
  channel.add(CUSTOMER, { content: `<@${HOSTER2}> fast` });
  channel.add(HOSTER, { content: `<@${HOSTER}> I am great` });

  fresh(dir); // restart
  V = bot('utils/vouches.js');
  const result = await V.syncFromChannel(guild);
  assert.strictEqual(result.mode, 'caught-up');
  assert.strictEqual(result.added, 2);
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 2], [HOSTER2, 1]]);
  assert.match(channel.sent[channel.sent.length - 1].embeds[0].description, /now has \*\*1\*\* vouch/);

  fresh(dir); // another restart with nothing new: nothing is counted twice
  V = bot('utils/vouches.js');
  assert.strictEqual((await V.syncFromChannel(guild)).added, 0);
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 2], [HOSTER2, 1]]);
});

test('lost vouch counts are rebuilt from the vouches channel without any command', async () => {
  fresh();
  const { guild, channel } = vouchGuild();
  const V = bot('utils/vouches.js');
  // History: the bot once said the hoster had 69 (a count set by hand), then two vouches it never answered, and an old one before.
  channel.add(CUSTOMER, { content: `<@${HOSTER}> old vouch from before` });
  const asked = channel.add(CUSTOMER, { content: `<@${HOSTER}> nice` });
  channel.add('bot1', { embeds: [V.vouchEmbed(CUSTOMER, HOSTER, 69)] }, { bot: true, reference: { messageId: asked.id } });
  channel.add(CUSTOMER, { content: `<@${HOSTER}> again` });
  channel.add(CUSTOMER, { content: `<@${HOSTER}> and again` });
  channel.add(CUSTOMER, { content: `<@${HOSTER2}> first one` });

  const result = await V.syncFromChannel(guild);
  assert.strictEqual(result.mode, 'rebuilt');
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 71], [HOSTER2, 1]]);
  assert.strictEqual(V.addVouch(HOSTER), 72);
});

test('ticket numbers continue from the highest number found in the server, and never go backwards', async () => {
  fresh();
  const T = bot('utils/tickets.js');
  const guild = fakeGuild();
  const category = T.CFG.category();
  guild.channels.cache.set('c1', { id: 'c1', name: 'oldgenservices-sam-0041', parentId: category });
  guild.channels.cache.set('c2', { id: 'c2', name: 'closed-0007', parentId: category, topic: 'Next Gen Services ticket #0007 for sam#0' });
  const transcripts = fakeTextChannel(guild, T.CFG.transcript(), 'ticket-transcript');
  transcripts.add('bot1', {}, { bot: true }).attachments.set('a', { name: 'transcript-oldgenservices-kim-0058.html' });

  assert.deepStrictEqual(await T.reconcileCounters(guild), { oldgen: 58, nextgen: 7 });
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0059');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '0008');
  assert.deepStrictEqual(await T.reconcileCounters(guild), {}, 'a second look changes nothing');

  // A counter that was somehow set too low is ignored: the saved tickets know better.
  const d = T.load(); d.counters['guild1:oldgen'] = 2; d.history.push({ type: 'oldgen', number: '0090' }); T.save(d);
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0091');
});

function healthGuild({ botPosition = 10, admin = false, missing = [] } = {}) {
  const { PermissionsBitField } = require('discord.js');
  const guild = fakeGuild();
  const role = (id, name, position) => { const r = { id, name, position, managed: false }; guild.roles.cache.set(id, r); return r; };
  const botRole = role('botrole', 'Groovix', botPosition);
  role('100000000000026000', 'Member', 5);
  role('100000000000037000', 'Unverified', 4);
  role('100000000000043000', 'Ticket Blacklist', 3);
  role('100000000000049000', 'Giveaways', 2); // read by /giveaway
  role('100000000000057000', 'Moderator', 6); // one of the roles that may unclaim anyone's ticket
  const has = (flag) => {
    const flags = Array.isArray(flag) ? flag : [flag];
    if (admin) return true;
    return flags.every(f => f !== PermissionsBitField.Flags.Administrator && !missing.includes(f));
  };
  guild.members.me = { id: 'bot1', permissions: { has }, roles: { highest: botRole } };
  const visible = { '100000000000038000': ['100000000000037000'] }; // verify channel: Unverified only
  const add = (id, name, type, parentId = null) => guild.channels.cache.set(id, {
    id, name, type, parentId, isTextBased: () => type === 0,
    permissionsFor: who => ({ has: () => (who.id === 'bot1' ? true : (visible[id] || []).includes(who.id)) }),
  });
  add('100000000000036000', 'Verification', 4);
  add('100000000000038000', 'verify', 0, '100000000000036000');
  return guild;
}

test('health check: flags missing permissions, a bot role that is too low, and a healthy verification setup', () => {
  fresh();
  const { PermissionsBitField } = require('discord.js');
  let H = bot('utils/health.js');

  const good = healthGuild({ admin: true });
  assert.ok(H.checkPermissions(good).every(i => i.level === 'ok'));
  assert.ok(H.checkRoles(good).every(i => i.level === 'ok'), JSON.stringify(H.checkRoles(good)));
  // v1.5.6: the roles /giveaway and ticket unclaiming depend on are reported when they are missing
  const noRoles = healthGuild({ admin: true });
  noRoles.roles.cache.delete('100000000000049000'); noRoles.roles.cache.delete('100000000000057000');
  const notes = H.checkRoles(noRoles).filter(i => i.level === 'warn').map(i => i.text).join(' ');
  assert.match(notes, /Giveaways\*\* role \(100000000000049000\) does not exist/);
  assert.match(notes, /TICKET_SENIOR_ROLE_IDS/);
  assert.ok(H.checkVerification(good).every(i => i.level === 'ok'), JSON.stringify(H.checkVerification(good)));

  const noBan = healthGuild({ missing: [PermissionsBitField.Flags.BanMembers, PermissionsBitField.Flags.ManageWebhooks] });
  const perms = H.checkPermissions(noBan).filter(i => i.level === 'fail').map(i => i.text);
  assert.strictEqual(perms.length, 2);
  assert.ok(perms.some(t => t.includes('Ban Members')) && perms.some(t => t.includes('Manage Webhooks')));

  const low = healthGuild({ botPosition: 4 }); // level with Unverified, below Member
  const roles = H.checkRoles(low).filter(i => i.level === 'fail');
  assert.strictEqual(roles.length, 2, 'Member and Unverified are both out of reach');

  // Verified members who can still see the verify channel, and Unverified members who can't, are both reported.
  const open = healthGuild({ admin: true });
  open.channels.cache.get('100000000000038000').permissionsFor = who => ({ has: () => who.id !== '100000000000037000' });
  const levels = H.checkVerification(open).map(i => i.level);
  assert.ok(levels.includes('fail') && levels.includes('warn'));

  const result = H.run(low);
  assert.ok(result.fail >= 2);
  assert.match(H.verdict(result), /Not ready/);
  assert.match(H.toEmbed(low.client, result).toJSON().footer.text, timed('Groovix | Health Check'));
});

test('health check: the storage folder is tested by really writing to it', () => {
  const dir = fresh();
  let H = bot('utils/health.js');
  assert.strictEqual(H.checkStorage()[0].level, 'ok');
  assert.deepStrictEqual(fs.readdirSync(dir).filter(f => f.startsWith('.health-')), [], 'the test file is cleaned up');

  const blocked = path.join(dir, 'a-file-not-a-folder');
  fs.writeFileSync(blocked, 'x');
  fresh(path.join(blocked, 'storage')); // a folder that can't be created
  H = bot('utils/health.js');
  const first = H.checkStorage()[0];
  assert.strictEqual(first.level, 'fail');
  assert.match(first.text, /Counts would be lost/);
});

test('webhook message: colour, headline, custom emojis, button and the Groovix | Webhooks footer', () => {
  fresh();
  const W = bot('utils/webhooks.js');
  assert.strictEqual(W.parseColor('#7B61FF'), 0x7b61ff);
  assert.strictEqual(W.parseColor('gold'), 0xf1c40f);
  assert.strictEqual(W.parseColor('f0a'), 0xff00aa);
  assert.strictEqual(W.parseColor('sparkly'), null);

  const guild = fakeGuild();
  guild.emojis = { cache: new Collection([['1', { id: '100000000000045000', name: 'OGServices_Logo', animated: true }]]) };
  const text = W.resolveEmojis(':OGServices_Logo: hi <a:pin:100000000000097000> :unknown_one: 12:30:45', guild);
  assert.strictEqual(text, '<a:OGServices_Logo:100000000000045000> hi <a:pin:100000000000097000> :unknown_one: 12:30:45');

  const payload = W.buildPayload(guild.client, { headline: 'Big news', text: 'Hello **there**', color: 0x7b61ff, buttonLabel: 'Open', buttonUrl: 'https://discord.gg/oldgenservices' });
  const embed = payload.embeds[0].toJSON();
  assert.strictEqual(embed.color, 0x7b61ff);
  assert.strictEqual(embed.description, '## Big news\nHello **there**');
  assert.deepStrictEqual(embed.footer, { text: 'Groovix | Webhooks', icon_url: 'https://cdn.test/avatar.png' });
  assert.strictEqual(payload.components[0].toJSON().components[0].url, 'https://discord.gg/oldgenservices');
  assert.strictEqual(W.buildPayload(guild.client, { text: 'x', buttonLabel: 'Bad', buttonUrl: 'not a link' }).components.length, 0);
  assert.strictEqual(W.messageIdFrom('https://discord.com/channels/1/2/100000000000102000'), '100000000000102000');
});

// A channel with one bot-owned webhook that records what is sent and edited through it.
function hookChannel(guild, id, name) {
  const channel = fakeTextChannel(guild, id, name);
  const hook = {
    id: `hook-${id}`, token: 'secret', owner: { id: 'bot1' }, avatar: 'abc', name: 'Groovix', posts: [], edits: [],
    edit: async (o) => { hook.name = o.name; return hook; },
    send: async (payload) => { const m = { id: SNOW(5000 + hook.posts.length), as: hook.name, embeds: payload.embeds.map(e => e.toJSON()) }; hook.posts.push(m); return m; },
    editMessage: async (messageId, payload) => { hook.edits.push(messageId); hook.posts.find(m => m.id === messageId).embeds = payload.embeds.map(e => e.toJSON()); },
    deleteMessage: async (messageId) => { hook.posts = hook.posts.filter(m => m.id !== messageId); },
  };
  channel.fetchWebhooks = async () => new Collection([[hook.id, hook]]);
  guild.client.fetchWebhook = async () => hook;
  guild.client.user.avatar = 'avatar1';
  return { channel, hook };
}

test('updates feed: the whole history is posted once, oldest first, and a new version is posted on its own', async () => {
  const dir = fresh();
  let U = bot('utils/updates.js');
  const guild = fakeGuild();
  const { hook } = hookChannel(guild, U.channelId(), 'groovix-updates');
  const versions = U.changelog().map(e => e.version);
  assert.strictEqual(versions[0], '1.0.0');
  assert.strictEqual(versions[versions.length - 1], require(path.join(ROOT, 'package.json')).version, 'the newest update must describe this version');

  let result = await U.sync(guild, { pause: 0 });
  assert.strictEqual(result.posted, versions.length);
  assert.deepStrictEqual(hook.posts.map(m => m.embeds[0].description.match(/^## v([\d.]+)/)[1]), versions);
  assert.strictEqual(hook.posts[0].as, 'Groovix Updates');
  assert.strictEqual(hook.posts[0].embeds[0].footer.text, 'Groovix | Updates');

  fresh(dir); // restart: nothing is posted twice
  U = bot('utils/updates.js');
  result = await U.sync(guild, { pause: 0 });
  assert.deepStrictEqual([result.posted, result.edited], [0, 0]);
  assert.strictEqual(hook.posts.length, versions.length);

  // The next update zip ships a longer changelog: only the new version is posted.
  const file = path.join(ROOT, 'data', 'changelog.json');
  const original = fs.readFileSync(file, 'utf8');
  try {
    fs.writeFileSync(file, JSON.stringify([...JSON.parse(original), { version: '9.9.9', title: 'Future', changes: ['**Something new**'] }]));
    result = await U.sync(guild, { pause: 0 });
    assert.strictEqual(result.posted, 1);
    assert.match(hook.posts[hook.posts.length - 1].embeds[0].description, /^## v9\.9\.9 — Future\n- \*\*Something new\*\*$/);
  } finally { fs.writeFileSync(file, original); }

  // A new bot avatar redraws every update in the list.
  guild.client.user.avatar = 'avatar2';
  result = await U.sync(guild, { pause: 0 });
  assert.strictEqual(result.posted, 0);
  assert.strictEqual(result.edited, versions.length);
});

test('webhook messages are saved without the webhook token and redrawn when the avatar changes', async () => {
  const dir = fresh();
  const W = bot('utils/webhooks.js');
  const guild = fakeGuild();
  const { channel, hook } = hookChannel(guild, '100000000000012000', 'news');
  const saved = await W.post(channel, { name: 'Old Gen News', headline: 'Hello', text: 'World', color: 0xed4245 }, { by: 'staff1' });
  assert.strictEqual(hook.posts[0].as, 'Old Gen News');
  assert.strictEqual(W.find('guild1', saved.messageId).headline, 'Hello');
  assert.ok(!fs.readFileSync(path.join(dir, 'webhooks.json'), 'utf8').includes('secret'), 'the webhook token must never be written to disk');

  await W.update(guild, saved, { headline: 'Hello again', color: 0x57f287 });
  assert.strictEqual(hook.posts[0].embeds[0].description, '## Hello again\nWorld');
  assert.strictEqual(hook.posts[0].embeds[0].color, 0x57f287);

  assert.strictEqual(await W.refreshAll(guild, { onlyStale: true }), 0, 'same avatar: nothing to redraw');
  guild.client.user.avatar = 'avatar2';
  assert.strictEqual(await W.refreshAll(guild, { onlyStale: true }), 1);
});

test('boosts: one thank-you in the booster channel per boost', async () => {
  fresh();
  const B = bot('utils/boosts.js');
  const guild = fakeGuild();
  const channel = fakeTextChannel(guild, B.channelId(), 'server-boosts');
  assert.strictEqual(B.channelId(), '100000000000101000');
  const user = { id: 'u1', username: 'sam', bot: false, displayAvatarURL: () => 'https://cdn.test/u.png' };
  assert.strictEqual(B.startedBoosting({ premiumSinceTimestamp: null }, { premiumSinceTimestamp: 1 }), true);
  assert.strictEqual(B.startedBoosting({ premiumSinceTimestamp: 1 }, { premiumSinceTimestamp: 1 }), false);
  assert.strictEqual(await B.thank(guild, user), true);
  assert.strictEqual(await B.thank(guild, user), false, 'the same boost reported twice is thanked once');
  assert.strictEqual(channel.sent.length, 1);
  const embed = channel.sent[0].embeds[0];
  assert.match(embed.description, /Thank you for boosting the server, <@u1>!/);
  assert.match(embed.footer.text, timed('Groovix | Boosters'));
});

test('invite message: the link, the logo, a copyable link, kept as one message', async () => {
  fresh();
  const I = bot('utils/invite.js');
  const guild = fakeGuild();
  const channel = fakeTextChannel(guild, I.channelId(), 'server-invite');
  assert.strictEqual(I.channelId(), '100000000000056000');
  await I.ensurePanel(guild);
  await I.ensurePanel(guild); // a restart edits the same message instead of posting another
  assert.strictEqual(channel.sent.length, 1);
  assert.strictEqual(channel.sent[0].edits, 1);
  const embed = channel.sent[0].embeds[0];
  assert.strictEqual(embed.description, 'https://discord.gg/xb360 <a:OGServices_Logo:100000000000045000>\n\n`https://discord.gg/xb360`');
  assert.strictEqual(embed.footer.text, 'Groovix | Invite');
});

// ---- v1.5.1 ----
// A staff member's form or button press, recording what the bot answers.
function fakeInteraction(guild, kind, customId, { fields = {}, values = [], member } = {}) {
  const interaction = {
    guild, customId, values, client: guild.client, shown: null, modal: null, followUps: [],
    user: { id: 'staff1', tag: 'staff1#0' },
    member: member || { id: 'staff1', permissions: { has: () => true } },
    inCachedGuild: () => true,
    isModalSubmit: () => kind === 'modal', isButton: () => kind === 'button', isStringSelectMenu: () => kind === 'select',
    isFromMessage: () => false,
    fields: { getTextInputValue: key => fields[key] || '' },
    deferReply: async () => {}, deferUpdate: async () => {},
    reply: async (p) => { interaction.shown = p; }, editReply: async (p) => { interaction.shown = p; }, update: async (p) => { interaction.shown = p; },
    followUp: async (p) => { interaction.followUps.push(p); },
    showModal: async (m) => { interaction.modal = m; },
  };
  return interaction;
}
const buttonIds = shown => shown.components.flatMap(row => row.toJSON().components.map(c => c.custom_id)).filter(Boolean);

test('webhook preview: nothing is posted until Publish is pressed, and Cancel posts nothing', async () => {
  fresh();
  const W = bot('utils/webhooks.js');
  const handler = bot('events/Webhooks.js');
  const guild = fakeGuild();
  guild.emojis = { cache: new Collection([['1', { id: '100000000000045000', name: 'OGServices_Logo', animated: true }]]) };
  const { hook } = hookChannel(guild, '100000000000012000', 'news');
  const chosen = { channelId: '100000000000012000', name: 'Old Gen News', color: 0xf1c40f, avatarUrl: null, imageUrl: null, pingRoleId: null };
  const fields = { headline: ':OGServices_Logo: Big news', text: 'Hello :not_here:', buttonLabel: '', buttonUrl: '' };

  let id = W.hold({ mode: 'create', chosen });
  const form = fakeInteraction(guild, 'modal', `wh:create:${id}`, { fields });
  await handler.execute(form);
  assert.strictEqual(hook.posts.length, 0, 'sending the form must not post anything');
  const [info, message] = form.shown.embeds.map(e => e.toJSON());
  assert.strictEqual(info.author.name, 'Old Gen News');
  assert.match(info.description, /#f1c40f/);
  assert.match(info.description, /couldn't find this emoji: `:not_here:`/);
  assert.strictEqual(message.color, 0xf1c40f);
  assert.strictEqual(message.description, '## <a:OGServices_Logo:100000000000045000> Big news\nHello :not_here:');
  assert.deepStrictEqual(message.footer, { text: 'Groovix | Webhooks', icon_url: 'https://cdn.test/avatar.png' });
  assert.deepStrictEqual(buttonIds(form.shown), [`whp:publish:${id}`, `whp:edit:${id}`, `whp:cancel:${id}`]);

  // Edit text opens the form again with what was typed, and still posts nothing.
  const edit = fakeInteraction(guild, 'button', `whp:edit:${id}`);
  await handler.execute(edit);
  assert.strictEqual(edit.modal.toJSON().components[1].components[0].value, 'Hello :not_here:');
  assert.strictEqual(hook.posts.length, 0);

  const publish = fakeInteraction(guild, 'button', `whp:publish:${id}`);
  await handler.execute(publish);
  assert.strictEqual(hook.posts.length, 1);
  assert.strictEqual(hook.posts[0].as, 'Old Gen News');
  assert.match(publish.shown.content, /Webhook message posted/);
  await handler.execute(fakeInteraction(guild, 'button', `whp:publish:${id}`));
  assert.strictEqual(hook.posts.length, 1, 'a second press of Publish must not post it twice');

  id = W.hold({ mode: 'create', chosen });
  await handler.execute(fakeInteraction(guild, 'modal', `wh:create:${id}`, { fields }));
  const cancel = fakeInteraction(guild, 'button', `whp:cancel:${id}`);
  await handler.execute(cancel);
  assert.match(cancel.shown.content, /Nothing was posted/);
  assert.strictEqual(hook.posts.length, 1);

  // Editing a posted message: the preview shows the new text, the message itself only changes on Publish.
  const saved = W.list('guild1')[0];
  id = W.hold({ mode: 'edit', chosen: { messageId: saved.messageId, color: null, name: null, avatarUrl: null, imageUrl: null } });
  const editForm = fakeInteraction(guild, 'modal', `wh:edit:${id}`, { fields: { ...fields, text: 'Changed' } });
  await handler.execute(editForm);
  assert.match(editForm.shown.embeds[1].toJSON().description, /Changed$/);
  assert.match(hook.posts[0].embeds[0].description, /Hello :not_here:$/);
  await handler.execute(fakeInteraction(guild, 'button', `whp:publish:${id}`));
  assert.match(hook.posts[0].embeds[0].description, /Changed$/);
});

test('count check: finds mismatches, "correct all" only raises, lowering must be picked, and undo puts it back', async () => {
  fresh();
  const { guild, channel } = vouchGuild();
  const V = bot('utils/vouches.js');
  const T = bot('utils/tickets.js');
  const C = bot('utils/counts.js');
  const by = { id: 'owner1', tag: 'owner#0' };
  // The channel shows 71 for the first hoster and 1 for the second.
  const asked = channel.add(CUSTOMER, { content: `<@${HOSTER}> nice` });
  channel.add('bot1', { embeds: [V.vouchEmbed(CUSTOMER, HOSTER, 69)] }, { bot: true, reference: { messageId: asked.id } });
  channel.add(CUSTOMER, { content: `<@${HOSTER}> again` });
  channel.add(CUSTOMER, { content: `<@${HOSTER}> and again` });
  channel.add(CUSTOMER, { content: `<@${HOSTER2}> first one` });
  // Saved: the first hoster is 2 short, the second has 4 more than the channel shows.
  const d = { counts: { [HOSTER]: 69, [HOSTER2]: 5 }, cursors: {} };
  bot('utils/store.js').write('vouches', d);
  // Tickets: the server shows #0058 for Old Gen, the saved counter says 40.
  guild.channels.cache.set('c1', { id: 'c1', name: 'oldgenservices-sam-0058', parentId: T.CFG.category() });
  T.setCounter('guild1', 'oldgen', 40);

  const report = await C.compare(guild);
  const status = Object.fromEntries(report.rows.map(r => [C.rowId(r), [r.saved, r.found, r.status]]));
  assert.deepStrictEqual(status[`vouch:${HOSTER}`], [69, 71, 'low']);
  assert.deepStrictEqual(status[`vouch:${HOSTER2}`], [5, 1, 'high']);
  assert.deepStrictEqual(status['ticket:oldgen'], [40, 58, 'low']);
  assert.deepStrictEqual(status['ticket:nextgen'], [0, 0, 'ok']);
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 69], [HOSTER2, 5]], 'checking must not change anything');

  const entry = C.apply(guild, C.tooLow(report), by, 'weekly check');
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 71], [HOSTER2, 5]], 'the higher saved count is left alone');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0059');
  assert.deepStrictEqual(entry.changes.map(c => [c.key, c.from, c.to]), [[HOSTER, 69, 71], ['oldgen', 40, 58]]);
  assert.strictEqual(C.history('guild1')[0].by, 'owner1');

  // Lowering only happens when that row is picked.
  C.apply(guild, C.mismatches(report).filter(r => C.rowId(r) === `vouch:${HOSTER2}`), by);
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 71], [HOSTER2, 1]]);
  assert.strictEqual(C.mismatches(await C.compare(guild)).filter(r => r.kind === 'vouch').length, 0);

  // Undo puts the last correction back; the one before it stays.
  const undone = C.undo(guild, by);
  assert.deepStrictEqual(undone.restored.map(c => [c.key, c.from]), [[HOSTER2, 5]]);
  assert.deepStrictEqual(V.sortedCounts(), [[HOSTER, 71], [HOSTER2, 5]]);

  // Undoing the first correction: the ticket number has moved on (#0059 was handed out), so it is left alone.
  const second = C.undo(guild, by);
  assert.deepStrictEqual(second.restored.map(c => c.key), [HOSTER]);
  assert.deepStrictEqual(second.skipped.map(c => c.key), ['oldgen']);
  assert.strictEqual(C.undo(guild, by), null);

  // A count typed in with /setvouchcount is "set by hand", not a mistake.
  V.setVouchCount(HOSTER, 500);
  const hand = (await C.compare(guild)).rows.find(r => r.key === HOSTER);
  assert.strictEqual(hand.status, 'hand');
});

test('count check: only the server owner, trusted IDs and admins may use it', async () => {
  fresh();
  process.env.ANTINUKE_TRUSTED_IDS = 'coowner1';
  const C = bot('utils/counts.js');
  const guild = fakeGuild();
  const member = (id, admin) => ({ id, permissions: { has: () => admin } });
  assert.strictEqual(C.mayManage(guild, member('owner1', false)), true);
  assert.strictEqual(C.mayManage(guild, member('coowner1', false)), true);
  assert.strictEqual(C.mayManage(guild, member('admin1', true)), true);
  assert.strictEqual(C.mayManage(guild, member('staff1', false)), false);

  const press = fakeInteraction(guild, 'button', 'ct:low:anything', { member: member('staff1', false) });
  await bot('events/Counts.js').execute(press);
  assert.match(press.shown.content, /Only the server owner and admins/);
  delete process.env.ANTINUKE_TRUSTED_IDS;
});



test('invite URL upgrades the old setting while preserving other custom invites', () => {
  fresh();
  const I = bot('utils/invite.js');
  const previous = process.env.INVITE_URL;
  try {
    delete process.env.INVITE_URL;
    assert.strictEqual(I.inviteUrl(), 'https://discord.gg/xb360');
    process.env.INVITE_URL = 'https://discord.gg/oldgenservices';
    assert.strictEqual(I.inviteUrl(), 'https://discord.gg/xb360');
    process.env.INVITE_URL = 'https://discord.gg/another-server';
    assert.strictEqual(I.inviteUrl(), 'https://discord.gg/another-server');
  } finally {
    if (previous === undefined) { delete process.env.INVITE_URL; }
    else { process.env.INVITE_URL = previous; }
  }
});


test('commands responds to operator, admin, staff and member within Discord embed limits', async () => {
  fresh();
  const C = bot('commands/commands.js');
  const previous = process.env.OPERATOR;
  process.env.OPERATOR = 'operator';
  try {
    for (const [id, permissions] of [
      ['operator', []], ['admin', ['Administrator']], ['staff', ['ManageMessages']], ['member', []],
    ]) {
      let deferred = false;
      let response = null;
      const interaction = {
        client: fakeGuild().client,
        user: { id },
        member: { permissions: { has: flag => permissions.some(name => require('discord.js').PermissionsBitField.Flags[name] === flag) } },
        deferReply: async () => { deferred = true; },
        editReply: async payload => { assert.strictEqual(deferred, true); response = payload; },
      };
      await C.execute(interaction);
      assert.ok(response, `${id} must receive a response`);
      const embeds = response.embeds.map(embed => embed.toJSON());
      assert.ok(embeds.length <= 10);
      let total = 0;
      for (const embed of embeds) {
        assert.ok(embed.description.length <= 4096);
        total += embed.title.length + embed.description.length + embed.footer.text.length;
      }
      assert.ok(total <= 6000, `Discord rejects ${id} responses over 6000 embed characters`);
      assert.strictEqual(embeds.length, id === 'operator' ? 5 : id === 'admin' ? 4 : id === 'staff' ? 3 : 2);
    }
  } finally {
    if (previous === undefined) { delete process.env.OPERATOR; }
    else { process.env.OPERATOR = previous; }
  }
});

test('count history PDF contains every saved correction and uses fitted pages', async () => {
  fresh();
  const { buildCountHistoryPdf } = bot('utils/auditPdf.js');
  const entries = [{ id: 'correction-1', at: Date.UTC(2026, 11, 3, 17, 10), by: 'admin1', byTag: 'Admin', reason: 'Repair mismatch', changes: [{ kind: 'vouch', key: 'hoster1', from: 12, to: 18 }, { kind: 'ticket', key: 'oldgen', from: 40, to: 58 }], undoneAt: null }];
  const report = await buildCountHistoryPdf({ guildId: 'guild1', serverName: 'Old Gen / Next Gen Services', entries });
  assert.strictEqual(report.buffer.subarray(0, 4).toString(), '%PDF');
  assert.strictEqual(report.pages.length, 1);
  assert.strictEqual(report.pages[0].width, 1000);
  assert.ok(report.pages[0].height > 264 && report.pages[0].height < 1000);
  fs.writeFileSync('/tmp/groovix-count-history-qa.pdf', report.buffer);
});

test('backup rehearsal validates newest backups and never changes live data', async () => {
  const dir = fresh();
  const store = bot('utils/store.js');
  const vouches = JSON.stringify({ counts: { hoster1: 18 } });
  const tickets = JSON.stringify({ counters: { 'guild1:oldgen': 58 }, tickets: {}, history: [] });
  store.write('vouches', { counts: { hoster1: 99 } });
  store.write('tickets', { counters: { 'guild1:oldgen': 100 }, tickets: {}, history: [] });
  const snapshot = () => {
    const files = {};
    function walk(folder) { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.isDirectory()) walk(file); else files[file] = fs.readFileSync(file).toString('base64'); } }
    walk(dir); return files;
  };
  const before = snapshot();
  const guild = fakeGuild();
  let writes = 0;
  guild.channels.create = async () => { writes++; };
  const backup = { id: 'backup1', name: 'groovix-backup', isTextBased: () => true, permissionsFor: () => ({ has: () => true }), messages: { fetch: async () => new Collection([['m1', { id: 'm1', author: { id: 'bot1' }, content: '💾 Groovix backup', createdTimestamp: 2000, attachments: new Collection([['v', { name: 'vouches.json', url: 'v' }], ['t', { name: 'tickets.json', url: 't' }]]) }]]) } };
  guild.channels.cache.set('backup1', backup);
  const B = bot('utils/backupCheck.js');
  const report = await B.checkLatest(guild, { download: async url => url === 'v' ? vouches : tickets });
  assert.strictEqual(report.discordError, null);
  const remote = report.rows.filter(row => row.source === 'Discord');
  assert.deepStrictEqual(remote.map(row => [row.name, row.ok, row.total]), [['vouches', true, 18], ['tickets', true, 58]]);
  assert.deepStrictEqual(snapshot(), before);
  assert.strictEqual(writes, 0);
  const damaged = await B.checkLatest(guild, { download: async () => '{invalid' });
  assert.strictEqual(damaged.rows.filter(row => row.source === 'Discord' && row.ok === false).length, 2);
  assert.deepStrictEqual(snapshot(), before);
  assert.throws(() => B.validateSnapshot('vouches', '{"counts":{"u":-1}}'));
  assert.throws(() => B.validateSnapshot('tickets', '{"counters":{"g:oldgen":1.5},"tickets":{},"history":[]}'));
});

test('count PDF and backup check reject non-admin members', async () => {
  fresh();
  const C = bot('commands/counts.js');
  for (const sub of ['export', 'backupcheck']) {
    const guild = fakeGuild(); let replied = false; let deferred = false;
    await C.execute({ guild, client: guild.client, user: { id: 'member1' }, member: { id: 'member1', permissions: { has: () => false } }, options: { getSubcommand: () => sub }, reply: async () => { replied = true; }, deferReply: async () => { deferred = true; } });
    assert.strictEqual(replied, true);
    assert.strictEqual(deferred, false);
  }
});

test('admins receive the correction PDF and backup-check result through the slash commands', async () => {
  fresh();
  const http = require('node:http');
  const server = http.createServer((request, response) => { response.writeHead(404); response.end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const guild = fakeGuild();
    guild.client.user.displayAvatarURL = () => `http://127.0.0.1:${address.port}/avatar.png`;
    const C = bot('utils/counts.js');
    C.apply(guild, [{ kind: 'vouch', key: 'hoster1', found: 18 }], { id: 'admin1', tag: 'Admin' }, 'Repair mismatch');
    const command = bot('commands/counts.js');
    for (const sub of ['export', 'backupcheck']) {
      let reply = null; let deferred = false;
      await command.execute({ guild, client: guild.client, user: { id: 'admin1' }, member: { id: 'admin1', permissions: { has: () => true } }, options: { getSubcommand: () => sub }, deferReply: async () => { deferred = true; }, editReply: async payload => { reply = payload; } });
      assert.strictEqual(deferred, true);
      assert.ok(reply);
      if (sub === 'export') {
        assert.strictEqual(reply.files.length, 1);
        assert.strictEqual(reply.files[0].attachment.subarray(0, 4).toString(), '%PDF');
        assert.match(reply.files[0].name, /groovix-count-corrections-.*\.pdf$/);
      } else {
        assert.strictEqual(reply.embeds[0].toJSON().title, 'Backup restore check');
        assert.strictEqual(reply.embeds[0].toJSON().fields.length, 3);
      }
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

// ---- v1.5.2 ----
test('logging never stops the bot: a missing logs folder is created, an unusable one is ignored', () => {
  const dir = fresh();
  const logs = path.join(dir, 'logs-that-do-not-exist-yet', 'deeper');
  process.env.LOG_DIR = logs;
  let L = bot('utils/logger.js');
  assert.doesNotThrow(() => L.xeonLog('INFO', 'first line'));
  assert.doesNotThrow(() => L.xeonLog('ERROR', new Error('with a stack')));
  const text = fs.readFileSync(path.join(logs, 'ticket.log'), 'utf8');
  assert.match(text, /INFO \[Groovix\] first line/);
  assert.match(text, /ERROR \[Groovix\] with a stack/);

  // A log folder that can't exist (its parent is a file): the bot must carry on and only use the console.
  const blocker = path.join(dir, 'a-file');
  fs.writeFileSync(blocker, 'x');
  process.env.LOG_DIR = path.join(blocker, 'logs');
  fresh(dir);
  L = bot('utils/logger.js');
  assert.doesNotThrow(() => L.xeonLog('ERROR', 'still running'));
  assert.doesNotThrow(() => L.xeonLog(undefined, undefined));
  delete process.env.LOG_DIR;
});

// ---- v1.5.3 ----
test('rules panel contains all twelve rules, clickable channels and Groovix branding within Discord limits', () => {
  fresh();
  const R = bot('utils/rules.js');
  assert.strictEqual(R.channelId(), '100000000000030000');
  const payload = R.panelPayload(fakeGuild().client);
  const embeds = payload.embeds.map(embed => embed.toJSON());
  assert.strictEqual(embeds.length, 2);
  assert.strictEqual(embeds[1].footer.text, 'Groovix | Rules');
  assert.strictEqual(embeds[1].footer.icon_url, 'https://cdn.test/avatar.png');
  const fields = embeds.flatMap(embed => embed.fields || []);
  assert.strictEqual(fields.length, 13, 'twelve rules plus the reminder');
  assert.deepStrictEqual(fields.slice(0, 12).map(field => Number(field.name.match(/^\d+/)[0])), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const text = JSON.stringify(embeds);
  assert.match(text, /<#100000000000028000>/);
  assert.match(text, /<#100000000000029000>/);
  assert.match(text, /instant ban/);
  assert.match(text, /permanent ban/);
  let total = 0;
  for (const embed of embeds) {
    assert.ok((embed.description || '').length <= 4096);
    assert.ok(embed.fields.length <= 25);
    for (const field of embed.fields) {
      assert.ok(field.name.length <= 256);
      assert.ok(field.value.length > 0 && field.value.length <= 1024);
    }
    total += (embed.title || '').length + (embed.description || '').length + (embed.footer?.text || '').length
      + embed.fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
  }
  assert.ok(total <= 6000, `Discord rejects rules messages over 6000 embed characters (got ${total})`);
});

test('environment example includes the rules channel without copying the uploaded private token', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(example, /^RULES_CHANNEL_ID=100000000000030000$/m);
  assert.match(example, /^BOT_TOKEN=paste_your_bot_token_here$/m);
  assert.ok(!/BOT_TOKEN=\S*[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.test(example), 'a real bot token must never ship in the example');
});

test('polls: one vote each, changing and removing a vote, multiple choice, and no votes after closing', () => {
  fresh();
  const Polls = bot('utils/polls.js');
  const base = { guildId: 'g', channelId: 'c', question: 'Old gen or next gen?', options: ['Old gen', 'Next gen', 'Both'], createdBy: 'u0' };
  const single = Polls.create(base);
  assert.strictEqual(Polls.vote(single.id, 'u1', 0), 'added');
  assert.strictEqual(Polls.vote(single.id, 'u1', 1), 'changed');
  assert.strictEqual(Polls.vote(single.id, 'u2', 1), 'added');
  assert.deepStrictEqual(Polls.tally(single).counts, [0, 2, 0]);
  assert.strictEqual(Polls.tally(single).voters, 2);
  assert.strictEqual(Polls.vote(single.id, 'u2', 1), 'removed');
  assert.deepStrictEqual(Polls.tally(single).counts, [0, 1, 0]);
  assert.strictEqual(Polls.resultLine(single), '🏆 **Next gen** won with 1 vote (100%).');

  const multi = Polls.create({ ...base, multiple: true });
  Polls.vote(multi.id, 'u1', 0); Polls.vote(multi.id, 'u1', 2); Polls.vote(multi.id, 'u2', 2);
  assert.deepStrictEqual(Polls.tally(multi).counts, [1, 0, 2]);
  assert.strictEqual(Polls.tally(multi).voters, 2);
  assert.deepStrictEqual(Polls.tally(multi).percent, [33, 0, 67]);

  const tie = Polls.create(base);
  Polls.vote(tie.id, 'u1', 0); Polls.vote(tie.id, 'u2', 1);
  assert.match(Polls.resultLine(tie), /^It's a tie between \*\*Old gen\*\* and \*\*Next gen\*\* with 1 vote each\.$/);
  assert.strictEqual(Polls.resultLine(Polls.create(base)), 'Nobody voted.');

  Polls.update(single.id, { closed: true });
  assert.strictEqual(Polls.vote(single.id, 'u3', 0), 'closed');
  const expired = Polls.create({ ...base, endsAt: Date.now() - 1 });
  assert.strictEqual(Polls.vote(expired.id, 'u3', 0), 'closed');
  assert.deepStrictEqual(Polls.tally(single).counts, [0, 1, 0]);
});

test('polls are saved to storage and come back after a restart', () => {
  const dir = fresh();
  let Polls = bot('utils/polls.js');
  const poll = Polls.create({ guildId: 'g', channelId: 'c', question: 'Q?', options: ['A', 'B'], createdBy: 'u0', endsAt: Date.now() + 60000 });
  Polls.vote(poll.id, 'u1', 1);
  fresh(dir);
  Polls = bot('utils/polls.js');
  const back = Polls.get(poll.id);
  assert.deepStrictEqual(back.votes, { u1: [1] });
  assert.strictEqual(back.closed, false);
  assert.strictEqual(Polls.create({ guildId: 'g', channelId: 'c', question: 'Next?', options: ['A', 'B'], createdBy: 'u0' }).id, poll.id + 1);
});

test('poll message: footer is Groovix | Polls, hidden results stay hidden until it closes, a closed poll has no working buttons', () => {
  fresh();
  const Polls = bot('utils/polls.js');
  const client = { user: { displayAvatarURL: () => 'https://cdn.test/avatar.png' } };
  const poll = Polls.create({ guildId: 'g', channelId: 'c', question: 'Q?', options: Array.from({ length: 10 }, (_, i) => `Answer ${i + 1}`), createdBy: 'u0', hideResults: true, anonymous: true });
  Polls.vote(poll.id, 'u1', 3);
  let view = Polls.render(client, poll);
  assert.deepStrictEqual(view.embeds[0].data.footer, { text: 'Groovix | Polls', icon_url: 'https://cdn.test/avatar.png' });
  assert.ok(!/%/.test(view.embeds[0].data.description), 'results must be hidden while the poll is open');
  assert.strictEqual(view.components.length, 3, 'ten answers fit in two rows plus one row of controls');
  assert.ok(!JSON.stringify(view.components).includes('poll:who:'), 'an anonymous poll has no "Who voted" button');
  Polls.update(poll.id, { closed: true, closedAt: Date.now() });
  view = Polls.render(client, poll);
  assert.match(view.embeds[0].data.description, /Answer 4\*\* 🏆/);
  assert.match(view.embeds[0].data.description, /100%/);
  assert.strictEqual(view.components.length, 1);
  assert.strictEqual(view.components[0].components[0].data.disabled, true);
});

test('server logs: every log the owner asked for has a home, grouped into a few channels', () => {
  fresh();
  const L = bot('utils/serverlogs.js');
  const asked = ['New Member', 'Role', 'User', 'Message', 'Channel', 'Thread', 'Poll', 'Invite', 'Webhook', 'Admin Command', 'Voice Channel', 'Auto-Mod Update',
    'Application', 'Event', 'Stage', 'Soundboard', 'Anti-Nuke', 'Anti-Raid', 'Anti-Bot'];
  const homes = [...Object.values(L.GROUPS).flatMap(g => g.holds), ...L.SECURITY_HOLDS];
  for (const kind of asked) assert.ok(homes.includes(kind), `${kind} Logs has no channel`);
  assert.strictEqual(new Set(homes).size, homes.length, 'a log kind must live in one channel only');
  assert.ok(Object.keys(L.GROUPS).length <= 8, 'the logs must stay grouped into a few channels');
  const names = Object.values(L.GROUPS).map(g => g.name);
  assert.strictEqual(new Set(names).size, names.length);
  for (const g of Object.values(L.GROUPS)) assert.match(g.name, /^[a-z]+-logs$/);
});

test('server logs never throw, and switch off with SERVER_LOGS=off', async () => {
  fresh();
  const L = bot('utils/serverlogs.js');
  const { EmbedBuilder } = require('discord.js');
  assert.strictEqual(await L.post(null, 'members', 'User', new EmbedBuilder().setTitle('x')), null);
  assert.strictEqual(await L.post({ channels: null }, 'members', 'User', new EmbedBuilder().setTitle('x')), null);
  assert.strictEqual(await L.logCommand({ guild: { channels: null }, options: { data: [{ type: 3, name: 'reason', value: 'x' }] }, commandName: 'ban', user: { id: '1' } }), null);
  process.env.SERVER_LOGS = 'off';
  try { assert.strictEqual(L.enabled(), false); } finally { delete process.env.SERVER_LOGS; }
});

test('backups: a message from the bot or from its own Groovix Backup webhook counts, anyone else\'s does not', () => {
  fresh();
  const B = bot('utils/backup.js');
  assert.strictEqual(B.HOOK_NAME, 'Groovix Backup');
  assert.strictEqual(B.mine({ author: { id: 'bot1' } }, 'bot1'), true);
  assert.strictEqual(B.mine({ author: { id: 'hook9' }, webhook_id: 'hook9', application_id: 'bot1' }, 'bot1'), true);
  assert.strictEqual(B.mine({ author: { id: 'hook9' }, webhookId: 'hook9' }, 'bot1', new Set(['hook9'])), true);
  assert.strictEqual(B.mine({ author: { id: 'hook7' }, webhook_id: 'hook7' }, 'bot1', new Set(['hook9'])), false);
  assert.strictEqual(B.mine({ author: { id: 'someone' } }, 'bot1', new Set(['hook9'])), false);
});

test('environment example: only the bot token is left to fill in', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(example, /^BOT_TOKEN=paste_your_bot_token_here$/m);
  assert.match(example, /^SERVER_LOGS_CATEGORY_ID=100000000000039000$/m);
  assert.match(example, /^BACKUP_CHANNEL_ID=100000000000100000$/m);
  assert.match(example, /^SERVER_LOGS=on$/m);
  for (const key of ['CLIENT_ID', 'OPERATOR', 'TICKET_CATEGORY_ID', 'VOUCH_CHANNEL_ID', 'VERIFY_CHANNEL_ID', 'MEMBER_ROLE_ID', 'UNVERIFIED_ROLE_ID', 'WELCOME_CHANNEL_ID', 'EXIT_CHANNEL_ID',
    'HONEYPOT_CHANNEL_ID', 'RULES_CHANNEL_ID', 'BOOSTER_CHANNEL_ID', 'INVITE_CHANNEL_ID', 'INVITE_URL', 'UPDATES_CHANNEL_ID', 'STAFF_ROLE_IDS']) {
    assert.match(example, new RegExp(`^${key}=\\S+$`, 'm'), `${key} must already be filled in`);
  }
});

test('/embedcreator follows the same access as /webhook, and /ping carries the Ping Status footer', () => {
  fresh();
  const embed = bot('commands/embedcreator.js').data.toJSON();
  const hook = bot('commands/webhook.js').data.toJSON();
  assert.strictEqual(embed.default_member_permissions, hook.default_member_permissions);
  assert.match(fs.readFileSync(path.join(ROOT, 'commands', 'ping.js'), 'utf8'), /footer\(client, 'Ping Status'\)/);
});

test('rules can be changed without editing code: saved wording is used, oversize wording is refused, reset restores the original', () => {
  const dir = fresh();
  let R = bot('utils/rules.js');
  const client = { user: { displayAvatarURL: () => 'https://cdn.test/avatar.png' } };
  const original = R.current();
  assert.strictEqual(original.rules.length, 12);
  assert.strictEqual(original.custom, false);

  const edited = { ...original, rules: [...original.rules.slice(0, 2), { name: '3. No Advertising', value: '> **3.1** Changed in Discord.' }, ...original.rules.slice(3), { name: '13. No Spoilers', value: '> **13.1** Use spoiler tags.' }] };
  assert.strictEqual(R.saveContent(edited, { id: 'admin1' }), null);
  fresh(dir); // restart
  R = bot('utils/rules.js');
  const fields = R.panelPayload(client).embeds.flatMap(e => e.data.fields);
  assert.strictEqual(fields.length, 14, 'thirteen rules plus the reminder');
  assert.deepStrictEqual(fields[2], { name: '3. No Advertising', value: '> **3.1** Changed in Discord.' });
  assert.strictEqual(fields[12].name, '13. No Spoilers');
  assert.strictEqual(R.panelPayload(client).embeds.at(-1).data.footer.text, 'Groovix | Rules');

  const tooLong = { ...R.current(), rules: [...R.current().rules, ...[1, 2, 3].map(n => ({ name: `Extra ${n}`, value: 'x'.repeat(1024) }))] };
  assert.match(R.saveContent(tooLong, null), /Discord allows 6000 characters/);
  assert.match(R.saveContent({ ...R.current(), rules: [{ name: 'Only', value: 'y'.repeat(1025) }] }, null), /1 to 1024 characters/);
  assert.match(R.saveContent({ ...R.current(), rules: [] }, null), /at least one rule/);
  assert.strictEqual(R.current().rules.length, 13, 'a refused change must leave the saved rules alone');

  R.resetContent({ id: 'admin1' });
  assert.deepStrictEqual(R.current().rules, R.RULES);
  assert.strictEqual(R.current().intro, R.INTRO);
});

// ---- v1.5.5 ----
function undoGuild() {
  const guild = fakeGuild();
  const calls = { unbanned: [], untimed: [], rolesAdded: [] };
  const member = {
    id: 'u9', user: { id: 'u9', tag: 'admin#0', bot: false }, bannable: true, kickable: true, timedOut: null,
    roles: {
      cache: new Collection([['guild1', { id: 'guild1', managed: false }], ['r1', { id: 'r1', managed: false }], ['r2', { id: 'r2', managed: false }], ['boost', { id: 'boost', managed: true }]]),
      set: async (ids) => { member.roles.cache = new Collection(ids.map(id => [id, { id, managed: id === 'boost' }])); },
      add: async (id) => { if (id === 'r2') throw new Error('Missing Permissions'); calls.rolesAdded.push(id); },
    },
    timeout: async (ms) => { member.timedOut = ms; if (ms === null) calls.untimed.push(member.id); },
    ban: async () => {}, kick: async () => {},
  };
  guild.members.fetch = async () => member;
  guild.bans.remove = async (id) => { if (id === 'ghost') { const e = new Error('Unknown Ban'); e.code = 10026; throw e; } calls.unbanned.push(id); };
  guild.roles.cache = new Collection([['r1', { id: 'r1' }], ['r2', { id: 'r2' }]]);
  return { guild, calls, member };
}

test('undo: a trap ban is lifted, a spam timeout is removed, each only once and with the reason logged', async () => {
  fresh();
  const I = bot('utils/incidents.js');
  const U = bot('utils/undo.js');
  const { EmbedBuilder } = require('discord.js');
  const { guild, calls } = undoGuild();
  const admin = { id: 'a1', tag: 'groovix' };
  const ban = await I.logIncident(guild, 'honeypot', new EmbedBuilder().setTitle('🛡️ Groovix Shield: trapped and banned'), { userId: 'u1', action: 'honeypot', undo: { kind: 'ban' } });
  const spam = await I.logIncident(guild, 'spam', new EmbedBuilder().setTitle('🧹 Spam stopped'), { userId: 'u9', undo: { kind: 'timeout' } });
  const kick = await I.logIncident(guild, 'raid', new EmbedBuilder().setTitle('🛡️ Account kicked: x'), { userId: 'u3', undo: { kind: 'kick' } });
  const staff = await I.logIncident(guild, 'action', new EmbedBuilder().setTitle('🔨 Member banned'), { userId: 'u4', action: 'ban' });

  assert.ok(U.canUndo(ban) && U.canUndo(spam));
  assert.ok(!U.canUndo(kick) && !U.canUndo(staff));

  const first = await U.undoIncident(guild, ban, admin, 'False alarm');
  assert.ok(first.ok);
  assert.deepStrictEqual(calls.unbanned, ['u1']);
  const again = await U.undoIncident(guild, I.getIncident('guild1', ban.id), admin, 'again');
  assert.ok(!again.ok);
  assert.match(again.message, /already undone/);
  assert.deepStrictEqual(calls.unbanned, ['u1'], 'an incident is undone once only');

  assert.ok((await U.undoIncident(guild, spam, admin, 'They apologised')).ok);
  assert.deepStrictEqual(calls.untimed, ['u9']);

  assert.match((await U.undoIncident(guild, kick, admin, 'x')).message, /kick can't be undone/);
  assert.match((await U.undoIncident(guild, staff, admin, 'x')).message, /\/unban/);
  assert.match((await U.undoIncident(guild, null, admin, 'x')).message, /no incident/);

  const undone = I.listIncidents('guild1', { action: 'undo' });
  assert.strictEqual(undone.length, 2);
  assert.deepStrictEqual(undone.map(i => i.reason).sort(), ['False alarm', 'They apologised']);
  assert.ok(undone.every(i => i.by === 'a1'));
  assert.strictEqual(I.getIncident('guild1', ban.id).undone.by, 'a1');
});

test('undo: incidents saved by older versions (no undo details) can still be reversed', async () => {
  fresh();
  const I = bot('utils/incidents.js');
  const U = bot('utils/undo.js');
  const { EmbedBuilder } = require('discord.js');
  const { guild, calls } = undoGuild();
  const old = await I.logIncident(guild, 'honeypot', new EmbedBuilder().setTitle('🛡️ Groovix Shield: trapped and banned'), { userId: 'ghost', action: 'honeypot' });
  assert.strictEqual(old.undo, undefined);
  assert.strictEqual(U.undoKind(old), 'ban');
  const result = await U.undoIncident(guild, old, { id: 'a1', tag: 'groovix' }, '');
  assert.ok(result.ok, 'someone already unbanned by hand still counts as undone');
  assert.match(result.message, /no longer banned/);
  assert.deepStrictEqual(calls.unbanned, []);
});

test('anti-nuke: the limit from /antinuke set is used, the quarantine records the roles it took, and undo gives them back', async () => {
  const dir = fresh();
  process.env.ANTINUKE_ACTION_LIMIT = '3'; process.env.ANTINUKE_ACTION_SECONDS = '10'; process.env.ANTINUKE_ACTION = 'quarantine';
  let P = bot('utils/protect.js');
  P.setSetting('ANTINUKE_ACTION_LIMIT', 2);
  fresh(dir); // restart: the change must still be there
  P = bot('utils/protect.js');
  assert.strictEqual(P.CFG.nukeActions(), 2);

  const N = bot('utils/antinuke.js');
  const I = bot('utils/incidents.js');
  const U = bot('utils/undo.js');
  const { AuditLogEvent } = require('discord.js');
  const { guild, calls, member } = undoGuild();
  guild.roles.create = async () => ({});
  await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.ChannelDelete, targetId: 'c1', changes: [] }, guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 0, 'one delete is below the limit');
  await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.ChannelDelete, targetId: 'c2', changes: [] }, guild);
  const [incident] = I.listIncidents('guild1', { type: 'nuke' });
  assert.ok(incident, 'the second delete reaches the limit of 2');
  assert.deepStrictEqual(incident.undo, { kind: 'quarantine', roles: ['r1', 'r2'] });
  assert.deepStrictEqual([...member.roles.cache.keys()], ['boost'], 'every role except the managed one was taken');
  assert.ok(member.timedOut > 0);

  const result = await U.undoIncident(guild, incident, { id: 'owner1', tag: 'groovix' }, 'It was the co-owner tidying up');
  assert.ok(result.ok);
  assert.deepStrictEqual(calls.rolesAdded, ['r1']);
  assert.match(result.message, /1 role could not be given back/);
  assert.strictEqual(member.timedOut, null);

  // the owner is never touched
  await N.onAuditEntry({ executorId: 'owner1', action: AuditLogEvent.ChannelDelete, targetId: 'c3', changes: [] }, guild);
  await N.onAuditEntry({ executorId: 'owner1', action: AuditLogEvent.ChannelDelete, targetId: 'c4', changes: [] }, guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 1);
});

test('anti-nuke trusted list: people added from Discord are trusted, saved, and can be removed', () => {
  const dir = fresh();
  process.env.ANTINUKE_TRUSTED_IDS = 'envtrusted';
  let P = bot('utils/protect.js');
  const guild = fakeGuild();
  assert.ok(P.isTrusted(guild, 'owner1') && P.isTrusted(guild, 'envtrusted'));
  assert.ok(!P.isTrusted(guild, 'coowner'));
  P.setExtraTrusted(['coowner']);
  fresh(dir);
  P = bot('utils/protect.js');
  assert.ok(P.isTrusted(guild, 'coowner'));
  P.setExtraTrusted([]);
  assert.ok(!P.isTrusted(guild, 'coowner'));
  assert.ok(P.isTrusted(guild, 'envtrusted'), 'the .env list is untouched');
  delete process.env.ANTINUKE_TRUSTED_IDS;
});

test('/antinuke set and /incidents undo refuse people who are not allowed', async () => {
  fresh();
  const I = bot('utils/incidents.js');
  const { EmbedBuilder } = require('discord.js');
  const { guild, calls } = undoGuild();
  const replies = [];
  const interaction = (userId, sub, admin) => ({
    guild, user: { id: userId, tag: userId }, member: { permissions: { has: () => admin } },
    options: { getSubcommand: () => sub, get: name => (name === 'action_limit' ? { value: 9 } : null), getInteger: () => 1, getString: () => 'x', getUser: () => ({ id: 'u5', bot: false }) },
    reply: async (payload) => { replies.push(payload.content); }, deferReply: async () => {}, editReply: async (payload) => { replies.push(payload.content); },
  });
  await bot('commands/antinuke.js').execute(interaction('admin2', 'set', true));
  assert.match(replies.pop(), /Only the server owner and trusted people/);
  assert.strictEqual(bot('utils/protect.js').CFG.nukeActions(), Number(process.env.ANTINUKE_ACTION_LIMIT || 3));
  await bot('commands/antinuke.js').execute(interaction('admin2', 'trust', true));
  assert.match(replies.pop(), /Only the server owner can change who is trusted/);

  await I.logIncident(guild, 'nuke', new EmbedBuilder().setTitle('☢️ Anti-nuke triggered'), { userId: 'u9', undo: { kind: 'ban' } });
  const inc = bot('commands/incidents.js');
  await inc.execute(interaction('mod1', 'undo', false));
  assert.match(replies.pop(), /Only Administrators/);
  await inc.execute(interaction('admin2', 'undo', true));
  assert.match(replies.pop(), /only be undone by the server owner or a trusted person/);
  assert.deepStrictEqual(calls.unbanned, []);
  await inc.execute(interaction('owner1', 'undo', true));
  assert.deepStrictEqual(calls.unbanned, ['u9']);
});

test('welcome and exit lists: 50 each, every one names the member, none shows a count, and the list starts again after the last', () => {
  fresh();
  const G = bot('utils/greetings.js');
  for (const kind of ['welcome', 'exit']) {
    const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', `${kind}-messages.json`), 'utf8'));
    assert.strictEqual(items.length, 50);
    assert.strictEqual(new Set(items).size, 50, 'no message twice');
    for (const text of items) {
      assert.ok(text.includes('{username}'), `"${text}" must name the member`);
      assert.strictEqual(text.replaceAll('{username}', '').includes('{'), false, `"${text}" may only fill in the username`);
      assert.ok(!/\{count\}|member #|members?\b.*\d|\d/.test(text), `"${text}" must not show a count`);
    }
    const first = G.next(kind);
    const seen = [first, ...Array.from({ length: 50 }, () => G.next(kind))];
    assert.strictEqual(new Set(seen.slice(0, 50)).size, 50, 'every message is used once before any repeats');
    const start = items.indexOf(first);
    assert.deepStrictEqual(seen.slice(0, 50), [...items.slice(start), ...items.slice(0, start)], 'the list is walked in order');
    assert.strictEqual(seen[50], first, 'and starts again after the last');
  }
});

// ---------------------------------------------------------------- v1.5.6
const OWNER_ROLE = '100000000000041000';
const CO_OWNER_ROLE = '100000000000051000';
const ADMIN_ROLE = '100000000000033000';
const MOD_ROLE = '100000000000057000';
const TICKET_SUPPORT_ROLE = '100000000000034000';
const OLD_GEN_HOSTER_ROLE = '100000000000027000';
const GIVEAWAYS_ROLE = '100000000000049000';
function fakeMember(id, roleIds = [], { admin = false, name = id, guild = { ownerId: 'owner1' } } = {}) {
  return {
    id, guild, displayName: name, user: { id, username: name, bot: false },
    permissions: { has: () => admin },
    roles: { cache: new Collection(roleIds.map(r => [r, { id: r }])) },
    displayAvatarURL: () => `https://cdn.test/avatars/${id}.png`,
  };
}
// A small pretend server for giveaways: one giveaway channel, the giveaway log channel and a few members.
function giveawayServer() {
  const G = bot('utils/giveaways.js');
  const client = { user: { id: 'bot1', displayAvatarURL: () => 'https://cdn.test/bot.png' }, channels: { cache: new Collection() }, guilds: { cache: new Collection() } };
  const guild = { id: 'guild1', ownerId: 'owner1', client, channels: { cache: new Collection() }, members: { cache: new Collection(), fetch: async () => null } };
  client.guilds.cache.set(guild.id, guild);
  let n = 0;
  const makeChannel = (id) => {
    const sent = [];
    const channel = {
      id, sent, isTextBased: () => true,
      send: async (payload) => {
        const message = { id: `${100000000000117000n + BigInt(++n)}`, channel, payload, content: payload.content || '', embeds: (payload.embeds || []).map(e => e.toJSON()), components: (payload.components || []).map(c => c.toJSON()), edits: 0 };
        message.edit = async (p) => { message.embeds = p.embeds.map(e => e.toJSON()); message.components = p.components.map(c => c.toJSON()); message.edits++; return message; };
        sent.push(message);
        return message;
      },
      messages: { fetch: async id2 => sent.find(m => m.id === id2) || null },
    };
    guild.channels.cache.set(id, channel); client.channels.cache.set(id, channel);
    return channel;
  };
  const channel = makeChannel('chan1');
  const logs = makeChannel(G.logChannelId());
  const join = (id, roles = [], extra = {}) => { const m = fakeMember(id, roles, { guild, ...extra }); guild.members.cache.set(id, m); return m; };
  return { G, client, guild, channel, logs, join };
}

test('ticket channels are named oldgen-user-count, nextgen-user-count and support-user-count', () => {
  fresh();
  const T = bot('utils/tickets.js');
  assert.strictEqual(T.channelName('oldgen', 'Alpha.Xex', '0012'), 'oldgen-alphaxex-0012');
  assert.strictEqual(T.channelName('nextgen', 'Sam', '0003'), 'nextgen-sam-0003');
  assert.strictEqual(T.channelName('general', 'Kim', '0101'), 'support-kim-0101');
  // the transcript file follows the same short name
  assert.strictEqual(T.transcriptName({ type: 'general', ownerTag: 'Kim#0', number: '0101' }), 'transcript-support-kim-0101.html');
});

test('tickets opened before the short names are renamed once, keep their number, and names staff chose are left alone', async () => {
  fresh();
  const T = bot('utils/tickets.js');
  const guild = fakeGuild();
  const renames = [];
  const add = (id, name) => guild.channels.cache.set(id, { id, name, parentId: T.CFG.category(), setName: async function (next) { renames.push([name, next]); this.name = next; } });
  add('c1', 'oldgenservices-sam-0041'); add('c2', 'generalsupport-kim-0007'); add('c3', 'vip-order'); add('c4', 'closed-0002');
  T.save({ counters: { 'guild1:oldgen': 41 }, history: [], blacklist: {}, panels: [], tickets: {
    c1: { type: 'oldgen', number: '0041', name: 'oldgenservices-sam-0041', ownerId: 'u1', closed: false },
    c2: { type: 'general', number: '0007', name: 'generalsupport-kim-0007', ownerId: 'u2', closed: false },
    c3: { type: 'nextgen', number: '0009', name: 'vip-order', ownerId: 'u3', closed: false },
    c4: { type: 'nextgen', number: '0002', name: 'nextgenservices-lee-0002', ownerId: 'u4', closed: true },
  } });
  assert.strictEqual(await T.renameOldTickets(guild), 2);
  assert.deepStrictEqual(renames, [['oldgenservices-sam-0041', 'oldgen-sam-0041'], ['generalsupport-kim-0007', 'support-kim-0007']]);
  assert.strictEqual(T.getTicket('c3').name, 'vip-order');
  assert.strictEqual(guild.channels.cache.get('c4').name, 'closed-0002', 'a closed ticket keeps its closed name');
  assert.strictEqual(T.getTicket('c4').name, 'nextgen-lee-0002', 'and gets the short name back when it is reopened');
  assert.strictEqual(await T.renameOldTickets(guild), 0, 'a second start renames nothing');
  // numbering carries on from tickets with either kind of name
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '0042');
  assert.strictEqual(T.nextNumber('guild1', 'general'), '0008');
  guild.channels.cache.set('c5', { id: 'c5', name: 'nextgen-zoe-0030', parentId: T.CFG.category() });
  guild.channels.cache.set('c6', { id: 'c6', name: 'support-amy-0050', parentId: T.CFG.category() });
  assert.deepStrictEqual(await T.reconcileCounters(guild), { nextgen: 30, general: 50 }, 'short names found in the server are counted');
});

test('unclaim: a hoster can unclaim their own ticket; only Owner, Co-Owner, Admin and Moderator can unclaim someone else\'s', () => {
  fresh();
  const T = bot('utils/tickets.js');
  const ticket = { type: 'oldgen', claimedBy: 'hosterA' };
  assert.strictEqual(T.canUnclaim(fakeMember('hosterA', [OLD_GEN_HOSTER_ROLE]), ticket), true, 'own ticket');
  assert.match(T.canUnclaim(fakeMember('hosterB', [OLD_GEN_HOSTER_ROLE]), ticket), /Only <@hosterA>/, 'another hoster is refused');
  assert.match(T.canUnclaim(fakeMember('support1', [TICKET_SUPPORT_ROLE]), ticket), /Only <@hosterA>/, 'Ticket Support is not one of the four roles');
  for (const role of [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE]) assert.strictEqual(T.canUnclaim(fakeMember('senior', [role]), ticket), true, `role ${role}`);
  assert.strictEqual(T.canUnclaim(fakeMember('administrator', [], { admin: true }), ticket), true);
  assert.match(T.canUnclaim(fakeMember('hosterA', [OLD_GEN_HOSTER_ROLE]), { type: 'oldgen', claimedBy: null }), /not claimed/);
});

test('/ticket transfer: a hoster hands over their own ticket, cannot take someone else\'s, and a moderator can move any', async () => {
  fresh();
  const T = bot('utils/tickets.js');
  const cmd = bot('commands/ticket.js');
  assert.ok(!fs.existsSync(path.join(ROOT, 'commands', 'transfer.js')), 'the separate /transfer command is gone');
  const guild = fakeGuild();
  guild.members.me.roles = { cache: new Collection() };
  const logs = fakeTextChannel(guild, T.CFG.log(), 'ticket-logs');
  guild.channels.cache.set(logs.id, logs);
  const members = {
    hosterA: fakeMember('hosterA', [OLD_GEN_HOSTER_ROLE]), hosterB: fakeMember('hosterB', [OLD_GEN_HOSTER_ROLE]),
    hosterC: fakeMember('hosterC', [OLD_GEN_HOSTER_ROLE]), mod: fakeMember('mod', [MOD_ROLE]), customer: fakeMember('customer', []),
  };
  guild.members.fetch = async id => members[id] || null;
  const overwrites = [];
  const channel = { id: 'tk1', guild, permissionsFor: () => ({ has: () => true }), permissionOverwrites: { edit: async (id) => { overwrites.push(id); } }, messages: { fetch: async () => null } };
  T.save({ counters: {}, history: [], blacklist: {}, panels: [], tickets: { tk1: { type: 'oldgen', number: '0001', name: 'oldgen-customer-0001', ownerId: 'customer', claimedBy: 'hosterA', closed: false } } });
  const run = async (by, to, reason = null) => {
    const replies = [];
    await cmd.execute({ channelId: 'tk1', channel, guild, member: members[by], user: { id: by }, options: { getSubcommand: () => 'transfer', getUser: () => ({ id: to, bot: false }), getString: () => reason }, reply: async (p) => { replies.push(p.content); } });
    return replies[0];
  };
  assert.match(await run('hosterB', 'hosterC'), /claimed by <@hosterA>/, 'another hoster cannot move it');
  assert.strictEqual(T.getTicket('tk1').claimedBy, 'hosterA');
  assert.match(await run('hosterA', 'customer'), /can't transfer a ticket to its customer/);
  assert.match(await run('hosterA', 'hosterB', 'Going offline'), /transferred from <@hosterA> to <@hosterB>/);
  assert.strictEqual(T.getTicket('tk1').claimedBy, 'hosterB');
  assert.deepStrictEqual(overwrites, ['hosterB'], 'the new hoster is given access to the ticket');
  const logged = logs.sent.at(-1).embeds[0];
  assert.strictEqual(logged.title, '🎫 Ticket Transferred');
  assert.ok(logged.fields.some(f => f.name === 'Reason' && f.value === 'Going offline'), 'the reason is in the ticket log');
  assert.match(await run('mod', 'hosterC'), /transferred from <@hosterB> to <@hosterC>/, 'a moderator can move anyone\'s ticket');
  assert.strictEqual(T.getTicket('tk1').claimedBy, 'hosterC');
});

test('ticket logs go to the Ticket-Logs channel', () => {
  fresh();
  delete process.env.TICKET_LOG_CHANNEL_ID;
  assert.strictEqual(bot('utils/tickets.js').CFG.log(), '100000000000111000');
  // an .env kept from an older version still names the old channel: it is read as the new one, with no editing
  process.env.TICKET_LOG_CHANNEL_ID = '100000000000040000';
  assert.strictEqual(bot('utils/tickets.js').CFG.log(), '100000000000111000');
  process.env.TICKET_LOG_CHANNEL_ID = '1234567890123456789'; // a channel picked by hand is respected
  assert.strictEqual(bot('utils/tickets.js').CFG.log(), '1234567890123456789');
  delete process.env.TICKET_LOG_CHANNEL_ID;
  assert.match(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8'), /^TICKET_LOG_CHANNEL_ID=100000000000111000$/m);
});

test('/giveaway: only Owner, Co-Owner, Admin, Moderator and the Giveaways role may use it', async () => {
  fresh();
  delete process.env.GIVEAWAY_ROLE_IDS;
  const G = bot('utils/giveaways.js');
  for (const role of [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE, GIVEAWAYS_ROLE]) assert.strictEqual(G.canManage(fakeMember('m', [role])), true, `role ${role}`);
  assert.strictEqual(G.canManage(fakeMember('owner1', [])), true, 'the server owner');
  assert.strictEqual(G.canManage(fakeMember('m', [OLD_GEN_HOSTER_ROLE])), false, 'a hoster without the Giveaways role');
  assert.strictEqual(G.canManage(fakeMember('m', [TICKET_SUPPORT_ROLE])), false, 'Ticket Support');
  assert.strictEqual(G.canManage(fakeMember('m', ['100000000000026000'])), false, 'a normal member');
  // the command itself refuses, and nothing is posted
  const { channel, guild } = giveawayServer();
  const replies = [];
  await bot('commands/giveaway.js').execute({ member: fakeMember('m', [OLD_GEN_HOSTER_ROLE], { guild }), guild, channel, options: { getSubcommand: () => 'start' }, reply: async (p) => { replies.push(p); } });
  assert.match(replies[0].content, /Only the Owner, Co-Owner, Admins, Moderators and members with the <@&100000000000049000> role/);
  assert.strictEqual(replies[0].flags, 64, 'the refusal is private');
  assert.strictEqual(channel.sent.length, 0);
});

test('giveaway message: blurple while running, the host\'s avatar and display name in the footer, and the Enter button counts entries', async () => {
  fresh();
  const { G, guild, channel, logs, join } = giveawayServer();
  const host = join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' });
  const g = await G.start({ guild, channel, prize: 'Modded Account', durationMs: 3600000, winners: 2, host, roleId: 'role9' });
  const message = channel.sent[0];
  const embed = message.embeds[0];
  assert.strictEqual(g.id, message.id, 'the Giveaway ID is the message ID');
  assert.strictEqual(embed.color, 0x5865f2);
  assert.strictEqual(embed.title, '<a:DWC:100000000000077000> **Modded Account**');
  const end = Math.floor(g.endsAt / 1000);
  assert.deepStrictEqual(embed.description.split('\n'), [
    'Click the button below to enter',
    `⏳ Ends: <t:${end}:R> (<t:${end}:f>)`,
    '<:pb_user:100000000000112000> Hosted by: <@host1>',
    '<:pb_users:100000000000113000> Entries: 0',
    '<a:greentick:100000000000116000> Role Required: <@&role9>',
    '<a:Trophy:100000000000078000> Winners: 2',
  ]);
  assert.match(embed.footer.text, timed('Alpha | Giveaways'), 'the footer is the host, not Groovix, and carries the date after a |');
  assert.strictEqual(embed.footer.icon_url, 'https://cdn.test/avatars/host1.png');
  assert.strictEqual(embed.timestamp, undefined, 'no separate embed time, so Discord draws no "•"');
  const button = message.components[0].components[0];
  assert.strictEqual(message.components[0].components.length, 1);
  assert.strictEqual(button.label, 'Enter (0)');
  assert.ok(!button.disabled);

  // entering, the role requirement and withdrawing
  assert.strictEqual(G.toggleEntry(g.id, join('u1', ['role9'])), 'entered');
  assert.strictEqual(G.toggleEntry(g.id, join('u2', [])), 'role');
  assert.strictEqual(G.toggleEntry(g.id, join('u3', ['role9'])), 'entered');
  assert.strictEqual(G.rowFor(G.get(g.id)).toJSON().components[0].label, 'Enter (2)');
  assert.match(G.embedFor(G.get(g.id)).toJSON().description, /Entries: 2/);
  assert.strictEqual(G.toggleEntry(g.id, guild.members.cache.get('u1')), 'withdrawn');
  assert.deepStrictEqual(G.get(g.id).entries, ['u3']);

  // the start is logged with the Giveaway ID, with the Groovix footer
  const logged = logs.sent[0].embeds[0];
  assert.strictEqual(logged.title, '🎉 Giveaway started');
  assert.deepStrictEqual(logged.fields[0], { name: 'Giveaway ID', value: `\`${g.id}\``, inline: true });
  assert.match(logged.footer.text, timed('Groovix | Giveaway Logs'));
});

test('giveaway end: dark slate, the button is switched off, winners are pinged, and only people who can still win are drawn', async () => {
  fresh();
  const { G, client, guild, channel, logs, join } = giveawayServer();
  const host = join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' });
  const g = await G.start({ guild, channel, prize: 'Gold Bundle', durationMs: 3600000, winners: 2, host });
  for (const id of ['u1', 'u2', 'u3']) G.toggleEntry(g.id, join(id));
  G.toggleEntry(g.id, fakeMember('gone', [], { guild })); // entered, then left the server
  const ended = await G.end(client, g.id, null);
  const firstWinners = [...ended.winnerIds];
  assert.strictEqual(ended.winnerIds.length, 2);
  assert.ok(ended.winnerIds.every(id => ['u1', 'u2', 'u3'].includes(id)), 'someone who left can\'t win');
  assert.strictEqual(new Set(ended.winnerIds).size, 2, 'nobody wins twice');
  const message = channel.sent[0];
  const embed = message.embeds[0];
  assert.strictEqual(embed.color, 0x2b2d31);
  assert.strictEqual(embed.title, '**GIVEAWAY ENDED** <a:DWC:100000000000077000>');
  const lines = embed.description.split('\n');
  assert.strictEqual(lines[0], 'Prize: Gold Bundle');
  assert.strictEqual(lines[1], `<a:Trophy:100000000000078000> Winner(s): ${ended.winnerIds.map(id => `<@${id}>`).join(', ')}`);
  assert.strictEqual(lines[2], '<:pb_user:100000000000112000> Hosted by: <@host1>');
  assert.strictEqual(lines[3], '<:pb_users:100000000000113000> Total Entries: 4');
  assert.match(lines[4], /^<a:midnight_time:100000000000114000> Ended: <t:\d+:R>$/);
  assert.match(embed.footer.text, timed('Alpha | Giveaways'));
  const button = message.components[0].components[0];
  assert.strictEqual(button.label, 'Giveaway Ended');
  assert.strictEqual(button.disabled, true);
  const announcement = channel.sent[1];
  assert.strictEqual(announcement.content, `Congratulations ${ended.winnerIds.map(id => `<@${id}>`).join(', ')}! You won **Gold Bundle**!`);
  assert.deepStrictEqual(announcement.payload.allowedMentions.users, ended.winnerIds, 'the winners are pinged');
  assert.strictEqual(G.toggleEntry(g.id, guild.members.cache.get('u1')), 'ended', 'nobody can enter after it ends');
  assert.strictEqual(await G.end(client, g.id, null), null, 'it can\'t be ended twice');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, '🏁 Giveaway ended');

  // reroll: someone new, never a previous winner
  const result = await G.reroll(client, g.id, { id: 'host1' }, 1);
  assert.strictEqual(result.winnerIds.length, 1);
  assert.ok(!firstWinners.includes(result.winnerIds[0]), 'a previous winner is never drawn again');
  assert.match(channel.sent[0].embeds[0].description, new RegExp(`Winner\\(s\\): <@${result.winnerIds[0]}>`), 'the giveaway message shows the new winner');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, '🔁 Giveaway rerolled');
  assert.deepStrictEqual((await G.reroll(client, g.id, { id: 'host1' }, 1)).winnerIds, [], 'nobody is left to draw');

  // nobody entered
  const empty = await G.start({ guild, channel, prize: 'Nothing', durationMs: 3600000, winners: 1, host });
  await G.end(client, empty.id, null);
  assert.match(channel.sent.find(m => m.id === empty.id).embeds[0].description, /Winner\(s\): No valid entrants/);
});

test('giveaways are saved: entries survive a restart and one that ran out while the bot was off ends on start', async () => {
  const dir = fresh();
  let S = giveawayServer();
  const g = await S.G.start({ guild: S.guild, channel: S.channel, prize: 'Restart Prize', durationMs: 3600000, winners: 1, host: S.join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' }) });
  S.G.toggleEntry(g.id, S.join('u1'));
  const kept = S.channel.sent[0];

  fresh(dir); // restart
  S = giveawayServer();
  S.join('u1'); S.join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' });
  S.channel.sent.push(kept); kept.channel = S.channel;
  assert.deepStrictEqual(S.G.get(g.id).entries, ['u1']);
  assert.strictEqual(S.G.list('guild1', { active: true }).length, 1);
  await S.G.sweep(S.client);
  assert.strictEqual(S.G.get(g.id).ended, false, 'not ended before its time');
  S.G.get(g.id).endsAt = Date.now() - 1000; // the time ran out while the bot was off
  await S.G.sweep(S.client);
  assert.strictEqual(S.G.get(g.id).ended, true);
  assert.deepStrictEqual(S.G.get(g.id).winnerIds, ['u1']);
  assert.ok(bot('utils/store.js').NAMES.includes('giveaways'), 'giveaways are part of the backup');
  assert.ok(!fs.existsSync(path.join(ROOT, 'data', 'giveaways.json')) && !fs.existsSync(path.join(ROOT, 'storage', 'giveaways.json')), 'no giveaway file ships in the package');
});

test('/giveaway edit changes a running giveaway and logs it with the Giveaway ID; cancel draws nobody', async () => {
  fresh();
  const { G, client, guild, channel, logs, join } = giveawayServer();
  const g = await G.start({ guild, channel, prize: 'Old Prize', durationMs: 3600000, winners: 1, host: join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' }) });
  const endsAt = g.endsAt;
  const result = await G.edit(client, g.id, { id: 'mod1' }, { prize: 'New Prize', addMs: 1800000, winners: 3, roleId: 'role9' });
  assert.strictEqual(result.changes.length, 4);
  assert.deepStrictEqual([g.prize, g.endsAt, g.winners, g.roleId], ['New Prize', endsAt + 1800000, 3, 'role9']);
  const embed = channel.sent[0].embeds[0];
  assert.strictEqual(embed.title, '<a:DWC:100000000000077000> **New Prize**');
  assert.match(embed.description, /<a:greentick:100000000000116000> Role Required: <@&role9>\n<a:Trophy:100000000000078000> Winners: 3$/);
  const logged = logs.sent.at(-1).embeds[0];
  assert.strictEqual(logged.title, '✏️ Giveaway edited');
  assert.strictEqual(logged.fields[0].value, `\`${g.id}\``);
  assert.match(logged.fields.find(f => f.name === 'What changed').value, /Prize: Old Prize → New Prize/);
  assert.match((await G.edit(client, g.id, { id: 'mod1' }, {})).error, /Nothing to change/);
  assert.match((await G.edit(client, g.id, { id: 'mod1' }, { addMs: -86400000 })).error, /end the giveaway straight away/);
  assert.strictEqual((await G.edit(client, g.id, { id: 'mod1' }, { roleId: null })).g.roleId, null, 'the role requirement can be removed');

  G.toggleEntry(g.id, join('u1'));
  await G.cancel(client, g.id, { id: 'mod1' }, 'Wrong prize');
  assert.strictEqual(channel.sent[0].embeds[0].title, '**GIVEAWAY CANCELLED** <a:DWC:100000000000077000>');
  assert.strictEqual(channel.sent[0].components[0].components[0].disabled, true);
  assert.strictEqual(channel.sent.length, 1, 'no winner is announced');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, '🛑 Giveaway cancelled');
  assert.match((await G.edit(client, g.id, { id: 'mod1' }, { prize: 'x' })).error, /already over/);
});

test('giveaway durations: 30m, 2h, 1d 12h and a bare number of minutes are understood, nonsense is refused', () => {
  fresh();
  const G = bot('utils/giveaways.js');
  assert.strictEqual(G.parseDuration('30m'), 1800000);
  assert.strictEqual(G.parseDuration('2h'), 7200000);
  assert.strictEqual(G.parseDuration('1d 12h'), 129600000);
  assert.strictEqual(G.parseDuration('2 hours'), 7200000);
  assert.strictEqual(G.parseDuration('45'), 2700000);
  assert.strictEqual(G.parseDuration('1w'), 604800000);
  for (const bad of ['', 'soon', '1 month', '2h banana']) assert.strictEqual(G.parseDuration(bad), null, bad);
});

test('/say shows custom emojis typed as :name:, keeps full emoji codes, and reports names it can\'t find', () => {
  fresh();
  const { resolveEmojis } = bot('utils/emojis.js');
  const list = items => ({ find: fn => items.find(fn) });
  const guild = {
    emojis: { cache: list([{ id: '100000000000045000', name: 'OGServices_Logo', animated: true }, { id: '100000000000097000', name: 'pin', animated: false }]) },
    client: { emojis: { cache: list([{ id: '100000000000054000', name: 'other_server', animated: false }, { id: '100000000000055000', name: 'locked', animated: false, available: false }]) } },
  };
  assert.deepStrictEqual(resolveEmojis('Welcome :OGServices_Logo: read :pin:', guild), { text: 'Welcome <a:OGServices_Logo:100000000000045000> read <:pin:100000000000097000>', missing: [] });
  assert.strictEqual(resolveEmojis(':other_server:', guild).text, '<:other_server:100000000000054000>', 'an emoji from another server the bot is in');
  assert.strictEqual(resolveEmojis('<a:OGServices_Logo:100000000000045000> stays', guild).text, '<a:OGServices_Logo:100000000000045000> stays');
  assert.deepStrictEqual(resolveEmojis('Hi :nope: and :locked:', guild), { text: 'Hi :nope: and :locked:', missing: ['nope', 'locked'] });
  assert.strictEqual(resolveEmojis('Opens at 12:30:45 today', guild).text, 'Opens at 12:30:45 today', 'times are not emojis');
});

test('/poll colour: a list to pick from, your own hex code still works, and anything else is refused', () => {
  fresh();
  const Polls = bot('utils/polls.js');
  const names = Polls.COLORS.map(([name]) => name);
  assert.ok(names.includes('Blurple') && names.includes('Black'));
  assert.strictEqual(Polls.parseColor('Blurple'), 0x5865f2);
  assert.strictEqual(Polls.parseColor('#000000'), 0x000000);
  assert.strictEqual(Polls.parseColor('ab12cd'), 0xab12cd, 'a hex code of your own');
  assert.strictEqual(Polls.parseColor('rainbow'), null);
  const all = Polls.colorChoices('');
  assert.ok(all.length >= 20 && all.length <= 25, 'Discord shows 25 suggestions at most');
  assert.deepStrictEqual(all[0], { name: 'Blurple · #5865F2', value: '#5865F2' });
  assert.ok(all.every(c => Polls.parseColor(c.value) !== null), 'every suggestion is accepted when picked');
  assert.deepStrictEqual(Polls.colorChoices('#AB12CD')[0], { name: 'Your own colour · #AB12CD', value: '#AB12CD' });
  assert.deepStrictEqual(Polls.colorChoices('gol').map(c => c.value), ['#F1C40F']);
  const option = bot('commands/poll.js').data.toJSON().options.find(o => o.name === 'create').options.find(o => o.name === 'colour');
  assert.strictEqual(option.autocomplete, true);
  // black is drawn as black, not as "no colour"
  const poll = Polls.create({ guildId: 'g', channelId: 'c', question: 'Q', options: ['a', 'b'], color: Polls.parseColor('Black'), createdBy: 'u' });
  assert.strictEqual(Polls.embedFor(fakeGuild().client, poll).toJSON().color, 1);
});

test('poll picture: named as a file every time the poll is redrawn, so a vote can\'t show it twice', () => {
  fresh();
  const Polls = bot('utils/polls.js');
  const client = fakeGuild().client;
  const poll = Polls.create({ guildId: 'g', channelId: 'c', question: 'Q', options: ['a', 'b'], createdBy: 'u', image: 'attachment://poll-1.png' });
  assert.strictEqual(Polls.embedFor(client, poll).toJSON().image.url, 'attachment://poll-1.png');
  Polls.vote(poll.id, 'u1', 0);
  assert.strictEqual(Polls.embedFor(client, poll).toJSON().image.url, 'attachment://poll-1.png', 'still the file after a vote');
  // a poll started on v1.5.5 saved the web address: it is converted when the poll is next redrawn
  Polls.update(poll.id, { image: 'https://cdn.discordapp.com/attachments/1/2/poll-1.png?ex=66&is=55&hm=abc' });
  assert.strictEqual(Polls.embedFor(client, poll).toJSON().image.url, 'attachment://poll-1.png');
});

// A pretend server for the status and the bio: 1,420 members, 14 boosts, and saved numbers to show.
function statusServer({ openTickets = 2, trapped = 42, vouches = 890, name = 'Old Gen Services' } = {}) {
  fresh();
  const store = bot('utils/store.js');
  const tickets = {};
  for (let i = 0; i < openTickets; i++) tickets[`tk${i}`] = { type: 'oldgen', number: String(i + 1).padStart(4, '0'), ownerId: `c${i}`, closed: false, guildId: 'guild1' };
  tickets.done = { type: 'oldgen', number: '0099', ownerId: 'c99', closed: true, guildId: 'guild1' };
  store.write('tickets', { counters: { 'guild1:oldgen': 300, 'guild1:nextgen': 40, 'guild1:general': 8 }, tickets, history: [], blacklist: {}, panels: [] });
  store.write('honeypot', { counts: { guild1: trapped }, panels: {} });
  store.write('vouches', { counts: vouches ? { hoster1: vouches - 90, hoster2: 90 } : {}, stickyId: null });
  const guild = { id: 'guild1', name, memberCount: 1420, premiumSubscriptionCount: 14, channels: { cache: new Collection() } };
  return { S: bot('utils/status.js'), guild, store };
}
const shownText = p => p.activity.state || p.activity.name;

test('status: 60 witty lines, no command tips, every line short enough and every placeholder filled in', () => {
  const { S, guild } = statusServer({ name: 'Old Gen / Next Gen Services' });
  guild.memberCount = 1234567;
  const config = S.loadConfig();
  assert.strictEqual(config.witty.length, 60);
  assert.ok(config.watching.length >= 10 && config.live.length >= 3);
  const lines = S.loadMessages();
  assert.strictEqual(new Set(lines).size, lines.length, 'no line twice');
  for (const line of [...lines, ...Object.values(config.alerts)]) {
    assert.ok(!/\/[a-z]/i.test(line), `"${line}" tells people to use a command`);
    assert.ok(!/\b(try|use|type|run)\b.*\bcommand/i.test(line), `"${line}" tells people to use a command`);
    const shown = S.formatStatus(line, guild);
    assert.ok([...shown].length <= 128 && shown.length > 0, line);
    assert.ok(!/[{}]/.test(shown), `"${line}" has a placeholder that is not filled in`);
  }
  assert.ok(config.witty.filter(l => l.includes('{server}')).length >= 25, 'plenty of lines name the server');
  assert.ok(config.witty.filter(l => l.includes('{members}')).length >= 15, 'plenty of lines show the member count');
  assert.ok(config.witty.filter(l => /invite|friend|mates|group chat/i.test(l)).length >= 8, 'plenty of lines ask people to invite friends');
  for (const line of config.watching) assert.ok(!/^watching/i.test(line), `"${line}" would read "Watching watching"`);
});

test('status: the live numbers are the saved ones, and the five number lines read as asked', () => {
  const { S, guild } = statusServer();
  const G = bot('utils/giveaways.js');
  G._reset();
  bot('utils/store.js').write('giveaways', { giveaways: { g1: { id: 'g1', guildId: 'guild1', prize: 'P', ended: false, endsAt: Date.now() + 5 * 3600000, entries: [] } } });
  G._reset();
  assert.deepStrictEqual(S.numbers(guild), { server: 'Old Gen Services', members: 1420, trapped: 42, ticketcount: 2, tickets: 348, vouchcount: 890, activegiveaways: 1, boostcount: 14 });
  const plain = text => text.replace(/[\u{1D5D4}-\u{1D7FF}]/gu, c => { const p = c.codePointAt(0); return String.fromCharCode(p >= 0x1D7EC ? 48 + p - 0x1D7EC : p >= 0x1D5EE ? 97 + p - 0x1D5EE : 65 + p - 0x1D5D4); });
  assert.deepStrictEqual(S.loadConfig().stats.map(l => plain(S.formatStatus(l, guild))), [
    '🛡️ Trapped 42 raiders trying to raid Old Gen Services',
    '🎫 Reading 2 open tickets with hosters',
    '⭐ 890 vouches and counting in Old Gen Services',
    '🎉 1 active giveaway(s) live right now!',
    '🚀 Boosted 14 times by legends in Old Gen Services',
  ]);
});

test('status: witty lines, watching lines and number lines take turns, all in the bubble; a number that is 0 hides its line', () => {
  const { S, guild } = statusServer({ openTickets: 0, trapped: 0, vouches: 0 });
  guild.premiumSubscriptionCount = 0;
  const { ActivityType } = require('discord.js');
  const turns = Array.from({ length: 48 }, (_, i) => S.pick(i, guild));
  assert.ok(turns.every(p => !p.alert), 'nothing is happening, so no alert');
  assert.ok(turns.every(p => !/\b0 (raiders|open tickets|vouches|active|times)/.test(shownText(p)) && !/Trapped 0|Boosted 0/.test(shownText(p))), 'no "0 of something" line');
  assert.ok(turns.every(p => p.activity.type !== ActivityType.Streaming), 'no purple LIVE without a link');
  // Discord's own "Watching" activity takes the bubble off the avatar, so it is never used.
  assert.ok(turns.every(p => p.activity.type === ActivityType.Custom), 'every line is a Custom Status');
  const watching = turns.filter(p => p.kind === 'watching');
  assert.ok(watching.length >= 8, 'watching lines are in the rotation');
  assert.ok(watching.every(p => p.activity.state.startsWith('👀 Watching ')));
  const custom = turns.filter(p => p.activity.type === ActivityType.Custom);
  assert.ok(custom.every(p => p.activity.name === 'Custom Status' && p.activity.state));
  assert.strictEqual(new Set(custom.map(shownText)).size, custom.length, 'the witty lines do not repeat while there are new ones left');

  // With numbers to show, the number lines join in.
  const full = statusServer();
  const seen = new Set(Array.from({ length: 120 }, (_, i) => shownText(full.S.pick(i, full.guild))));
  for (const part of ['Trapped 42 raiders', 'Reading 2 open tickets', '890 vouches', 'Boosted 14 times']) assert.ok([...seen].some(t => t.includes(part)), part);
  assert.ok(![...seen].some(t => t.includes('active giveaway')), 'no giveaway is running');
});

test('status: the purple LIVE status needs a Twitch or YouTube link', () => {
  const { ActivityType } = require('discord.js');
  const liveTurn = () => { const { S, guild } = statusServer(); return S.pick(S.ORDER.indexOf('live'), guild); };
  delete process.env.STATUS_STREAM_URL;
  assert.strictEqual(liveTurn().activity.type, ActivityType.Custom, 'without a link the line stays in the bubble');
  process.env.STATUS_STREAM_URL = 'https://example.com/not-a-stream';
  assert.strictEqual(liveTurn().activity.type, ActivityType.Custom, 'any other link is ignored');
  process.env.STATUS_STREAM_URL = 'https://www.twitch.tv/oldgenservices';
  const live = liveTurn();
  delete process.env.STATUS_STREAM_URL;
  assert.strictEqual(live.activity.type, ActivityType.Streaming);
  assert.strictEqual(live.activity.url, 'https://www.twitch.tv/oldgenservices');
});

test('status alerts: a raid holds the status, a giveaway under an hour and a ticket rush take every second turn', async () => {
  const RAID = '🚨 RAID MODE ACTIVE — Gates locked in';
  let { S, guild } = statusServer();
  assert.ok(Array.from({ length: 12 }, (_, i) => S.pick(i, guild)).every(p => !p.alert));

  // raid mode on: every turn is the raid line, and the bot is told to show it straight away
  const shown = [];
  const client = { user: { setPresence: (p) => { shown.push(p.activities[0]); } }, guilds: { cache: new Collection([[guild.id, guild]]) }, on: () => {} };
  guild.client = client; guild.channels.cache.find = () => null;
  const realSetInterval = global.setInterval;
  global.setInterval = () => ({ unref() {} });
  try { S.start(client); } finally { global.setInterval = realSetInterval; }
  assert.strictEqual(shown.length, 1);
  const P = bot('utils/protect.js');
  await P.startRaid(guild, 'test raid', 10).catch(() => {});
  assert.ok(P.raidActive(guild.id));
  assert.ok(Array.from({ length: 12 }, (_, i) => S.pick(i, guild)).every(p => p.alert === 'raid' && shownText(p).startsWith(RAID)), 'the raid line holds');
  await new Promise(resolve => setTimeout(resolve, 5200)); // the status is sent at most once every 5 seconds
  assert.ok(shown.length >= 2 && shown.at(-1).state.startsWith(RAID), 'the status switched without waiting for the next turn');
  await P.stopRaid(guild);
  assert.ok(Array.from({ length: 12 }, (_, i) => S.pick(i, guild)).every(p => !p.alert), 'back to normal when the raid is over');

  // anti-nuke stopped someone: the same line, for 10 minutes
  ({ S, guild } = statusServer());
  S.alarm(guild.id);
  assert.strictEqual(S.pick(3, guild).alert, 'raid');
  assert.strictEqual(S.pick(3, guild, undefined, Date.now() + 11 * 60000).alert, undefined);

  // a giveaway with under an hour left
  ({ S, guild } = statusServer());
  const giveaway = minutesLeft => { const G = bot('utils/giveaways.js'); bot('utils/store.js').write('giveaways', { giveaways: { g1: { id: 'g1', guildId: 'guild1', prize: 'P', ended: false, endsAt: Date.now() + minutesLeft * 60000, entries: [] } } }); G._reset(); };
  giveaway(90);
  assert.ok(Array.from({ length: 12 }, (_, i) => S.pick(i, guild)).every(p => p.alert !== 'giveaway'), '90 minutes left is not "ending soon"');
  giveaway(45);
  let turns = Array.from({ length: 12 }, (_, i) => S.pick(i, guild));
  assert.deepStrictEqual(turns.map(p => p.alert || '-'), ['giveaway', '-', 'giveaway', '-', 'giveaway', '-', 'giveaway', '-', 'giveaway', '-', 'giveaway', '-']);
  assert.ok(shownText(turns[0]).startsWith('⏳ Giveaway ending soon in') && shownText(turns[0]).endsWith('— click to enter!'));

  // ten open tickets is a rush; nine is not
  ({ S, guild } = statusServer({ openTickets: 9 }));
  assert.ok(Array.from({ length: 6 }, (_, i) => S.pick(i, guild)).every(p => !p.alert));
  ({ S, guild } = statusServer({ openTickets: 10 }));
  turns = Array.from({ length: 6 }, (_, i) => S.pick(i, guild));
  assert.deepStrictEqual(turns.map(p => p.alert || '-'), ['tickets', '-', 'tickets', '-', 'tickets', '-']);
  assert.strictEqual(shownText(turns[0]), '🔥 Busy rush! Hosters clearing 10 tickets');
});

test('bio: the title, a line that moves between Watching, Protecting and Reading Tickets, live numbers, and never over 400 characters', async () => {
  let { guild } = statusServer();
  let B = bot('utils/bio.js');
  // The bio is typed by hand: the bot writes nothing unless BIO_AUTO=on. The v1.5.7 setting BIO_SYNC=on is ignored.
  {
    const wrote = [];
    const quiet = { rest: { patch: async () => { wrote.push(1); } }, guilds: { cache: new Collection([[guild.id, guild]]) } };
    process.env.BIO_SYNC = 'on';
    try { assert.match(await B.sync(quiet, guild), /left as typed/); } finally { delete process.env.BIO_SYNC; }
    assert.strictEqual(wrote.length, 0);
    assert.ok(bot('utils/health.js').checkProfile().some(i => i.level === 'ok' && /I never change it/.test(i.text)));
  }
  process.env.BIO_AUTO = 'on';
  test.after(() => { delete process.env.BIO_AUTO; });
  const lines = B.text(guild, 0).split('\n');
  assert.deepStrictEqual(lines, [
    'Groovix | Old Gen Services', '👀 Watching Old Gen Services', '',
    '👥 Members: 1,420', '🎫 Tickets handled: 348', '⭐ Vouches: 890', '🛡️ Raiders trapped: 42', '', '🔗 discord.gg/xb360',
  ]);
  assert.strictEqual(B.text(guild, 1).split('\n')[1], '🛡️ Protecting Old Gen Services');
  assert.strictEqual(B.text(guild, 2).split('\n')[1], '🎫 Reading Tickets 2 in Old Gen Services');
  assert.strictEqual(B.text(guild, 3).split('\n')[1], '👀 Watching Old Gen Services');
  guild.name = 'x'.repeat(600);
  assert.ok([...B.text(guild, 2)].length <= 400);
  assert.ok(B.text(guild, 2).endsWith('🔗 discord.gg/xb360'), 'a long server name is shortened, the rest is kept');

  // written through Discord once; the same text is not sent again; a failure never throws
  ({ guild } = statusServer());
  B = bot('utils/bio.js');
  const sent = [];
  const client = { rest: { patch: async (route, { body }) => { sent.push([route, body]); } }, guilds: { cache: new Collection([[guild.id, guild]]) } };
  assert.match(await B.sync(client, guild), /^Bio updated/);
  assert.strictEqual(await B.sync(client, guild), null);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0][0], '/applications/@me');
  assert.ok(sent[0][1].description.startsWith('Groovix | Old Gen Services\n'));
  guild.memberCount = 1421;
  await B.sync(client, guild);
  assert.strictEqual(sent.length, 2, 'a new member count is written');
  client.rest.patch = async () => { throw new Error('Missing Access'); };
  guild.memberCount = 1422;
  assert.match(await B.sync(client, guild), /could not be updated: Missing Access/);
  assert.ok(bot('utils/health.js').checkProfile().some(i => i.level === 'warn' && /Missing Access/.test(i.text)), '/healthcheck reports it');
  delete process.env.BIO_AUTO;
  assert.match(await B.sync(client, guild), /left as typed/);
});

test('/giveaway preview shows the message privately, posts nothing, and Publish posts it exactly once', async () => {
  fresh();
  const { G, guild, channel, logs, join } = giveawayServer();
  guild.members.me = { id: 'bot1' };
  channel.permissionsFor = () => ({ has: () => true });
  const host = join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' });
  const options = { getSubcommand: () => 'preview', getChannel: () => null, getString: name => ({ prize: 'Modded Account', duration: '2h' }[name]), getInteger: () => 2, getRole: () => ({ id: 'role9' }) };
  const replies = [];
  await bot('commands/giveaway.js').execute({ member: host, guild, guildId: guild.id, channel, options, reply: async (p) => { replies.push(p); } });
  assert.strictEqual(channel.sent.length, 0, 'nothing is posted');
  assert.strictEqual(logs.sent.length, 0, 'nothing is logged');
  assert.strictEqual(G.list(guild.id).length, 0, 'nothing is saved');
  const shown = replies[0];
  assert.strictEqual(shown.flags, 64, 'only the person who asked sees it');
  assert.match(shown.content, /Preview.*nothing has been posted yet/s);
  const embed = shown.embeds[0].toJSON();
  assert.strictEqual(embed.title, '<a:DWC:100000000000077000> **Modded Account**');
  assert.deepStrictEqual(embed.description.split('\n').slice(2), [
    '<:pb_user:100000000000112000> Hosted by: <@host1>', '<:pb_users:100000000000113000> Entries: 0',
    '<a:greentick:100000000000116000> Role Required: <@&role9>', '<a:Trophy:100000000000078000> Winners: 2',
  ]);
  assert.match(embed.footer.text, timed('Alpha | Giveaways'));
  const rows = shown.components.map(r => r.toJSON().components);
  assert.deepStrictEqual(rows[0].map(b => [b.label, b.disabled]), [['Enter (0)', true]], 'the Enter button is shown but cannot be pressed');
  assert.deepStrictEqual(rows[1].map(b => b.label), ['Publish', 'Discard']);

  const press = async (customId, member = host) => {
    const out = [];
    await bot('events/Giveaways.js').execute({
      isButton: () => true, customId, member, guild, guildId: guild.id,
      reply: async (p) => { out.push(p); }, update: async (p) => { out.push(p); }, deferUpdate: async () => {}, editReply: async (p) => { out.push(p); },
    });
    return out.at(-1);
  };
  const outsider = await press(rows[1][0].custom_id, join('m1', []));
  assert.match(outsider.content, /can't manage giveaways/);
  assert.strictEqual(channel.sent.length, 0);
  const before = Date.now();
  const done = await press(rows[1][0].custom_id);
  assert.match(done.content, /is live in <#chan1>/);
  assert.deepStrictEqual([done.embeds, done.components], [[], []], 'the preview is cleared');
  assert.strictEqual(channel.sent.length, 1);
  const g = G.list(guild.id)[0];
  assert.deepStrictEqual([g.prize, g.winners, g.roleId, g.hostId], ['Modded Account', 2, 'role9', 'host1']);
  assert.ok(g.endsAt >= before + 7200000 && g.endsAt <= Date.now() + 7200000, 'the two hours count from Publish');
  assert.strictEqual(channel.sent[0].components[0].components[0].disabled, undefined, 'the real Enter button works');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, '🎉 Giveaway started');
  assert.match((await press(rows[1][0].custom_id)).content, /no longer waiting/);
  assert.strictEqual(channel.sent.length, 1, 'a second press of Publish posts nothing');

  // Discard
  await bot('commands/giveaway.js').execute({ member: host, guild, guildId: guild.id, channel, options, reply: async (p) => { replies.push(p); } });
  const discard = replies.at(-1).components[1].toJSON().components[1].custom_id;
  assert.match((await press(discard)).content, /Preview discarded/);
  assert.match((await press(discard.replace('discard', 'publish'))).content, /no longer waiting/);
  assert.strictEqual(channel.sent.length, 1);
});

test('giveaway message: no role means no green tick line, and an ended giveaway no longer says "Verified giveaway"', async () => {
  fresh();
  const { G, client, guild, channel, join } = giveawayServer();
  const g = await G.start({ guild, channel, prize: 'Open To All', durationMs: 3600000, winners: 1, host: join('host1', [GIVEAWAYS_ROLE], { name: 'Alpha' }) });
  const lines = channel.sent[0].embeds[0].description.split('\n');
  assert.strictEqual(lines.length, 5);
  assert.strictEqual(lines.at(-1), '<a:Trophy:100000000000078000> Winners: 1');
  assert.ok(!lines.some(l => /greentick|Role Required|Verified/.test(l)));
  await G.end(client, g.id);
  assert.ok(!/Verified giveaway|greentick/.test(channel.sent[0].embeds[0].description));
});

test('commands: /transfer is gone and /ticket transfer is still there', () => {
  fresh();
  const names = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.js')).map(f => bot(`commands/${f}`)).filter(c => c.data).map(c => c.data.name);
  assert.ok(!names.includes('transfer'));
  assert.ok(bot('commands/ticket.js').data.toJSON().options.some(o => o.name === 'transfer'));
});

test('environment example: giveaway, ticket, status, bio and message memory settings are filled in, the token is still the only blank', () => {
  const env = require('dotenv').parse(fs.readFileSync(path.join(ROOT, '.env.example')));
  assert.strictEqual(env.BOT_TOKEN, 'paste_your_bot_token_here');
  assert.strictEqual(env.GIVEAWAY_LOG_CHANNEL_ID, '100000000000115000');
  assert.strictEqual(env.GIVEAWAYS_ROLE_ID, GIVEAWAYS_ROLE);
  assert.deepStrictEqual(env.GIVEAWAY_ROLE_IDS.split(','), [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE, GIVEAWAYS_ROLE]);
  assert.deepStrictEqual(env.TICKET_SENIOR_ROLE_IDS.split(','), [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE]);
  assert.strictEqual(env.TICKET_LOG_CHANNEL_ID, '100000000000111000');
  assert.deepStrictEqual([env.STATUS_STREAM_URL, env.STATUS_TICKET_RUSH, env.BIO_AUTO, env.BIO_SYNC], ['', '10', 'off', undefined]);
  assert.deepStrictEqual([env.MESSAGE_MEMORY, env.MESSAGE_MEMORY_DAYS, env.MESSAGE_MEMORY_MAX, env.MESSAGE_MEMORY_BACKFILL], ['on', '30', '15000', '300']);
});

test('backup: every saved file fits in one backup message (Discord allows 10 files) and all of them come back', async () => {
  const dir = fresh();
  let store = bot('utils/store.js');
  let B = bot('utils/backup.js');
  assert.ok(store.NAMES.length > 10, 'there are more saved files than Discord allows on one message');
  for (const name of store.NAMES) store.write(name, name === 'vouches' ? { counts: { hoster1: 57 } } : name === 'tickets' ? { counters: { 'guild1:oldgen': 12 }, tickets: {}, history: [] } : { marker: name });
  const packed = B.pack(store.rawFiles());
  assert.ok(packed.length <= 10, `a backup message would carry ${packed.length} files`);
  assert.ok(packed.some(f => f.name === 'vouches.json') && packed.some(f => f.name === 'tickets.json'), 'the counts stay as their own files');
  const inside = packed.flatMap(f => B.unpack(f.name, f.text).map(([name]) => name));
  assert.deepStrictEqual(inside.sort(), [...store.NAMES].sort(), 'nothing is left out of the backup');

  // The storage folder is lost: every file is put back from that one message.
  fs.rmSync(dir, { recursive: true, force: true });
  fresh(dir);
  store = bot('utils/store.js');
  B = bot('utils/backup.js');
  const rest = {
    get: async (route) => {
      if (route === '/users/@me') return { id: 'bot1' };
      if (route === '/users/@me/guilds') return [{ id: 'guild1' }];
      if (route === '/guilds/guild1/channels') return [{ id: 'c1', type: 0, name: 'groovix-backup' }];
      if (route === '/channels/c1/messages') return [{ author: { id: 'bot1' }, content: `${B.MARK} • now`, attachments: packed.map((f, i) => ({ filename: f.name, url: `mem://${i}` })) }];
      if (route === '/channels/c1/webhooks') return [];
      throw new Error(`unexpected ${route}`);
    },
  };
  const restored = await B.restoreIfNeeded('token', { rest, download: async url => packed[Number(url.slice(6))].text });
  assert.deepStrictEqual(restored.sort(), [...store.NAMES].sort());
  assert.deepStrictEqual(store.read('giveaways'), { marker: 'giveaways' });
  assert.deepStrictEqual(store.read('rules'), { marker: 'rules' });
  assert.deepStrictEqual(store.read('polls'), { marker: 'polls' });
});

test('welcome and exit messages keep changing when the place cannot be saved, and carry on after a restart', () => {
  fresh();
  const store = bot('utils/store.js');
  const G = bot('utils/greetings.js');
  const write = store.write;
  store.write = () => { throw new Error('disk full'); };
  try {
    for (const kind of ['welcome', 'exit']) {
      const seen = Array.from({ length: 10 }, () => G.next(kind));
      assert.strictEqual(new Set(seen).size, 10, `${kind} messages must differ even when nothing can be saved`);
    }
  } finally { store.write = write; }
  const last = G.next('welcome');
  const items = G.list('welcome');
  delete require.cache[require.resolve(path.join(ROOT, 'utils', 'greetings.js'))];
  const again = require(path.join(ROOT, 'utils', 'greetings.js'));
  assert.strictEqual(again.next('welcome'), items[(items.indexOf(last) + 1) % items.length], 'a restart carries on from the saved place');
});

test('spam trap ban: the exit channel shows a banned message with the reason, once, and none for people the trap spares', async () => {
  fresh();
  const H = bot('utils/honeypot.js');
  const { CFG } = bot('utils/protect.js');
  const sent = [];
  const guild = fakeGuild({ [CFG.exitChannel()]: { isTextBased: () => true, send: async (payload) => { sent.push(payload.embeds[0].toJSON()); } } });
  await Promise.all([fakeMessage(guild, 'spammer1'), fakeMessage(guild, 'spammer1')].map(m => H.onMessage(m)));
  await H.onMessage(fakeMessage(guild, 'owner1'));
  assert.strictEqual(sent.length, 1);
  assert.match(sent[0].description, /has been banned/);
  assert.match(sent[0].description, /Reason:\*\* Spam trap/);
  assert.match(sent[0].footer.text, timed('Groovix | Banned'));
  assert.ok(!/\d{3,}/.test(sent[0].description), 'no counts in the message');
});

test('spam trap ban still counts when the exit channel is missing or refuses the message', async () => {
  fresh();
  const H = bot('utils/honeypot.js');
  const { CFG } = bot('utils/protect.js');
  await H.onMessage(fakeMessage(fakeGuild(), 'spammer1'));
  const guild = fakeGuild({ [CFG.exitChannel()]: { isTextBased: () => true, send: async () => { throw new Error('Missing Permissions'); } } });
  await H.onMessage(fakeMessage(guild, 'spammer2'));
  assert.strictEqual(guild.bansMade.length, 1);
  assert.strictEqual(H.trappedCount('guild1'), 2);
});

test('/say: an emoji picked from another server is swapped for this server\'s emoji of the same name, and a new emoji is looked up from Discord', async () => {
  fresh();
  const { resolveForSend } = bot('utils/emojis.js');
  const items = [{ id: '100000000000045000', name: 'OGServices_Logo', animated: true }];
  let fetched = 0;
  const guild = {
    emojis: { cache: { find: fn => items.find(fn) }, fetch: async () => { fetched++; items.push({ id: '100000000000123000', name: 'CrowLove', animated: false }); } },
    client: { emojis: { cache: { find: fn => items.find(fn) } } },
  };
  assert.deepStrictEqual(await resolveForSend('hi <a:OGServices_Logo:100000000000045000>', guild), { text: 'hi <a:OGServices_Logo:100000000000045000>', missing: [], unknown: [], adopted: [] });
  assert.strictEqual(fetched, 0, 'no lookup when every emoji is known');
  assert.deepStrictEqual(await resolveForSend('TESTING <:CrowLove:1111111111111111111> :CrowLove:', guild), { text: 'TESTING <:CrowLove:100000000000123000> <:CrowLove:100000000000123000>', missing: [], unknown: [], adopted: [] });
  assert.strictEqual(fetched, 1);
  assert.deepStrictEqual(await resolveForSend('<:Elsewhere:1222222222222222222> :nope:', guild), { text: '<:Elsewhere:1222222222222222222> :nope:', missing: ['nope'], unknown: ['Elsewhere'], adopted: [] });
  guild.emojis.fetch = async () => { throw new Error('Missing Access'); };
  assert.strictEqual((await resolveForSend(':nope:', guild)).text, ':nope:', 'a failed lookup never stops the message');
});

test('footer time: every embed with a footer and a time shows "Footer | dd/mm/yyyy hh:mm", in the chosen time zone, and never twice', () => {
  fresh();
  const B = bot('utils/branding.js');
  const { EmbedBuilder } = require('discord.js');
  const at = new Date('2026-07-04T13:05:00Z');
  delete process.env.FOOTER_TIMEZONE;
  const json = new EmbedBuilder().setTimestamp(at).setFooter({ text: 'Groovix | Welcome', iconURL: 'https://cdn.test/avatar.png' }).toJSON();
  assert.deepStrictEqual(json, { footer: { text: 'Groovix | Welcome | 04/07/2026 14:05', icon_url: 'https://cdn.test/avatar.png' } }, 'UK time by default, no separate embed time');
  assert.strictEqual(EmbedBuilder.from(json).setTimestamp(at).toJSON().footer.text, 'Groovix | Welcome | 04/07/2026 14:05', 'a redrawn message does not get the time twice');
  process.env.FOOTER_TIMEZONE = 'America/New_York';
  assert.strictEqual(B.footerTime(at), '04/07/2026 09:05');
  process.env.FOOTER_TIMEZONE = 'Not/AZone';
  assert.strictEqual(B.footerTime(at), '04/07/2026 14:05', 'a wrong time zone name falls back to UK time');
  delete process.env.FOOTER_TIMEZONE;
  assert.strictEqual(new EmbedBuilder().setFooter({ text: 'Groovix | Rules' }).toJSON().footer.text, 'Groovix | Rules', 'a footer with no time is left alone');
  assert.ok(new EmbedBuilder().setTitle('x').setTimestamp(at).toJSON().timestamp, 'a time with no footer is left alone');
});

// ---------- v1.5.8 ----------
test('/say: an emoji from a server the bot is not in is copied into the bot\'s own emoji collection once, and a failed copy is left as text', async () => {
  fresh();
  const axios = require('axios');
  const realGet = axios.get;
  const downloads = [];
  let { resolveForSend } = bot('utils/emojis.js');
  const collection = [];
  const created = [];
  const cache = { find: fn => collection.find(fn), some: fn => collection.some(fn), get: id => collection.find(e => e.id === id) };
  const manager = {
    cache, fetch: async () => cache,
    create: async ({ attachment, name }) => { const e = { id: `100000000000002000${collection.length}0`, name, animated: attachment.toString().startsWith('GIF') }; collection.push(e); created.push(e); return e; },
  };
  const none = { find: () => undefined };
  const guild = { emojis: { cache: none, fetch: async () => {} }, client: { emojis: { cache: none }, application: { emojis: manager } } };
  axios.get = async (url) => {
    downloads.push(url);
    if (url.includes('1444444444444444444')) throw new Error('Request failed with status code 404');
    return { data: Buffer.from(url.includes('.gif') ? 'GIF89a' : 'PNG') };
  };
  try {
    const first = await resolveForSend('hi <:Elsewhere:1222222222222222222> <a:Spinner:1333333333333333333> <:Gone:1444444444444444444>', guild);
    assert.strictEqual(first.text, `hi <:Elsewhere:${created[0].id}> <a:Spinner:${created[1].id}> <:Gone:1444444444444444444>`);
    assert.deepStrictEqual([first.adopted, first.unknown, first.missing], [['Elsewhere', 'Spinner'], ['Gone'], []]);
    assert.ok(downloads[0].startsWith('https://cdn.discordapp.com/emojis/1222222222222222222.png'));
    assert.ok(downloads.some(u => u.startsWith('https://cdn.discordapp.com/emojis/1333333333333333333.gif')));
    // Used again, and after a restart: no second copy. A typed name finds the copy too.
    const again = await resolveForSend('<:Elsewhere:1222222222222222222> :Spinner:', guild);
    assert.strictEqual(again.text, `<:Elsewhere:${created[0].id}> <a:Spinner:${created[1].id}>`);
    fresh(process.env.DATA_DIR);
    ({ resolveForSend } = bot('utils/emojis.js'));
    await resolveForSend('<:Elsewhere:1222222222222222222>', guild);
    assert.strictEqual(created.length, 2, 'each emoji is copied once');
    // A different emoji with a name already in the collection gets its own name.
    const twin = await resolveForSend('<:Elsewhere:1555555555555555555>', guild);
    assert.strictEqual(created.length, 3);
    assert.strictEqual(created[2].name, 'Elsewhere_5555');
    assert.strictEqual(twin.text, `<:Elsewhere_5555:${created[2].id}>`);
    assert.ok(bot('utils/store.js').NAMES.includes('emojis'), 'the list of copies is part of the backup');
    // A full collection (or any refusal from Discord) never stops the message.
    manager.create = async () => { throw new Error('Maximum number of emojis reached (2000)'); };
    const full = await resolveForSend('<:Another:1666666666666666666>', guild);
    assert.deepStrictEqual([full.text, full.unknown, full.adopted], ['<:Another:1666666666666666666>', ['Another'], []]);
  } finally { axios.get = realGet; }
});

test('message memory: members\' messages are kept on disk across a restart, bots and log channels are left out, and old ones are dropped', () => {
  const dir = fresh();
  process.env.SERVER_LOGS_CATEGORY_ID = 'logs-category';
  let M = bot('utils/messageMemory.js');
  const message = (id, content, extra = {}) => ({
    id, guildId: 'guild1', channelId: 'general', channel: { id: 'general', parentId: 'chat' }, content, createdTimestamp: Date.now(), system: false,
    author: { id: 'member1', tag: 'member.one', bot: false }, attachments: new Collection(), stickers: new Collection(), ...extra,
  });
  assert.strictEqual(M.remember(message('1', 'hello there')), true);
  assert.strictEqual(M.remember(message('2', '', { attachments: new Collection([['a', { name: 'proof.png' }]]) })), true);
  assert.strictEqual(M.remember(message('3', 'I am a bot', { author: { id: 'bot2', tag: 'bot', bot: true } })), false);
  assert.strictEqual(M.remember(message('4', 'a log entry', { channel: { id: 'log', parentId: 'logs-category' } })), false);
  assert.strictEqual(M.remember(message('5', '')), false, 'nothing to keep');
  assert.strictEqual(M.remember(message('6', 'ancient', { createdTimestamp: Date.now() - 40 * 86400000 })), true);
  M.remember(message('1', 'hello there, edited'));
  M.flush();
  assert.ok(!bot('utils/store.js').NAMES.includes('messages'), 'members\' messages are never sent to the Discord backup');
  assert.deepStrictEqual(bot('utils/store.js').takeChanged().filter(n => n === 'messages'), [], 'saving it does not ask for a backup');

  fresh(dir); // restart
  M = bot('utils/messageMemory.js');
  assert.deepStrictEqual(M.recall('1'), { channelId: 'general', authorId: 'member1', authorName: 'member.one', sentAt: M.recall('1').sentAt, text: 'hello there, edited', files: [], extra: [], notice: null, about: null });
  assert.deepStrictEqual(M.recall('2').files, ['proof.png']);
  assert.strictEqual(M.recall('3'), null);
  assert.strictEqual(M.recall('6'), null, 'older than MESSAGE_MEMORY_DAYS');
  M.forget('2'); M.flush();
  fresh(dir);
  M = bot('utils/messageMemory.js');
  assert.strictEqual(M.recall('2'), null);

  // The oldest go first when the total passes MESSAGE_MEMORY_MAX.
  process.env.MESSAGE_MEMORY_MAX = '100';
  try {
    for (let i = 0; i < 150; i++) M.remember(message(`m${i}`, `line ${i}`, { createdTimestamp: Date.now() - (150 - i) * 1000 }));
    M.flush();
    assert.strictEqual(M.size(), 100);
    assert.strictEqual(M.recall('m0'), null);
    assert.strictEqual(M.recall('m149').text, 'line 149');
  } finally { delete process.env.MESSAGE_MEMORY_MAX; }
  process.env.MESSAGE_MEMORY = 'off';
  try { assert.strictEqual(M.remember(message('9', 'not kept')), false); } finally { delete process.env.MESSAGE_MEMORY; delete process.env.SERVER_LOGS_CATEGORY_ID; }
});

test('message log: a deleted or edited message from before the last restart is shown from the saved copy', async () => {
  fresh();
  process.env.SERVER_LOGS_CATEGORY_ID = 'logs-category';
  try {
    const M = bot('utils/messageMemory.js');
    const L = bot('utils/serverlogs.js');
    const posted = [];
    const logChannel = { id: 'msglog', name: 'message-logs', type: 0, parentId: 'logs-category', isTextBased: () => true, send: async (payload) => { posted.push(payload); return { id: 'x' }; }, permissionsFor: () => ({ has: () => true }) };
    const guild = fakeGuild({ msglog: logChannel });
    process.env.LOG_MESSAGE_CHANNEL_ID = 'msglog';
    const general = { id: 'general', parentId: 'chat' };
    M.remember({ id: '700', guildId: guild.id, channelId: 'general', channel: general, content: 'selling accounts cheap', createdTimestamp: Date.now() - 5000, system: false, author: { id: 'member1', tag: 'member.one', bot: false }, attachments: new Collection([['a', { name: 'offer.png' }]]), stickers: new Collection() });
    const embedOf = () => { const e = posted.at(-1).embeds[0]; return e.data || e; };

    await L.handlers.messageDelete({ id: '700', partial: true, guild, channelId: 'general', channel: general });
    assert.strictEqual(posted.length, 1);
    assert.strictEqual(embedOf().description, 'selling accounts cheap');
    assert.ok(embedOf().fields.some(f => f.name === 'Author' && f.value.includes('<@member1>') && f.value.includes('member.one')));
    assert.ok(embedOf().fields.some(f => f.name === 'Files' && f.value === 'offer.png'));
    assert.strictEqual(M.recall('700'), null, 'a deleted message leaves the saved copy');

    // No copy at all: the entry says so plainly.
    await L.handlers.messageDelete({ id: '701', partial: true, guild, channelId: 'general', channel: general });
    assert.match(embedOf().description, /I have no copy of this one/);

    // An edit to a message from before the restart shows the old text.
    M.remember({ id: '702', guildId: guild.id, channelId: 'general', channel: general, content: 'price is 10', createdTimestamp: Date.now(), system: false, author: { id: 'member1', tag: 'member.one', bot: false }, attachments: new Collection(), stickers: new Collection() });
    await L.handlers.messageUpdate({ partial: true }, { id: '702', guild, channelId: 'general', channel: general, content: 'price is 5', url: 'https://discord.com/channels/1/2/702', author: { id: 'member1', tag: 'member.one', bot: false } });
    assert.deepStrictEqual(embedOf().fields.filter(f => ['Before', 'After'].includes(f.name)).map(f => f.value), ['price is 10', 'price is 5']);
  } finally { delete process.env.SERVER_LOGS_CATEGORY_ID; delete process.env.LOG_MESSAGE_CHANNEL_ID; }
});

test('status: with two servers, the numbers come from the one that holds the channels named in .env', () => {
  fresh();
  const S = bot('utils/status.js');
  const emojiServer = { id: 'e1', name: 'Emoji stash', channels: { cache: new Collection() } };
  const home = { id: 'h1', name: 'Old Gen Services', channels: { cache: new Collection([['100000000000038000', {}]]) } };
  const client = { guilds: { cache: new Collection([['e1', emojiServer], ['h1', home]]) } };
  const before = process.env.VERIFY_CHANNEL_ID; delete process.env.GUILD_ID;
  process.env.VERIFY_CHANNEL_ID = '100000000000038000';
  try { assert.strictEqual(S.pickGuild(client), home); } finally { if (before === undefined) delete process.env.VERIFY_CHANNEL_ID; else process.env.VERIFY_CHANNEL_ID = before; }
});

test('versions 1.5.8 and 1.5.9 are in the changelog, and package.json says 1.5.9', () => {
  assert.strictEqual(bot('package.json').version, '1.5.9');
  for (const version of ['1.5.8', '1.5.9']) {
    const entry = bot('data/changelog.json').find(e => e.version === version);
    assert.ok(entry && entry.changes.length >= 4, version);
  }
});

// ---- v1.5.9: levels, roadmap, self roles ----
function levelGuild() {
  const guild = fakeGuild();
  guild.features = [];
  guild.emojis = { cache: new Collection() };
  guild.client.application = { emojis: { cache: new Collection() } };
  guild.client.emojis = { cache: new Collection() };
  const role = (id, name, perms = []) => ({ id, name, managed: false, permissions: { has: flag => perms.includes(flag) } });
  for (const tier of bot('data/level-tiers.json').tiers) if (tier.roleId) guild.roles.cache.set(tier.roleId, role(tier.roleId, `${tier.name} | Level ${tier.level}`));
  guild.roles.cache.set('exempt1', role('exempt1', 'XP & Level Exempt'));
  guild.members.me = { id: 'bot1', permissions: { has: () => true }, roles: { highest: { comparePositionTo: () => 1 } } };
  guild.addRole = (id, name, perms) => { const r = role(id, name, perms); guild.roles.cache.set(id, r); return r; };
  return guild;
}
function levelMember(guild, id, { booster = false, bot: isBot = false } = {}) {
  const held = new Collection();
  return {
    id, guild, displayName: id, user: { id, bot: isBot, username: id, displayAvatarURL: () => 'https://cdn.test/u.png' }, premiumSinceTimestamp: booster ? Date.now() : null,
    roles: { cache: held, add: async (rid) => { held.set(rid, guild.roles.cache.get(rid)); }, remove: async (rid) => { held.delete(rid); } },
  };
}
const chat = (guild, member, channelId = 'general') => ({ guild, member, channelId, author: member.user, webhookId: null, system: false });
const WEDNESDAY = Date.UTC(2026, 11, 2, 12); const SATURDAY = Date.UTC(2026, 11, 5, 12);

test('levels: Level 5 needs 1,250 XP and Level 100 needs 500,000; 20 colours from 5 to 100, none used twice and 100 is not white', () => {
  fresh();
  const L = bot('utils/levels.js');
  assert.strictEqual(L.xpFor(5), 1250);
  assert.strictEqual(L.xpFor(100), 500000);
  assert.strictEqual(L.levelOf(1249), 4);
  assert.strictEqual(L.levelOf(1250), 5);
  assert.strictEqual(L.levelOf(499999), 99);
  assert.strictEqual(L.levelOf(9e9), 100, 'nobody goes past Level 100');
  assert.deepStrictEqual(L.TIERS.map(t => t.level), Array.from({ length: 20 }, (_, i) => (i + 1) * 5));
  assert.strictEqual(new Set(L.TIERS.map(t => t.color.toUpperCase())).size, 20, 'every level colour is different');
  assert.notStrictEqual(L.TIERS.at(-1).color.toUpperCase(), '#FFFFFF');
  assert.deepStrictEqual(L.TIERS.slice(15).map(t => [t.level, t.name, t.color]), [[80, 'Solar Flare', '#FF5900'], [85, 'Crimson Laser', '#FF003C'], [90, 'Aurora', '#00FF9D'], [95, 'Nebula', '#FF00A0'], [100, 'Prismatic', '#00F0FF']]);
  assert.strictEqual(L.tierFor(4), null);
  assert.strictEqual(L.tierFor(79).name, 'Prism');
  for (const tier of L.TIERS) assert.ok(fs.existsSync(path.join(ROOT, 'assets', 'levels', `lvl${String(tier.level).padStart(2, '0')}.png`)), `badge picture for level ${tier.level}`);
  assert.ok(!fs.existsSync(path.join(ROOT, 'data', 'levels.json')), 'a data/levels.json would be mistaken for saved levels from an old version');
});

test('levels: one message a minute earns 15 to 25 XP; boosters earn x1.5 on weekdays and x2.5 at weekends; bots, the spam trap and opted-out members earn nothing', async () => {
  fresh();
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  const plain = levelMember(guild, 'plain1'); const booster = levelMember(guild, 'boost1', { booster: true });
  const low = await L.onMessage(chat(guild, plain), { now: WEDNESDAY, random: () => 0 });
  assert.strictEqual(low.gain, 15);
  assert.strictEqual(await L.onMessage(chat(guild, plain), { now: WEDNESDAY + 59000, random: () => 0 }), null, 'a second message inside the minute earns nothing');
  const high = await L.onMessage(chat(guild, plain), { now: WEDNESDAY + 60000, random: () => 0.999 });
  assert.strictEqual(high.gain, 25);
  assert.strictEqual(L.profile('plain1').xp, 40);
  assert.strictEqual(L.profile('plain1').msgs, 2);
  assert.strictEqual(L.isWeekend(WEDNESDAY), false);
  assert.strictEqual(L.isWeekend(SATURDAY), true);
  assert.strictEqual((await L.onMessage(chat(guild, booster), { now: WEDNESDAY, random: () => 0.5 })).gain, 30, '20 XP x1.5 on a weekday');
  assert.strictEqual((await L.onMessage(chat(guild, booster), { now: SATURDAY, random: () => 0.5 })).gain, 50, '20 XP x2.5 at the weekend');
  assert.strictEqual(L.multiplier(plain, SATURDAY), 1, 'only boosters get the bonus');
  assert.strictEqual(await L.onMessage(chat(guild, levelMember(guild, 'robot', { bot: true })), { now: WEDNESDAY }), null);
  assert.strictEqual(await L.onMessage(chat(guild, levelMember(guild, 'trap1'), TRAP), { now: WEDNESDAY }), null, 'the spam trap earns nothing');
  const quiet = levelMember(guild, 'quiet1');
  await L.setOut(quiet, true);
  assert.ok(quiet.roles.cache.has('exempt1'), 'opting out gives the XP & Level Exempt role');
  assert.strictEqual(await L.onMessage(chat(guild, quiet), { now: WEDNESDAY }), null);
  const viaRole = levelMember(guild, 'sapphire1'); viaRole.roles.cache.set('exempt1', {});
  assert.strictEqual(await L.onMessage(chat(guild, viaRole), { now: WEDNESDAY }), null, 'the exempt role alone also switches XP off');
  await L.setOut(quiet, false);
  assert.ok(!quiet.roles.cache.has('exempt1'));
  assert.ok((await L.onMessage(chat(guild, quiet), { now: WEDNESDAY })).gain >= 15);
});

test('levels are saved: XP survives a restart, is part of the backup, and an opted-out member keeps their XP but leaves the leaderboard', async () => {
  const dir = fresh();
  let L = bot('utils/levels.js');
  L.addXp('a1', 5000); L.addXp('b1', 1250); L.addXp('c1', 300);
  L.flush();
  fresh(dir);
  L = bot('utils/levels.js');
  assert.strictEqual(L.profile('a1').level, 10);
  assert.strictEqual(L.profile('b1').xp, 1250);
  assert.deepStrictEqual(L.board('xp').map(r => r.id), ['a1', 'b1', 'c1']);
  assert.strictEqual(L.rankOf('b1'), 2);
  const guild = levelGuild();
  await L.setOut(levelMember(guild, 'a1'), true);
  assert.deepStrictEqual(L.board('xp').map(r => r.id), ['b1', 'c1']);
  assert.strictEqual(L.profile('a1').xp, 5000, 'opting out keeps what was earned');
  const names = bot('utils/store.js').NAMES;
  assert.ok(names.includes('levels') && names.includes('selfroles'), 'levels and self roles are part of the backup');
  assert.ok(fs.existsSync(path.join(dir, 'levels.json')));
});

test('level-up: the message starts with the logo, ends with the siren, and the member swaps to the new colour role', async () => {
  fresh();
  process.env.LEVELS_CHANNEL_ID = 'levelsch';
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  const posted = [];
  guild.channels.cache.set('levelsch', { id: 'levelsch', isTextBased: () => true, send: async (p) => { posted.push(p); } });
  const member = levelMember(guild, '777777777777777777');
  member.roles.cache.set('100000000000061000', {}); // Slate
  L.setLevel(member.id, 9); L.addXp(member.id, L.xpFor(10) - L.xpFor(9) - 10);
  const r = await L.onMessage(chat(guild, member), { now: WEDNESDAY, random: () => 0.5 });
  assert.deepStrictEqual([r.before, r.after], [9, 10]);
  assert.strictEqual(posted.length, 1);
  const [first, second] = posted[0].content.split('\n');
  assert.strictEqual(first, '<a:OGServices_Logo:100000000000045000> | <@777777777777777777> is climbing the leaderboard — **Level 10** unlocked! <a:siren:100000000000042000>');
  assert.match(second, /New name colour: <@&100000000000062000>$/);
  assert.deepStrictEqual(posted[0].allowedMentions, { users: ['777777777777777777'] }, 'only the member is pinged, never the role');
  assert.ok(member.roles.cache.has('100000000000062000'), 'Ash was given');
  assert.ok(!member.roles.cache.has('100000000000061000'), 'Slate was taken away');
  L.addXp(member.id, L.xpFor(11) - L.profile(member.id).xp - 5);
  await L.onMessage(chat(guild, member), { now: WEDNESDAY + 61000, random: () => 0.5 });
  assert.strictEqual(posted.length, 2);
  assert.ok(!posted[1].content.includes('\n'), 'Level 11 has no new colour');
  delete process.env.LEVELS_CHANNEL_ID;
});

test('level import: Arcane level-up messages are understood, the highest level wins, nobody is lowered and nobody is moved in or out of a role', async () => {
  fresh();
  const L = bot('utils/levels.js');
  assert.deepStrictEqual(L.parseLevelUps({ content: '<:xbox:1> | <@111111111111111111> is climbing the leaderboard — **Level 14** unlocked! <a:x:2>' }), [{ id: '111111111111111111', level: 14 }]);
  assert.deepStrictEqual(L.parseLevelUps({ content: '', embeds: [{ description: 'GG <@!222222222222222222>, you reached level 3!' }] }), [{ id: '222222222222222222', level: 3 }]);
  assert.deepStrictEqual(L.parseLevelUps({ content: 'no level here <@111111111111111111>' }), []);
  process.env.LEVELS_IMPORT_CHANNEL_ID = '100000000000016000';
  const guild = levelGuild();
  const ch = fakeTextChannel(guild, '100000000000016000', 'rankings');
  for (const [id, level] of [['111111111111111111', 3], ['111111111111111111', 8], ['222222222222222222', 2]]) ch.add('arcane', { content: `<@${id}> is climbing the leaderboard — **Level ${level}** unlocked!` }, { bot: true });
  ch.add('111111111111111111', { content: '<@222222222222222222> level 99 lol' }); // a member's own message is not proof
  const wearer = levelMember(guild, '333333333333333333'); wearer.roles.cache.set('100000000000068000', {}); // Emerald | Level 40
  let touched = 0;
  wearer.roles.add = async () => { touched++; }; wearer.roles.remove = async () => { touched++; };
  guild.members.fetch = async () => new Collection([[wearer.id, wearer]]);
  L.setLevel('222222222222222222', 6);
  const report = await L.importLevels(guild);
  assert.strictEqual(L.profile('111111111111111111').level, 8);
  assert.strictEqual(L.profile('222222222222222222').level, 6, 'already higher than the import: left alone');
  assert.strictEqual(L.profile('333333333333333333').level, 40, 'the level role a member wears counts');
  assert.strictEqual(report.raised, 2);
  assert.strictEqual(touched, 0, 'the import never adds or removes a role');
  assert.strictEqual((await L.importLevels(guild)).raised, 0, 'running it again changes nothing');
  delete process.env.LEVELS_IMPORT_CHANNEL_ID;
});

test('level roles, icons and badge emojis: only what is missing is made, with no permissions, and nobody is moved', async () => {
  fresh();
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  const made = [];
  guild.roles.create = async (options) => { const r = guild.addRole(`new${made.length}`, options.name); made.push(options); return r; };
  const first = await L.ensureRoles(guild);
  assert.deepStrictEqual(first.created, [80, 85, 90, 95, 100]);
  assert.deepStrictEqual(made.map(o => o.name), ['Solar Flare | Level 80', 'Crimson Laser | Level 85', 'Aurora | Level 90', 'Nebula | Level 95', 'Prismatic | Level 100']);
  for (const o of made) { assert.deepStrictEqual(o.permissions, []); assert.strictEqual(o.color, undefined); assert.strictEqual(o.colors.secondaryColor, undefined, 'no gradient without enhanced role colours'); }
  assert.strictEqual(made[0].colors.primaryColor, 0xff5900);
  assert.deepStrictEqual((await L.ensureRoles(guild)).created, [], 'a second run creates nothing');
  guild.features = ['ENHANCED_ROLE_COLORS'];
  assert.deepStrictEqual(L.colorsFor(L.TIERS.find(t => t.level === 90), guild), { primaryColor: 0x00ff9d, secondaryColor: 0x00e5ff });
  assert.deepStrictEqual(L.colorsFor(L.TIERS.at(-1), guild), { primaryColor: 11127295, secondaryColor: 16759788, tertiaryColor: 16761760 });
  assert.deepStrictEqual(L.colorsFor(L.TIERS[0], guild), { primaryColor: 0x6b6f76 });
  // role icons: only where the server has them, and only on roles without one
  const icons = [];
  for (const r of guild.roles.cache.values()) r.setIcon = async (file) => { icons.push(path.basename(file)); r.icon = 'set'; };
  assert.deepStrictEqual(await L.ensureIcons(guild), { set: [], failed: [], unsupported: true });
  guild.features = ['ROLE_ICONS'];
  guild.roles.cache.get('100000000000061000').icon = 'already';
  assert.strictEqual((await L.ensureIcons(guild)).set.length, 19, 'the role that already has an icon is left alone');
  assert.ok(icons.includes('lvl100.png') && !icons.includes('lvl05.png'));
  assert.strictEqual((await L.ensureIcons(guild)).set.length, 0);
  assert.strictEqual((await L.ensureIcons(guild, { all: true })).set.length, 20);
  // badge emojis: uploaded to the server when allowed, otherwise kept in the bot's own collection
  const uploaded = []; const own = [];
  guild.premiumTier = 3; guild.emojis.create = async (o) => { uploaded.push(o.name); guild.emojis.cache.set(`e${uploaded.length}`, { id: `e${uploaded.length}`, name: o.name }); };
  for (const tier of L.TIERS.slice(0, 15)) guild.emojis.cache.set(tier.emoji.match(/(\d+)>/)[1], { id: tier.emoji.match(/(\d+)>/)[1], name: tier.emojiName });
  assert.deepStrictEqual((await L.ensureEmojis(guild)).added, [80, 85, 90, 95, 100]);
  assert.deepStrictEqual(uploaded, ['SolarFlare', 'CrimsonLaser', 'Aurora', 'Nebula', 'Prismatic']);
  assert.deepStrictEqual((await L.ensureEmojis(guild)).added, [], 'nothing is uploaded twice');
  for (let i = 1; i <= 5; i++) guild.emojis.cache.delete(`e${i}`);
  guild.members.me.permissions = { has: () => false };
  guild.client.application.emojis.create = async (o) => { own.push(o.name); guild.client.application.emojis.cache.set(o.name, { id: o.name, name: o.name }); };
  assert.deepStrictEqual((await L.ensureEmojis(guild)).own, [80, 85, 90, 95, 100], 'without permission to upload, the bot keeps its own copies');
  assert.deepStrictEqual(own, ['gx_lvl80', 'gx_lvl85', 'gx_lvl90', 'gx_lvl95', 'gx_lvl100']);
  // an empty server gets all 20
  fresh();
  const L2 = bot('utils/levels.js');
  const empty = levelGuild(); empty.roles.cache.clear();
  let count = 0;
  empty.roles.create = async options => empty.addRole(`e${count++}`, options.name);
  assert.strictEqual((await L2.ensureRoles(empty)).created.length, 20);
});

test('roadmap message: every colour with its XP, the banner inside the embed, the opt-out wording and button, within Discord limits', () => {
  fresh();
  const P = bot('utils/levelPanels.js');
  const guild = levelGuild();
  guild.emojis.cache.set('100000000000080000', { id: '100000000000080000', name: 'Slate' });
  const payload = P.roadmapPayload(guild);
  const embeds = payload.embeds.map(e => e.toJSON());
  assert.strictEqual(embeds.length, 2);
  assert.ok(embeds[0].description.length <= 4096, `roadmap text is ${embeds[0].description.length} characters`);
  assert.ok(embeds.reduce((sum, e) => sum + (e.title || '').length + (e.description || '').length + ((e.footer || {}).text || '').length, 0) <= 6000);
  assert.strictEqual(embeds[0].image.url, 'attachment://groovix-level-roadmap.png');
  assert.strictEqual(payload.files.length, 1);
  assert.strictEqual(payload.files[0].name, 'groovix-level-roadmap.png');
  assert.ok(fs.statSync(path.join(ROOT, 'assets', 'level-roadmap.png')).size < 8 * 1024 * 1024);
  assert.match(embeds[0].description, /<:Slate:100000000000080000> <@&100000000000061000> · 1,250 XP\ngives you a slate name colour\.\nno special permissions\./);
  assert.match(embeds[0].description, /\*\*Prismatic \| Level 100\*\* · 500,000 XP\ngives you a prismatic gradient name colour\./);
  assert.strictEqual((embeds[0].description.match(/no special permissions\./g) || []).length, 20);
  assert.match(embeds[1].description, /if you don't want to receive notifications you can \*\*mute\*\* .+ or you can \*\*opt-out\*\* with the button below to stop receiving levels\./);
  assert.match(embeds[1].description, /x1\.5 XP\*\* on weekdays and \*\*x2\.5 XP\*\* at weekends/);
  assert.deepStrictEqual(embeds[1].footer, { text: 'Groovix | XP & Level Roadmap', icon_url: 'https://cdn.test/avatar.png' });
  const buttons = payload.components[0].toJSON().components;
  assert.deepStrictEqual(buttons.map(b => b.custom_id), ['lv:opt', 'lv:rank']);
  assert.strictEqual(buttons[0].emoji.name, '🚫', 'a server without the No_XP emoji gets a plain one, so the message can still be posted');
  guild.emojis.cache.set('100000000000095000', { id: '100000000000095000', name: 'No_XP' });
  assert.strictEqual(P.roadmapPayload(guild).components[0].toJSON().components[0].emoji.id, '100000000000095000');
});

test('leaderboard and /rank: ten per page with medals, the four boards, and a progress bar to the next level', () => {
  fresh();
  const L = bot('utils/levels.js'); const P = bot('utils/levelPanels.js');
  const guild = levelGuild();
  for (let i = 1; i <= 23; i++) L.addXp(`member${String(i).padStart(2, '0')}`, i * 1000, { message: true });
  const page1 = P.leaderboardPayload(guild, { type: 'xp' });
  const text = page1.embeds[0].toJSON().description;
  assert.match(text, /^-# Overall XP · page 1 of 3\n🥇 \*\*#1\*\* • <@member23> • Level \*\*21\*\* • 23,000 XP\n/);
  assert.strictEqual(text.split('\n').length, 11);
  assert.match(page1.embeds[0].toJSON().footer.text, timed('Groovix | Leaderboard'));
  assert.deepStrictEqual(page1.allowedMentions, { parse: [] }, 'the leaderboard pings nobody');
  const rows = page1.components.map(r => r.toJSON().components);
  assert.deepStrictEqual(rows[0][0].options.map(o => o.label), ['Overall XP', 'Weekly XP', 'Monthly XP', 'Messages']);
  assert.deepStrictEqual(rows[1].map(b => [b.custom_id, !!b.disabled]), [['lv:pg:xp:-1:p', true], ['lv:pg:xp:1:n', false]]);
  assert.match(P.leaderboardPayload(guild, { type: 'xp', page: 2 }).embeds[0].toJSON().description, /page 3 of 3\n\*\*#21\*\* • /);
  assert.match(P.leaderboardPayload(guild, { type: 'msgs' }).embeds[0].toJSON().description, /\*\*1\*\* messages/);
  const kept = P.leaderboardPayload(guild, { kept: true }).components.map(r => r.toJSON().components);
  assert.strictEqual(kept[0][0].custom_id, 'lvp:board');
  guild.emojis.cache.set('100000000000081000', { id: '100000000000081000', name: 'Ash' });
  const me = levelMember(guild, 'member05');
  const card = P.rankPayload(guild, me).embeds[0].toJSON();
  assert.match(card.description, /^\*\*Level 10\*\* • Rank \*\*#19\*\* • 5,000 XP • 1 messages\n▱{12} 0 \/ 1,050 XP to Level 11\nName colour: <:Ash:100000000000081000> <@&100000000000062000>\nNext colour: \*\*Stone\*\* at Level 15 \(6,250 XP to go\)$/);
  assert.strictEqual(card.footer.text, 'Groovix | Levels');
  assert.strictEqual(P.bar(5, 10, 10), '▰▰▰▰▰▱▱▱▱▱');
});

test('self roles: four groups, a button toggles its role, and a role with staff permissions is never handed out', async () => {
  fresh();
  const S = bot('utils/selfroles.js');
  const { PermissionsBitField } = require('discord.js');
  const guild = levelGuild();
  assert.deepStrictEqual(S.CONFIG.groups.map(g => g.options.map(o => o.role)), [['UK', 'USA', 'Europe', 'The Rest of the World'], ['XBOX', 'PC', 'PlayStation'], ['Announcement Pings', 'Update Pings'], ['XP & Level Exempt']]);
  assert.strictEqual(S.groupPayload(guild, S.CONFIG.groups[0]), null, 'a group none of whose roles exist is left out');
  guild.addRole('uk1', 'UK'); guild.addRole('usa1', 'usa');
  const payload = S.groupPayload(guild, S.CONFIG.groups[0]);
  const embed = payload.embeds[0].toJSON();
  assert.strictEqual(embed.title, 'Old Gen Services - Self Roles');
  assert.strictEqual(embed.description, '> 🇬🇧 - <@&uk1>\n> 🇺🇸 - <@&usa1>\n\n**What region are you from?**\n*press a button below to choose:*');
  assert.deepStrictEqual(embed.footer, { text: 'Groovix | Self Roles', icon_url: 'https://cdn.test/avatar.png' });
  assert.deepStrictEqual(payload.components[0].toJSON().components.map(b => b.custom_id), ['sr:region:uk', 'sr:region:usa']);
  const member = levelMember(guild, 'm1');
  assert.strictEqual(await S.toggle(member, 'uk'), 'Added <@&uk1>.');
  assert.ok(member.roles.cache.has('uk1'));
  assert.strictEqual(await S.toggle(member, 'uk'), 'Removed <@&uk1>.');
  assert.ok(!member.roles.cache.has('uk1'));
  const admin = guild.addRole('adm1', 'Europe', [PermissionsBitField.Flags.ManageMessages]);
  assert.match(S.unsafe(guild, admin), /staff permissions/);
  assert.match(await S.toggle(member, 'europe'), /can't hand out/);
  assert.ok(!member.roles.cache.has('adm1'), 'a role with staff permissions was handed out');
  assert.match(S.setOption(guild, 'uk', admin).error, /staff permissions/);
  await S.toggle(member, 'exempt');
  assert.ok(bot('utils/levels.js').isOut(member), 'the XP & Level Exempt button switches XP off');
  await S.toggle(member, 'exempt');
  assert.ok(!bot('utils/levels.js').isOut(member));
});

test('message log: a deleted Discord notice such as "pinned a message" is named, and remembered after a restart', () => {
  const dir = fresh();
  let M = bot('utils/messageMemory.js');
  const pin = { id: '100000000000122000', guildId: 'guild1', channelId: 'c1', system: true, type: 6, content: '', createdTimestamp: Date.now(), author: { id: 'u1', username: 'groovhy', tag: 'groovhy', bot: false }, reference: { messageId: '100000000000121000' } };
  assert.strictEqual(M.systemNote(pin), '📌 groovhy pinned a message to this channel');
  assert.strictEqual(M.systemNote({ ...pin, system: false, type: 0 }), null, 'a normal message is not a notice');
  assert.match(M.systemNote({ ...pin, type: 8 }), /just boosted the server/);
  assert.ok(M.remember(pin));
  M.flush();
  fresh(dir);
  M = bot('utils/messageMemory.js');
  const kept = M.recall(pin.id);
  assert.strictEqual(kept.notice, '📌 groovhy pinned a message to this channel');
  assert.strictEqual(kept.about, '100000000000121000');
});

test('environment example: the level and self role settings are filled in, and the version is 1.5.9', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  for (const [key, value] of [['LEVELS', 'on'], ['LEVELS_CHANNEL_ID', '100000000000118000'], ['LEVELS_ROADMAP_CHANNEL_ID', '100000000000120000'], ['LEVELS_LEADERBOARD_CHANNEL_ID', '100000000000119000'],
    ['LEVELS_IMPORT_CHANNEL_ID', '100000000000060000'], ['SELF_ROLES_CHANNEL_ID', '100000000000044000'], ['LEVEL_BOOST_WEEKDAY', '1.5'], ['LEVEL_BOOST_WEEKEND', '2.5'],
    ['LEVEL_UP_EMOJI', '<a:OGServices_Logo:100000000000045000>'], ['LEVEL_UP_END_EMOJI', '<a:siren:100000000000042000>']]) {
    assert.ok(example.split('\n').includes(`${key}=${value}`), `${key} should be ${value}`);
  }
  assert.strictEqual(example.split('\n').filter(line => /^BOT_TOKEN=/.test(line)).join(), 'BOT_TOKEN=paste_your_bot_token_here');
  assert.strictEqual(require(path.join(ROOT, 'package.json')).version, '1.5.9');
  for (const name of ['levels', 'levelslb', 'rank', 'xp', 'selfroles']) assert.ok(fs.existsSync(path.join(ROOT, 'commands', `${name}.js`)), `/${name}`);
});
