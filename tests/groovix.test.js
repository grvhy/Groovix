// Run with: npm test
// These tests use fake Discord objects and a temporary storage folder. They never log in or touch real data.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Collection } = require('discord.js');

const ROOT = path.join(__dirname, '..');
const TRAP = '100000000000106000';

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
  V.setVouchCount('r100000000000080000', 40); // a role that collects vouches

  fresh(dir); // restart
  V = bot('utils/vouches.js');
  assert.strictEqual(V.addVouch('hoster1'), 3);
  assert.deepStrictEqual(V.sortedCounts(), [['r100000000000080000', 40], ['hoster1', 3]]);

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
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '1');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '2');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '1');
  fresh(dir);
  T = bot('utils/tickets.js');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '3');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '2');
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
  assert.ok(embed.description.startsWith('### Spam Trap! <a:exclaim:100000000000149000>\n'), 'the headline is the first line of the text');
  assert.deepStrictEqual(embed.description.split('\n').slice(1), [
    'This channel is a **trap for spammers**. If you post `here`, you will be automatically **BANNED**!',
    '',
    '-# As a friendly reminder, if somebody messages you privately with any **suspicious links**, **NSFW Discord invites** or wishes to talk to you and you do not know them, **do not click any links** and **do not join suspicious servers**.',
    "-# Not sure about a message? Read [Discord's safety tips](https://discord.com/safety).",
  ]);
  assert.strictEqual(embed.footer.text, 'Groovix | Trapper');
  assert.strictEqual(embed.footer.icon_url, 'https://cdn.test/avatar.png');
  let button = payload.components[0].toJSON().components[0];
  assert.strictEqual(button.label, 'Trapped: 0');
  assert.strictEqual(button.disabled, true);
  assert.deepStrictEqual(button.emoji, { id: '100000000000072000', name: 'banned', animated: true }, 'the Trapped button carries its own animated emoji');
  assert.strictEqual(embed.thumbnail.url, 'attachment://groovix-shield.png');
  assert.strictEqual(H.panelPayload(client, 'guild1', { plainEmoji: true }).components[0].toJSON().components[0].emoji.name, '🛡️', 'the plain shield is the fallback when Discord refuses the emoji');

  bot('utils/protect.js').setSetting('HONEYPOT_BUTTON_EMOJI', '<:Groovix_Shield:123456789012345678>');
  fresh(dir);
  H = bot('utils/honeypot.js');
  payload = H.panelPayload(client, 'guild1');
  button = payload.components[0].toJSON().components[0];
  assert.match(payload.embeds[0].toJSON().thumbnail.url, /emojis\/123456789012345678\.png/, 'the picture on the message is its own setting');
  assert.strictEqual(button.emoji.name, 'banned', 'changing the picture leaves the button emoji alone');
  bot('utils/protect.js').setSetting('HONEYPOT_TRAPPED_EMOJI', '<a:spin:222222222222222222>');
  button = H.panelPayload(client, 'guild1').components[0].toJSON().components[0];
  assert.deepStrictEqual(button.emoji, { id: '222222222222222222', name: 'spin', animated: true });
  bot('utils/protect.js').setSetting('HONEYPOT_TRAPPED_EMOJI', 'same');
  button = H.panelPayload(client, 'guild1').components[0].toJSON().components[0];
  assert.deepStrictEqual({ id: button.emoji.id, name: button.emoji.name }, { id: '123456789012345678', name: 'Groovix_Shield' });
});

test('welcome and exit messages: display name in bold, mention | `username` under it, the person\'s avatar and display name in the footer, no member count', async () => {
  fresh();
  const G = bot('utils/greetings.js');
  const { CFG } = bot('utils/protect.js');
  const sent = [];
  const channel = { isTextBased: () => true, send: async (payload) => { sent.push({ ...payload.embeds[0].toJSON(), allowed: payload.allowedMentions }); } };
  const guild = fakeGuild({ [CFG.welcomeChannel()]: channel, [CFG.exitChannel()]: channel });
  const member = { id: '42', displayName: 'groov', guild, client: guild.client, user: { id: '42', username: 'groovhy', globalName: 'groov', displayAvatarURL: () => 'https://cdn.test/u.png' } };
  await G.sendWelcome(member);
  await G.sendExit(member);
  const [welcome, exit] = sent;
  for (const embed of sent) {
    assert.ok(!JSON.stringify(embed).includes('4242'), 'the member count must not appear');
    assert.ok(!/member \*\*#|We now have/i.test(embed.description));
    const [line, under, ...rest] = embed.description.split('\n');
    assert.strictEqual(rest.length, 0, 'two lines: the message, then who it is');
    assert.ok(line.includes('**groov**'), `the display name is bold in "${line}"`);
    assert.ok(!line.includes('groovhy') && !line.includes('<@'), 'the message line uses the display name only');
    assert.strictEqual(under, '<@42> | `groovhy`');
    assert.strictEqual(embed.footer.icon_url, 'https://cdn.test/u.png', 'the footer shows the person\'s own avatar');
    assert.strictEqual(embed.author, undefined);
    assert.deepStrictEqual(embed.allowed, { parse: [] }, 'nobody is pinged');
    assert.ok(!/\{user(name)?\}/.test(embed.description));
  }
  assert.match(welcome.footer.text, timed('groov | Welcome'));
  assert.match(exit.footer.text, timed('groov | Exit'));
  // No nickname and no profile name: the username stands in. Markdown in a name is shown as typed.
  sent.length = 0;
  await G.sendWelcome({ id: '43', guild, client: guild.client, user: { id: '43', username: 'plain_name', displayAvatarURL: () => 'https://cdn.test/p.png' } });
  assert.ok(sent[0].description.includes('**plain\\_name**'));
  assert.match(sent[0].description, /\n<@43> \| `plain_name`$/);
  assert.match(sent[0].footer.text, timed('plain_name | Welcome'));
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
  assert.strictEqual(bot('utils/tickets.js').nextNumber('guild1', 'oldgen'), '13');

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
  process.env.VOUCH_CHANNEL_ID = '100000000000013000';
  process.env.HOSTER_ROLE_ID = '555555555555555555';
  const guild = fakeGuild();
  const member = id => ({ id, user: { id, bot: false }, guild, roles: { cache: new Collection([['555555555555555555', { id: '555555555555555555', name: 'Hoster' }]]) } });
  guild.members.fetch = async (arg) => { const id = typeof arg === 'string' ? arg : arg.user; return [HOSTER, HOSTER2].includes(id) ? member(id) : null; };
  return { guild, channel: fakeTextChannel(guild, '100000000000013000', 'vouches') };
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
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '59');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '8');
  assert.deepStrictEqual(await T.reconcileCounters(guild), {}, 'a second look changes nothing');

  // A counter that was somehow set too low is ignored: the saved tickets know better.
  const d = T.load(); d.counters['guild1:oldgen'] = 2; d.history.push({ type: 'oldgen', number: '0090' }); T.save(d);
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '91');
});

function healthGuild({ botPosition = 10, admin = false, missing = [] } = {}) {
  const { PermissionsBitField } = require('discord.js');
  const guild = fakeGuild();
  const role = (id, name, position) => { const r = { id, name, position, managed: false }; guild.roles.cache.set(id, r); return r; };
  const botRole = role('botrole', 'Groovix', botPosition);
  role('100000000000045000', 'Member', 5);
  role('100000000000062000', 'Unverified', 4);
  role('100000000000073000', 'Ticket Blacklist', 3);
  role('100000000000081000', 'Giveaways', 2); // read by /giveaway
  role('100000000000098000', 'Moderator', 6); // one of the roles that may unclaim anyone's ticket
  const has = (flag) => {
    const flags = Array.isArray(flag) ? flag : [flag];
    if (admin) return true;
    return flags.every(f => f !== PermissionsBitField.Flags.Administrator && !missing.includes(f));
  };
  guild.members.me = { id: 'bot1', permissions: { has }, roles: { highest: botRole } };
  const visible = { '100000000000063000': ['100000000000062000'] }; // verify channel: Unverified only
  const add = (id, name, type, parentId = null) => guild.channels.cache.set(id, {
    id, name, type, parentId, isTextBased: () => type === 0,
    permissionsFor: who => ({ has: () => (who.id === 'bot1' ? true : (visible[id] || []).includes(who.id)) }),
  });
  add('100000000000061000', 'Verification', 4);
  add('100000000000063000', 'verify', 0, '100000000000061000');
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
  noRoles.roles.cache.delete('100000000000081000'); noRoles.roles.cache.delete('100000000000098000');
  const notes = H.checkRoles(noRoles).filter(i => i.level === 'warn').map(i => i.text).join(' ');
  assert.match(notes, /Giveaways\*\* role \(100000000000081000\) does not exist/);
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
  open.channels.cache.get('100000000000063000').permissionsFor = who => ({ has: () => who.id !== '100000000000062000' });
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
  guild.emojis = { cache: new Collection([['1', { id: '100000000000075000', name: 'OGServices_Logo', animated: true }]]) };
  const text = W.resolveEmojis(':OGServices_Logo: hi <a:pin:100000000000147000> :unknown_one: 12:30:45', guild);
  assert.strictEqual(text, '<a:OGServices_Logo:100000000000075000> hi <a:pin:100000000000147000> :unknown_one: 12:30:45');

  const payload = W.buildPayload(guild.client, { headline: 'Big news', text: 'Hello **there**', color: 0x7b61ff, buttonLabel: 'Open', buttonUrl: 'https://discord.gg/oldgenservices' });
  const embed = payload.embeds[0].toJSON();
  assert.strictEqual(embed.color, 0x7b61ff);
  assert.strictEqual(embed.description, '## Big news\nHello **there**');
  assert.match(embed.footer.text,timed('Groovix | Webhooks')); assert.strictEqual(embed.footer.icon_url,'https://cdn.test/avatar.png');
  assert.strictEqual(payload.components[0].toJSON().components[0].url, 'https://discord.gg/oldgenservices');
  assert.strictEqual(W.buildPayload(guild.client, { text: 'x', buttonLabel: 'Bad', buttonUrl: 'not a link' }).components.length, 0);
  assert.strictEqual(W.messageIdFrom('https://discord.com/channels/1/2/100000000000153000'), '100000000000153000');
});

// A channel with one bot-owned webhook that records what is sent and edited through it.
function hookChannel(guild, id, name) {
  const channel = fakeTextChannel(guild, id, name);
  const hook = {
    id: `hook-${id}`, token: 'secret', owner: { id: 'bot1' }, avatar: 'abc', name: 'Groovix', posts: [], edits: [],
    edit: async (o) => { hook.name = o.name; return hook; },
    send: async (payload) => { const m = { id: SNOW(5000 + hook.posts.length), as: hook.name, embeds: payload.embeds.map(e => e.toJSON()) }; hook.posts.push(m); return m; },
    fetchMessage: async id=>hook.posts.find(m=>m.id===id)||null,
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
  assert.match(hook.posts[0].embeds[0].footer.text,timed('Groovix | Updates'));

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
  const { channel, hook } = hookChannel(guild, '100000000000021000', 'news');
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
  assert.strictEqual(B.channelId(), '100000000000152000');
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
  assert.strictEqual(I.channelId(), '100000000000089000');
  await I.ensurePanel(guild);
  await I.ensurePanel(guild); // a restart edits the same message instead of posting another
  assert.strictEqual(channel.sent.length, 1);
  assert.strictEqual(channel.sent[0].edits, 1);
  const embed = channel.sent[0].embeds[0];
  assert.strictEqual(embed.description, 'https://discord.gg/xb360 <a:OGServices_Logo:100000000000075000>\n\n`https://discord.gg/xb360`');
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
  guild.emojis = { cache: new Collection([['1', { id: '100000000000075000', name: 'OGServices_Logo', animated: true }]]) };
  const { hook } = hookChannel(guild, '100000000000021000', 'news');
  const chosen = { channelId: '100000000000021000', name: 'Old Gen News', color: 0xf1c40f, avatarUrl: null, imageUrl: null, pingRoleId: null };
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
  assert.strictEqual(message.description, '## <a:OGServices_Logo:100000000000075000> Big news\nHello :not_here:');
  assert.match(message.footer.text,timed('Groovix | Webhooks')); assert.strictEqual(message.footer.icon_url,'https://cdn.test/avatar.png');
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
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '59');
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
        total += embed.title.length + embed.description.length + (embed.footer ? embed.footer.text.length : 0);
      }
      assert.match(embeds.at(-1).footer.text, timed('Groovix | Commands'), 'the list ends with Groovix | Commands | date time');
      assert.ok(embeds.slice(0, -1).every(embed => !embed.footer), 'one footer, under the whole list');
      const everyone = embeds.at(-2).description;
      for (const name of ['Vouch', 'Vouchlb', 'Levelslb', 'Levels opt in / opt out', 'Commands']) assert.ok(everyone.includes(`✅ __**${name}**__`), `${name} is listed for all users`);
      for (const name of ['Banner', 'Info', 'Ping', 'Rank']) assert.ok(!new RegExp(`✅ __\\*\\*${name}`).test(everyone), `${name} is no longer listed for all users`);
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
  assert.doesNotThrow(() => L.botLog('INFO', 'first line'));
  assert.doesNotThrow(() => L.botLog('ERROR', new Error('with a stack')));
  const text = fs.readFileSync(path.join(logs, 'ticket.log'), 'utf8');
  assert.match(text, /INFO \[Groovix\] first line/);
  assert.match(text, /ERROR \[Groovix\] with a stack/);

  // A log folder that can't exist (its parent is a file): the bot must carry on and only use the console.
  const blocker = path.join(dir, 'a-file');
  fs.writeFileSync(blocker, 'x');
  process.env.LOG_DIR = path.join(blocker, 'logs');
  fresh(dir);
  L = bot('utils/logger.js');
  assert.doesNotThrow(() => L.botLog('ERROR', 'still running'));
  assert.doesNotThrow(() => L.botLog(undefined, undefined));
  delete process.env.LOG_DIR;
});

// ---- v1.5.3 ----
test('rules panel contains all twelve rules, clickable channels and Groovix branding within Discord limits', () => {
  fresh();
  const R = bot('utils/rules.js');
  assert.strictEqual(R.channelId(), '100000000000051000');
  const payload = R.panelPayload(fakeGuild().client);
  const embeds = payload.embeds.map(embed => embed.toJSON());
  assert.strictEqual(embeds.length, 2);
  assert.strictEqual(embeds[1].footer.text, 'Groovix | Rules');
  assert.strictEqual(embeds[1].footer.icon_url, 'https://cdn.test/avatar.png');
  const fields = embeds.flatMap(embed => embed.fields || []);
  assert.strictEqual(fields.length, 13, 'twelve rules plus the reminder');
  assert.deepStrictEqual(fields.slice(0, 12).map(field => Number(field.name.match(/^\d+/)[0])), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const text = JSON.stringify(embeds);
  assert.match(text, /<#100000000000048000>/);
  assert.match(text, /<#100000000000049000>/);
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
  assert.match(example, /^RULES_CHANNEL_ID=100000000000051000$/m);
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
  assert.strictEqual(Polls.resultLine(single), '**Next gen** won with 1 vote (100%).');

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
  assert.match(view.embeds[0].data.description, /Answer 4\*\*/);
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
  assert.match(example, /^SERVER_LOGS_CATEGORY_ID=100000000000064000$/m);
  assert.match(example, /^BACKUP_CHANNEL_ID=100000000000151000$/m);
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
const OWNER_ROLE = '100000000000066000';
const CO_OWNER_ROLE = '100000000000084000';
const ADMIN_ROLE = '100000000000057000';
const MOD_ROLE = '100000000000098000';
const TICKET_SUPPORT_ROLE = '100000000000058000';
const OLD_GEN_HOSTER_ROLE = '100000000000046000';
const GIVEAWAYS_ROLE = '100000000000081000';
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
        const message = { id: `${100000000000168000n + BigInt(++n)}`, channel, payload, content: payload.content || '', embeds: (payload.embeds || []).map(e => e.toJSON()), components: (payload.components || []).map(c => c.toJSON()), edits: 0 };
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
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '42');
  assert.strictEqual(T.nextNumber('guild1', 'general'), '8');
  guild.channels.cache.set('c5', { id: 'c5', name: 'nextgen-zoe-0030', parentId: T.CFG.category() });
  guild.channels.cache.set('c6', { id: 'c6', name: 'support-amy-0050', parentId: T.CFG.category() });
  assert.deepStrictEqual(await T.reconcileCounters(guild), { nextgen: 30, general: 50 }, 'short names found in the server are counted');
});

test('unclaim: a hoster can unclaim their own ticket; only Owner, Co-Owner, Admin, Moderator and Ticket Support can unclaim someone else\'s', () => {
  fresh();
  const T = bot('utils/tickets.js');
  const ticket = { type: 'oldgen', claimedBy: 'hosterA' };
  assert.strictEqual(T.canUnclaim(fakeMember('hosterA', [OLD_GEN_HOSTER_ROLE]), ticket), true, 'own ticket');
  assert.match(T.canUnclaim(fakeMember('hosterB', [OLD_GEN_HOSTER_ROLE]), ticket), /claimed by <@hosterA>\. Only they, or an Owner, Co-Owner, Admin, Moderator or Ticket Support, can unclaim it\./, 'another hoster is refused');
  assert.match(T.canUnclaim(fakeMember('nextgen1', ['100000000000056000']), ticket), /claimed by <@hosterA>/, 'a hoster of the other kind is refused too');
  for (const role of [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE, TICKET_SUPPORT_ROLE]) assert.strictEqual(T.canUnclaim(fakeMember('senior', [role]), ticket), true, `role ${role}`);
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
  assert.strictEqual(logged.title, 'Ticket Transferred');
  assert.ok(logged.fields.some(f => f.name === 'Reason' && f.value === 'Going offline'), 'the reason is in the ticket log');
  assert.match(await run('mod', 'hosterC'), /transferred from <@hosterB> to <@hosterC>/, 'a moderator can move anyone\'s ticket');
  assert.strictEqual(T.getTicket('tk1').claimedBy, 'hosterC');
});

test('ticket logs go to the Ticket-Logs channel', () => {
  fresh();
  delete process.env.TICKET_LOG_CHANNEL_ID;
  assert.strictEqual(bot('utils/tickets.js').CFG.log(), '100000000000162000');
  // an .env kept from an older version still names the old channel: it is read as the new one, with no editing
  process.env.TICKET_LOG_CHANNEL_ID = '100000000000065000';
  assert.strictEqual(bot('utils/tickets.js').CFG.log(), '100000000000162000');
  process.env.TICKET_LOG_CHANNEL_ID = '1234567890123456789'; // a channel picked by hand is respected
  assert.strictEqual(bot('utils/tickets.js').CFG.log(), '1234567890123456789');
  delete process.env.TICKET_LOG_CHANNEL_ID;
  assert.match(fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8'), /^TICKET_LOG_CHANNEL_ID=100000000000162000$/m);
});

test('/giveaway: only Owner, Co-Owner, Admin, Moderator and the Giveaways role may use it', async () => {
  fresh();
  delete process.env.GIVEAWAY_ROLE_IDS;
  const G = bot('utils/giveaways.js');
  for (const role of [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE, GIVEAWAYS_ROLE]) assert.strictEqual(G.canManage(fakeMember('m', [role])), true, `role ${role}`);
  assert.strictEqual(G.canManage(fakeMember('owner1', [])), true, 'the server owner');
  assert.strictEqual(G.canManage(fakeMember('m', [OLD_GEN_HOSTER_ROLE])), false, 'a hoster without the Giveaways role');
  assert.strictEqual(G.canManage(fakeMember('m', [TICKET_SUPPORT_ROLE])), false, 'Ticket Support');
  assert.strictEqual(G.canManage(fakeMember('m', ['100000000000045000'])), false, 'a normal member');
  // the command itself refuses, and nothing is posted
  const { channel, guild } = giveawayServer();
  const replies = [];
  await bot('commands/giveaway.js').execute({ member: fakeMember('m', [OLD_GEN_HOSTER_ROLE], { guild }), guild, channel, options: { getSubcommand: () => 'start' }, reply: async (p) => { replies.push(p); } });
  assert.match(replies[0].content, /Only the Owner, Co-Owner, Admins, Moderators and members with the <@&100000000000081000> role/);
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
  assert.strictEqual(embed.color, 0x9b59b6, 'purple unless a colour was picked');
  assert.strictEqual(embed.title, '<a:DWC:100000000000125000> **Modded Account**');
  const end = Math.floor(g.endsAt / 1000);
  assert.deepStrictEqual(embed.description.split('\n'), [
    `⏳ Ends: <t:${end}:R> (<t:${end}:f>)`,
    '<:pb_user:100000000000163000> Hosted by: <@host1>',
    '<:pb_users:100000000000164000> Entries: **0**',
    '<a:greentick:100000000000167000> Role Required: <@&role9>',
    '<a:Trophy:100000000000126000> Winners: 2',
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
  assert.match(G.embedFor(G.get(g.id)).toJSON().description, /Entries: \*\*2\*\*/);
  assert.strictEqual(G.toggleEntry(g.id, guild.members.cache.get('u1')), 'withdrawn');
  assert.deepStrictEqual(G.get(g.id).entries, ['u3']);

  // the start is logged with the Giveaway ID, with the Groovix footer
  const logged = logs.sent[0].embeds[0];
  assert.strictEqual(logged.title, 'Giveaway started');
  assert.deepStrictEqual(logged.fields[0], { name: 'Giveaway ID', value: `\`${g.id}\``, inline: true });
  assert.match(logged.footer.text, timed('@Alpha | Giveaway Events #001'));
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
  assert.strictEqual(embed.color, 0x9b59b6);
  assert.strictEqual(embed.title, '**GIVEAWAY ENDED** <a:DWC:100000000000125000>');
  const lines = embed.description.split('\n');
  assert.strictEqual(lines[0], 'Prize: **Gold Bundle**');
  assert.strictEqual(lines[1], `<a:Trophy:100000000000126000> Winners: ${ended.winnerIds.map(id => `<@${id}>`).join(', ')}`);
  assert.strictEqual(lines[2], '<:pb_user:100000000000163000> Hosted by: <@host1>');
  assert.strictEqual(lines[3], '<:pb_users:100000000000164000> Total Entries: **4**');
  assert.match(lines[4], /^<a:midnight_time:100000000000165000> Ended: <t:\d+:R>$/);
  assert.match(embed.footer.text, timed('Alpha | Giveaways'));
  const button = message.components[0].components[0];
  assert.strictEqual(button.label, 'Giveaway Ended');
  assert.strictEqual(button.disabled, true);
  const announcement = channel.sent[1];
  assert.strictEqual(announcement.content, `Congratulations ${ended.winnerIds.map(id => `<@${id}>`).join(', ')}! You won **Gold Bundle**!`);
  assert.deepStrictEqual(announcement.payload.allowedMentions.users, ended.winnerIds, 'the winners are pinged');
  assert.strictEqual(G.toggleEntry(g.id, guild.members.cache.get('u1')), 'ended', 'nobody can enter after it ends');
  assert.strictEqual(await G.end(client, g.id, null), null, 'it can\'t be ended twice');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, 'Giveaway ended');

  // reroll: someone new, never a previous winner
  const result = await G.reroll(client, g.id, { id: 'host1' }, 1);
  assert.strictEqual(result.winnerIds.length, 1);
  assert.ok(!firstWinners.includes(result.winnerIds[0]), 'a previous winner is never drawn again');
  assert.match(channel.sent[0].embeds[0].description, new RegExp(`Winners: <@${result.winnerIds[0]}>`), 'the giveaway message shows the new winner');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, 'Giveaway rerolled');
  assert.deepStrictEqual((await G.reroll(client, g.id, { id: 'host1' }, 1)).winnerIds, [], 'nobody is left to draw');

  // nobody entered
  const empty = await G.start({ guild, channel, prize: 'Nothing', durationMs: 3600000, winners: 1, host });
  await G.end(client, empty.id, null);
  assert.match(channel.sent.find(m => m.id === empty.id).embeds[0].description, /Winner: No valid entrants/);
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
  assert.strictEqual(embed.title, '<a:DWC:100000000000125000> **New Prize**');
  assert.match(embed.description, /<a:greentick:100000000000167000> Role Required: <@&role9>\n<a:Trophy:100000000000126000> Winners: 3$/);
  const logged = logs.sent.at(-1).embeds[0];
  assert.strictEqual(logged.title, 'Giveaway edited');
  assert.strictEqual(logged.fields[0].value, `\`${g.id}\``);
  assert.match(logged.fields.find(f => f.name === 'What changed').value, /Prize: Old Prize → New Prize/);
  assert.match((await G.edit(client, g.id, { id: 'mod1' }, {})).error, /Nothing to change/);
  assert.match((await G.edit(client, g.id, { id: 'mod1' }, { addMs: -86400000 })).error, /end the giveaway straight away/);
  assert.strictEqual((await G.edit(client, g.id, { id: 'mod1' }, { roleId: null })).g.roleId, null, 'the role requirement can be removed');

  G.toggleEntry(g.id, join('u1'));
  await G.cancel(client, g.id, { id: 'mod1' }, 'Wrong prize');
  assert.strictEqual(channel.sent[0].embeds[0].title, '**GIVEAWAY CANCELLED** <a:DWC:100000000000125000>');
  assert.strictEqual(channel.sent[0].components[0].components[0].disabled, true);
  assert.strictEqual(channel.sent.length, 1, 'no winner is announced');
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, 'Giveaway cancelled');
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
    emojis: { cache: list([{ id: '100000000000075000', name: 'OGServices_Logo', animated: true }, { id: '100000000000147000', name: 'pin', animated: false }]) },
    client: { emojis: { cache: list([{ id: '100000000000087000', name: 'other_server', animated: false }, { id: '100000000000088000', name: 'locked', animated: false, available: false }]) } },
  };
  assert.deepStrictEqual(resolveEmojis('Welcome :OGServices_Logo: read :pin:', guild), { text: 'Welcome <a:OGServices_Logo:100000000000075000> read <:pin:100000000000147000>', missing: [] });
  assert.strictEqual(resolveEmojis(':other_server:', guild).text, '<:other_server:100000000000087000>', 'an emoji from another server the bot is in');
  assert.strictEqual(resolveEmojis('<a:OGServices_Logo:100000000000075000> stays', guild).text, '<a:OGServices_Logo:100000000000075000> stays');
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
  const options = { getSubcommand: () => 'preview', getChannel: () => null, getString: name => ({ prize: 'Modded Account', duration: '2h' }[name]), getInteger: () => 2, getRole: () => ({ id: 'role9' }),getUser:()=>null };
  const replies = [];
  await bot('commands/giveaway.js').execute({ member: host, guild, guildId: guild.id, user:host.user, channel, options, reply: async (p) => { replies.push(p); } });
  assert.strictEqual(channel.sent.length, 0, 'nothing is posted');
  assert.strictEqual(logs.sent.length, 0, 'nothing is logged');
  assert.strictEqual(G.list(guild.id).length, 0, 'nothing is saved');
  const shown = replies[0];
  assert.strictEqual(shown.flags, 64, 'only the person who asked sees it');
  assert.match(shown.content, /Preview.*nothing has been posted yet/s);
  const embed = shown.embeds[0].toJSON();
  assert.strictEqual(embed.title, '<a:DWC:100000000000125000> **Modded Account**');
  assert.deepStrictEqual(embed.description.split('\n').slice(1), [
    '<:pb_user:100000000000163000> Hosted by: <@host1>', '<:pb_users:100000000000164000> Entries: **0**',
    '<a:greentick:100000000000167000> Role Required: <@&role9>', '<a:Trophy:100000000000126000> Winners: 2',
  ]);
  assert.match(embed.footer.text, timed('Alpha | Giveaways'));
  const rows = shown.components.map(r => r.toJSON().components);
  assert.deepStrictEqual(rows[0].map(b => [b.label, b.disabled]), [['Enter (0)', true]], 'the Enter button is shown but cannot be pressed');
  assert.deepStrictEqual(rows[1].map(b => b.label), ['Publish', 'Discard']);

  const press = async (customId, member = host) => {
    const out = [];
    await bot('events/Giveaways.js').execute({
      isButton: () => true, customId, member, user:member.user, guild, guildId: guild.id,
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
  assert.strictEqual(logs.sent.at(-1).embeds[0].title, 'Giveaway started');
  assert.match((await press(rows[1][0].custom_id)).content, /no longer waiting/);
  assert.strictEqual(channel.sent.length, 1, 'a second press of Publish posts nothing');

  // Discard
  await bot('commands/giveaway.js').execute({ member: host, guild, guildId: guild.id, user:host.user, channel, options, reply: async (p) => { replies.push(p); } });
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
  assert.strictEqual(lines.length, 4);
  assert.strictEqual(lines.at(-1), '<a:Trophy:100000000000126000> Winners: 1');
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

test('environment example: giveaway, ticket, status, bio and message memory settings are filled in, only the token and the client secret are left to paste', () => {
  const env = require('dotenv').parse(fs.readFileSync(path.join(ROOT, '.env.example')));
  assert.strictEqual(env.BOT_TOKEN, 'paste_your_bot_token_here');
  assert.strictEqual(env.CLIENT_SECRET, 'paste_your_client_secret_here');
  assert.deepStrictEqual(Object.entries(env).filter(([, v]) => /^paste_/.test(v)).map(([k]) => k), ['BOT_TOKEN', 'CLIENT_SECRET'], 'two lines to paste, no more');
  assert.strictEqual(env.GIVEAWAY_LOG_CHANNEL_ID, '100000000000166000');
  assert.strictEqual(env.GIVEAWAYS_ROLE_ID, GIVEAWAYS_ROLE);
  assert.deepStrictEqual(env.GIVEAWAY_ROLE_IDS.split(','), [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE, GIVEAWAYS_ROLE]);
  assert.deepStrictEqual(env.TICKET_SENIOR_ROLE_IDS.split(','), [OWNER_ROLE, CO_OWNER_ROLE, ADMIN_ROLE, MOD_ROLE, TICKET_SUPPORT_ROLE]);
  assert.strictEqual(env.TICKET_LOG_CHANNEL_ID, '100000000000162000');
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
  const items = [{ id: '100000000000075000', name: 'OGServices_Logo', animated: true }];
  let fetched = 0;
  const guild = {
    emojis: { cache: { find: fn => items.find(fn) }, fetch: async () => { fetched++; items.push({ id: '100000000000175000', name: 'CrowLove', animated: false }); } },
    client: { emojis: { cache: { find: fn => items.find(fn) } } },
  };
  assert.deepStrictEqual(await resolveForSend('hi <a:OGServices_Logo:100000000000075000>', guild), { text: 'hi <a:OGServices_Logo:100000000000075000>', missing: [], unknown: [], adopted: [] });
  assert.strictEqual(fetched, 0, 'no lookup when every emoji is known');
  assert.deepStrictEqual(await resolveForSend('TESTING <:CrowLove:1111111111111111111> :CrowLove:', guild), { text: 'TESTING <:CrowLove:100000000000175000> <:CrowLove:100000000000175000>', missing: [], unknown: [], adopted: [] });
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
  assert.deepStrictEqual(json, { color: 0x9b59b6, footer: { text: 'Groovix | Welcome | 04/07/2026 14:05', icon_url: 'https://cdn.test/avatar.png' } }, 'UK time by default, no separate embed time');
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
    assert.strictEqual(embedOf().description, 'A message by <@member1> was deleted in <#general>. Discord did not say who deleted it, which usually means the author removed it themselves.\n\nselling accounts cheap');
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
  const home = { id: 'h1', name: 'Old Gen Services', channels: { cache: new Collection([['100000000000063000', {}]]) } };
  const client = { guilds: { cache: new Collection([['e1', emojiServer], ['h1', home]]) } };
  const before = process.env.VERIFY_CHANNEL_ID; delete process.env.GUILD_ID;
  process.env.VERIFY_CHANNEL_ID = '100000000000063000';
  try { assert.strictEqual(S.pickGuild(client), home); } finally { if (before === undefined) delete process.env.VERIFY_CHANNEL_ID; else process.env.VERIFY_CHANNEL_ID = before; }
});

test('versions 1.5.8 to 1.7.0 are in the changelog, and package.json says 1.7.0', () => {
  assert.strictEqual(bot('package.json').version, '1.7.0');
  for (const version of ['1.5.8', '1.5.9', '1.6.0', '1.6.1', '1.6.2', '1.6.3', '1.6.4', '1.6.5', '1.6.6', '1.6.7', '1.6.8', '1.6.9', '1.7.0']) {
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
  assert.strictEqual(L.profile('plain1').msgs, 3, 'every message counts for the Messages board, also the one that earned no XP');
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

test('level-up: an embed that starts with the logo, has no siren, and the member swaps to the new colour role', async () => {
  process.env.LEVEL_UP_MESSAGES = 'on';
  fresh();
  process.env.LEVELS_CHANNEL_ID = 'levelsch';
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  const posted = [];
  guild.channels.cache.set('levelsch', { id: 'levelsch', isTextBased: () => true, send: async (p) => { posted.push(p); } });
  const member = levelMember(guild, '777777777777777777');
  member.roles.cache.set('100000000000108000', {}); // Slate
  L.setLevel(member.id, 9); L.addXp(member.id, L.xpFor(10) - L.xpFor(9) - 10);
  const r = await L.onMessage(chat(guild, member), { now: WEDNESDAY, random: () => 0.5 });
  assert.deepStrictEqual([r.before, r.after], [9, 10]);
  assert.strictEqual(posted.length, 1);
  assert.strictEqual(posted[0].content, undefined, 'the level-up is an embed, not plain text');
  const card = posted[0].embeds[0].toJSON();
  const [first, second] = card.description.split('\n');
  assert.strictEqual(first, '<a:OGServices_Logo:100000000000075000>︱<@777777777777777777> is climbing the leaderboard — **Level 10** unlocked!', 'the first line is the one the server already knows, without the siren');
  assert.ok(!JSON.stringify(card).includes('siren'), 'no siren anywhere');
  assert.match(second, /New name colour: <@&100000000000109000>$/);
  assert.match(card.footer.text, /^Groovix \| Levels/);
  assert.deepStrictEqual(posted[0].allowedMentions, { parse: [] }, 'nobody and no role is pinged');
  assert.ok(member.roles.cache.has('100000000000109000'), 'Ash was given');
  assert.ok(!member.roles.cache.has('100000000000108000'), 'Slate was taken away');
  L.addXp(member.id, L.xpFor(11) - L.profile(member.id).xp - 5);
  await L.onMessage(chat(guild, member), { now: WEDNESDAY + 61000, random: () => 0.5 });
  assert.strictEqual(posted.length, 2);
  assert.ok(!posted[1].embeds[0].toJSON().description.includes('\n'), 'Level 11 has no new colour');
  delete process.env.LEVELS_CHANNEL_ID;
});

test('level import: Arcane level-up messages are understood, the highest level wins, nobody is lowered and nobody is moved in or out of a role', async () => {
  fresh();
  const L = bot('utils/levels.js');
  assert.deepStrictEqual(L.parseLevelUps({ content: '<:xbox:1> | <@111111111111111111> is climbing the leaderboard — **Level 14** unlocked! <a:x:2>' }), [{ id: '111111111111111111', level: 14 }]);
  assert.deepStrictEqual(L.parseLevelUps({ content: '', embeds: [{ description: 'GG <@!222222222222222222>, you reached level 3!' }] }), [{ id: '222222222222222222', level: 3 }]);
  assert.deepStrictEqual(L.parseLevelUps({ content: 'no level here <@111111111111111111>' }), []);
  process.env.LEVELS_IMPORT_CHANNEL_ID = '100000000000033000';
  const guild = levelGuild();
  const ch = fakeTextChannel(guild, '100000000000033000', 'rankings');
  for (const [id, level] of [['111111111111111111', 3], ['111111111111111111', 8], ['222222222222222222', 2]]) ch.add('arcane', { content: `<@${id}> is climbing the leaderboard — **Level ${level}** unlocked!` }, { bot: true });
  ch.add('111111111111111111', { content: '<@222222222222222222> level 99 lol' }); // a member's own message is not proof
  const wearer = levelMember(guild, '333333333333333333'); wearer.roles.cache.set('100000000000115000', {}); // Emerald | Level 40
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
  guild.roles.cache.get('100000000000108000').icon = 'already';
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
  guild.emojis.cache.set('100000000000129000', { id: '100000000000129000', name: 'Slate' });
  const payload = P.roadmapPayload(guild);
  const embeds = payload.embeds.map(e => e.toJSON());
  assert.strictEqual(embeds.length, 2);
  assert.ok(embeds[0].description.length <= 4096, `roadmap text is ${embeds[0].description.length} characters`);
  assert.ok(embeds.reduce((sum, e) => sum + (e.title || '').length + (e.description || '').length + ((e.footer || {}).text || '').length, 0) <= 6000);
  assert.strictEqual(embeds[0].image.url, 'attachment://groovix-level-roadmap.png');
  assert.strictEqual(payload.files.length, 1);
  assert.strictEqual(payload.files[0].name, 'groovix-level-roadmap.png');
  assert.ok(fs.statSync(path.join(ROOT, 'assets', 'level-roadmap.png')).size < 8 * 1024 * 1024);
  assert.match(embeds[0].description, /<:Slate:100000000000129000> <@&100000000000108000> · 1,250 XP\ngives you a slate name colour\.\nno special permissions\./);
  assert.match(embeds[0].description, /\*\*Prismatic \| Level 100\*\* · 500,000 XP\ngives you a prismatic gradient name colour\./);
  assert.strictEqual((embeds[0].description.match(/no special permissions\./g) || []).length, 20);
  assert.match(embeds[1].description, /If you would rather not take part, \*\*opt-out\*\* with the button below to stop earning XP and levels\./);
  assert.match(embeds[1].description, /x1\.5 XP\*\* on weekdays and \*\*x2\.5 XP\*\* at weekends/);
  assert.deepStrictEqual(embeds[1].footer, { text: 'Groovix | XP & Level Roadmap', icon_url: 'https://cdn.test/avatar.png' });
  const buttons = payload.components[0].toJSON().components;
  assert.deepStrictEqual(buttons.map(b => b.custom_id), ['lv:opt', 'lv:rank']);
  assert.strictEqual(buttons[0].emoji.name, '🚫', 'a server without the No_XP emoji gets a plain one, so the message can still be posted');
  guild.emojis.cache.set('100000000000144000', { id: '100000000000144000', name: 'No_XP' });
  assert.strictEqual(P.roadmapPayload(guild).components[0].toJSON().components[0].emoji.id, '100000000000144000');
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
  assert.match(page1.embeds[0].toJSON().footer.text, timed('Groovix | Leaderboards'));
  assert.deepStrictEqual(page1.allowedMentions, { parse: [] }, 'the leaderboard pings nobody');
  const rows = page1.components.map(r => r.toJSON().components);
  assert.deepStrictEqual(rows[0][0].options.map(o => o.label), ['Overall XP', 'Weekly XP', 'Monthly XP', 'Messages', 'Reactions']);
  assert.deepStrictEqual(rows[1].map(b => [b.custom_id, !!b.disabled]), [['lv:pg:xp:-1:p', true], ['lv:pg:xp:1:n', false]]);
  assert.match(P.leaderboardPayload(guild, { type: 'xp', page: 2 }).embeds[0].toJSON().description, /page 3 of 3\n\*\*#21\*\* • /);
  assert.match(P.leaderboardPayload(guild, { type: 'msgs' }).embeds[0].toJSON().description, /\*\*1\*\* messages/);
  const kept = P.leaderboardPayload(guild, { kept: true }).components.map(r => r.toJSON().components);
  assert.strictEqual(kept[0][0].custom_id, 'lvp:board');
  guild.emojis.cache.set('100000000000130000', { id: '100000000000130000', name: 'Ash' });
  const me = levelMember(guild, 'member05');
  const card = P.rankPayload(guild, me).embeds[0].toJSON();
  assert.match(card.description, /^\*\*Level 10\*\* • Rank \*\*#19\*\* • 5,000 XP • 1 messages\n▱{12} 0 \/ 1,050 XP to Level 11\nName colour: <:Ash:100000000000130000> <@&100000000000109000>\nNext colour: \*\*Stone\*\* at Level 15 \(6,250 XP to go\)$/);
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
  const pin = { id: '100000000000173000', guildId: 'guild1', channelId: 'c1', system: true, type: 6, content: '', createdTimestamp: Date.now(), author: { id: 'u1', username: 'groovhy', tag: 'groovhy', bot: false }, reference: { messageId: '100000000000172000' } };
  assert.strictEqual(M.systemNote(pin), '📌 groovhy pinned a message to this channel');
  assert.strictEqual(M.systemNote({ ...pin, system: false, type: 0 }), null, 'a normal message is not a notice');
  assert.match(M.systemNote({ ...pin, type: 8 }), /just boosted the server/);
  assert.ok(M.remember(pin));
  M.flush();
  fresh(dir);
  M = bot('utils/messageMemory.js');
  const kept = M.recall(pin.id);
  assert.strictEqual(kept.notice, '📌 groovhy pinned a message to this channel');
  assert.strictEqual(kept.about, '100000000000172000');
});

test('environment example: the level and self role settings are filled in, and the version is 1.6.9', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  for (const [key, value] of [['LEVELS', 'on'], ['LEVEL_UP_MESSAGES', 'off'], ['THREAT_DEFENCE_CHANNEL_ID', '100000000000176000'], ['EMOJI_MANAGER_ROLE_IDS', '100000000000097000'], ['TICKET_TOOL_OLDGEN', '591'], ['TICKET_TOOL_NEXTGEN', '79'], ['TICKET_TOOL_SUPPORT', '34'], ['LEVELS_ROADMAP_CHANNEL_ID', '100000000000171000'], ['LEVELS_LEADERBOARD_CHANNEL_ID', '100000000000170000'],
    ['LEVELS_IMPORT_CHANNEL_ID', '100000000000107000'], ['SELF_ROLES_CHANNEL_ID', '100000000000074000'], ['LEVEL_BOOST_WEEKDAY', '1.5'], ['LEVEL_BOOST_WEEKEND', '2.5'],
    ['LEVEL_UP_EMOJI', '<a:OGServices_Logo:100000000000075000>']]) {
    assert.ok(!example.includes('siren'), 'the siren is gone');
    assert.ok(example.split('\n').includes(`${key}=${value}`), `${key} should be ${value}`);
  }
  assert.strictEqual(example.split('\n').filter(line => /^BOT_TOKEN=/.test(line)).join(), 'BOT_TOKEN=paste_your_bot_token_here');
  assert.strictEqual(require(path.join(ROOT, 'package.json')).version, '1.7.0');
  for (const name of ['levels', 'leveladmin', 'levelslb', 'rank', 'selfroles']) assert.ok(fs.existsSync(path.join(ROOT, 'commands', `${name}.js`)), `/${name}`);
});

// ---- v1.6.0: reactions leaderboard, notices ----
const reactionOn = (guild, channelId = 'general') => ({ message: { guild, channelId } });

test('reactions: one added counts 1, one taken back takes 1 off, never below zero, and bots, the spam trap and opted-out members are not counted', async () => {
  const dir = fresh();
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  guild.members.cache = new Collection();
  const user = id => ({ id, bot: false, partial: false });
  assert.strictEqual(await L.onReaction(reactionOn(guild), user('r1'), 1), 1);
  assert.strictEqual(await L.onReaction(reactionOn(guild), user('r1'), 1), 2);
  assert.strictEqual(await L.onReaction(reactionOn(guild), user('r1'), -1), 1);
  assert.strictEqual(L.profile('r1').reacts, 1);
  assert.strictEqual(L.profile('r1').xp, 0, 'a reaction earns no XP');
  assert.strictEqual(await L.onReaction(reactionOn(guild), user('r2'), -1), 0, 'taking back a reaction that was never counted leaves zero');
  assert.strictEqual(await L.onReaction(reactionOn(guild), { id: 'robot', bot: true, partial: false }, 1), null);
  assert.strictEqual(await L.onReaction(reactionOn(guild, TRAP), user('r3'), 1), null, 'the spam trap counts nothing');
  assert.strictEqual(await L.onReaction({ message: { guild: null } }, user('r3'), 1), null, 'a reaction in a DM counts nothing');
  const quiet = levelMember(guild, 'quiet2'); guild.members.cache.set('quiet2', quiet);
  await L.setOut(quiet, true);
  assert.strictEqual(await L.onReaction(reactionOn(guild), user('quiet2'), 1), null);
  const unknown = { id: 'r4', partial: true, fetch: async () => ({ id: 'r4', bot: false, partial: false }) };
  assert.strictEqual(await L.onReaction(reactionOn(guild), unknown, 1), 1, 'a member the bot has not seen yet is looked up');
  L.flush();
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'levels.json'), 'utf8')).users.r1.reacts, 1, 'reaction counts are saved with the levels');
});

test('reactions board: most reactions first, set by hand with /leveladmin reactions, and the import only ever raises a count', () => {
  fresh();
  const L = bot('utils/levels.js'); const P = bot('utils/levelPanels.js');
  const guild = levelGuild();
  L.setReactions('a1', 40); L.setReactions('b1', 250); L.addXp('c1', 5000);
  assert.deepStrictEqual(L.board('reacts').map(r => [r.id, r.value]), [['b1', 250], ['a1', 40]]);
  assert.deepStrictEqual(L.setReactions('a1', 30, { atLeast: true }), { before: 40, after: 40, changed: false });
  assert.deepStrictEqual(L.setReactions('a1', 90, { atLeast: true }), { before: 40, after: 90, changed: true });
  assert.match(P.leaderboardPayload(guild, { type: 'reacts' }).embeds[0].toJSON().description, /^-# Reactions\n🥇 \*\*#1\*\* • <@b1> • \*\*250\*\* reactions • Level 0\n🥈 \*\*#2\*\* • <@a1> • \*\*90\*\* reactions/);
  const kept = P.leaderboardPayload(guild, { kept: true }).embeds.map(e => e.toJSON());
  assert.strictEqual(kept.length, 3, 'the kept message shows Overall XP, Reactions and Messages');
  assert.match(kept[2].description, /^-# Messages\n/);
  assert.match(kept[0].description, /^-# Overall XP\n🥇 \*\*#1\*\* • <@c1>/);
  assert.match(kept[1].description, /^-# Reactions\n🥇 \*\*#1\*\* • <@b1> • \*\*250\*\* reactions/);
  assert.strictEqual(kept[0].footer, undefined);
  assert.strictEqual(kept[1].footer, undefined);
  assert.match(kept[2].footer.text, timed('Groovix | Leaderboards'));
  assert.deepStrictEqual(L.parseReactionCounts({ content: '#1 <@111111111111111111> • **1,204** reactions\n#2 <@222222222222222222> • 87 reactions' }), [{ id: '111111111111111111', count: 1204 }, { id: '222222222222222222', count: 87 }]);
  assert.deepStrictEqual(L.parseReactionCounts({ content: '<@111111111111111111> is climbing the leaderboard — **Level 14** unlocked!' }), []);
});

test('reaction history: reactions already on messages are counted per member, bots are left out, and a second run changes nothing', async () => {
  fresh();
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  const people = ids => ({ users: { fetch: async ({ after }) => new Collection(after ? [] : ids.map(id => [id, { id, bot: id === 'robot' }])) } });
  const messages = new Collection([
    ['m3', { id: 'm3', reactions: { cache: new Collection([['👍', people(['a1', 'b1', 'robot'])], ['🔥', people(['a1'])]]) } }],
    ['m2', { id: 'm2', reactions: { cache: new Collection() } }],
    ['m1', { id: 'm1', reactions: { cache: new Collection([['👍', people(['a1'])]]) } }],
  ]);
  const channel = { id: 'general', type: 0, permissionsFor: () => ({ has: () => true }), messages: { fetch: async ({ before }) => (before ? new Collection() : messages) } };
  guild.channels.cache.set('general', channel);
  guild.channels.cache.set('trap', { ...channel, id: TRAP });
  guild.channels.cache.set('voice', { ...channel, id: 'voice', type: 2 });
  L.setReactions('b1', 5); // counted live since the bot started: more than the history shows
  const first = await L.importReactions(guild, { hints: new Map([['c1', 12]]) });
  assert.deepStrictEqual([first.channels, first.messages, first.reacted, first.members, first.raised, first.partial], [1, 3, 2, 3, 2, false]);
  assert.deepStrictEqual(['a1', 'b1', 'c1', 'robot'].map(id => L.profile(id).reacts), [3, 5, 12, 0]);
  const second = await L.importReactions(guild);
  assert.strictEqual(second.raised, 0, 'nothing is counted twice');
  assert.strictEqual(L.profile('a1').reacts, 3);
});

function noticeGuild() {
  const guild = fakeGuild();
  guild.id = '999999999999999999';
  guild.emojis = { cache: new Collection(), fetch: async () => guild.emojis.cache };
  guild.client.emojis = { cache: new Collection() };
  guild.roles.cache.set('pingrole', { id: 'pingrole', name: 'Service Pings' });
  const make = (id, thread = false) => {
    const list = [];
    const ch = {
      id, sent: list, archived: false, isTextBased: () => true, isThread: () => thread, permissionsFor: () => ({ has: () => true }),
      setArchived: async (value) => { ch.archived = value; },
      messages: { fetch: async (what) => (typeof what === 'string' ? (list.find(m => m.id === what) || Promise.reject(new Error('Unknown Message'))) : new Collection(list.map(m => [m.id, m]))) },
      send: async (p) => {
        const m = { id: `${id}-${list.length + 1}`, author: { id: 'bot1' }, webhookId: null, content: p.content, createdTimestamp: Date.now(), embeds: p.embeds.map(e => e.toJSON()), pings: p.allowedMentions, edits: 0,
          edit: async (q) => { m.embeds = q.embeds.map(e => e.toJSON()); m.content = q.content; m.edits++; m.editPings = q.allowedMentions; return m; },
          delete: async () => { list.splice(list.indexOf(m), 1); } };
        list.push(m); return m;
      },
    };
    guild.channels.cache.set(id, ch);
    return ch;
  };
  guild.channels.fetch = async () => null;
  return { guild, thread: make('xboxthread', true), updates: make('updatesch') };
}
function noticeEnv() {
  Object.assign(process.env, { XBOX_NOTICE_THREAD_ID: 'xboxthread', XBOX_NOTICE_CHANNEL_ID: 'servicesch', SERVER_UPDATES_CHANNEL_ID: 'updatesch', NOTICE_PING_ROLE_ID: 'pingrole',
    TICKET_PANEL_CHANNEL_ID: 'ticketsch', VOUCH_CHANNEL_ID: 'vouchch', OLD_GEN_HOSTER_ROLE_ID: 'hosterrole', NOTICES: 'on' });
}

test('notices: the Xbox notice goes in its thread and the vouch reminder in the updates channel, each with its footer, links filled in and no ping', async () => {
  fresh(); noticeEnv();
  const N = bot('utils/notices.js');
  const { guild, thread, updates } = noticeGuild();
  thread.archived = true;
  const notes = await N.ensureAll(guild, { auto: true });
  assert.strictEqual(notes.length, 3, 'Xbox notice, vouch reminder and the Threat Defence overview');
  assert.strictEqual(thread.archived, false, 'an archived thread is opened again before posting');
  assert.strictEqual(thread.sent.length, 1); assert.strictEqual(updates.sent.length, 1);
  const xbox = thread.sent[0]; const vouch = updates.sent[0];
  assert.strictEqual(xbox.content, '', 'no role is mentioned above the notice');
  assert.deepStrictEqual(xbox.pings, { parse: [] }, 'nobody is pinged');
  assert.strictEqual(xbox.embeds.length, 3);
  assert.strictEqual(xbox.embeds[0].title, 'Read Before Using Our Services');
  assert.match(xbox.embeds.at(-1).footer.text, timed('Groovix | Notice'));
  assert.strictEqual(xbox.embeds[0].footer, undefined, 'the footer sits at the bottom of the notice only');
  const text = xbox.embeds.map(e => e.description).join('\n');
  assert.ok(text.startsWith('### __Account Suspensions & Bans__ <a:exclamation:100000000000127000>.\n'), 'one warning sign in the headline, in front');
  for (const part of ['### __Account Suspensions & Bans__ <a:exclamation:100000000000127000>.', '- Being reported for unsportsmanlike behavior (i.e. trash talking, quitting early).', 'Xbox’s Terms of Service',
    '🔗 [Xbox Enforcement History](https://enforcement.xbox.com/)', '🔗 [Xbox Case Review / Appeals](https://support.xbox.com/en-GB/help/family-online-safety/enforcement/how-to-submit-a-case-review)',
    '🔗 [Xbox Support](https://support.xbox.com/contact-us)', '🌐 **Direct Enforcement Portal:** https://enforcement.xbox.com/', 'Our staff cannot remove, reverse or appeal enforcement actions on your behalf.',
    '(where permitted by Xbox’s enforcement rules)', '📋 [Available Services](https://discord.com/channels/999999999999999999/servicesch)', '🎫 [Open a Support Ticket](https://discord.com/channels/999999999999999999/ticketsch)',
    'Your issue will be handled respectfully and appropriately.', '__**Thank you**__ _for your understanding and continued support._']) assert.ok(text.includes(part), part);
  assert.ok(!/\{\w+\}/.test(text), 'no placeholder is left unfilled');
  for (const e of xbox.embeds) assert.ok(e.description.length <= 4096);
  assert.ok(xbox.embeds.reduce((sum, e) => sum + e.description.length + (e.title || '').length, 0) < 5900, 'the whole notice fits in one message');
  assert.match(vouch.embeds[0].footer.text, timed('Groovix | Updates'));
  assert.strictEqual(vouch.content, '');
  assert.strictEqual(vouch.embeds[0].description, [':OGS_Logo:__**Update!**__ :OGS_Logo:', '', '***If you’ve received a service from an\n<@&hosterrole>, we’d really appreciate it if you could leave your feedback in the vouch channel here.***👇',
    'https://discord.com/channels/999999999999999999/vouchch', '', '***Your vouches help build trust and support in the community.***','<@&pingrole>'].join('\n').replace(/:OGS_Logo:/g,'<a:OGServices_Logo:100000000000075000>'));
  assert.ok(bot('utils/store.js').NAMES.includes('notices'), 'which message is which is part of the backup');
  assert.ok(!fs.existsSync(path.join(ROOT, 'data', 'notices.json')), 'a data/notices.json would be mistaken for saved notices');
});

test('notices: a restart edits the same messages without a ping and keeps the date, a deleted notice is left alone, and /notice post brings it back', async () => {
  const dir = fresh(); noticeEnv();
  let N = bot('utils/notices.js');
  const { guild, thread, updates } = noticeGuild();
  await N.ensureAll(guild, { auto: true });
  const footerBefore = updates.sent[0].embeds[0].footer.text;
  thread.sent[0].content = '<@&pingrole>'; updates.sent[0].content = '<@&pingrole>'; // posted by v1.6.0, which pinged
  fresh(dir); N = bot('utils/notices.js'); // the bot restarts with the same storage folder
  await N.ensureAll(guild, { auto: true });
  assert.strictEqual(thread.sent.length, 1); assert.strictEqual(updates.sent.length, 1);
  assert.strictEqual(updates.sent[0].edits, 1);
  assert.deepStrictEqual(updates.sent[0].editPings, { parse: [] }, 'an edit pings nobody');
  assert.strictEqual(thread.sent[0].content, '', 'the old ping line is taken off the Xbox notice');
  assert.strictEqual(updates.sent[0].content, '', 'and off the vouch reminder');
  assert.strictEqual(updates.sent[0].embeds[0].footer.text, footerBefore, 'the notice keeps the date it was posted');
  await updates.sent[0].delete();
  assert.match(await N.ensure(guild, 'vouch', { auto: true }), /was deleted/);
  assert.strictEqual(updates.sent.length, 0, 'a notice an admin deleted is not posted again by itself');
  assert.match(await N.ensure(guild, 'vouch', { onlyIfPosted: true }), /has not been posted/);
  assert.match(await N.ensure(guild, 'vouch', { fresh: true }), /posted in/);
  assert.strictEqual(updates.sent.length, 1);
  assert.strictEqual(updates.sent[0].content, '', 'posting again does not ping unless an admin asks for it');
  assert.deepStrictEqual(updates.sent[0].pings, { parse: [] });
  assert.match(await N.ensure(guild, 'vouch', { fresh: true, ping: true }), /posted in/);
  assert.strictEqual(updates.sent[0].content, '<@&pingrole>', '/notice post ping:True is the only ping');
  assert.deepStrictEqual(updates.sent[0].pings, { roles: ['pingrole'] });
  assert.strictEqual(bot('commands/notice.js').data.toJSON().options.find(o => o.name === 'post').options.find(o => o.name === 'ping').description, 'Ping the notice role above it (default: no)');
  // storage lost but the message is still there: found by its footer and edited, never doubled
  fresh(); noticeEnv(); N = bot('utils/notices.js');
  await N.ensureAll(guild, { auto: true });
  assert.strictEqual(thread.sent.length, 1); assert.strictEqual(updates.sent.length, 1);
});

test('environment example: the notice and reaction settings are filled in', () => {
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8').split('\n');
  for (const [key, value] of [['NOTICES', 'on'], ['XBOX_NOTICE_CHANNEL_ID', '100000000000105000'], ['XBOX_NOTICE_THREAD_ID', '100000000000174000'], ['SERVER_UPDATES_CHANNEL_ID', '100000000000067000'],
    ['NOTICE_PING_ROLE_ID', '100000000000069000'], ['NOTICE_LOGO_EMOJI', '<a:OGServices_Logo:100000000000075000>'], ['LEVEL_REACTION_SCAN_MESSAGES', '1000']]) {
    assert.ok(example.includes(`${key}=${value}`), `${key} should be ${value}`);
  }
  const empty = example.filter(line => /^[A-Z_]+=$/.test(line)).map(line => line.slice(0, -1));
  assert.deepStrictEqual(empty.sort(), ['DATA_DIR', 'LEVELS_CHANNEL_ID', 'LEVEL_IGNORE_CHANNEL_IDS', 'LINK_ALLOWED_DOMAINS', 'LINK_EXEMPT_CHANNEL_IDS', 'LINK_EXEMPT_ROLE_IDS', 'LINK_EXEMPT_USER_IDS', 'STATUS_STREAM_URL'], 'only settings that are meant to be empty are empty');
  assert.ok(fs.existsSync(path.join(ROOT, 'commands', 'notice.js')), '/notice');
  for (const file of ['ReactionAdd.js', 'ReactionRemove.js']) assert.ok(fs.existsSync(path.join(ROOT, 'events', file)), file);
});

test('level-up messages: 100 different lines, each with the member and the level, used in turn and carried on after a restart', async () => {
  process.env.LEVEL_UP_MESSAGES = 'on';
  const dir = fresh();
  process.env.LEVELS_CHANNEL_ID = 'levelsch';
  let L = bot('utils/levels.js');
  const all = L.lines();
  assert.strictEqual(all.length, 100);
  assert.strictEqual(new Set(all).size, 100, 'no line is used twice');
  for (const line of all) { assert.strictEqual(line.split('{user}').length, 2, line); assert.ok(line.includes('**Level {level}**'), line); assert.ok(!/@everyone|@here|<@&/.test(line), line); }
  assert.strictEqual(all[0], '{user} is climbing the leaderboard — **Level {level}** unlocked!');
  const guild = levelGuild();
  const posted = [];
  guild.channels.cache.set('levelsch', { id: 'levelsch', isTextBased: () => true, send: async (p) => { posted.push(p.embeds[0].toJSON().description.split('\n')[0]); } });
  const member = levelMember(guild, '777777777777777777');
  for (const level of [1, 2, 3]) await L.announce(guild, member, level, false);
  assert.deepStrictEqual(posted, [1, 2, 3].map(level => `<a:OGServices_Logo:100000000000075000>︱${all[level - 1].replace('{user}', '<@777777777777777777>').replace('{level}', level)}`));
  L.flush();
  fresh(dir); L = bot('utils/levels.js'); // restart
  await L.announce(guild, member, 4, false);
  assert.ok(posted[3].includes(all[3].replace('{user}', '<@777777777777777777>').replace('{level}', '4')), 'the next line follows on after a restart');
  for (let i = 0; i < 96; i++) L.nextLine();
  assert.strictEqual(L.nextLine(), all[0], 'after the last line the list starts again');
});

test('verification watch: another bot giving Member is counted and reported, staff are not, and a member left with both roles loses Unverified', async () => {
  fresh();
  process.env.MEMBER_ROLE_ID = 'memberrole'; process.env.UNVERIFIED_ROLE_ID = 'unverifiedrole'; process.env.SERVER_LOGS = 'off';
  const W = bot('utils/verifyWatch.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection([['verifier1', { user: { id: 'verifier1', bot: true, username: 'Verifier' } }], ['staff1', { user: { id: 'staff1', bot: false, username: 'mod' } }]]);
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const entry = (by, key, role) => ({ action: 25, executorId: by, targetId: 'newbie1', changes: [{ key, new: [{ id: role, name: role }] }] });
  assert.match(W.report(guild)[0][1], /No other bot is verifying members/);
  assert.deepStrictEqual(await W.onAudit(entry('verifier1', '$add', 'memberrole'), guild), { botId: 'verifier1', gave: true, took: false });
  assert.deepStrictEqual(await W.onAudit(entry('verifier1', '$remove', 'unverifiedrole'), guild), { botId: 'verifier1', gave: false, took: true });
  assert.strictEqual(await W.onAudit(entry('staff1', '$add', 'memberrole'), guild), null, 'staff verifying by hand is fine');
  assert.strictEqual(await W.onAudit(entry('bot1', '$add', 'memberrole'), guild), null, 'Groovix itself is not reported');
  assert.strictEqual(await W.onAudit(entry('verifier1', '$add', 'someotherrole'), guild), null, 'other roles are none of its business');
  assert.strictEqual(await W.onAudit({ action: 22, executorId: 'verifier1', changes: [] }, guild), null);
  const report = W.report(guild);
  assert.strictEqual(report.length, 1);
  assert.strictEqual(report[0][0], 'warn');
  assert.match(report[0][1], /\*\*Verifier\*\* \(<@verifier1>\), gave the Member role 1 time\(s\) and took Unverified away 1 time\(s\)/);
  const held = new Collection([['memberrole', {}], ['unverifiedrole', {}]]);
  const member = { user: { bot: false }, roles: { cache: held, remove: async (id) => { held.delete(id); } } };
  assert.strictEqual(await W.tidy(member), true);
  assert.deepStrictEqual([...held.keys()], ['memberrole']);
  assert.strictEqual(await W.tidy(member), false, 'nothing to do once Unverified is gone');
  const fresher = { user: { bot: false }, roles: { cache: new Collection([['unverifiedrole', {}]]), remove: async () => { throw new Error('must not be called'); } } };
  assert.strictEqual(await W.tidy(fresher), false, 'a member who has not verified keeps Unverified');
  const panel = { id: 'm1', author: { id: 'verifier1', bot: true, username: 'Verifier' }, components: [{}] };
  const own = { id: 'm2', author: { id: 'bot1', bot: true, username: 'Groovix' }, components: [{}] };
  process.env.VERIFY_CHANNEL_ID = 'verifych';
  guild.channels.cache.set('verifych', { id: 'verifych', isTextBased: () => true, messages: { fetch: async () => new Collection([['m1', panel], ['m2', own]]) } });
  assert.match(await W.scan(guild), /Verifier also has a message with buttons in the verify channel/);
  assert.ok(W.report(guild).some(([level, text]) => level === 'warn' && /\*\*Verifier\*\* has its own message with buttons/.test(text)));
  delete process.env.MEMBER_ROLE_ID; delete process.env.UNVERIFIED_ROLE_ID; delete process.env.VERIFY_CHANNEL_ID; delete process.env.SERVER_LOGS;
});

test('member commands: a plain member may use only /vouch, /vouchlb, /levelslb, /levels and /commands; staff, hosters and the owner are not limited', () => {
  fresh();
  Object.assign(process.env, { STAFF_ROLE_IDS: 'staffrole', HOSTER_ROLE_ID: 'hosterrole', GIVEAWAY_ROLE_IDS: 'giveawayrole', OPERATOR: 'operator1' });
  const A = bot('utils/access.js');
  const { PermissionsBitField } = require('discord.js');
  const who = (id, { roles = [], perms = [] } = {}) => ({ guild: { ownerId: 'owner1' }, user: { id }, member: { roles: { cache: new Collection(roles.map(r => [r, {}])) }, permissions: { has: flag => perms.some(name => PermissionsBitField.Flags[name] === flag) } } });
  const run = (interaction, commandName) => A.refusal({ ...interaction, commandName });
  const member = who('member1', { roles: ['memberrole'] });
  assert.deepStrictEqual(A.MEMBER_COMMANDS, ['vouch', 'vouchlb', 'levelslb', 'levels', 'commands']);
  for (const name of A.MEMBER_COMMANDS) assert.strictEqual(run(member, name), null, `/${name} is a member command`);
  const all = fs.readdirSync(path.join(ROOT, 'commands')).filter(file => file.endsWith('.js')).map(file => bot(`commands/${file}`)).filter(c => c.data && c.execute).map(c => c.data.name);
  assert.ok(!all.includes('xp'), '/xp became /levels opt in and /levels opt out');
  for (const name of all.filter(n => !A.MEMBER_COMMANDS.includes(n))) assert.match(run(member, name), new RegExp(`^🚫 \`/${name}\` is (for staff\\.|a developer command\\.)`), `/${name} is refused for members`);
  for (const name of ['banner', 'info', 'ping']) assert.ok(all.includes(name) && run(member, name), `/${name} was taken away from members`);
  for (const allowed of [who('owner1'), who('operator1'), who('mod1', { perms: ['ManageMessages'] }), who('staff1', { roles: ['staffrole'] }), who('hoster1', { roles: ['hosterrole'] }), who('gw1', { roles: ['giveawayrole'] })]) {
    for (const name of ['ping', 'banner', 'info', 'ticket', 'giveaway']) assert.strictEqual(run(allowed, name), null);
  }
  assert.strictEqual(A.refusal({ guild: null, member: null, user: { id: 'member1' }, commandName: 'ping' }), null, 'outside a server the command decides');
  const commands = new Collection(fs.readdirSync(path.join(ROOT, 'commands')).map(file => bot(`commands/${file}`)).filter(c => c.data && c.execute).map(c => [c.data.name, c]));
  A.applyVisibility(commands);
  const shown = [...commands.values()].filter(c => { const p = c.data.toJSON().default_member_permissions; return p === undefined || p === null; }).map(c => c.data.name).sort();
  assert.deepStrictEqual(shown, [...A.MEMBER_COMMANDS].sort(), 'Discord shows members their own commands and nothing else');
  const manageMessages = String(PermissionsBitField.Flags.ManageMessages);
  for (const name of ['banner', 'info', 'ping', 'rank', 'ticket', 'giveaway', 'say']) assert.strictEqual(commands.get(name).data.toJSON().default_member_permissions, manageMessages, `/${name} is hidden from members`);
  assert.strictEqual(commands.get('ban').data.toJSON().default_member_permissions, String(PermissionsBitField.Flags.BanMembers), 'a staff command that already asks for more keeps its own permission');
  // admin and developer commands are hidden from staff: only Administrators are shown them
  for (const name of [...A.ADMIN_COMMANDS, ...A.DEVELOPER_COMMANDS]) assert.strictEqual(commands.get(name).data.toJSON().default_member_permissions, '0', `/${name} is shown to Administrators only`);
  const tiers = Object.fromEntries(['member', 'staff', 'admin', 'developer'].map(t => [t, all.filter(n => A.tierOf(n) === t).length]));
  assert.deepStrictEqual(tiers, { member: 5, staff: all.length - 5 - A.ADMIN_COMMANDS.length - 1, admin: A.ADMIN_COMMANDS.length, developer: 1 });
  for (const name of [...A.ADMIN_COMMANDS, ...A.DEVELOPER_COMMANDS]) assert.ok(all.includes(name), `/${name} exists`);
  const admin = who('admin1', { perms: ['Administrator'] });
  for (const name of A.DEVELOPER_COMMANDS) {
    assert.match(run(admin, name), /is a developer command/, `/${name} is refused for admins`);
    assert.match(run(who('owner1'), name), /is a developer command/);
    assert.strictEqual(run(who('operator1'), name), null, 'the operator may use developer commands');
  }
  for (const name of A.ADMIN_COMMANDS) assert.strictEqual(run(admin, name), null);
  const levels = commands.get('levels').data.toJSON();
  const opt = levels.options.find(o => o.name === 'opt');
  assert.deepStrictEqual([opt.type, opt.options.map(o => o.name)], [2, ['in', 'out']], '/levels opt in and /levels opt out');
  for (const key of ['STAFF_ROLE_IDS', 'HOSTER_ROLE_ID', 'GIVEAWAY_ROLE_IDS', 'OPERATOR']) delete process.env[key];
});

test('/levels opt out and opt in work for a member, and /leveladmin stays closed to them', async () => {
  fresh();
  const L = bot('utils/levels.js'); const C = bot('commands/levels.js'); const A = bot('commands/leveladmin.js');
  const guild = levelGuild(); guild.ownerId = 'owner1';
  const member = levelMember(guild, 'member1'); member.permissions = { has: () => false };
  L.addXp('member1', 3000);
  const ask = async (command, group, sub) => {
    const said = [];
    await command.execute({ guild, member, user: member.user, options: { getSubcommandGroup: () => group, getSubcommand: () => sub },
      reply: async p => { said.push(p.content); }, deferReply: async () => {}, editReply: async p => { said.push(p.content); } });
    return said.join(' ');
  };
  assert.match(await ask(C, 'opt', 'out'), /You opted out/);
  assert.strictEqual(L.isOut(member), true);
  assert.strictEqual(L.profile('member1').xp, 3000, 'what was earned is kept');
  assert.match(await ask(C, 'opt', 'out'), /already opted out/);
  assert.match(await ask(C, 'opt', 'in'), /You opted back in/);
  assert.strictEqual(L.isOut(member), false);
  for (const sub of ['setup', 'import', 'set', 'addxp', 'reactions', 'messages', 'reset', 'sync', 'panels', 'status']) assert.match(await ask(A, null, sub), /Only admins can manage levels/, `/leveladmin ${sub}`);
  const shown = C.data.toJSON();
  assert.deepStrictEqual(shown.options.map(o => o.name), ['opt'], 'members see nothing in /levels but opt in and opt out');
  assert.deepStrictEqual(A.data.toJSON().options.map(o => o.name), ['status', 'setup', 'import', 'set', 'addxp', 'reactions', 'messages', 'reset', 'sync', 'panels']);
});

test('server layout: roles, channels and permissions are saved, and a damaged or raided server never replaces a good copy', () => {
  fresh();
  const S = bot('utils/snapshot.js');
  const guild = fakeGuild();
  const bits = n => ({ bitfield: BigInt(n) });
  guild.roles.cache.set('guild1', { id: 'guild1', name: '@everyone', position: 0, managed: false, permissions: bits(1024) });
  for (const [i, name] of ['Owner', 'Admin', 'Member', 'Unverified', 'Hoster'].entries()) guild.roles.cache.set(`role${i}`, { id: `role${i}`, name, color: 0x5865f2, hoist: i < 2, mentionable: false, position: 10 - i, managed: false, permissions: bits(i === 0 ? 8 : 0) });
  guild.roles.cache.set('botrole', { id: 'botrole', name: 'Groovix', position: 20, managed: true, permissions: bits(8) });
  const channel = (id, name, type, parentId, position) => guild.channels.cache.set(id, { id, name, type, parentId, rawPosition: position, topic: type === 0 ? `about ${name}` : null, nsfw: false, rateLimitPerUser: 0,
    isThread: () => type === 11, permissionOverwrites: { cache: new Collection([['role3', { id: 'role3', type: 0, allow: bits(0), deny: bits(1024) }]]) } });
  channel('cat1', 'Community', 4, null, 0);
  for (let i = 1; i <= 9; i++) channel(`ch${i}`, `channel-${i}`, 0, 'cat1', i);
  channel('thread1', 'a thread', 11, 'ch1', 0);
  assert.match(S.save(guild), /^Server layout saved: 5 roles and 10 channels\.$/);
  const snap = S.latest();
  assert.deepStrictEqual(snap.roles.map(r => r.name), ['Owner', 'Admin', 'Member', 'Unverified', 'Hoster'], 'highest role first; @everyone and bot roles are left out');
  assert.strictEqual(snap.roles[0].permissions, '8');
  assert.strictEqual(snap.everyone, '1024');
  assert.strictEqual(snap.channels.length, 10, 'threads are not part of the layout');
  assert.deepStrictEqual(snap.channels[1], { id: 'ch1', name: 'channel-1', type: 0, parentId: 'cat1', position: 1, topic: 'about channel-1', nsfw: false, slowmode: 0, overwrites: [{ id: 'role3', type: 0, allow: '0', deny: '1024' }] });
  for (let i = 3; i <= 9; i++) guild.channels.cache.delete(`ch${i}`); // a nuke deleted most channels
  assert.match(S.save(guild), /so the saved one was kept/);
  assert.strictEqual(S.latest().channels.length, 10);
  assert.match(S.save(guild, { force: true }), /saved: 5 roles and 3 channels/);
  assert.ok(bot('utils/store.js').NAMES.includes('snapshot'));
  assert.ok(!JSON.stringify(S.latest()).match(/token|secret/i), 'no secret is part of the layout');
});

test('command visibility: a hoster role without /ticket is pointed to the ticket buttons, and only the Giveaways role is sent to Integrations', async () => {
  fresh();
  Object.assign(process.env, { HOSTER_ROLE_ID: 'hosterrole', STAFF_ROLE_IDS: 'staffrole', GIVEAWAY_ROLE_IDS: 'giveawayrole' });
  const A = bot('utils/access.js');
  const { PermissionsBitField } = require('discord.js');
  const MM = PermissionsBitField.Flags.ManageMessages;
  const guild = fakeGuild();
  const role = (id, name, bits) => guild.roles.cache.set(id, { id, name, permissions: new PermissionsBitField(bits) });
  role('hosterrole', 'Old Gen Hoster', 0n); role('staffrole', 'Moderator', MM); role('giveawayrole', 'Giveaways', 0n);
  let rules = [];
  guild.client.application = { id: 'app1' };
  guild.client.rest = { get: async () => rules };
  guild.commands = { fetch: async () => new Collection([['c1', { id: 'c1', name: 'ticket', defaultMemberPermissions: new PermissionsBitField(MM) }], ['c2', { id: 'c2', name: 'giveaway', defaultMemberPermissions: new PermissionsBitField(MM) }], ['c3', { id: 'c3', name: 'vouch', defaultMemberPermissions: null }]]) };
  assert.deepStrictEqual(A.hiddenFrom(guild), [], 'nothing is claimed before the settings were read');
  await A.loadOverrides(guild);
  assert.deepStrictEqual(A.hiddenFrom(guild).map(x => `${x.role.name}:${x.command}`), ['Old Gen Hoster:ticket', 'Giveaways:giveaway'], 'the moderator has Manage Messages and is fine');
  const H = bot('utils/health.js');
  const lines = H.checkCommands(guild);
  assert.ok(lines.some(i => i.level === 'ok' && /\*\*Old Gen Hoster\*\* use the buttons inside a ticket.*\*\*Manage\*\*/.test(i.text)), 'hosters need nothing set up');
  assert.ok(!lines.some(i => i.level !== 'ok' && /Old Gen Hoster/.test(i.text)), 'no warning for a hoster role');
  assert.ok(!lines.some(i=>i.level!=='ok' && /Integrations/.test(i.text)));
  rules = [{ id: 'c1', permissions: [{ id: 'hosterrole', type: 1, permission: true }] }, { id: 'c2', permissions: [{ id: 'giveawayrole', type: 1, permission: false }] }];
  await A.loadOverrides(guild);
  assert.deepStrictEqual(A.hiddenFrom(guild).map(x => `${x.role.name}:${x.command}`), ['Giveaways:giveaway']);
  for (const key of ['HOSTER_ROLE_ID', 'STAFF_ROLE_IDS', 'GIVEAWAY_ROLE_IDS']) delete process.env[key];
});

test('anti-nuke: handing out dangerous permissions or an Administrator role counts towards the limit, and harmless role edits do not', async () => {
  fresh();
  process.env.ANTINUKE_ACTION_LIMIT = '3'; process.env.ANTINUKE_ACTION_SECONDS = '10'; process.env.ANTINUKE_ACTION = 'quarantine'; process.env.ANTINUKE_EDIT_LIMIT = '0';
  const N = bot('utils/antinuke.js'); const I = bot('utils/incidents.js');
  const { AuditLogEvent, PermissionsBitField } = require('discord.js');
  const { guild, member } = undoGuild();
  guild.roles.create = async () => ({});
  guild.roles.cache.set('adminrole', { id: 'adminrole', permissions: new PermissionsBitField(PermissionsBitField.Flags.Administrator) });
  guild.roles.cache.set('plainrole', { id: 'plainrole', permissions: new PermissionsBitField(0n) });
  const nukes = () => I.listIncidents('guild1', { type: 'nuke' }).length;
  const perms = (oldBits, newBits) => ({ executorId: 'u9', action: AuditLogEvent.RoleUpdate, targetId: 'somerole', changes: [{ key: 'permissions', old: String(oldBits), new: String(newBits) }] });
  const give = role => ({ executorId: 'u9', action: AuditLogEvent.MemberRoleUpdate, targetId: 'friend1', changes: [{ key: '$add', new: [{ id: role, name: role }] }] });
  for (let i = 0; i < 6; i++) await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.RoleUpdate, targetId: 'somerole', changes: [{ key: 'name', old: 'a', new: 'b' }] }, guild);
  for (let i = 0; i < 6; i++) await N.onAuditEntry(give('plainrole'), guild);
  for (let i = 0; i < 6; i++) await N.onAuditEntry(perms(8n, 0n), guild); // taking permissions away
  assert.strictEqual(nukes(), 0, 'renaming roles, giving plain roles and removing permissions are not an attack');
  await N.onAuditEntry(perms(0n, PermissionsBitField.Flags.Administrator), guild);
  await N.onAuditEntry(give('adminrole'), guild);
  assert.strictEqual(nukes(), 0, 'two are below the limit of three');
  await N.onAuditEntry(perms(0n, PermissionsBitField.Flags.BanMembers), guild);
  assert.strictEqual(nukes(), 1, 'the third one stops them');
  assert.ok(member.timedOut > 0, 'quarantined');
  delete process.env.ANTINUKE_EDIT_LIMIT;
  delete process.env.ANTINUKE_ACTION_LIMIT; delete process.env.ANTINUKE_ACTION_SECONDS; delete process.env.ANTINUKE_ACTION;
});

// ---------- server recovery ----------
const recoveryEnv = () => Object.assign(process.env, { CLIENT_SECRET: 'unit-test-secret', CLIENT_ID: '111111111111111111', RECOVERY_URL: 'http://groovix.test:9301/' });
const recoveryOff = () => { for (const k of ['CLIENT_SECRET', 'RECOVERY_URL', 'VERIFY_APPROVAL', 'SERVER_RECOVERY', 'WEB_PORT', 'SERVER_PORT']) delete process.env[k]; };

test('server recovery: off without a client secret; approval links are signed, tied to one member and run out', () => {
  fresh(); recoveryOff();
  let R = bot('utils/recovery.js');
  assert.strictEqual(R.enabled(), false);
  assert.strictEqual(R.mode(), 'off', 'verification is unchanged until CLIENT_SECRET is set');
  fresh(); recoveryEnv();
  R = bot('utils/recovery.js');
  assert.strictEqual(R.mode(), 'required');
  assert.strictEqual(R.redirectUri(), 'http://groovix.test:9301/callback');
  assert.strictEqual(R.port(), 9301, 'Wispbyte gives the bot port 9301');
  process.env.SERVER_PORT = '25577';
  assert.strictEqual(R.port(), 25577, 'the port the host hands out wins');
  delete process.env.SERVER_PORT;
  const url = new URL(R.approvalUrl(null, '222222222222222222', '333333333333333333'));
  assert.strictEqual(url.searchParams.get('scope'), 'identify guilds.join');
  assert.strictEqual(url.searchParams.get('client_id'), '111111111111111111');
  assert.ok(!url.href.includes('unit-test-secret'), 'the secret never leaves the host');
  const state = url.searchParams.get('state');
  assert.deepStrictEqual(R.readState(state), { purpose: 'v', userId: '222222222222222222', guildId: '333333333333333333' });
  assert.strictEqual(R.readState(state.replace('222222222222222222', '444444444444444444')), null, 'a link changed to another member is refused');
  assert.strictEqual(R.readState(state.replace(/^v/, 'l')), null);
  assert.strictEqual(R.readState(R.makeState('222222222222222222', '333333333333333333', 'v', -1)), null, 'a link that ran out is refused');
  assert.strictEqual(R.readState('nonsense'), null);
  process.env.CLIENT_SECRET = 'another-secret';
  assert.strictEqual(R.readState(state), null, 'a link signed with another secret is refused');
  recoveryOff();
});

test('server recovery: a member\'s pass is saved locked, outside the Discord backup, renewed when it runs out and dropped when the member takes the approval away', async () => {
  const dir = fresh(); recoveryEnv();
  let R = bot('utils/recovery.js');
  R.remember('222222222222222222', { access_token: 'ACCESS-ONE', refresh_token: 'REFRESH-ONE', expires_in: 3600 });
  const text = fs.readFileSync(path.join(dir, 'recoverytokens.json'), 'utf8');
  assert.ok(!text.includes('ACCESS-ONE') && !text.includes('REFRESH-ONE'), 'nothing readable on disk');
  const store = bot('utils/store.js');
  assert.ok(!store.NAMES.includes(R.TOKEN_STORE), 'passes are never copied into the Discord backup');
  assert.ok(store.NAMES.includes(R.MAP_STORE));
  assert.ok(!store.rawFiles().some(f => f.name === R.TOKEN_STORE));
  fresh(dir); recoveryEnv(); // restart
  R = bot('utils/recovery.js');
  assert.strictEqual(R.approvedCount(), 1);
  assert.strictEqual(await R.passFor('222222222222222222'), 'ACCESS-ONE');
  R.remember('555555555555555555', { access_token: 'OLD', refresh_token: 'REFRESH-TWO', expires_in: 1 });
  const asked = [];
  R.net.grant = async (params) => { asked.push(params); return { access_token: 'NEW', refresh_token: 'REFRESH-THREE', expires_in: 3600 }; };
  assert.strictEqual(await R.passFor('555555555555555555'), 'NEW', 'a pass that ran out is renewed');
  assert.deepStrictEqual(asked, [{ grant_type: 'refresh_token', refresh_token: 'REFRESH-TWO' }]);
  R.remember('666666666666666666', { access_token: 'OLD', refresh_token: 'GONE', expires_in: 1 });
  R.net.grant = async () => { const e = new Error('invalid_grant'); e.code = 'invalid_grant'; e.status = 400; throw e; };
  assert.strictEqual(await R.passFor('666666666666666666'), null);
  assert.strictEqual(R.approved('666666666666666666'), false, 'an approval the member took away is forgotten');
  assert.strictEqual(await R.passFor('999999999999999999'), null);
  process.env.CLIENT_SECRET = 'a-different-secret';
  fresh(dir);
  R = bot('utils/recovery.js');
  R.net.grant = async () => { throw new Error('must not be asked'); };
  assert.strictEqual(await R.passFor('222222222222222222'), null, 'passes locked with another secret cannot be opened');
  recoveryOff();
});

test('server recovery: the approval step is skipped while the web page cannot be reached, and a refused approval saves nothing', async () => {
  fresh(); recoveryEnv();
  const R = bot('utils/recovery.js');
  assert.strictEqual(await R.mustApprove(), false, 'the page is not running: members are verified at once, nobody is locked out');
  process.env.VERIFY_APPROVAL = 'optional';
  assert.strictEqual(await R.mustApprove(), false);
  process.env.VERIFY_APPROVAL = 'forced';
  assert.strictEqual(await R.mustApprove(), false, 'approval never stands between a member and the Member role');
  const state = R.makeState('222222222222222222', '333333333333333333', 'l');
  assert.match((await R.handleCallback(null, { error: 'access_denied', state })).title, /cancelled/);
  assert.strictEqual((await R.handleCallback(null, { code: 'x', state: 'forged' })).status, 400);
  R.net.grant = async () => ({ access_token: 'A', refresh_token: 'B', expires_in: 3600, scope: 'identify' });
  R.net.me = async () => ({ id: '222222222222222222' });
  assert.match((await R.handleCallback(null, { code: 'x', state })).title, /incomplete/, 'an approval without "join servers" is not enough');
  R.net.me = async () => ({ id: '777777777777777777' });
  R.net.grant = async () => ({ access_token: 'A', refresh_token: 'B', expires_in: 3600, scope: 'identify guilds.join' });
  assert.match((await R.handleCallback(null, { code: 'x', state })).title, /Wrong Discord account/);
  assert.strictEqual(R.approvedCount(), 0);
  R.net.me = async () => ({ id: '222222222222222222' });
  const ok = await R.handleCallback(null, { code: 'x', state });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(R.approved('222222222222222222'), true);
  recoveryOff();
});

test('server recovery: settings follow the new IDs after a rebuild, and secrets and people are never rewritten', () => {
  fresh(); recoveryOff();
  const R = bot('utils/recovery.js');
  Object.assign(R.state().map, { '100000000000003000': '100000000000008000', '100000000000004000': '100000000000009000' });
  R.state().active = true; // the list belongs to the server Groovix works in
  Object.assign(process.env, { UNIT_CHANNEL_ID: '100000000000003000', UNIT_ROLE_IDS: '100000000000004000, 100000000000011000', UNIT_EMOJI: '<a:logo:100000000000005000>', OPERATOR: '100000000000003000', BOT_TOKEN: 'x.100000000000003000.y' });
  assert.strictEqual(R.applyIdMap(), 2);
  assert.strictEqual(process.env.UNIT_CHANNEL_ID, '100000000000008000');
  assert.strictEqual(process.env.UNIT_ROLE_IDS, '100000000000009000, 100000000000011000');
  assert.strictEqual(process.env.UNIT_EMOJI, '<a:logo:100000000000005000>');
  assert.strictEqual(process.env.OPERATOR, '100000000000003000');
  assert.strictEqual(process.env.BOT_TOKEN, 'x.100000000000003000.y');
  assert.strictEqual(R.mapId('100000000000003000'), '100000000000008000');
  assert.strictEqual(R.mapId('123'), '123');
  for (const k of ['UNIT_CHANNEL_ID', 'UNIT_ROLE_IDS', 'UNIT_EMOJI', 'OPERATOR', 'BOT_TOKEN']) delete process.env[k];
});

// A small pretend server for rebuilds: creating a role or channel adds it, newest role at the bottom like Discord.
function rebuildGuild(id, name) {
  const { PermissionsBitField } = require('discord.js');
  const bits = n => new PermissionsBitField(BigInt(n));
  let n = 0;
  const roles = new Collection(); const channels = new Collection(); const members = new Collection();
  const everyone = { id, name: '@everyone', position: 0, managed: false, permissions: bits(0), setPermissions: async (p) => { everyone.permissions = bits(p); } };
  roles.set(id, everyone);
  const botRole = { id: `${id}-bot`, name: 'Groovix', position: 50, managed: true, permissions: bits(8) };
  roles.set(botRole.id, botRole);
  const guild = {
    id, name, ownerId: 'owner1', memberCount: 0, maximumBitrate: 96000, made: [],
    client: { user: { id: 'bot1' } },
    roles: { cache: roles, everyone, create: async (o) => {
      if (o.colors && o.colors.secondaryColor && !guild.gradients) throw new Error('This server cannot use gradient role colours');
      for (const r of roles.values()) if (!r.managed && r.id !== id) r.position++;
      const r = { id: `${id}-r${++n}`, name: o.name, color: o.colors.primaryColor, colors: o.colors, hoist: o.hoist, mentionable: o.mentionable, position: 1, managed: false, permissions: bits(o.permissions) };
      roles.set(r.id, r); guild.made.push(`role ${o.name}`); return r;
    } },
    channels: { cache: channels, create: async (o) => {
      if (o.type === 5 && !guild.community) throw new Error('Announcement channels need a Community server');
      if (o.type === 15 && !guild.community) throw new Error('Forum channels need a Community server');
      const c = { id: `${id}-c${++n}`, name: o.name, type: o.type, parentId: o.parent || null, rawPosition: n, topic: o.topic || null, nsfw: !!o.nsfw, rateLimitPerUser: o.rateLimitPerUser || 0, bitrate: o.bitrate, userLimit: o.userLimit,
        isThread: () => false, permissionOverwrites: { cache: new Collection((o.permissionOverwrites || []).map(w => [w.id, { id: w.id, type: w.type, allow: { bitfield: w.allow }, deny: { bitfield: w.deny } }])) } };
      channels.set(c.id, c); guild.made.push(`channel ${o.name}`); return c;
    } },
    members: { cache: members, me: { id: 'bot1', permissions: bits(8), roles: { highest: botRole } }, fetch: async () => members,
      add: async (userId, o) => { guild.addCalls.push({ userId, ...o }); if (guild.banned.includes(userId)) { const e = new Error('banned'); e.code = 40007; throw e; } if (members.has(userId)) return null; members.set(userId, { id: userId, user: { id: userId }, roles: { cache: new Collection(o.roles.map(r => [r, roles.get(r)])) } }); return members.get(userId); } },
    addCalls: [], banned: [],
  };
  return guild;
}
function memberOf(guild, id, roleIds) {
  const held = new Collection(roleIds.map(r => [r, guild.roles.cache.get(r)]));
  const m = { id, user: { id, tag: `${id}#0`, bot: false }, roles: { cache: held, add: async (list) => { for (const r of list) held.set(r, guild.roles.cache.get(r)); m.given.push(...list); } }, given: [] };
  guild.members.cache.set(id, m);
  return m;
}

test('server recovery: the saved layout is rebuilt in a new server (order, permissions, categories), the new empty server never replaces it, and approved members are added back with ordinary roles only', async () => {
  fresh(); recoveryEnv();
  process.env.MEMBER_ROLE_ID = 'old-r3';
  const Snap = bot('utils/snapshot.js'); const R = bot('utils/recovery.js');
  const old = rebuildGuild('old', 'Old Gen Services');
  old.gradients = true; old.community = true;
  await old.roles.create({ name: 'Admin', colors: { primaryColor: 0xff0000 }, hoist: true, mentionable: false, permissions: 8n });
  await old.roles.create({ name: 'Aurora', colors: { primaryColor: 0x00ff9d, secondaryColor: 0x0000ff }, hoist: false, mentionable: false, permissions: 0n });
  await old.roles.create({ name: 'Member', colors: { primaryColor: 0x5865f2 }, hoist: false, mentionable: true, permissions: 1024n });
  await old.roles.everyone.setPermissions(1n);
  const cat = await old.channels.create({ name: 'Community', type: 4 });
  const news = await old.channels.create({ name: 'news', type: 5, parent: cat.id, topic: 'Updates', permissionOverwrites: [{ id: 'old', type: 0, allow: 0n, deny: 2048n }, { id: 'old-r3', type: 0, allow: 1024n, deny: 0n }, { id: 'someone-gone', type: 1, allow: 1024n, deny: 0n }] });
  await old.channels.create({ name: 'Lounge', type: 2, parent: cat.id, bitrate: 384000, userLimit: 5 });
  await old.channels.create({ name: 'help', type: 15, parent: cat.id });
  memberOf(old, 'user-a', ['old-r1', 'old-r3']); memberOf(old, 'user-b', ['old-r3', 'old-r2']); memberOf(old, 'user-c', ['old-r3']);
  assert.match(Snap.save(old), /saved: 3 roles and 4 channels/);
  assert.deepStrictEqual(Snap.latest().members, { 'user-a': ['old-r1', 'old-r3'], 'user-b': ['old-r3', 'old-r2'], 'user-c': ['old-r3'] });

  const fresh2 = rebuildGuild('new', 'Old Gen Services 2');
  assert.match(Snap.save(fresh2), /belongs to Old Gen Services, so it was kept/, 'the new empty server must not replace the saved layout');
  assert.strictEqual(Snap.latest().guildId, 'old');
  const p = R.plan(fresh2, Snap.latest());
  assert.strictEqual(p.roles.length, 3); assert.strictEqual(p.channels.length, 4);
  const out = await R.rebuild(fresh2);
  assert.strictEqual(out.roles, 3); assert.strictEqual(out.channels, 3);
  assert.strictEqual(out.failed.length, 1, 'the forum channel cannot be made without Community and is reported');
  assert.match(out.failed[0], /channel help/);
  const made = name => [...fresh2.roles.cache.values()].find(r => r.name === name);
  assert.ok(made('Admin').position > made('Aurora').position && made('Aurora').position > made('Member').position, 'roles keep their order');
  assert.strictEqual(made('Admin').permissions.bitfield, 8n);
  assert.strictEqual(made('Aurora').colors.secondaryColor, undefined, 'a gradient the new server cannot show falls back to its first colour');
  assert.strictEqual(made('Aurora').color, 0x00ff9d);
  assert.strictEqual(fresh2.roles.everyone.permissions.bitfield, 1n);
  const ch = name => [...fresh2.channels.cache.values()].find(c => c.name === name);
  assert.strictEqual(ch('news').type, 0, 'an announcement channel becomes a text channel when the server is not a Community');
  assert.strictEqual(ch('news').parentId, ch('Community').id);
  assert.strictEqual(ch('news').topic, 'Updates');
  const ow = [...ch('news').permissionOverwrites.cache.values()].map(o => [o.id, o.type, String(o.allow.bitfield), String(o.deny.bitfield)]);
  assert.deepStrictEqual(ow, [['new', 0, '0', '2048'], [made('Member').id, 0, '1024', '0']], '@everyone and roles point at the new server; someone who is not here is left out');
  assert.strictEqual(ch('Lounge').bitrate, 96000, 'voice quality is capped at what the new server allows');
  assert.strictEqual(R.mapId('old-r3'), made('Member').id, 'the old Member role is known by its new ID');
  assert.match(Snap.save(fresh2), /so it was kept/, 'still kept after the rebuild, until /recovery save');

  const again = await R.rebuild(fresh2);
  assert.strictEqual(again.roles + again.channels, 0, 'a second run only retries what failed');
  assert.strictEqual(fresh2.made.length, 6);

  // Members who approved come back with Member and their ordinary roles; the Admin role is never handed out.
  for (const id of ['user-a', 'user-b', 'user-x']) R.remember(id, { access_token: `pass-${id}`, refresh_token: 'r', expires_in: 3600 });
  R.remember('user-banned', { access_token: 'pass-banned', refresh_token: 'r', expires_in: 3600 });
  fresh2.banned.push('user-banned');
  memberOf(fresh2, 'user-x', []);
  assert.strictEqual(R.restoring('new'), true, 'joins made by the bot are not counted as a raid');
  const added = await R.addMembers(fresh2, { pauseMs: 0 });
  assert.deepStrictEqual(added, { added: 2, already: 1, expired: 0, banned: 1, failed: 0, total: 4 });
  const call = id => fresh2.addCalls.find(c => c.userId === id);
  assert.deepStrictEqual(call('user-a').roles, [made('Member').id], 'a staff role with powers is not handed back automatically');
  assert.deepStrictEqual(call('user-b').roles.sort(), [made('Member').id, made('Aurora').id].sort());
  assert.strictEqual(call('user-a').accessToken, 'pass-user-a');
  assert.match(Snap.save(fresh2, { force: true }), /saved/);
  assert.strictEqual(Snap.latest().guildId, 'new', '/recovery save makes the new server the saved one');
  delete process.env.MEMBER_ROLE_ID; recoveryOff();
});

test('server layout: three or more roles or channels gone keeps the saved layout, closed tickets do not count, and rebuilt ones count as present', async () => {
  fresh(); recoveryOff();
  const Snap = bot('utils/snapshot.js'); const R = bot('utils/recovery.js');
  const guild = rebuildGuild('old', 'Old Gen Services');
  for (let i = 1; i <= 20; i++) await guild.channels.create({ name: `room-${i}`, type: 0 });
  for (const name of ['oldgen-sam-12', 'nextgen-kim-3', 'support-lee-40', 'support-jo-41']) await guild.channels.create({ name, type: 0 });
  const role = await guild.roles.create({ name: 'Regular', colors: { primaryColor: 1 }, permissions: 0n });
  const holder = memberOf(guild, 'user-a', [role.id]);
  Snap.save(guild);
  const drop = name => guild.channels.cache.delete([...guild.channels.cache.values()].find(c => c.name === name).id);
  for (const name of ['oldgen-sam-12', 'nextgen-kim-3', 'support-lee-40', 'support-jo-41', 'room-1', 'room-2']) drop(name);
  assert.match(Snap.save(guild), /saved: 1 roles and 18 channels/, 'four closed tickets and two removed channels are normal housekeeping');
  drop('room-3'); drop('room-4'); guild.roles.cache.delete(role.id); holder.roles.cache.delete(role.id);
  assert.match(Snap.save(guild), /3 roles or channels of the saved layout are gone \(Regular, room-3, room-4\), so the saved one was kept/);
  assert.strictEqual(Snap.latest().channels.length, 18);
  const out = await R.rebuild(guild);
  assert.strictEqual(out.roles, 1); assert.strictEqual(out.channels, 2); assert.strictEqual(out.same, true);
  assert.strictEqual(out.rolesGiven, 1, 'the member who held the destroyed role gets the new one');
  assert.deepStrictEqual(holder.given, [R.state().map[role.id]]);
  assert.match(Snap.save(guild), /saved: 1 roles and 18 channels/, 'after the rebuild the layout is saved again with the new IDs');
  assert.ok(Snap.latest().roles.some(r => r.id === R.state().map[role.id]));
});

test('server recovery: /recovery is an admin command, the version entry names it, and the zip carries no secret', () => {
  fresh(); recoveryOff();
  const A = bot('utils/access.js');
  assert.strictEqual(A.tierOf('recovery'), 'admin');
  const cmd = bot('commands/recovery.js').data.toJSON();
  assert.deepStrictEqual(cmd.options.map(o => o.name), ['status', 'post', 'backup', 'notify', 'save', 'rebuild', 'addmembers']);
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(example, /^CLIENT_SECRET=paste_your_client_secret_here$/m, 'the client secret is a placeholder for the owner to replace on the host');
  process.env.CLIENT_SECRET = 'paste_your_client_secret_here';
  assert.strictEqual(bot('utils/recovery.js').enabled(), false, 'the placeholder counts as not set');
  delete process.env.CLIENT_SECRET;
  assert.ok(example.split('\n').includes(`RECOVERY_URL=${'https://your-bot.example.com'}`));
  const log = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/changelog.json'), 'utf8')).find(v => v.version === '1.6.0');
  assert.ok(log.changes.some(c => /\/recovery/.test(c)));
  const H = bot('utils/health.js');
  assert.match(H.checkRecovery(null)[0].text, /CLIENT_SECRET/);
});

test('backup server: only a real Discord invite is accepted, and the notice goes once to everyone from the saved layout who is not already in the backup server', async () => {
  fresh(); recoveryOff(); process.env.BACKUP_INVITE_URL = ''; // no built-in backup link in this test
  const R = bot('utils/recovery.js'); const Snap = bot('utils/snapshot.js');
  for (const ok of ['https://discord.gg/xb360', 'https://discord.com/invite/abc-123']) assert.ok(R.validInvite(ok), ok);
  for (const bad of ['', 'discord.gg/xb360', 'http://discord.gg/xb360', 'https://evil.example/discord.gg/x', 'https://discord.gg/x y', 'https://discord.gg/x\nhttps://evil.example']) assert.ok(!R.validInvite(bad), bad);
  assert.strictEqual(R.backupInvite(), '');
  const main = rebuildGuild('old', 'Old Gen Services');
  const role = await main.roles.create({ name: 'Member', colors: { primaryColor: 1 }, permissions: 0n });
  for (const id of ['user-a', 'user-b', 'user-c', 'user-d']) memberOf(main, id, [role.id]);
  Snap.save(main);
  const backup = rebuildGuild('new', 'Backup');
  memberOf(backup, 'user-d', []); // already moved over
  const dms = [];
  const client = { user: { id: 'bot1', displayAvatarURL: () => 'https://cdn.test/a.png' }, guilds: { cache: new Collection([['new', backup]]) },
    users: { send: async (id, payload) => { if (id === 'user-c') { const e = new Error('Cannot send messages to this user'); e.code = 50007; throw e; } dms.push({ id, payload }); } } };
  backup.client = client;
  await assert.rejects(R.notify(backup, { pauseMs: 0 }), /No backup server link is saved/);
  R.setBackupInvite('https://discord.gg/ogbackup');
  assert.strictEqual(R.backupInvite(), 'https://discord.gg/ogbackup');
  assert.deepStrictEqual((await R.noticeTargets(backup)).ids.sort(), ['user-a', 'user-b', 'user-c']);
  const out = await R.notify(backup, { pauseMs: 0, note: 'See you there' });
  assert.deepStrictEqual(out, { sent: 2, closed: 1, failed: 0, skipped: 0, total: 3, stopped: '' });
  const embed = dms[0].payload.embeds[0].toJSON();
  assert.strictEqual(embed.title, 'Old Gen Services: join the backup server', 'the message names the lost server, not the backup');
  assert.ok(embed.description.includes('https://discord.gg/ogbackup') && embed.description.includes('See you there'));
  assert.match(embed.footer.text, timed('Groovix | Notice'));
  assert.strictEqual(dms[0].payload.components[0].toJSON().components[0].url, 'https://discord.gg/ogbackup');
  const again = await R.notify(backup, { pauseMs: 0 });
  assert.strictEqual(again.sent, 0, 'nobody is written to twice in a day');
  assert.strictEqual(again.total, 1, 'only the member who could not be reached is tried again');
  client.users.send = async () => { const e = new Error('You are opening direct messages too fast'); e.code = 40003; throw e; };
  R.setBackupInvite('https://discord.gg/another');
  const stopped = await R.notify(backup, { pauseMs: 0 });
  assert.match(stopped.stopped, /slow down/, 'the bot stops at once when Discord says it is sending too fast');
  assert.strictEqual(stopped.sent, 0);
});

// ---- v1.6.1: live reactions board, private boards that close, ticket Manage button ----
test('leaderboard: a reaction marks the kept message for a redraw, a private board says when it closes, and it is deleted by itself', async () => {
  fresh();
  process.env.LEVELS_PRIVATE_CLOSE_SECONDS = '1';
  const L = bot('utils/levels.js');
  const P = bot('utils/levelPanels.js');
  L.takeBoardDirty();
  L.addReaction('u1', 1);
  assert.strictEqual(L.takeBoardDirty(), true, 'a reaction asks for the kept leaderboard to be redrawn');
  assert.strictEqual(L.takeBoardDirty(), false);
  const guild = fakeGuild();
  const kept = P.leaderboardPayload(guild, { kept: true });
  assert.strictEqual(kept.content, undefined, 'the kept message carries no closing note');
  assert.match(kept.embeds[1].toJSON().description, /^-# Reactions\n🥇 \*\*#1\*\* • <@u1> • \*\*1\*\* reactions/);
  assert.strictEqual(P.leaderboardPayload(guild, { type: 'reacts', hidden: true }).content, '-# Only you can see this. It closes by itself after 1 seconds.');
  delete process.env.LEVELS_PRIVATE_CLOSE_SECONDS;
  assert.strictEqual(P.closingNote(), '-# Only you can see this. It closes by itself after 2 minutes.');
  process.env.LEVELS_PRIVATE_CLOSE_SECONDS = '1';
  const deleted = [];
  P.closeLater({ id: 'i1', deleteReply: async (id) => { deleted.push(id || '@original'); } }, 'm1');
  P.closeLater({ id: 'i2', message: { id: 'm1' }, deleteReply: async (id) => { deleted.push(`again:${id || '@original'}`); } });
  await new Promise(resolve => setTimeout(resolve, 1200));
  assert.deepStrictEqual(deleted, ['again:@original'], 'using the private board again restarts the wait, and it is closed once');
  delete process.env.LEVELS_PRIVATE_CLOSE_SECONDS;
  L.boardDrawn(new Error('Missing Access'));
  assert.strictEqual(L.boardStatus().error, 'Missing Access');
  L.boardDrawn();
  assert.strictEqual(L.boardStatus().error, '');
  assert.match(bot('commands/levelslb.js').data.toJSON().description, /privately/);
});

test('tickets: the order card has a Manage button, so hosters need no slash command', () => {
  fresh();
  const T = bot('utils/tickets.js');
  const card = T.statusCard({ type: Object.keys(T.TYPES)[0], number: 1, ownerId: 'u1', status: 'pending', createdAt: Date.now() });
  const ids = card.components.flatMap(row => row.toJSON().components.map(c => c.custom_id));
  assert.ok(ids.includes('tk:manage'));
  assert.ok(card.components.every(row => row.toJSON().components.length <= 5));
});

// ---- v1.6.2: behaviour and state regressions ----
test('everyone role: one literal mention and an actual everyone ping, never a role ping for the server role',()=>{
  const M=bot('utils/mentions');
  assert.strictEqual(M.role('111111111111111111','111111111111111111'),'@everyone');
  assert.deepStrictEqual(M.ping('111111111111111111','111111111111111111'),{content:'@everyone',allowedMentions:{parse:['everyone']}});
  assert.deepStrictEqual(M.ping('222222222222222222','111111111111111111'),{content:'<@&222222222222222222>',allowedMentions:{roles:['222222222222222222']}});
});
test('shared colours accept the selected blurple value and a custom magenta hex',()=>{
  const C=bot('utils/colors');
  assert.strictEqual(C.parseColor('blurple (#5865f2)'),0x5865f2);
  assert.strictEqual(C.parseColor('hex:#ff00ff(magenta)'),0xff00ff);
  for(const choice of C.colorChoices('')) assert.notStrictEqual(C.parseColor(choice.value),null);
});
test('scheduled poll: future votes are refused; immediate polls have no timer by default',()=>{
  fresh();const P=bot('utils/polls'); const now=Date.UTC(2026,11,6,12);
  assert.strictEqual(P.parseWhen('10m',now),now+600000);
  assert.strictEqual(P.parseWhen('07/12/2026 13:30',now),Date.UTC(2026,11,7,13,30));
  assert.strictEqual(P.parseWhen('31/02/2027 12:00',now),null);
  const p=P.create({guildId:'g',channelId:'c',question:'Q',options:['A','B'],createdBy:'u',postAt:now+600000});
  assert.strictEqual(P.vote(p.id,'v',0),'closed');assert.strictEqual(P.tally(p).voters,0);
  const open=P.create({guildId:'g',channelId:'c',question:'Q',options:['A','B'],createdBy:'u'});
  assert.strictEqual(open.endsAt,null);assert.strictEqual(P.vote(open.id,'v',0),'added');
});
test('scheduled poll: publication and votes survive a restart',()=>{
  const dir=fresh();let P=bot('utils/polls');const p=P.create({guildId:'g',channelId:'c',question:'Q',options:['A','B'],createdBy:'u',postAt:Date.now()+60000});
  fresh(dir);P=bot('utils/polls');assert.strictEqual(P.get(p.id).pending,true);assert.strictEqual(P.get(p.id).postAt,p.postAt);
  P.update(p.id,{pending:false,messageId:'222222222222222222'});P.vote(p.id,'v',1);
  fresh(dir);P=bot('utils/polls');assert.deepStrictEqual(P.get(p.id).votes,{v:[1]});
});
function statsFixture() {
  fresh();const S=bot('utils/serverStats'), guild=fakeGuild();guild.memberCount=4;
  const defs=S.definitions();const roles=defs.filter(d=>d.role).map(d=>d.role);
  const make=(id,bot,ids)=>({id,user:{id,bot},roles:{cache:new Collection(ids.map(r=>[r,{id:r}]))}});
  const members=new Collection([['111111111111111111',make('111111111111111111',false,roles)],['222222222222222222',make('222222222222222222',false,[roles[0]])],['333333333333333333',make('333333333333333333',false,[])],['444444444444444444',make('444444444444444444',true,roles)]]);
  guild.members.cache=members;guild.members.fetch=async()=>members;guild.channels.cache.set(S.categoryId(),{id:S.categoryId()});
  for(const d of defs) {const ch={id:d.channel,parentId:S.categoryId(),name:'Old counter',calls:0,setName:async name=>{ch.name=name;ch.calls++;},permissionsFor:()=>({has:()=>true})};guild.channels.cache.set(ch.id,ch);}
  return {S,guild,members,defs};
}
test('statistics use the exact five channels and category supplied by the owner',()=>{
  const {S,defs}=statsFixture();assert.strictEqual(S.categoryId(),'100000000000059000');
  assert.deepStrictEqual(defs.map(d=>d.channel),['100000000000102000','100000000000100000','100000000000103000','100000000000101000','100000000000099000']);
});
for(const [key,value] of [['members',3],['oldgen',2],['nextgen',1],['bots',1],['unverified',1]]) {
  test(`statistics count ${key}, excluding bots from human and role counts`,()=>{const {S,members,defs}=statsFixture();assert.strictEqual(S.counts(members,defs)[key],value);});
}
test('statistics refresh never changes role members, creates channels or edits unchanged names',async()=>{
  const {S,guild,members,defs}=statsFixture(),before=JSON.stringify([...members.values()].map(m=>[...m.roles.cache.keys()]));
  assert.strictEqual(await S.refresh(guild),true);assert.strictEqual(await S.refresh(guild),true);
  for(const d of defs) assert.strictEqual(guild.channels.cache.get(d.channel).calls,1);
  assert.strictEqual(guild.channels.cache.size,6);assert.strictEqual(JSON.stringify([...members.values()].map(m=>[...m.roles.cache.keys()])),before);
});
test('statistics retain old names if the member fetch is incomplete',async()=>{
  const {S,guild,members,defs}=statsFixture();members.delete('333333333333333333');
  assert.strictEqual(await S.refresh(guild),false);for(const d of defs) assert.strictEqual(guild.channels.cache.get(d.channel).calls,0);
});
test('transcript participants count every author, using usernames without discriminator zero',()=>{
  const T=bot('utils/tickets');const m=(id,name)=>({author:{id,username:name}});
  assert.deepStrictEqual(T.participants([m('111111111111111111','groovhy'),m('222222222222222222','alpha.xex'),m('111111111111111111','groovhy')]),[{id:'111111111111111111',username:'groovhy',count:2},{id:'222222222222222222',username:'alpha.xex',count:1}]);
});
test('event numbers continue from old incident storage and survive a restart',()=>{
  const dir=fresh();fs.writeFileSync(path.join(dir,'incidents.json'),JSON.stringify({nextId:88,items:[{id:87}],channels:{}}));
  let I=bot('utils/incidents');assert.strictEqual(I.nextEvent(),88);I.flush();fresh(dir);I=bot('utils/incidents');assert.strictEqual(I.nextEvent(),89);I.flush();
});
test('vouch pages return the right hosters, including empty data and a page beyond the end',async()=>{
  fresh();const V=bot('utils/vouches'), B=bot('commands/vouchlb'),guild=fakeGuild();guild.members.cache=new Collection();
  assert.strictEqual((await B.payload(guild)).components.length,0);
  for(let i=1;i<=23;i++) V.setVouchCount(`u${i}`,i);
  const one=(await B.payload(guild,{page:0,per:10})).embeds[0].toJSON().description;
  const last=(await B.payload(guild,{page:99,per:10})).embeds[0].toJSON().description;
  assert.ok(one.includes('<@u23>')&&!one.includes('<@u1>'));assert.ok(last.includes('<@u1>')&&!last.includes('<@u23>'));
});
test('legacy Rankings configuration cannot receive new level-up messages',async()=>{
  process.env.LEVEL_UP_MESSAGES = 'on';
  const old=process.env.LEVELS_CHANNEL_ID;process.env.LEVELS_CHANNEL_ID='100000000000107000';
  try {fresh();const L=bot('utils/levels'),guild=levelGuild(),posts=[];
    guild.channels.cache.set('100000000000169000',{id:'100000000000169000',isTextBased:()=>true,send:async p=>{posts.push(p);}});
    guild.channels.cache.set('100000000000107000',{isTextBased:()=>true,send:async()=>{throw new Error('Wrong channel');}});
    assert.strictEqual(L.channelId(),'100000000000169000');assert.strictEqual(L.lines().length,100);
    assert.strictEqual(await L.announce(guild,levelMember(guild,'111111111111111111'),8,false),true);assert.strictEqual(posts.length,1);
  } finally {if(old===undefined) delete process.env.LEVELS_CHANNEL_ID;else process.env.LEVELS_CHANNEL_ID=old;}
});
test('staff can preview a giveaway for a host without giving that host giveaway access',async()=>{
  fresh();const {G,guild,channel,join}=giveawayServer(),staff=join('111111111111111111',[GIVEAWAYS_ROLE]),host=join('222222222222222222',[]);
  guild.members.me={id:'bot1'};channel.permissionsFor=()=>({has:()=>true});
  const options={getSubcommand:()=> 'preview',getChannel:()=>null,getString:n=>({prize:'Hosted Prize',duration:'1h'}[n]||null),getInteger:()=>1,getRole:()=>null,getUser:()=>host.user,getMember:()=>host};
  const replies=[];await bot('commands/giveaway').execute({guild,guildId:guild.id,channel,member:staff,user:staff.user,options,reply:async p=>replies.push(p)});
  const key=replies[0].components[1].toJSON().components[0].custom_id;const out=[];
  await bot('events/Giveaways').execute({guild,guildId:guild.id,member:staff,user:staff.user,isButton:()=>true,customId:key,deferUpdate:async()=>{},editReply:async p=>out.push(p),reply:async p=>out.push(p)});
  const g=G.list(guild.id)[0];assert.ok(g);assert.strictEqual(g.hostId,host.id);assert.strictEqual(g.startedBy,staff.id);
  assert.strictEqual(G.canManage(host),false);assert.strictEqual(host.roles.cache.size,0);
});
test('failed scheduled publication keeps the poll and picture until a successful retry',async()=>{
  fresh();const P=bot('utils/polls'),guild=fakeGuild(),channel={id:'222222222222222222',sent:[],fail:true,send:async payload=>{if(channel.fail)throw new Error('Temporary Discord failure');channel.sent.push(payload);return {id:'333333333333333333'};}};
  const client=guild.client;client.channels={cache:new Collection([[channel.id,channel]])};client.guilds={cache:new Collection([[guild.id,guild]])};
  const p=P.create({guildId:guild.id,channelId:channel.id,question:'Q',options:['A','B'],emojis:[],createdBy:'111111111111111111',postAt:Date.now()-1000});
  P.keepImage(p.id,{data:Buffer.from('image').toString('base64'),name:'scheduled.png'});
  await P.sweep(client);assert.strictEqual(p.pending,true);assert.strictEqual(p.closed,false);assert.strictEqual(p.messageId,null);
  channel.fail=false;await P.sweep(client);assert.strictEqual(p.pending,false);assert.strictEqual(p.messageId,'333333333333333333');assert.strictEqual(channel.sent[0].files.length,1);
  await P.sweep(client);assert.strictEqual(channel.sent.length,1);
});
test('hoster icon configuration uses the exact owner-supplied roles and emoji IDs',()=>{
  const H=bot('utils/hosterIcons');assert.strictEqual(H.channelId(),'100000000000090000');
  assert.deepStrictEqual(H.definitions.map(d=>[d.roleId,d.emoji]),[['100000000000094000','<:Cipher:100000000000091000>'],['100000000000095000','<:xbG:100000000000093000>'],['100000000000096000','<:xbls:100000000000092000>']]);
});
test('hoster icon setup changes only icons, preserves members and is idempotent on restart',async()=>{
  const dir=fresh();let H=bot('utils/hosterIcons');const guild=levelGuild();guild.features=['ROLE_ICONS'];
  const roles=[];for(const d of H.definitions){const r=guild.addRole(d.roleId,d.name);r.members=new Collection([['111111111111111111',{id:'111111111111111111'}]]);r.calls=0;r.setIcon=async buffer=>{assert.ok(Buffer.isBuffer(buffer));r.icon=`icon-${d.name}`;r.calls++;};roles.push(r);}
  assert.strictEqual((await H.ensureIcons(guild)).set.length,3);fresh(dir);H=bot('utils/hosterIcons');assert.strictEqual((await H.ensureIcons(guild)).set.length,0);
  for(const r of roles){assert.strictEqual(r.calls,1);assert.deepStrictEqual([...r.members.keys()],['111111111111111111']);}
});
test('hoster role icons are never assigned when Discord lacks icon support or the role is above the bot',async()=>{
  fresh();const H=bot('utils/hosterIcons'),guild=levelGuild();let calls=0;
  for(const d of H.definitions){const r=guild.addRole(d.roleId,d.name);r.setIcon=async()=>calls++;}
  assert.strictEqual((await H.ensureIcons(guild)).unsupported,true);assert.strictEqual(calls,0);
  guild.features=['ROLE_ICONS'];guild.members.me.roles.highest.comparePositionTo=()=>-1;
  const result=await H.ensureIcons(guild);assert.strictEqual(result.failed.length,3);assert.strictEqual(calls,0);
});

// ---------------------------------------------------------------- v1.6.3
test('log counters: every kind of entry counts on its own, in its own log, and carries on after a restart', () => {
  const dir = fresh();
  let B = bot('utils/logbook.js');
  assert.deepStrictEqual([B.next('security', 'Timeout'), B.next('security', 'Timeout'), B.next('security', 'Ban'), B.next('commands', '/ban'), B.next('commands', '/ban'), B.next('commands', '/kick')], [1, 2, 1, 1, 2, 1]);
  assert.strictEqual(B.next('members', 'Timeout'), 1, 'the same type in another log has its own count');
  assert.strictEqual(B.label('Timeout', 4), 'Timeout Event #004');
  assert.strictEqual(B.label('/ban', 1234), '/ban Event #1234');
  B.flush();
  fresh(dir); B = bot('utils/logbook.js'); // restart
  assert.strictEqual(B.next('security', 'Timeout'), 3, 'no restart at 1 and no skipped number');
  assert.strictEqual(B.next('commands', '/ban'), 3);
  assert.ok(bot('utils/store.js').NAMES.includes('logcounters'), 'the counters are part of the backup');
  assert.ok(!bot('utils/store.js').NAMES.includes('logjournal'), 'the search record stays on the host');
  assert.strictEqual(B.typeFor({ group: 'commands', command: 'giveaway' }), '/giveaway');
  assert.strictEqual(B.typeFor({ group: 'security', action: 'timeout', title: 'Member timed out' }), 'Timeout');
  assert.strictEqual(B.typeFor({ group: 'security', action: 'spam', title: 'Link removed' }), 'Link');
  assert.strictEqual(B.typeFor({ group: 'members', kind: 'User', title: 'Banner changed' }), 'Profile');
  assert.strictEqual(B.typeFor({ group: 'roles', kind: 'Role', title: 'Role created' }), 'Role');
});

test('log entries: the footer keeps the avatar and name of whoever did it, then the entry\'s own number', async () => {
  fresh();
  const logs = bot('utils/serverlogs.js');
  const { EmbedBuilder } = require('discord.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection([['222222222222222222', fakeMember('222222222222222222', [], { name: 'Mia' })]]);
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const make = () => new EmbedBuilder().setTitle('Member timed out').setDescription('<@333333333333333333> was timed out.');
  const first = make(); const second = make(); const other = new EmbedBuilder().setTitle('Member banned');
  assert.strictEqual(await logs.sign(guild, first, '222222222222222222', { group: 'security', action: 'timeout' }), 1);
  assert.strictEqual(await logs.sign(guild, second, '222222222222222222', { group: 'security', action: 'timeout' }), 2);
  assert.strictEqual(await logs.sign(guild, other, '222222222222222222', { group: 'security', action: 'ban' }), 1);
  assert.match(second.toJSON().footer.text, /^@Mia \| Security Events #002/, 'the footer shows the log channel\'s own running number');
  assert.strictEqual(second.toJSON().footer.icon_url, 'https://cdn.test/avatars/222222222222222222.png');
  assert.match(other.toJSON().footer.text, /^@Mia \| Security Events #003/);
});

test('/logs search: filters by event type, command, user and time range, newest first', () => {
  fresh();
  const B = bot('utils/logbook.js');
  const A = '111111111111111111'; const C = '222222222222222222'; const T = '333333333333333333';
  const day = 86400000; const now = Date.UTC(2026, 11, 7, 12, 0, 0);
  B.record({ guildId: 'guild1', group: 'security', type: 'Timeout', n: 1, by: A, users: [T], title: 'Member timed out', t: now - 3 * day });
  B.record({ guildId: 'guild1', group: 'security', type: 'Ban', n: 1, by: C, users: [T], title: 'Member banned', t: now - 2 * day });
  B.record({ guildId: 'guild1', group: 'commands', type: '/ban', n: 1, command: 'ban', by: C, title: 'Command used', t: now - 2 * day });
  B.record({ guildId: 'guild1', group: 'security', type: 'Timeout', n: 2, by: C, users: [A], title: 'Member timed out', t: now - 1 * day });
  B.record({ guildId: 'guild2', group: 'security', type: 'Timeout', n: 9, by: A, title: 'Other server', t: now });
  const ns = f => B.search('guild1', f).map(i => `${i.type}#${i.n}`);
  assert.deepStrictEqual(ns({}), ['Timeout#2', '/ban#1', 'Ban#1', 'Timeout#1'], 'newest first, this server only');
  assert.deepStrictEqual(ns({ type: 'timeout' }), ['Timeout#2', 'Timeout#1']);
  assert.deepStrictEqual(ns({ command: '/ban' }), ['/ban#1']);
  assert.deepStrictEqual(ns({ userId: A }), ['Timeout#2', 'Timeout#1'], 'the person who did it, or the person it was about');
  assert.deepStrictEqual(ns({ userId: T }), ['Ban#1', 'Timeout#1']);
  assert.deepStrictEqual(ns({ from: now - 2.5 * day, to: now - 1.5 * day }), ['/ban#1', 'Ban#1']);
  assert.deepStrictEqual(ns({ type: 'Timeout', userId: C, from: now - 1.5 * day }), ['Timeout#2']);
  assert.deepStrictEqual(ns({ group: 'commands' }), ['/ban#1']);
  assert.strictEqual(B.parseWhen('7d', { now }), now - 7 * day);
  assert.strictEqual(B.parseWhen('24h', { now }), now - day);
  assert.strictEqual(B.parseWhen('01/12/2026'), Date.UTC(2026, 11, 1, 0, 0, 0), 'UK date, midnight UK time');
  assert.strictEqual(B.parseWhen('2026-12-01', { end: true }), Date.UTC(2026, 11, 1, 23, 59, 59));
  assert.strictEqual(B.parseWhen('01/07/2026 18:30'), Date.UTC(2026, 6, 1, 17, 30, 0), 'summer time is one hour ahead');
  assert.strictEqual(B.parseWhen('31/02/2026'), null);
  assert.strictEqual(B.parseWhen('soon'), null);
  const cmd = bot('commands/logs.js').data.toJSON();
  assert.deepStrictEqual(cmd.options.map(o => o.name), ['search', 'counters']);
  assert.deepStrictEqual(cmd.options[0].options.map(o => o.name), ['type', 'command', 'user', 'from', 'to', 'log']);
  assert.strictEqual(bot('utils/access.js').tierOf('logs'), 'admin');
});

test('link guard: a member\'s link is removed with a warning for them alone and no timeout the first time; staff, hosters, tickets and GIFs are left alone', async () => {
  fresh();
  process.env.SERVER_LOGS = 'off';
  process.env.STAFF_ROLE_IDS = 'staffrole'; process.env.HOSTER_ROLE_ID = 'hosterrole';
  const LG = bot('events/LinkGuard.js');
  assert.strictEqual(LG.WARNING_MS, 15000);
  const guild = fakeGuild();
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const general = fakeTextChannel(guild, 'general', 'general');
  const post = (member, content, extra = {}) => {
    const m = { guild, client: guild.client, channelId: 'general', channel: general, content, embeds: [], attachments: new Collection(), system: false, webhookId: null, member, author: { ...member.user, tag: member.id }, deleted: 0, delete: async () => { m.deleted++; }, ...extra };
    return m;
  };
  const plain = () => { const m = fakeMember('444444444444444444', []); m.timedOut = 0; m.timeout = async () => { m.timedOut++; }; m.moderatable = true; return m; };
  const member = plain();
  const bad = post(member, 'look at this https://example.com/page');
  await LG.check(bad);
  assert.strictEqual(bad.deleted, 1, 'the message is removed');
  assert.strictEqual(member.timedOut, 0, 'nobody is timed out');
  const warning = general.sent.at(-1).embeds[0];
  assert.ok(warning.description.includes('<@444444444444444444>'), 'the warning names the member');
  assert.match(warning.description, /\*\*.+\*\*/, 'bold where it matters');
  assert.match(warning.footer.text, /^Groovix \| Link Guard/);
  const www = post(member, 'go to www.example.org now'); await LG.check(www); assert.strictEqual(www.deleted, 1, 'a www. address counts');
  const gif = post(member, 'https://tenor.com/view/cat-123'); await LG.check(gif); assert.strictEqual(gif.deleted, 0, 'the GIF picker still works');
  const file = post(member, 'https://cdn.discordapp.com/attachments/1/2/a.png'); await LG.check(file); assert.strictEqual(file.deleted, 0, 'Discord\'s own links are fine');
  const words = post(member, 'no link here, just words.like this'); await LG.check(words); assert.strictEqual(words.deleted, 0);
  for (const role of ['staffrole', 'hosterrole']) { const m = post(fakeMember('555555555555555555', [role]), 'https://example.com'); await LG.check(m); assert.strictEqual(m.deleted, 0, role); }
  const admin = post(fakeMember('666666666666666666', [], { admin: true }), 'https://example.com'); await LG.check(admin); assert.strictEqual(admin.deleted, 0);
  process.env.LINK_EXEMPT_CHANNEL_IDS = 'general';
  const allowed = post(member, 'https://example.com'); await LG.check(allowed); assert.strictEqual(allowed.deleted, 0, 'an exempt channel');
  delete process.env.LINK_EXEMPT_CHANNEL_IDS;
  process.env.LINK_GUARD = 'dodgy';
  const calm = post(member, 'https://example.com'); await LG.check(calm); assert.strictEqual(calm.deleted, 0, 'LINK_GUARD=dodgy removes dangerous links only');
  delete process.env.LINK_GUARD; delete process.env.SERVER_LOGS; delete process.env.STAFF_ROLE_IDS; delete process.env.HOSTER_ROLE_ID;
});

test('rotating lines: 50 link warnings and 50 Ticket Support replies, all different, no emojis, used in turn', () => {
  const dir = fresh();
  let R = bot('utils/rotation.js');
  for (const [file, token] of [['link-warnings', '{user}'], ['ticket-support-replies', null]]) {
    const all = R.list(file);
    assert.strictEqual(all.length, 50, file);
    assert.strictEqual(new Set(all).size, 50, `${file}: no line twice`);
    for (const line of all) {
      assert.ok(!/\p{Extended_Pictographic}/u.test(line), `no emoji: ${line}`);
      assert.match(line, /\*\*.+\*\*/, `bold where needed: ${line}`);
      if (token) assert.strictEqual(line.split(token).length, 2, line);
      assert.ok(!/@everyone|@here/.test(line), line);
    }
  }
  for (const line of R.list('link-warnings')) assert.match(line, /warn/i, line);
  const all = R.list('link-warnings');
  const first = R.next('linkWarnings', 'link-warnings');
  const at = all.indexOf(first);
  assert.strictEqual(R.next('linkWarnings', 'link-warnings'), all[(at + 1) % 50]);
  fresh(dir); R = bot('utils/rotation.js'); // restart
  assert.strictEqual(R.next('linkWarnings', 'link-warnings'), all[(at + 2) % 50], 'the place carries on after a restart');
  for (let i = 0; i < 47; i++) R.next('linkWarnings', 'link-warnings');
  assert.strictEqual(R.next('linkWarnings', 'link-warnings'), first, 'after the last line the list starts again');
});

test('Ticket Support channel: a member gets one reply a minute with their ticket; staff and other channels get none', () => {
  fresh();
  process.env.TICKET_SUPPORT_CHANNEL_ID = 'supportch'; process.env.STAFF_ROLE_IDS = 'staffrole'; process.env.TICKET_PANEL_CHANNEL_ID = 'panelch';
  const S = bot('events/TicketSupport.js');
  const guild = fakeGuild();
  const msg = (member, channelId = 'supportch') => ({ guild, client: guild.client, channelId, member, author: member.user, system: false, webhookId: null });
  const member = fakeMember('444444444444444444', []);
  const now = 1000000;
  const reply = S.replyFor(msg(member), { now });
  const text = reply.embeds[0].toJSON().description;
  assert.ok(bot('utils/rotation.js').list('ticket-support-replies').map(l => l.replaceAll('{panel}', '<#panelch>')).includes(text), 'one of the 50 lines');
  assert.match(reply.embeds[0].toJSON().footer.text, /^Groovix \| Ticket Support/);
  assert.strictEqual(S.replyFor(msg(member), { now: now + 59000 }), null, 'not again inside the minute');
  assert.notStrictEqual(S.replyFor(msg(member), { now: now + 60000 }).embeds[0].toJSON().description, text, 'a different line next time');
  assert.strictEqual(S.replyFor(msg(fakeMember('555555555555555555', ['staffrole'])), { now }), null, 'staff are not answered');
  assert.strictEqual(S.replyFor(msg(fakeMember('666666666666666666', []), 'general'), { now }), null, 'only in the Ticket Support channel');
  assert.strictEqual(S.replyFor({ ...msg(fakeMember('777777777777777777', [])), author: { id: '777777777777777777', bot: true } }, { now }), null);
  delete process.env.TICKET_SUPPORT_CHANNEL_ID; delete process.env.STAFF_ROLE_IDS; delete process.env.TICKET_PANEL_CHANNEL_ID;
});

test('Hoster Roles buttons: only hosters can take Cipher, xbG or XBLX; a second press removes it; Clear Roles removes all three', async () => {
  fresh();
  process.env.HOSTER_ROLE_ID = 'hosterrole';
  const H = bot('utils/hosterIcons.js');
  const guild = fakeGuild();
  guild.features = [];
  guild.members.me.roles = { highest: { comparePositionTo: () => 1 } };
  const data = bot('data/hoster-icons.json');
  const ids = Object.fromEntries(H.definitions.map(d => [d.name, d.roleId || d.role || (data.roles || {})[d.name]]));
  for (const d of H.definitions) { const id = ids[d.name]; assert.ok(id, `${d.name} has a role`); guild.roles.cache.set(id, { id, name: d.name, managed: false, permissions: { has: () => false } }); }
  const make = (id, roles) => { const m = fakeMember(id, roles, { guild }); m.roles.add = async (r) => { m.roles.cache.set(r, { id: r }); }; m.roles.remove = async (r) => { m.roles.cache.delete(r); }; return m; };
  const member = make('444444444444444444', []);
  assert.match(await H.toggle(member, 'cipher'), /Hosters only/);
  assert.match(await H.toggle(member, 'clear'), /Hosters only/);
  assert.strictEqual(member.roles.cache.size, 0, 'a member gets nothing');
  const hoster = make('555555555555555555', ['hosterrole']);
  assert.match(await H.toggle(hoster, 'cipher'), /^\*\*Added:\*\*/);
  assert.match(await H.toggle(hoster, 'xbg'), /^\*\*Added:\*\*/);
  assert.match(await H.toggle(hoster, 'xblx'), /^\*\*Added:\*\*/);
  assert.ok(Object.values(ids).every(id => hoster.roles.cache.has(id)));
  assert.match(await H.toggle(hoster, 'xbg'), /^\*\*Removed:\*\*/);
  assert.ok(!hoster.roles.cache.has(ids.xbG) && hoster.roles.cache.has(ids.Cipher));
  assert.match(await H.toggle(hoster, 'clear'), /^\*\*Cleared:\*\*/);
  assert.deepStrictEqual([...hoster.roles.cache.keys()], ['hosterrole'], 'only the stealth roles are cleared');
  assert.match(await H.toggle(hoster, 'clear'), /no Stealth Server role/);
  delete process.env.HOSTER_ROLE_ID;
});

test('explicit pictures: removed in every chat channel; warning first, then timeout, long timeout and ban; a normal picture and staff are left alone', async () => {
  fresh();
  process.env.SERVER_LOGS = 'off'; process.env.MEMES_CHANNEL_ID = 'memes'; process.env.NSFW_CHANNEL_IDS = 'memes,chat'; process.env.MEME_GUARD_TIMEOUT_MINUTES = '60';
  const G = bot('utils/memeGuard.js'); const M = bot('events/MemeGuard.js');
  assert.match(G.verdict({ Porn: 0.93, Hentai: 0.01, Sexy: 0.05, Neutral: 0.01 }), /Explicit picture \(93% sure\)/);
  assert.match(G.verdict({ Porn: 0.05, Hentai: 0.9 }), /Explicit/);
  assert.strictEqual(G.verdict({ Porn: 0.4, Hentai: 0.1, Sexy: 0.5 }), null, 'unsure means left alone');
  assert.strictEqual(G.verdict({ Sexy: 0.99, Porn: 0.01 }), null, 'a swimsuit is not a timeout');
  assert.strictEqual(G.verdict(null), null);
  const guild = fakeGuild();
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const memes = fakeTextChannel(guild, 'memes', 'memes');
  const make = (id, opts) => { const m = fakeMember(id, [], opts); m.moderatable = true; m.timeouts = []; m.timeout = async (ms) => { m.timeouts.push(ms); }; m.dms = []; m.send = async (p) => { m.dms.push(p); }; return m; };
  const post = (member, { name = 'funny.png', channelId = 'memes', content = '' } = {}) => {
    const m = { guild, client: guild.client, channelId, channel: memes, content, embeds: [], webhookId: null, member, author: { ...member.user, tag: member.id }, deleted: 0, delete: async () => { m.deleted++; },
      attachments: new Collection([['a1', { name, contentType: 'image/png', proxyURL: 'https://media.discordapp.net/attachments/1/2/pic.png' }]]) };
    return m;
  };
  const asked = [];
  const deps = score => ({ download: async (url) => { asked.push(url); return Buffer.from('jpeg'); }, scores: async () => score });
  const member = make('444444444444444444');
  const bad = post(member);
  const found = await M.check(bad, deps({ Porn: 0.9, Hentai: 0.01 }));
  assert.strictEqual(found.by, 'model');
  assert.match(asked[0], /format=jpeg&width=320/, 'Discord\'s small copy is read, not the full file');
  assert.strictEqual(bad.deleted, 1);
  assert.deepStrictEqual(member.timeouts, [], 'the first one is a warning, no timeout');
  assert.strictEqual(member.dms.length, 1, 'warned in private');
  assert.strictEqual(memes.sent.length, 0, 'nothing is shown in the channel when the private message arrives');
  assert.match(member.dms[0].embeds[0].toJSON().description, /\*\*That picture is not allowed in Test\.\*\*.*This is your warning/s);
  assert.match(member.dms[0].embeds[0].toJSON().footer.text, /^Groovix \| Server Defence/);
  member.bannable = true;
  assert.strictEqual((await M.check(post(member), deps({ Porn: 0.9 }))).step, 2);
  assert.deepStrictEqual(member.timeouts, [3600000], 'the second one is an hour');
  await M.check(post(member), deps({ Porn: 0.9 }));
  assert.deepStrictEqual(member.timeouts, [3600000, 86400000], 'the third one is a day');
  const last = await M.check(post(member), deps({ Porn: 0.9 }));
  assert.strictEqual(last.banned, true, 'the fourth one is a ban');
  assert.strictEqual(guild.bansMade.at(-1).id, '444444444444444444');
  const sure = make('333333333333333333');
  assert.strictEqual((await M.check(post(sure), deps({ Porn: 0.99 }))).timedOut, true, 'a picture the model is very sure about starts one step higher');
  const shut = make('222222222222222222'); shut.send = async () => { throw new Error('Cannot send messages to this user'); };
  await M.check(post(shut), deps({ Porn: 0.9 }));
  assert.strictEqual(memes.sent.at(-1).content, '<@222222222222222222>', 'private messages closed: shown in the channel for 15 seconds instead');
  assert.strictEqual((await M.check(post(make('100000000000007000'), { channelId: 'chat' }), deps({ Porn: 0.9 }))).by, 'model', 'the other chat channels are covered too');
  const fine = post(make('555555555555555555'));
  assert.strictEqual(await M.check(fine, deps({ Neutral: 0.9, Porn: 0.02 })), null);
  assert.strictEqual(fine.deleted, 0);
  const named = make('666666666666666666');
  assert.strictEqual((await M.check(post(named, { name: 'nsfw_pic.png' }), deps(null))).by, 'name', 'a file named as adult content is caught even without the model');
  assert.strictEqual(await M.check(post(make('777777777777777777', { admin: true })), deps({ Porn: 0.99 })), null, 'staff are skipped');
  assert.strictEqual(await M.check(post(make('888888888888888888'), { channelId: 'general' }), deps({ Porn: 0.99 })), null, 'only in the chat channels');
  assert.strictEqual(await M.check(post(make('999999999999999999')), { download: async () => null, scores: async () => { throw new Error('not reached'); } }), null, 'a picture that can\'t be read is left alone, never punished');
  delete process.env.SERVER_LOGS; delete process.env.MEMES_CHANNEL_ID; delete process.env.MEME_GUARD_TIMEOUT_MINUTES; delete process.env.NSFW_CHANNEL_IDS;
});

test('verification check: looks at the channel as it is now, so a deleted message or a kicked bot is no longer reported, and a person\'s message never is', async () => {
  fresh();
  process.env.MEMBER_ROLE_ID = 'memberrole'; process.env.UNVERIFIED_ROLE_ID = 'unverifiedrole'; process.env.SERVER_LOGS = 'off'; process.env.VERIFY_CHANNEL_ID = 'verifych';
  const W = bot('utils/verifyWatch.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection([['verifier1', { user: { id: 'verifier1', bot: true, username: 'Verifier' } }], ['owner1', { user: { id: 'owner1', bot: false, username: 'owner' } }]]);
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const panel = { id: 'm1', author: { id: 'verifier1', bot: true, username: 'Verifier' }, components: [{}] };
  const friendly = { id: 'm3', author: { id: 'owner1', bot: false, username: 'owner' }, components: [], content: 'Welcome! Please read the rules.' };
  const own = { id: 'm2', author: { id: 'bot1', bot: true, username: 'Groovix' }, components: [{}] };
  let inChannel = [panel, friendly, own];
  guild.channels.cache.set('verifych', { id: 'verifych', isTextBased: () => true, messages: { fetch: async () => new Collection(inChannel.map(m => [m.id, m])) } });
  await W.onAudit({ action: 25, executorId: 'verifier1', targetId: 'newbie1', changes: [{ key: '$add', new: [{ id: 'memberrole' }] }] }, guild);
  await W.scan(guild);
  assert.strictEqual(W.report(guild).filter(([level]) => level === 'warn').length, 2, 'the other bot and its message are both reported');
  inChannel = [friendly, own]; // the owner deleted the other bot's message...
  guild.members.cache.delete('verifier1'); // ...and kicked the bot
  assert.strictEqual(await W.scan(guild), null);
  assert.deepStrictEqual(W.report(guild).map(([level]) => level), ['ok'], 'nothing left to report');
  assert.match(W.report(guild)[0][1], /No other bot is verifying members/);
  inChannel = [friendly, own, panel]; guild.members.cache.set('verifier1', { user: { id: 'verifier1', bot: true, username: 'Verifier' } }); // it comes back
  assert.match(await W.scan(guild), /Verifier also has a message with buttons/, 'found again by itself');
  delete process.env.MEMBER_ROLE_ID; delete process.env.UNVERIFIED_ROLE_ID; delete process.env.VERIFY_CHANNEL_ID; delete process.env.SERVER_LOGS;
});

test('backup message: no emoji, and backups posted by older versions are still recognised', () => {
  fresh();
  const B = bot('utils/backup.js');
  assert.strictEqual(B.MARK, '**Groovix Backup**');
  assert.ok(!/\p{Extended_Pictographic}/u.test(B.MARK));
  assert.ok(B.marked('**Groovix Backup** | <t:1:F>\n**Included'));
  assert.ok(B.marked('**Groovix backup** | <t:1:F>\nVouch counts'), 'a v1.6.3 backup can still be restored');
  assert.ok(B.marked('💾 Groovix backup • <t:1:F>'), 'a v1.6.2 backup can still be restored');
  assert.ok(!B.marked('Groovix backup'));
});

test('tickets: no emojis on the ticket message or its buttons, and the new button names', () => {
  fresh();
  for (const file of ['utils/tickets.js', 'events/Tickets.js', 'events/TicketTimers.js', 'events/TicketActivity.js', 'commands/ticket.js']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(!/\p{Extended_Pictographic}/u.test(text), `${file} has no emoji`);
  }
  const text = fs.readFileSync(path.join(ROOT, 'utils/tickets.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'events/Tickets.js'), 'utf8');
  assert.ok(text.includes('Set Username / Details') && !text.includes('Gamertag /'));
  assert.ok(text.includes("setLabel('Manage Ticket')"));
});

test('Messages leaderboard: every message counts, the history is read once, and messages sent meanwhile are not counted twice', async () => {
  fresh();
  const L = bot('utils/levels.js');
  const guild = levelGuild();
  guild.channels.fetchActiveThreads = async () => ({ threads: new Collection() });
  const old = fakeTextChannel(guild, 'oldchat', 'oldchat');
  old.messages.fetch = async ({ limit = 100, before } = {}) => {
    const list = old.sent.filter(m => !before || BigInt(m.id) < BigInt(before)).sort((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1)).slice(0, limit);
    return new Collection(list.map(m => [m.id, m]));
  };
  for (let i = 0; i < 250; i++) old.sent.push({ id: String(1000 + i), author: { id: i % 5 === 0 ? 'b1' : 'a1', bot: false }, webhookId: null, system: false });
  old.sent.push({ id: '5000', author: { id: 'robot', bot: true }, webhookId: null, system: false });
  const hidden = fakeTextChannel(guild, 'hidden', 'hidden'); hidden.permissionsFor = () => ({ has: () => false });
  guild.channels.cache.set('oldchat', old); guild.channels.cache.set('hidden', hidden);
  const a1 = levelMember(guild, 'a1');
  L.countMessage(chat(guild, a1)); L.countMessage(chat(guild, a1)); // counted live before the history is read
  assert.strictEqual(L.profile('a1').msgs, 2);
  const part = await L.countHistory(guild, { pause: 0, maxPages: 1 });
  assert.strictEqual(part.paused, true, 'stops and carries on later');
  L.countMessage(chat(guild, a1)); // sent while the history is being read
  const done = await L.countHistory(guild, { pause: 0 });
  assert.strictEqual(done.done, true);
  assert.strictEqual(done.messages, 250, 'bots are not counted');
  assert.strictEqual(L.profile('a1').msgs, 201, '200 from the history plus the 1 sent meanwhile');
  assert.strictEqual(L.profile('b1').msgs, 50);
  assert.strictEqual(L.historyStatus(guild).state, 'done');
  assert.strictEqual((await L.countHistory(guild, { pause: 0 })).already, true, 'the history is not read twice');
  L.countMessage(chat(guild, a1));
  assert.strictEqual(L.profile('a1').msgs, 202);
  assert.deepStrictEqual(L.board('msgs', { guild }).slice(0, 2).map(r => r.id || r.userId), ['a1', 'b1']);
});

// ---------------------------------------------------------------- v1.6.4
test('v1.6.4 logs: a sentence says who did what, nobody is guessed, and each log channel has its own running number', async () => {
  const dir = fresh();
  let logs = bot('utils/serverlogs.js'); let B = bot('utils/logbook.js');
  const { EmbedBuilder } = require('discord.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection([['222222222222222222', fakeMember('222222222222222222', [], { name: 'Mia' })]]);
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const deleted = logs.say(new EmbedBuilder().setTitle('Message deleted').setDescription('hello'), 'deleted a message by <@333333333333333333> in <#444444444444444444>');
  await logs.sign(guild, deleted, '222222222222222222', { group: 'messages', kind: 'Message' });
  assert.strictEqual(deleted.toJSON().description, '<@222222222222222222> deleted a message by <@333333333333333333> in <#444444444444444444>.\n\nhello');
  assert.match(deleted.toJSON().footer.text, /^@Mia \| Message Events #001 \| /);
  // Nobody named by Discord: the entry says so, and the footer is not the face of the person it is about.
  const unknown = logs.say(new EmbedBuilder().setTitle('Channel deleted').addFields({ name: 'Member', value: '<@333333333333333333>' }), 'deleted the channel **#general**');
  await logs.sign(guild, unknown, null, { group: 'channels', kind: 'Channel' });
  assert.strictEqual(unknown.toJSON().description, 'Discord did not say who deleted the channel **#general**.');
  assert.match(unknown.toJSON().footer.text, /\| Channel Events #001 \| /);
  assert.ok(!unknown.toJSON().footer.text.includes('333333333333333333'));
  // Something only the member can do themselves.
  const joined = logs.say(new EmbedBuilder().setTitle('Member joined'), 'joined the server', { self: '555555555555555555' });
  await logs.sign(guild, joined, null, { group: 'members', kind: 'New Member' });
  assert.strictEqual(joined.toJSON().description, '<@555555555555555555> joined the server.');
  const edited = logs.say(new EmbedBuilder().setTitle('Message edited'), 'edited their message in <#444444444444444444>', { self: '222222222222222222' });
  await logs.sign(guild, edited, null, { group: 'messages', kind: 'Message' });
  assert.match(edited.toJSON().footer.text, /^@Mia \| Message Events #002 \| /, 'the message log counts on, whatever the kind of entry');
  assert.deepStrictEqual(['tickets', 'messages', 'members', 'security', 'commands', 'giveaways', 'voice'].map(g => B.channelLabel(g, 12)),
    ['Ticket Events #012', 'Message Events #012', 'Member Events #012', 'Security Events #012', 'Command Events #012', 'Giveaway Events #012', 'Voice Events #012']);
  B.flush();
  fresh(dir); logs = bot('utils/serverlogs.js'); B = bot('utils/logbook.js'); // restart
  const again = new EmbedBuilder().setTitle('Message deleted');
  await logs.sign(guild, again, '222222222222222222', { group: 'messages', kind: 'Message' });
  assert.match(again.toJSON().footer.text, /Message Events #003/, 'no restart at 1');
  assert.ok(!B.totals().some(t => t.type === '*'), 'the channel number is not listed as a kind of entry');
});

test('v1.6.4 logs: a log that already has entries carries its channel number on from them', async () => {
  const dir = fresh();
  fs.writeFileSync(path.join(dir, 'logcounters.json'), JSON.stringify({ counts: { 'security:Timeout': 4, 'security:Ban': 3, 'members:Member': 9 } }));
  const logs = bot('utils/serverlogs.js');
  const { EmbedBuilder } = require('discord.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection(); guild.client.users = { cache: new Collection(), fetch: async () => null };
  const e = new EmbedBuilder().setTitle('Member timed out');
  await logs.sign(guild, e, guild.client.user, { group: 'security', action: 'timeout' });
  assert.match(e.toJSON().footer.text, /Security Events #008/, 'seven entries were already posted, so this is the eighth');
});

test('v1.6.4 logs: ticket, giveaway and moderation entries name who acted', async () => {
  fresh();
  const I = bot('utils/incidents.js'); const { logModeration } = bot('utils/modlog.js');
  const { EmbedBuilder } = require('discord.js');
  const sent = [];
  const channel = { id: 'seclog', isTextBased: () => true, send: async (p) => { sent.push(p); return { id: 'm1', channelId: 'seclog' }; } };
  const guild = fakeGuild({ seclog: channel });
  guild.members.cache = new Collection(); guild.client.users = { cache: new Collection(), fetch: async () => null };
  process.env.SECURITY_LOG_CHANNEL_ID = 'seclog';
  try {
    await logModeration(guild, { action: 'ban', title: 'Member banned', target: { id: '333333333333333333', tag: 'sam' }, moderator: { id: '222222222222222222', tag: 'mia' }, reason: 'Scamming' });
    const ban = sent.at(-1).embeds[0].toJSON();
    assert.ok(ban.description.startsWith('<@222222222222222222> banned <@333333333333333333>.'));
    assert.match(ban.footer.text, /Security Events #001/);
    await I.logIncident(guild, 'honeypot', new EmbedBuilder().setTitle('Spam trap'), { userId: '444444444444444444', action: 'honeypot' });
    assert.ok(sent.at(-1).embeds[0].toJSON().description.startsWith('<@bot1> banned <@444444444444444444> through the Spam Trap.'), 'the bot is named for its own actions');
    await logModeration(guild, { action: 'settings', type: 'settings', title: 'Slow mode changed', moderator: { id: '222222222222222222', tag: 'mia' }, reason: 'Busy', say: 'set slow mode in <#555555555555555555> to 10 seconds' });
    assert.ok(sent.at(-1).embeds[0].toJSON().description.startsWith('<@222222222222222222> set slow mode in <#555555555555555555> to 10 seconds.'));
  } finally { delete process.env.SECURITY_LOG_CHANNEL_ID; }
});

test('v1.6.4 leaderboards: a member who leaves is hidden, keeps every stat, and is back in place when they rejoin', async () => {
  const dir = fresh();
  let L = bot('utils/levels.js'); let V = bot('utils/vouches.js'); let R = bot('utils/roster.js');
  L.addXp('111111111111111111', 5000); L.addXp('222222222222222222', 1250); L.addXp('333333333333333333', 300);
  V.setVouchCount('111111111111111111', 40); V.setVouchCount('222222222222222222', 12);
  const guild = levelGuild();
  guild.members.cache = new Collection();
  const ids = rows => rows.map(r => r.id);
  assert.deepStrictEqual(ids(L.board('xp', { guild })), ['111111111111111111', '222222222222222222', '333333333333333333']);
  assert.strictEqual(R.markLeft('guild1', '111111111111111111'), true);
  for (const type of ['xp', 'week', 'month', 'msgs', 'reacts']) assert.ok(!ids(L.board(type, { guild })).includes('111111111111111111'), `${type} board hides them`);
  assert.deepStrictEqual(ids(L.board('xp', { guild })), ['222222222222222222', '333333333333333333'], 'the next member takes the place');
  assert.strictEqual(L.rankOf('222222222222222222', guild), 1);
  assert.deepStrictEqual(V.sortedCounts('guild1').map(([id]) => id), ['222222222222222222']);
  assert.strictEqual(V.sortedCounts().length, 2, 'the saved counts are untouched');
  assert.strictEqual(L.profile('111111111111111111').xp, 5000, 'nothing is deleted');
  L.flush();
  fresh(dir); L = bot('utils/levels.js'); V = bot('utils/vouches.js'); R = bot('utils/roster.js'); // restart
  assert.strictEqual(R.here('guild1', '111111111111111111'), false, 'still hidden after a restart');
  assert.ok(bot('utils/store.js').NAMES.includes('roster'), 'part of the backup');
  assert.strictEqual(R.markBack('guild1', '111111111111111111'), true);
  assert.deepStrictEqual(ids(L.board('xp', { guild })), ['111111111111111111', '222222222222222222', '333333333333333333'], 'back where they left off');
  assert.deepStrictEqual(V.sortedCounts('guild1'), [['111111111111111111', 40], ['222222222222222222', 12]]);
  // The events do the same thing.
  const marked = [];
  L.markBoardDirty = () => marked.push(1);
  await bot('events/RosterLeave.js').execute({ id: '222222222222222222', guild: { id: 'guild1' }, user: { bot: false } });
  assert.strictEqual(R.here('guild1', '222222222222222222'), false);
  await bot('events/RosterJoin.js').execute({ id: '222222222222222222', guild: { id: 'guild1' }, user: { bot: false } });
  assert.strictEqual(R.here('guild1', '222222222222222222'), true);
});

test('v1.6.4 leaderboards: the start-up check only hides people when the full member list is known', async () => {
  fresh();
  const L = bot('utils/levels.js'); const R = bot('utils/roster.js');
  L.addXp('111111111111111111', 500); L.addXp('222222222222222222', 400);
  const guild = levelGuild();
  guild.members.cache = new Collection([['111111111111111111', {}]]);
  guild.memberCount = 50; guild.members.fetch = async () => null; // Discord did not hand over everyone
  assert.match(await R.sync(guild), /could not read the full member list/);
  assert.strictEqual(R.here('guild1', '222222222222222222'), true, 'nobody is hidden on a partial list');
  guild.memberCount = 1;
  assert.match(await R.sync(guild), /1 member\(s\) who left are hidden/);
  assert.strictEqual(R.here('guild1', '222222222222222222'), false);
  assert.strictEqual(R.here('guild1', '111111111111111111'), true);
  guild.members.cache.set('222222222222222222', {}); guild.memberCount = 2;
  assert.match(await R.sync(guild), /1 who came back/);
  assert.strictEqual(R.here('guild1', '222222222222222222'), true);
});

test('v1.6.4 backup message: Groovix Backup in bold with a headline for every saved file', () => {
  fresh();
  const B = bot('utils/backup.js'); const { NAMES } = bot('utils/store.js');
  for (const name of NAMES) assert.ok(B.HEADLINES[name], `${name} has a headline`);
  const text = B.describe(NAMES, 1000);
  assert.ok(text.startsWith('**Groovix Backup** | <t:1:F>\n**Included in this backup ('), text.slice(0, 80));
  for (const line of ['- **Vouch Counts**', '- **Ticket Numbers and Open Tickets**', '- **Spam Trap Trapped Count**', '- **Security Incidents**', '- **Levels, XP, Messages and Reactions**', '- **Log Event Counters**', '- **Self Roles**']) assert.ok(text.includes(line), line);
  assert.ok(text.endsWith("-# I use this to put everything back if my files are ever lost. Please don't delete it."));
  assert.ok(text.length <= 2000 && B.marked(text));
  assert.ok(!/\p{Extended_Pictographic}/u.test(text));
});

test('v1.6.4 Hoster Roles: no Clear Roles button, and /kick answers without the boot', () => {
  fresh();
  const icons = fs.readFileSync(path.join(ROOT, 'utils/hosterIcons.js'), 'utf8');
  assert.ok(!icons.includes("setLabel('Clear Roles')") && !icons.includes('hr:clear\').setLabel'));
  assert.ok(icons.includes('Press it again to take the role off.'));
  for (const file of ['commands/kick.js', 'commands/ban.js', 'commands/kickrole.js', 'commands/inrole.js', 'commands/ping.js', 'utils/moderation.js']) {
    assert.ok(!/[👢🔨🏓📶⏰🕒⏳]/u.test(fs.readFileSync(path.join(ROOT, file), 'utf8')), `${file} has no decorative emoji`);
  }
});

test('v1.6.4 /info: who made Groovix, with the GitHub, terms and privacy links', async () => {
  fresh();
  const C = bot('commands/info.js');
  process.env.INVITE_URL = 'https://discord.gg/example';
  let sent = null;
  const client = { user: { id: 'bot1', createdAt: new Date(0), displayAvatarURL: () => 'https://cdn.test/avatar.png' }, commands: new Collection() };
  await C.execute({ client, guild: { name: 'Old Gen Services', members: { cache: new Collection() } }, reply: async (p) => { sent = p; } });
  const text = sent.embeds[0].toJSON().description;
  for (const part of ['`@groovhy` on Discord', '[`@grvhy`](https://github.com/grvhy)', '[github.com/grvhy/Groovix](https://github.com/grvhy/Groovix)', 'https://github.com/grvhy/Groovix/blob/main/TERMS.md', 'https://github.com/grvhy/Groovix/blob/main/PRIVACY.md', '[discord.gg/example](https://discord.gg/example)', '**Old Gen Services**', '\n-# ']) assert.ok(text.includes(part), part);
  delete process.env.INVITE_URL;
});

test('v1.6.4 Ticket Support: keyword questions get a fitting answer', () => {
  fresh();
  process.env.TICKET_SUPPORT_CHANNEL_ID = 'supportch'; process.env.STAFF_ROLE_IDS = 'staffrole'; process.env.TICKET_PANEL_CHANNEL_ID = 'panelch';
  const S = bot('events/TicketSupport.js');
  assert.deepStrictEqual(['help', 'I need support', 'can someone respond', 'ticket #0001', '#0142', 'close my ticket', 'CLOSE', 'good morning'].map(S.topic),
    ['help', 'help', 'waiting', 'ticket', 'ticket', 'close', 'close', null]);
  assert.match(S.flagText('close', 'tk1', 'panelch'), /^\*\*Tickets can't be closed from this channel\.\*\* Open your ticket <#tk1> and press \*\*Close\*\*/);
  assert.match(S.flagText('close', null, 'panelch'), /no open ticket to close/);
  assert.match(S.flagText('waiting', 'tk1', 'panelch'), /^\*\*Your ticket is <#tk1>\.\*\*/);
  assert.match(S.flagText('help', null, 'panelch'), /^\*\*Need help\?\*\* Open a ticket in <#panelch>/);
  assert.match(S.flagText('ticket', null, 'panelch'), /can't find an open ticket/);
  const guild = fakeGuild();
  const member = fakeMember('444444444444444444', []);
  const reply = S.replyFor({ guild, client: guild.client, channelId: 'supportch', member, author: member.user, system: false, webhookId: null, content: 'help please' }, { now: 1000 });
  const text = reply.embeds[0].toJSON().description;
  assert.match(text, /^\*\*Need help\?\*\*/);
  assert.ok(!/\p{Extended_Pictographic}/u.test(text), 'no emojis');
  delete process.env.TICKET_SUPPORT_CHANNEL_ID; delete process.env.STAFF_ROLE_IDS; delete process.env.TICKET_PANEL_CHANNEL_ID;
});

test('v1.6.4 Ticket Support: the third message in 15 seconds is warned, carrying on is timed out, staff never are', async () => {
  fresh();
  process.env.TICKET_SUPPORT_CHANNEL_ID = 'supportch'; process.env.STAFF_ROLE_IDS = 'staffrole'; process.env.TICKET_PANEL_CHANNEL_ID = 'panelch';
  const S = bot('events/TicketSupport.js'); const I = bot('utils/incidents.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection(); guild.client.users = { cache: new Collection(), fetch: async () => null };
  const notices = []; const bulk = [];
  const channel = { id: 'supportch', send: async (p) => { notices.push(p.embeds[0].toJSON().description); return { delete: async () => {} }; }, bulkDelete: async (ids) => { bulk.push(ids); } };
  const member = fakeMember('444444444444444444', []); member.moderatable = true; member.timeouts = [];
  member.timeout = async (ms, why) => { member.timeouts.push([ms, why]); };
  let n = 0;
  const msg = (who = member) => { const m = { id: `m${++n}`, guild, client: guild.client, channelId: 'supportch', channel, member: who, author: { ...who.user, tag: 'spammer' }, system: false, webhookId: null, content: 'help', deleted: 0 }; m.delete = async () => { m.deleted++; }; return m; };
  const t = 1000000;
  assert.strictEqual(S.judge(msg(), { now: t }), null);
  assert.strictEqual(S.judge(msg(), { now: t + 1000 }), null);
  const third = msg();
  assert.strictEqual(S.judge(third, { now: t + 2000 }), 'warn');
  assert.strictEqual(await S.guard(third, 'warn'), 'warn');
  assert.strictEqual(third.deleted, 1);
  assert.match(notices.at(-1), /\*\*Please do not spam Ticket Support or the bot\.\*\*/);
  assert.strictEqual(member.timeouts.length, 0, 'a warning first, no timeout yet');
  const fourth = msg();
  assert.strictEqual(S.judge(fourth, { now: t + 3000 }), 'timeout');
  assert.strictEqual(await S.guard(fourth, 'timeout'), 'timeout');
  assert.deepStrictEqual(member.timeouts, [[10 * 60000, 'Spamming Ticket Support']], 'ten minutes');
  assert.strictEqual(bulk.length, 1, 'their recent messages are removed');
  assert.match(notices.at(-1), /timed out for 10 minutes/);
  const saved = I.listIncidents('guild1', { userId: '444444444444444444' })[0];
  assert.strictEqual(I.actionOf(saved), 'timeout');
  assert.deepStrictEqual(saved.undo, { kind: 'timeout' }, 'staff can lift it with /incidents undo');
  // Slow, ordinary use never trips it; staff are never judged.
  S.reset();
  for (let i = 0; i < 6; i++) assert.strictEqual(S.judge(msg(), { now: t + 100000 + i * 16000 }), null);
  const staff = fakeMember('555555555555555555', ['staffrole']);
  for (let i = 0; i < 8; i++) assert.strictEqual(S.judge(msg(staff), { now: t + 500000 + i * 100 }), null);
  delete process.env.TICKET_SUPPORT_CHANNEL_ID; delete process.env.STAFF_ROLE_IDS; delete process.env.TICKET_PANEL_CHANNEL_ID;
});

test('v1.6.4 anti-nuke: an unknown bot is banned and whoever added it is quarantined', async () => {
  fresh();
  process.env.ANTINUKE_ACTION = 'quarantine';
  const N = bot('utils/antinuke.js'); const I = bot('utils/incidents.js');
  const { AuditLogEvent } = require('discord.js');
  const { guild, member } = undoGuild();
  const rogue = { id: 'rogue1', user: { id: 'rogue1', bot: true }, bannable: true, kickable: true, banned: 0, ban: async () => { rogue.banned++; } };
  guild.members.fetch = async id => ((id && id.user) || id) === 'rogue1' ? rogue : member;
  await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.BotAdd, targetId: 'rogue1', changes: [] }, guild);
  assert.strictEqual(rogue.banned, 1, 'the bot is banned so it cannot simply be invited again');
  assert.ok(member.timedOut > 0, 'the person who added it is quarantined');
  const saved = I.listIncidents('guild1', { type: 'nuke' })[0];
  assert.strictEqual(saved.undo.kind, 'quarantine', 'the owner can reverse a false alarm');
  // Only logged when the setting says so.
  fresh(); process.env.ANTINUKE_BOT_ADD_ACTION = 'log';
  const N2 = bot('utils/antinuke.js');
  const second = undoGuild(); rogue.banned = 0;
  second.guild.members.fetch = async id => ((id && id.user) || id) === 'rogue1' ? rogue : second.member;
  await N2.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.BotAdd, targetId: 'rogue1', changes: [] }, second.guild);
  assert.strictEqual(rogue.banned, 1);
  assert.strictEqual(second.member.timedOut, null);
  delete process.env.ANTINUKE_BOT_ADD_ACTION; delete process.env.ANTINUKE_ACTION;
});

test('v1.6.4 anti-nuke: mass renames are stopped and put back; server name and icon changes are reverted', async () => {
  fresh();
  process.env.ANTINUKE_ACTION_LIMIT = '3'; process.env.ANTINUKE_ACTION_SECONDS = '10'; process.env.ANTINUKE_ACTION = 'quarantine';
  let N = bot('utils/antinuke.js'); let I = bot('utils/incidents.js');
  const { AuditLogEvent } = require('discord.js');
  let { guild, member } = undoGuild();
  guild.roles.create = async () => ({});
  const names = {};
  for (let i = 1; i <= 6; i++) guild.channels.cache.set(`ch${i}`, { id: `ch${i}`, setName: async (name) => { names[`ch${i}`] = name; } });
  const rename = i => ({ executorId: 'u9', action: AuditLogEvent.ChannelUpdate, targetId: `ch${i}`, changes: [{ key: 'name', old: `chat-${i}`, new: 'raided' }] });
  for (let i = 1; i <= 5; i++) await N.onAuditEntry(rename(i), guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 0, 'five changes are below the limit of six');
  await N.onAuditEntry(rename(6), guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 1, 'the sixth stops them');
  assert.ok(member.timedOut > 0);
  assert.deepStrictEqual(names, { ch1: 'chat-1', ch2: 'chat-2', ch3: 'chat-3', ch4: 'chat-4', ch5: 'chat-5', ch6: 'chat-6' }, 'every name is put back');

  // Permission changes on single channels count as half: syncing a category is not an attack.
  fresh(); N = bot('utils/antinuke.js'); I = bot('utils/incidents.js'); ({ guild, member } = undoGuild()); guild.roles.create = async () => ({});
  for (let i = 0; i < 11; i++) await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.ChannelOverwriteUpdate, targetId: `c${i}`, changes: [] }, guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 0);
  await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.ChannelOverwriteUpdate, targetId: 'c11', changes: [] }, guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 1, 'twelve in ten seconds is');

  // Server identity.
  fresh(); N = bot('utils/antinuke.js'); I = bot('utils/incidents.js'); ({ guild, member } = undoGuild()); guild.roles.create = async () => ({});
  const put = {};
  guild.setName = async (v) => { put.name = v; }; guild.setIcon = async (v) => { put.icon = v; };
  await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.GuildUpdate, targetId: 'guild1', changes: [{ key: 'name', old: 'Old Gen Services', new: 'NUKED' }] }, guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 0, 'one rename alone is allowed');
  await N.onAuditEntry({ executorId: 'u9', action: AuditLogEvent.GuildUpdate, targetId: 'guild1', changes: [{ key: 'icon_hash', old: 'abc123', new: null }] }, guild);
  assert.strictEqual(I.listIncidents('guild1', { type: 'nuke' }).length, 1, 'the second identity change stops them');
  assert.strictEqual(put.name, 'Old Gen Services');
  assert.strictEqual(put.icon, 'https://cdn.discordapp.com/icons/guild1/abc123.png?size=1024');
  assert.ok(member.timedOut > 0);
  delete process.env.ANTINUKE_ACTION_LIMIT; delete process.env.ANTINUKE_ACTION_SECONDS; delete process.env.ANTINUKE_ACTION;
});

test('v1.6.4 anti-raid: brand-new accounts with no profile picture count twice towards the join limit', async () => {
  fresh();
  process.env.ANTIRAID_JOIN_LIMIT = '8'; process.env.ANTIRAID_JOIN_SECONDS = '10';
  const Pr = bot('utils/protect.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection(); guild.client.users = { cache: new Collection(), fetch: async () => null };
  const join = (id, { ageMs, avatar }) => Pr.checkJoin({ id, guild, user: { id, bot: false, tag: id, createdTimestamp: Date.now() - ageMs, avatar }, roles: { cache: new Collection() }, kick: async () => {}, ban: async () => {} });
  for (let i = 0; i < 3; i++) await join(`old${i}`, { ageMs: 400 * 86400000, avatar: 'abc' });
  assert.strictEqual(Pr.raidActive('guild1'), false);
  await join('new0', { ageMs: 60000, avatar: null });
  await join('new1', { ageMs: 60000, avatar: null });
  assert.strictEqual(Pr.raidActive('guild1'), false, '3 + 2 + 2 = 7 is below 8');
  await join('new2', { ageMs: 60000, avatar: null });
  assert.strictEqual(Pr.raidActive('guild1'), true, 'six accounts trip a limit of eight when three are suspicious');
  await Pr.stopRaid(guild);
  delete process.env.ANTIRAID_JOIN_LIMIT; delete process.env.ANTIRAID_JOIN_SECONDS;
});

test('v1.6.4 staff: Owner, Co-Owner, Admin and Moderator only, whatever permissions somebody else holds', () => {
  fresh();
  process.env.MOD_ROLE_IDS = 'ownerrole,coownerrole,adminrole,modrole';
  const A = bot('utils/access.js');
  const guild = { ownerId: 'owner1' };
  const who = (id, roles) => fakeMember(id, roles, { guild });
  for (const role of ['ownerrole', 'coownerrole', 'adminrole', 'modrole']) assert.strictEqual(A.isMod(who('m1', [role]), guild), true, role);
  for (const role of ['hosterrole', 'ticketsupport', 'giveawayrole']) assert.strictEqual(A.isMod(who('m2', [role]), guild), false, `${role} is not staff`);
  assert.strictEqual(A.isMod(who('owner1', []), guild), true, 'the server owner');
  const lookalike = who('m3', ['hosterrole']); lookalike.permissions = { has: flag => flag !== require('discord.js').PermissionsBitField.Flags.Administrator };
  assert.strictEqual(A.isMod(lookalike, guild), false, 'Manage Messages alone is not enough');
  assert.match(A.modOnly({ member: lookalike, guild, commandName: 'purge' }), /`\/purge` is for staff: \*\*Owner\*\*, \*\*Co-Owner\*\*, \*\*Admin\*\* and \*\*Moderator\*\*\./);
  assert.strictEqual(A.modOnly({ member: who('m1', ['modrole']), guild, commandName: 'purge' }), null);
  delete process.env.MOD_ROLE_IDS;
  assert.deepStrictEqual(bot('utils/access.js').modRoles(), ['100000000000066000', '100000000000084000', '100000000000057000', '100000000000098000']);
  for (const name of ['lockdown', 'unlock', 'purge', 'slowmode', 'warn', 'warns']) {
    assert.ok(fs.readFileSync(path.join(ROOT, 'commands', `${name}.js`), 'utf8').includes('modOnly(interaction)'), `/${name} checks the staff roles`);
    assert.strictEqual(A.tierOf(name), 'staff');
  }
});

test('v1.6.4 warnings: saved across a restart, removable, and the third one is due a timeout', () => {
  const dir = fresh();
  let W = bot('utils/warnings.js');
  assert.strictEqual(W.add('guild1', '333333333333333333', { by: '222222222222222222', reason: 'Spam' }).total, 1);
  const second = W.add('guild1', '333333333333333333', { by: '222222222222222222', reason: 'Rude' });
  assert.strictEqual(W.timeoutDue(second.total), false);
  fresh(dir); W = bot('utils/warnings.js'); // restart
  const third = W.add('guild1', '333333333333333333', { by: '222222222222222222', reason: 'Again' });
  assert.deepStrictEqual([third.total, third.warning.id, W.timeoutDue(third.total), W.timeoutMinutes()], [3, 3, true, 60]);
  assert.deepStrictEqual(W.list('guild1', '333333333333333333').map(w => w.reason), ['Spam', 'Rude', 'Again']);
  assert.strictEqual(W.remove('guild1', '333333333333333333', 2).reason, 'Rude');
  assert.strictEqual(W.remove('guild1', '333333333333333333', 99), null);
  assert.strictEqual(W.clear('guild1', '333333333333333333'), 2);
  assert.strictEqual(W.list('guild1', '333333333333333333').length, 0);
  assert.ok(bot('utils/store.js').NAMES.includes('warnings'));
  process.env.WARN_TIMEOUT_AT = '0';
  assert.strictEqual(bot('utils/warnings.js').timeoutDue(10), false, '0 switches the timeout off');
  delete process.env.WARN_TIMEOUT_AT;
});

test('v1.6.4 lockdown: members cannot write, and unlock puts every permission back exactly as it was', async () => {
  const dir = fresh();
  process.env.MEMBER_ROLE_ID = 'memberrole';
  let K = bot('utils/lockdown.js');
  const { ChannelType, PermissionsBitField } = require('discord.js');
  const SEND = PermissionsBitField.Flags.SendMessages;
  const guild = fakeGuild();
  guild.roles.cache.set('memberrole', { id: 'memberrole' });
  const state = { guild1: null, memberrole: 'allow' };
  const edits = [];
  const overwrite = v => (v === null ? undefined : { allow: { has: f => f === SEND && v === 'allow' }, deny: { has: f => f === SEND && v === 'deny' } });
  const channel = { id: 'general', type: ChannelType.GuildText, guild,
    permissionOverwrites: { cache: { get: id => overwrite(state[id] ?? null) }, edit: async (id, perms) => { edits.push([id, perms.SendMessages]); if (id in state) state[id] = perms.SendMessages === true ? 'allow' : perms.SendMessages === false ? 'deny' : null; } } };
  guild.channels.cache.set('general', channel);
  assert.deepStrictEqual(await K.lock(channel, { by: '222222222222222222', reason: 'Raid' }), { ok: true });
  assert.deepStrictEqual(state, { guild1: 'deny', memberrole: 'deny' });
  assert.deepStrictEqual(edits[0], ['bot1', true], 'the bot keeps its own way in');
  assert.strictEqual((await K.lock(channel)).why, 'already');
  fresh(dir); K = bot('utils/lockdown.js'); // restart
  assert.strictEqual(K.isLocked('general'), true, 'remembered after a restart');
  assert.deepStrictEqual(K.lockedIn(guild), ['general']);
  assert.deepStrictEqual(await K.unlock(channel), { ok: true, wasLocked: true });
  assert.deepStrictEqual(state, { guild1: null, memberrole: 'allow' }, 'exactly as before');
  assert.strictEqual(K.isLocked('general'), false);
  assert.strictEqual((await K.lock({ id: 'voice', type: ChannelType.GuildVoice })).ok, false);
  delete process.env.MEMBER_ROLE_ID;
});

test('v1.6.4 /purge: newest first, never pinned messages, and the user and bot filters', () => {
  fresh();
  const { pick } = bot('commands/purge.js');
  const m = (id, at, author, extra = {}) => [id, { id, createdTimestamp: at, author, pinned: false, ...extra }];
  const A = { id: '111111111111111111', bot: false }; const Bt = { id: '222222222222222222', bot: true };
  const messages = new Collection([m('1', 10, A), m('2', 20, Bt), m('3', 30, A, { pinned: true }), m('4', 40, A), m('5', 50, Bt)]);
  assert.deepStrictEqual(pick(messages, { amount: 3 }).map(x => x.id), ['5', '4', '2']);
  assert.deepStrictEqual(pick(messages, { amount: 10, userId: A.id }).map(x => x.id), ['4', '1']);
  assert.deepStrictEqual(pick(messages, { amount: 10, botsOnly: true }).map(x => x.id), ['5', '2']);
  assert.strictEqual(bot('commands/slowmode.js').human(3725), '1 hour 2 minutes 5 seconds');
  assert.strictEqual(bot('commands/slowmode.js').human(0), 'off');
});

test('v1.6.4 anti-spam settings and badge files: defaults are in place and all twenty badges ship', () => {
  fresh();
  const { CFG } = bot('utils/protect.js');
  assert.deepStrictEqual([CFG.spamMentionBurst(), CFG.spamEveryone(), CFG.nukeEdits(), CFG.nukeIdentity(), CFG.botAddAction(), CFG.suspectHours()], [10, 2, 6, 2, 'quarantine', 1]);
  for (const tier of bot('data/level-tiers.json').tiers) {
    const name = `lvl${String(tier.level).padStart(2, '0')}.png`;
    const a = fs.readFileSync(path.join(ROOT, 'assets', 'levels', name)); const b = fs.readFileSync(path.join(ROOT, 'emoji-pack', 'levels', name));
    assert.ok(a.equals(b), `${name} is the same picture in the emoji pack`);
    assert.ok(a.length < 256 * 1024);
  }
  const env = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  for (const line of ['HONEYPOT_TRAPPED_EMOJI=<a:banned:100000000000072000>', 'MOD_ROLE_IDS=100000000000066000,100000000000084000,100000000000057000,100000000000098000', 'ANTINUKE_EDIT_LIMIT=6', 'TICKET_SUPPORT_SPAM_GUARD=on', 'WARN_TIMEOUT_AT=3']) assert.ok(env.includes(`\n${line}\n`), line);
});

// ---- v1.6.5 ----
const { PermissionsBitField: PBF } = require('discord.js');
const bits = (...names) => new PBF(names.map(n => PBF.Flags[n]));
// A server with real permission maths: roles carry permissions and a position, members carry roles.
function permGuild(defs) {
  const guild = fakeGuild();
  guild.mfaLevel = 1; guild.verificationLevel = 2;
  const add = (id, name, position, perms = [], extra = {}) => {
    const role = { id, name, position, managed: false, permissions: bits(...perms), members: new Collection(), comparePositionTo: other => position - other.position,
      setPermissions: async (next) => { role.permissions = new PBF(next); role.changed = (role.changed || 0) + 1; return role; }, ...extra };
    guild.roles.cache.set(id, role);
    return role;
  };
  add('guild1', '@everyone', 0, ['ViewChannel', 'SendMessages']);
  for (const [id, name, position, perms, extra] of defs) add(id, name, position, perms, extra);
  guild.roles.everyone = guild.roles.cache.get('guild1');
  const top = add('botrole', 'Groovix', 90, ['Administrator'], { managed: true, tags: { botId: 'bot1' } });
  guild.members.me = { id: 'bot1', permissions: bits('Administrator'), roles: { highest: top } };
  return guild;
}

test('leaderboard: the kept message ends "Groovix | Leaderboards" and the one an older version posted is edited, not posted again', async () => {
  fresh();
  const P = bot('utils/levelPanels.js');
  const L = bot('utils/levels.js');
  assert.strictEqual(P.BOARD_FOOTER, 'Groovix | Leaderboards');
  const sent = []; const edits = [];
  const old = { author: { id: 'bot1' }, embeds: [{ footer: { text: 'Groovix | Leaderboard | 08/12/2026 16:32' } }], components: [{ components: [{ customId: 'lvp:board' }] }], edit: async (payload) => { edits.push(payload); }, delete: async () => {} };
  const channel = { id: L.leaderboardChannelId(), client: { user: { id: 'bot1' } }, isTextBased: () => true, permissionsFor: () => ({ has: () => true }), messages: { fetch: async () => new Collection([['m1', old]]) }, send: async (payload) => { sent.push(payload); } };
  const guild = fakeGuild({ [L.leaderboardChannelId()]: channel });
  guild.members.cache = new Collection();
  await P.ensureLeaderboard(guild);
  assert.strictEqual(sent.length, 0, 'no second leaderboard message');
  assert.strictEqual(edits.length, 1);
  assert.match(edits[0].embeds.at(-1).toJSON().footer.text, timed('Groovix | Leaderboards'));
});

test('level badges: the roadmap shows a badge for every level, and one that went missing is made again in the bot\'s own collection', async () => {
  fresh();
  const L = bot('utils/levels.js');
  const P = bot('utils/levelPanels.js');
  const guild = fakeGuild();
  const made = [];
  const own = new Collection();
  guild.emojis = { cache: new Collection(), fetch: async () => guild.emojis.cache };
  guild.premiumTier = 0;
  guild.members.me.permissions = { has: () => false }; // may not upload to the server: the bot's own collection is used
  guild.client.application = { emojis: { cache: own, fetch: async () => own, create: async ({ name }) => { const e = { id: `77${String(made.length).padStart(16, '0')}`, name, animated: false }; made.push(name); own.set(e.id, e); return e; } } };
  // Every badge but level 5 and 100 is in the server.
  for (const tier of L.TIERS.slice(1, -1)) { const id = /:(\d+)>$/.exec(tier.emoji || '')?.[1] || `66${String(tier.level).padStart(16, '0')}`; guild.emojis.cache.set(id, { id, name: tier.emojiName, animated: false, available: true }); }
  assert.deepStrictEqual(L.withoutBadge(guild).map(t => t.level), [5, 100]);
  const result = await L.repairBadges(guild);
  assert.deepStrictEqual(result.before, [5, 100]);
  assert.deepStrictEqual(result.own, [5, 100]);
  assert.deepStrictEqual(result.missing, [], 'no level is left without a badge');
  assert.deepStrictEqual(made, ['gx_lvl5', 'gx_lvl100']);
  const lines = P.roadmapPayload(guild).embeds[0].toJSON().description.split('\n\n').slice(1);
  assert.strictEqual(lines.length, L.TIERS.length);
  for (const line of lines) assert.match(line, /^<a?:\w+:\d+> /, `"${line.split('\n')[0]}" starts with its badge`);
  // Asked twice at once (start-up and an emoji change): each badge is still made once.
  made.length = 0; own.clear();
  await Promise.all([L.repairBadges(guild), L.repairBadges(guild), L.ensureEmojis(guild)]);
  assert.deepStrictEqual(made, ['gx_lvl5', 'gx_lvl100']);
  const B = bot('events/LevelBadges.js');
  assert.ok(B.concerns({ name: L.TIERS[0].emojiName, id: '1' }));
  assert.ok(!B.concerns({ name: 'CrowLove', id: '2' }), 'other emojis do not redraw the roadmap');
});

test('perk roles: Pic Perms gets Embed Links and /cmd gets Use Application Commands, nothing else changes, and GIF picker links are never treated as links', async () => {
  fresh();
  delete process.env.PERK_ROLES_AUTO; delete process.env.CMD_ROLE_ONLY;
  const K = bot('utils/perks.js');
  assert.strictEqual(K.picRoleId(), '100000000000077000');
  assert.strictEqual(K.cmdRoleId(), '100000000000078000');
  const guild = permGuild([[K.picRoleId(), 'Pic Perms', 5, ['AttachFiles']], [K.cmdRoleId(), '/cmd', 6, []], ['100000000000045000', 'Member', 2, []]]);
  const edits = [];
  const channel = (id, name, overwrites) => ({ id, name, type: 0, permissionOverwrites: { cache: new Collection(overwrites.map(([rid, allow, deny]) => [rid, { allow: bits(...allow), deny: bits(...deny) }])), edit: async function edit(rid, change) { edits.push([name, rid, change]); this.cache.set(rid, { allow: bits(...Object.keys(change)), deny: bits() }); } }, permissionsFor: () => bits('Administrator') });
  guild.channels.cache.set('c1', channel('c1', 'general', []));
  guild.channels.cache.set('c2', channel('c2', 'media', [['100000000000045000', [], ['EmbedLinks']]])); // pictures allowed, embeds switched off for members
  guild.channels.cache.set('c3', channel('c3', 'rules', [['guild1', [], ['SendMessages']]])); // nobody writes here
  assert.ok(K.health(guild).some(i => i.level === 'fail' && /Pic Perms/.test(i.text)), 'reported before the fix');
  const note = await K.ensure(guild);
  const pic = guild.roles.cache.get(K.picRoleId()); const cmd = guild.roles.cache.get(K.cmdRoleId());
  assert.ok(pic.permissions.has(PBF.Flags.EmbedLinks) && pic.permissions.has(PBF.Flags.AttachFiles));
  assert.ok(cmd.permissions.has(PBF.Flags.UseApplicationCommands));
  assert.deepStrictEqual(edits, [['media', K.picRoleId(), { EmbedLinks: true }]], 'only the channel where pictures are allowed but embeds are off');
  assert.match(note, /Pic Perms.*Embed Links/);
  assert.strictEqual(await K.ensure(guild), null, 'a second start has nothing left to do');
  assert.strictEqual(edits.length, 1);
  assert.strictEqual(pic.changed, 1);
  assert.ok(!K.health(guild).some(i => i.level === 'fail'));
  process.env.PERK_ROLES_AUTO = 'off';
  cmd.permissions = bits();
  assert.strictEqual(await K.ensure(guild), null, 'PERK_ROLES_AUTO=off leaves the roles alone');
  assert.ok(!cmd.permissions.has(PBF.Flags.UseApplicationCommands));
  delete process.env.PERK_ROLES_AUTO;
  for (const host of ['tenor.com', 'giphy.com', 'klipy.com']) assert.ok(K.GIF_HOSTS.includes(host));
  assert.match(fs.readFileSync(path.join(ROOT, 'events', 'LinkGuard.js'), 'utf8'), /GIF_HOSTS/);
});

test('/cmd role: holders use the All Users commands and nothing more; CMD_ROLE_ONLY=on makes the role required', () => {
  fresh();
  delete process.env.CMD_ROLE_ONLY;
  let A = bot('utils/access.js');
  const as = (roles, name) => ({ commandName: name, guild: { id: 'g', ownerId: 'owner1' }, user: { id: 'u1' }, member: { id: 'u1', roles, permissions: { has: () => false } } });
  const CMD = '100000000000078000';
  for (const name of A.MEMBER_COMMANDS) assert.strictEqual(A.refusal(as([CMD], name)), null, `/${name} for a /cmd holder`);
  assert.match(A.refusal(as([CMD], 'ping')), /is for staff/, 'the role opens no staff command');
  assert.match(A.refusal(as([CMD], 'security')), /is for staff/);
  assert.strictEqual(A.refusal(as([], 'vouchlb')), null, 'every member may by default');
  assert.strictEqual(A.tierOf('security'), 'admin');
  assert.strictEqual(A.tierOf('autorole'), 'staff');
  process.env.CMD_ROLE_ONLY = 'on';
  fresh(); A = bot('utils/access.js');
  assert.match(A.refusal(as([], 'vouchlb')), /need the <@&100000000000078000> role/);
  assert.strictEqual(A.refusal(as([CMD], 'vouchlb')), null);
  delete process.env.CMD_ROLE_ONLY;
});

test('/security status: weak settings, open permissions and bots with Administrator are called out; a sound server passes', () => {
  fresh();
  for (const key of ['ANTIRAID_JOIN_LIMIT', 'ANTINUKE_ACTION_LIMIT', 'LINK_GUARD']) delete process.env[key];
  const S = bot('utils/security.js');
  const A = bot('utils/access.js');
  const [owner, co, admin, mod] = A.modRoles();
  const build = (everyone = []) => {
    const guild = permGuild([[owner, 'Owner', 80, ['Administrator']], [co, 'Co-Owner', 70, ['Administrator']], [admin, 'Admin', 60, ['Administrator']], [mod, 'Moderator', 50, ['ManageMessages', 'ModerateMembers', 'KickMembers']],
      ['100000000000045000', 'Member', 2, []], ['100000000000062000', 'Unverified', 1, []]]);
    guild.roles.cache.get('guild1').permissions = bits('ViewChannel', 'SendMessages', ...everyone);
    return guild;
  };
  const good = build();
  const sound = S.staff(good);
  assert.ok(!sound.some(i => i.level === 'fail'), sound.filter(i => i.level === 'fail').map(i => i.text).join(' | '));
  for (const name of ['Owner', 'Co-Owner', 'Admin', 'Moderator']) assert.ok(sound.some(i => i.level === 'ok' && i.text.startsWith(`**${name}**`)), `${name} is listed`);
  assert.ok(sound.some(i => /No other bot holds Administrator/.test(i.text)));
  assert.ok(S.antiRaid(good).every(i => i.level === 'ok'));
  assert.ok(S.antiNuke(good).every(i => i.level === 'ok'), S.antiNuke(good).filter(i => i.level !== 'ok').map(i => i.text).join(' | '));

  const bad = build(['MentionEveryone', 'ManageWebhooks']);
  bad.mfaLevel = 0;
  bad.roles.cache.set('rogue', { id: 'rogue', name: 'MusicBot', position: 40, managed: true, tags: { botId: 'other' }, permissions: bits('Administrator'), comparePositionTo: () => -1 });
  bad.roles.cache.set('helper', { id: 'helper', name: 'Helper', position: 30, managed: false, permissions: bits('Administrator'), members: new Collection(), comparePositionTo: () => -1 });
  const found = S.staff(bad);
  assert.ok(found.some(i => i.level === 'fail' && /@everyone\*\* has \*\*Manage Webhooks, Mention @everyone/.test(i.text)), '@everyone with staff permissions must be fixed');
  assert.ok(found.some(i => i.level === 'warn' && /MusicBot/.test(i.text)), 'another bot with Administrator');
  assert.ok(found.some(i => i.level === 'warn' && /Helper/.test(i.text)), 'Administrator outside the four staff roles');
  assert.ok(found.some(i => i.level === 'warn' && /2FA/.test(i.text)));
  process.env.ANTIRAID_JOIN_LIMIT = '0'; process.env.ANTINUKE_ACTION_LIMIT = '0'; process.env.LINK_GUARD = 'off';
  assert.ok(S.antiRaid(bad).some(i => i.level === 'fail' && /never switches on/.test(i.text)));
  assert.ok(S.antiNuke(bad).some(i => i.level === 'fail' && /anti-nuke is off/.test(i.text)));
  bad.members.me.permissions = bits('SendMessages');
  assert.ok(S.antiNuke(bad).some(i => i.level === 'fail' && /View Audit Log/.test(i.text)));
  for (const key of ['ANTIRAID_JOIN_LIMIT', 'ANTINUKE_ACTION_LIMIT', 'LINK_GUARD']) delete process.env[key];

  const result = S.report(bad);
  assert.deepStrictEqual(result.sections.map(s => s.title), ['Anti-raid', 'Anti-spam, links and spam trap', 'Anti-nuke', 'Log channels', 'Staff permissions']);
  assert.ok(result.fail > 0);
  const embeds = S.toEmbeds(bad.client, result).map(e => e.toJSON());
  assert.strictEqual(embeds[0].title, 'Security status');
  assert.match(embeds[0].description, /Open to attack/);
  assert.match(embeds.at(-1).footer.text, timed('Groovix | Security'));
  assert.ok(embeds.slice(0, -1).every(e => !e.footer), 'one footer, under the last embed');
  assert.ok(embeds.length <= 10 && embeds.reduce((sum, e) => sum + (e.title || '').length + (e.description || '').length + (e.footer?.text || '').length, 0) <= 6000);
  const only = S.toEmbeds(bad.client, result, { problemsOnly: true }).map(e => e.toJSON());
  assert.ok(!JSON.stringify(only).includes('✅'), 'problems only');
});

test('/autorole: staff roles, roles above the bot or the staff member, and Member / level roles in bulk are refused; temp roles are saved and end on time', async () => {
  const dir = fresh();
  let A = bot('utils/autorole.js');
  const guild = permGuild([['r1', 'Event Winner', 5, []], ['r2', 'Helper', 6, ['ManageMessages']], ['r3', 'Above Me', 95, []], ['100000000000045000', 'Member', 2, []], ['boost', 'Server Booster', 7, [], { managed: true }], ['mod', 'Moderator', 50, ['ManageMessages']]]);
  const role = id => guild.roles.cache.get(id);
  const staffer = { id: 'mod1', roles: { highest: role('mod') } };
  assert.strictEqual(A.refuse(guild, role('r1'), staffer), null);
  assert.match(A.refuse(guild, role('r2'), staffer), /staff permissions/);
  assert.match(A.refuse(guild, role('r3'), staffer), /above my own role/);
  assert.match(A.refuse(guild, role('boost'), staffer), /belongs to a bot or to Discord/);
  assert.match(A.refuse(guild, role('guild1'), staffer), /@everyone/);
  assert.match(A.refuse(guild, role('mod'), staffer), /same as or above your own/);
  assert.strictEqual(A.refuse(guild, role('100000000000045000'), staffer), null, 'one member may be given Member for a time');
  assert.match(A.refuse(guild, role('100000000000045000'), staffer, { bulk: true }), /handled by verification/);
  assert.deepStrictEqual(Object.keys(A.TARGETS), ['everyone', 'humans', 'bots', 'role', 'norole']);

  // who a bulk change is for
  const person = (id, bot, roles) => ({ id, user: { bot }, roles: { cache: new Collection(roles.map(r => [r, true])), add: async (r) => { person.calls.push(['add', id, r]); }, remove: async (r) => { person.calls.push(['remove', id, r]); } } });
  person.calls = [];
  const members = new Collection([['a', person('a', false, ['r1'])], ['b', person('b', false, [])], ['c', person('c', true, [])], ['d', person('d', false, ['x'])]]);
  assert.deepStrictEqual(A.pick(members, 'humans').map(m => m.id), ['a', 'b', 'd']);
  assert.deepStrictEqual(A.pick(members, 'bots').map(m => m.id), ['c']);
  assert.deepStrictEqual(A.pick(members, 'role', { id: 'x' }).map(m => m.id), ['d']);
  assert.deepStrictEqual(A.pick(members, 'norole', { id: 'x' }).map(m => m.id), ['a', 'b', 'c']);
  assert.strictEqual(A.pick(members, 'everyone').length, 4);
  const job = await A.runBulk(guild, { mode: 'add', role: role('r1'), members: A.pick(members, 'humans'), by: 'mod1', reason: 'Event' });
  assert.deepStrictEqual(person.calls, [['add', 'b', 'r1'], ['add', 'd', 'r1']], 'a member who already has the role is skipped');
  assert.deepStrictEqual([job.done, job.skipped, job.failed, job.finished], [2, 1, 0, true]);

  // temp roles: saved, one per member and role, and kept across a restart
  const first = A.addTemp({ guildId: 'guild1', userId: 'a', roleId: 'r1', mode: 'add', ms: 3600000, by: 'mod1', reason: 'Prize' });
  const second = A.addTemp({ guildId: 'guild1', userId: 'a', roleId: 'r1', mode: 'add', ms: 7200000, by: 'mod1', reason: 'Longer' });
  A.addTemp({ guildId: 'guild1', userId: 'b', roleId: 'r1', mode: 'remove', ms: 60000, by: 'mod1' });
  assert.strictEqual(A.temps('guild1').length, 2, 'a new temp role for the same member and role replaces the old one');
  assert.ok(second.id > first.id && second.endsAt - second.at === 7200000);
  bot('utils/store.js').flush?.();
  fresh(dir); A = bot('utils/autorole.js');
  assert.strictEqual(A.temps('guild1').length, 2, 'temp roles survive a restart');
  assert.ok(bot('utils/store.js').NAMES?.includes('autorole') ?? true);

  // the sweep: only what is due, each put back the way it was
  const calls = [];
  const cached = new Collection([['a', { id: 'a', roles: { cache: new Collection([['r1', true]]), add: async r => calls.push(['add', 'a', r]), remove: async r => calls.push(['remove', 'a', r]) } }],
    ['b', { id: 'b', roles: { cache: new Collection(), add: async r => calls.push(['add', 'b', r]), remove: async r => calls.push(['remove', 'b', r]) } }]]);
  guild.members.cache = cached;
  guild.members.fetch = async id => cached.get(id) || null;
  const client = { user: { id: 'bot1', tag: 'Groovix#0' }, guilds: { cache: new Collection([['guild1', guild]]) } };
  assert.deepStrictEqual(await A.sweep(client, Date.now()), [], 'nothing is due yet');
  const ended = await A.sweep(client, Date.now() + 61000);
  assert.deepStrictEqual(calls, [['add', 'b', 'r1']], 'the role taken for a minute is given back; the two-hour one is left');
  assert.deepStrictEqual(ended.map(e => [e.temp.userId, e.result]), [['b', 'done']]);
  await A.sweep(client, Date.now() + 3 * 3600000);
  assert.deepStrictEqual(calls.at(-1), ['remove', 'a', 'r1']);
  assert.strictEqual(A.temps('guild1').length, 0);
  // a member who left: the timer is cleared quietly
  A.addTemp({ guildId: 'guild1', userId: 'gone', roleId: 'r1', mode: 'add', ms: 60000, by: 'mod1' });
  assert.deepStrictEqual((await A.sweep(client, Date.now() + 61000)).map(e => e.result), ['gone']);
  assert.strictEqual(A.temps('guild1').length, 0);

  const data = bot('commands/autorole.js').data.toJSON();
  assert.deepStrictEqual(data.options.map(o => o.name), ['bulk', 'temp', 'revoke', 'list', 'stop']);
  assert.deepStrictEqual(data.options[0].options.map(o => o.name), ['add', 'remove']);
  assert.deepStrictEqual(data.options[1].options[0].options.map(o => o.name), ['user', 'role', 'duration', 'reason']);
  assert.deepStrictEqual(data.options[0].options[0].options.map(o => o.name), ['target', 'role', 'in_role', 'reason']);
});

test('settings: partner invites may be posted, any other invite is still removed, the XP Exempt role is found by its ID, and nothing but the two secrets is left to fill in', async () => {
  fresh();
  const example = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8').split('\n');
  assert.ok(!example.some(line => /^BACKUP_INVITE_URL=/.test(line)), 'the backup invite is not kept in the settings file');
  for (const line of ['GUILD_ID=100000000000042000', 'ANTIRAID_JOIN_LIMIT=18', 'NITRO_BOOSTER_ROLE_ID=100000000000068000', 'TEMP_NITRO_BOOSTER_ROLE_ID=100000000000177000', 'LEVEL_EXEMPT_ROLE_ID=100000000000123000', 'LINK_ALLOWED_INVITES=https://discord.gg/partner-server-one,https://discord.gg/partner-server-two',
    'PIC_PERMS_ROLE_ID=100000000000077000', 'CMD_ROLE_ID=100000000000078000']) assert.ok(example.includes(line), line);
  const paste = example.filter(line => /^(BOT_TOKEN|TOKEN|CLIENT_SECRET)=/.test(line));
  assert.ok(paste.length >= 2 && example.indexOf(paste.at(-1)) < 40, 'the two values to paste are at the top');
  assert.ok(!example.some(line => /^(PREFIX|COMMAND_PREFIX)=/i.test(line)), 'slash commands only: there is no prefix setting');
  const sources = ['index.js', ...['commands', 'events', 'utils'].flatMap(dir => fs.readdirSync(path.join(ROOT, dir)).filter(f => f.endsWith('.js')).map(f => path.join(dir, f)))];
  for (const file of sources) assert.ok(!/content\.startsWith\(\s*(prefix|PREFIX|['"`][!?.$%&*+~-])/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')), `${file} must not read prefix commands`);

  process.env.LINK_ALLOWED_INVITES = 'https://discord.gg/partner-server-one, partner-server-two';
  const G = bot('events/LinkGuard.js');
  const asked = [];
  const message = text => ({ content: text, embeds: [], guild: { id: 'home' }, client: { fetchInvite: async (code) => { asked.push(code); return { guild: { id: 'elsewhere', name: 'Elsewhere' } }; } } });
  assert.strictEqual(await G.findProblem(message('join https://discord.gg/partner-server-one')), null);
  assert.strictEqual(await G.findProblem(message('discord.gg/partner-server-two is good')), null);
  assert.deepStrictEqual(asked, [], 'an allowed invite is not looked up');
  assert.strictEqual(G.findLink(message('join https://discord.gg/partner-server-one')), null);
  assert.match(await G.findProblem(message('https://discord.gg/someoneelse')), /Invite to another server/);
  delete process.env.LINK_ALLOWED_INVITES;

  process.env.LEVEL_EXEMPT_ROLE_ID = '100000000000123000';
  const L = bot('utils/levels.js');
  const byId = { id: '100000000000123000', name: 'No XP' }; const byName = { id: '9', name: 'XP & Level Exempt' };
  assert.strictEqual(L.exemptRole({ roles: { cache: new Collection([['9', byName], [byId.id, byId]]) } }), byId);
  assert.strictEqual(L.exemptRole({ roles: { cache: new Collection([['9', byName]]) } }), byName, 'a server without that ID falls back to the name');
  delete process.env.LEVEL_EXEMPT_ROLE_ID;
});

// ---- v1.6.6 ----
const chatMessage = (guild, channel, member, content, extra = {}) => {
  const m = { id: extra.id || `${Date.now()}${Math.floor(Math.random() * 1e6)}`, guild, client: guild.client, channelId: channel.id, channel, content, embeds: [], attachments: new Collection(), system: false, webhookId: null,
    mentions: { users: new Collection(), roles: new Collection(), everyone: false }, member, author: { ...member.user, tag: member.id }, deleted: 0, delete: async () => { m.deleted++; }, ...extra };
  return m;
};
const chatMember = (id, roles = [], opts) => { const m = fakeMember(id, roles, opts); m.moderatable = true; m.bannable = true; m.timeouts = []; m.timeout = async (ms) => { m.timeouts.push(ms); }; m.dms = []; m.send = async (p) => { m.dms.push(p); }; return m; };

test('v1.6.6 scam rules: crypto, MrBeast, fake Nitro, money offers and @everyone links are caught; prices, thanks and ordinary chat are not', () => {
  fresh();
  const T = bot('utils/threats.js');
  const msg = (content, o = {}) => ({ content, embeds: [], attachments: new Collection(o.files || []), mentions: { users: new Collection((o.users || []).map(u => [u, {}])), roles: new Collection(), everyone: !!o.everyone } });
  const scams = [
    ['@everyone free crypto airdrop claim now https://x.io', { everyone: true }, /Crypto scam/],
    ['MrBeast is giving away $1000 to everyone, register at beastwin.com with code', {}, /MrBeast/],
    ['hey <@1> I made $5,000 in a week dm me to learn how', { users: ['1'] }, /Money-for-nothing/],
    ['free nitro 3 months steamcommunity.gift/abc', {}, /Nitro/],
    ['Сrypto саsino promo code gives $2500 bonus withdraw instantly casinox.top', {}, /scam/],
    ['giving away my macbook for free, dm me first', {}, /giveaway/],
    ['@here check this out https://bit.ly/x', { everyone: true }, /@everyone or @here/],
    ['i accidentally reported your steam account, message me', { users: ['2'] }, /Account/],
  ];
  for (const [text, o, why] of scams) assert.match(String(T.scamReason(msg(text, o))), why, text);
  const fine = [['anyone want to play gta later?', {}], ['i love bitcoin lol', {}], ['mrbeast new video is crazy', {}], ['free nitro would be nice haha', {}],
    ['<@7> is it $10 a month?', { users: ['7'] }], ['can I pay with a gift card <@7>?', { users: ['7'] }], ['thanks <@9> for the service, 10/10', { users: ['9'] }],
    ['<@7> i paid $20 in a week for nothing', { users: ['7'] }], ['look at this meme', { files: [['a', { name: 'meme.png', size: 5 }]] }]];
  for (const [text, o] of fine) assert.strictEqual(T.scamReason(msg(text, o)), null, text);
});

test('v1.6.6 scams: removed at once, sender timed out for a day, then a week, then banned, and logged in Threat Defence; Owner, Co-Owner, Admin and Moderator are never checked', async () => {
  fresh();
  process.env.MOD_ROLE_IDS = 'modrole'; process.env.THREAT_DEFENCE_CHANNEL_ID = 'defence';
  const LG = bot('events/LinkGuard.js'); const T = bot('utils/threats.js');
  const guild = fakeGuild();
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const general = fakeTextChannel(guild, 'general', 'general');
  const defence = fakeTextChannel(guild, 'defence', 'threat-defence');
  const scam = '@everyone FREE crypto airdrop, claim here https://airdrop.example/claim';
  const mod = chatMember('555555555555555555', ['modrole']);
  for (const text of [scam, 'https://example.com/anything', 'discord.gg/someotherserver']) {
    const m = chatMessage(guild, general, mod, text); await LG.check(m);
    assert.strictEqual(m.deleted, 0, `staff may post it: ${text}`);
  }
  assert.strictEqual(defence.sent.length, 0, 'and nothing is logged about staff');
  assert.deepStrictEqual(mod.timeouts, []);
  const member = chatMember('444444444444444444');
  const first = chatMessage(guild, general, member, scam); await LG.check(first);
  assert.strictEqual(first.deleted, 1, 'the scam is removed');
  assert.deepStrictEqual(member.timeouts, [24 * 3600000], 'timed out for a day');
  assert.match(member.dms[0].embeds[0].toJSON().description, /removed as a scam.*timed out for \*\*1 day\*\*/s);
  assert.strictEqual(general.sent.length, 0, 'the warning is private, nothing is posted in the channel');
  const entry = defence.sent.at(-1).embeds[0];
  assert.strictEqual(entry.title, 'Scam removed');
  assert.match(entry.footer.text, timed('Groovix | Server Defence #001'));
  assert.strictEqual(entry.footer.icon_url, 'https://cdn.test/avatar.png', 'the bot avatar');
  await LG.check(chatMessage(guild, general, member, scam));
  assert.strictEqual(member.timeouts[1], 7 * 24 * 3600000, 'a week the second time');
  await LG.check(chatMessage(guild, general, member, scam));
  assert.strictEqual(guild.bansMade.at(-1).id, '444444444444444444', 'banned the third time');
  assert.match(defence.sent.at(-1).embeds[0].footer.text, timed('Groovix | Server Defence #003'));
  assert.strictEqual(T.strikes('444444444444444444', 'scam'), 3);
  // A hoster is not staff: a scam from a hoster's account is stopped like anyone else's.
  process.env.HOSTER_ROLE_ID = 'hosterrole';
  const hoster = chatMember('666666666666666666', ['hosterrole']);
  const h = chatMessage(guild, general, hoster, scam); await LG.check(h);
  assert.strictEqual(h.deleted, 1);
  delete process.env.MOD_ROLE_IDS; delete process.env.THREAT_DEFENCE_CHANNEL_ID; delete process.env.HOSTER_ROLE_ID;
});

test('v1.6.6 the same message in several channels: every copy removed and the sender timed out; a member who keeps posting links is timed out on the third', async () => {
  fresh();
  process.env.THREAT_DEFENCE_CHANNEL_ID = 'defence';
  const LG = bot('events/LinkGuard.js');
  const guild = fakeGuild();
  guild.client.users = { cache: new Collection(), fetch: async () => null };
  const removed = [];
  const channels = ['c1', 'c2', 'c3'].map((id) => { const ch = fakeTextChannel(guild, id, id); ch.messages.delete = async (mid) => { removed.push(`${id}:${mid}`); }; return ch; });
  fakeTextChannel(guild, 'defence', 'threat-defence');
  const member = chatMember('444444444444444444');
  const picture = () => new Collection([['a1', { name: 'promo.png', size: 4242, contentType: 'image/png' }]]);
  await LG.check(chatMessage(guild, channels[0], member, 'join my server everyone', { id: '9001', attachments: picture() }));
  assert.deepStrictEqual(member.timeouts, [], 'once is fine');
  await LG.check(chatMessage(guild, channels[1], member, 'join my server everyone', { id: '9002', attachments: picture() }));
  assert.deepStrictEqual(member.timeouts, [3600000], 'the same picture in a second channel: timed out for an hour');
  assert.deepStrictEqual(removed.sort(), ['c1:9001', 'c2:9002'], 'both copies are removed');
  const chatty = chatMember('777777777777777777');
  for (const ch of channels) await LG.check(chatMessage(guild, ch, chatty, 'hi'));
  assert.deepStrictEqual(chatty.timeouts, [], 'a short hello in three channels is not an attack');
  for (const ch of channels) await LG.check(chatMessage(guild, ch, chatty, 'is anyone online tonight to help me out'));
  assert.deepStrictEqual(chatty.timeouts, [3600000], 'the same sentence in three channels is');
  const linker = chatMember('888888888888888888');
  for (let i = 0; i < 2; i++) await LG.check(chatMessage(guild, channels[0], linker, `see https://example.com/${i}`));
  assert.deepStrictEqual(linker.timeouts, [], 'two links: warnings only');
  assert.strictEqual(linker.dms.length, 2);
  await LG.check(chatMessage(guild, channels[0], linker, 'and https://example.com/again'));
  assert.deepStrictEqual(linker.timeouts, [600000], 'the third link inside ten minutes: 10 minute timeout');
  delete process.env.THREAT_DEFENCE_CHANNEL_ID;
});

test('v1.6.6 ticket numbers carry on from Ticket Tool, once, with no zeros in front', () => {
  fresh();
  const store = bot('utils/store.js');
  store.write('tickets', { counters: { 'guild1:oldgen': 7, 'guild1:general': 8 }, tickets: { ch1: { type: 'oldgen', number: '0007', name: 'oldgen-bob-0007', ownerId: 'u1' } }, history: [{ type: 'general', number: '0008' }], blacklist: {}, panels: [] });
  const T = bot('utils/tickets.js');
  assert.deepStrictEqual(T.carryOver('guild1'), { oldgen: 598, nextgen: 79, general: 42 }, '591 + 7, 79 + 0, 34 + 8');
  assert.strictEqual(T.getTicket('ch1').number, '598');
  assert.strictEqual(T.getTicket('ch1').name, 'oldgen-bob-598');
  assert.strictEqual(T.carryOver('guild1'), null, 'never added twice');
  assert.strictEqual(T.nextNumber('guild1', 'oldgen'), '599');
  assert.strictEqual(T.nextNumber('guild1', 'nextgen'), '80');
  assert.strictEqual(T.nextNumber('guild1', 'general'), '43');
  assert.strictEqual(T.channelName('oldgen', 'Bob', T.nextNumber('guild1', 'oldgen')), 'oldgen-bob-600');
});

test('v1.6.6 emoji manager role, level-up messages off, bold update headings, verification never waits for approval', async () => {
  fresh();
  delete process.env.LEVEL_UP_MESSAGES; delete process.env.EMOJI_MANAGER_ROLE_IDS;
  const { AuditLogEvent } = require('discord.js');
  const N = bot('utils/antinuke.js');
  const guild = fakeGuild();
  guild.members.cache = new Collection([['emojigg', fakeMember('emojigg', ['100000000000097000'])], ['rogue', fakeMember('rogue', [])]]);
  assert.strictEqual(await N.emojiManager(guild, 'emojigg'), true);
  assert.strictEqual(await N.emojiManager(guild, 'rogue'), false);
  assert.ok(N.EMOJI_WORK.has(AuditLogEvent.EmojiDelete) && N.EMOJI_WORK.has(AuditLogEvent.EmojiCreate) && !N.EMOJI_WORK.has(AuditLogEvent.ChannelDelete), 'only emoji and sticker work is let through');
  for (let i = 0; i < 30; i++) await N.onAuditEntry({ executorId: 'emojigg', action: AuditLogEvent.EmojiDelete, targetId: `e${i}`, changes: [] }, guild);
  assert.strictEqual(guild.bansMade.length, 0, 'thirty emoji deletions by the emoji manager set nothing off');

  const L = bot('utils/levels.js');
  assert.strictEqual(L.announceOn(), false);
  const posts = [];
  guild.channels.cache.set(L.channelId(), { id: L.channelId(), isTextBased: () => true, send: async (p) => { posts.push(p); } });
  assert.strictEqual(await L.announce(guild, fakeMember('111111111111111111'), 5, true), false);
  assert.strictEqual(posts.length, 0, 'no level-up message is posted');

  const U = bot('utils/updates.js');
  for (const entry of bot('data/changelog.json')) {
    const text = U.embedFor(guild.client, entry).toJSON().description;
    for (const line of text.split('\n').slice(1)) assert.match(line, /^- \*\*[^*]+\*\* /, `v${entry.version}: ${line.slice(0, 60)}`);
  }
  const R = bot('utils/recovery.js');
  process.env.VERIFY_APPROVAL = 'required';
  assert.strictEqual(await R.mustApprove(), false);
  assert.strictEqual(R.reachableNow(), false, 'answers at once, without a web check');
  delete process.env.VERIFY_APPROVAL;
});


// ---- v1.6.6 revised: saved controls and retained member history ----
test('protection controls: link count, window and timeout apply immediately and survive a restart', async () => {
  const dir = fresh();
  let C = bot('utils/defenceSettings.js');
  assert.deepStrictEqual(C.set('LINK_TIMEOUT_AT', 2), { before: 3, after: 2 });
  assert.strictEqual(C.set('LINK_STRIKE_MINUTES', 5).after, 5);
  assert.strictEqual(C.set('LINK_TIMEOUT_MINUTES', 17).after, 17);
  let T = bot('utils/threats.js');
  assert.strictEqual(T.linkTimeoutAt(), 2);
  assert.strictEqual(T.linkWindowMinutes(), 5);
  assert.strictEqual(T.strike('test', 'link', 1000000), 1);
  assert.strictEqual(T.strikes('test', 'link', 1000000 + 300001), 0);
  fresh(dir);
  C = bot('utils/defenceSettings.js'); T = bot('utils/threats.js');
  assert.strictEqual(T.linkTimeoutAt(), 2);
  assert.strictEqual(T.linkTimeoutMinutes(), 17);
  const guild = fakeGuild(); const ch = fakeTextChannel(guild, 'general', 'general');
  const member = chatMember('444444444444444444');
  const G = bot('events/LinkGuard.js');
  await G.check(chatMessage(guild, ch, member, 'https://example.com/first'));
  assert.deepStrictEqual(member.timeouts, []);
  await G.check(chatMessage(guild, ch, member, 'https://example.com/second'));
  assert.deepStrictEqual(member.timeouts, [17 * 60000]);
  C.reset('LINK_TIMEOUT_AT');
  assert.strictEqual(T.linkTimeoutAt(), 3);
});

test('protection controls: configurable first, repeat strike and ban strike govern scam actions', async () => {
  fresh();
  const C = bot('utils/defenceSettings.js');
  C.set('SCAM_TIMEOUT_MINUTES', 11); C.set('SCAM_REPEAT_TIMEOUT_MINUTES', 31);
  C.set('SCAM_REPEAT_AT', 3); C.set('SCAM_BAN_AFTER', 4);
  const guild = fakeGuild(); const ch = fakeTextChannel(guild, 'general', 'general');
  const member = chatMember('444444444444444444');
  const T = bot('utils/threats.js');
  for (let i = 0; i < 4; i++) await T.punishScam(chatMessage(guild, ch, member, 'free crypto claim https://example.com'), member, 'Crypto scam');
  assert.deepStrictEqual(member.timeouts, [11 * 60000, 11 * 60000, 31 * 60000]);
  assert.strictEqual(guild.bansMade.length, 1);
  assert.strictEqual(guild.bansMade[0].id, member.id);
});

test('protection controls: invalid, fractional, excessive and decreasing scam durations are refused without changing settings', () => {
  fresh(); const C = bot('utils/defenceSettings.js');
  for (const [key, n] of [['UNKNOWN', 1], ['LINK_TIMEOUT_AT', 1.5], ['LINK_TIMEOUT_MINUTES', 40321], ['SCAM_REPEAT_TIMEOUT_MINUTES', 10]]) {
    const before = C.value(key);
    assert.strictEqual(typeof C.set(key, n).error, 'string');
    assert.strictEqual(C.value(key), before);
  }
  assert.strictEqual(C.set('SCAM_BAN_AFTER', 0).after, 0);
  assert.strictEqual(C.set('LINK_TIMEOUT_AT', 0).after, 0);
  assert.strictEqual(C.set('MEME_GUARD_TIMEOUT_MINUTES', 25).after, 25);
  assert.strictEqual(bot('utils/memeGuard.js').timeoutMinutes(), 25);
  C.set('WARN_TIMEOUT_AT', 5); C.set('WARN_TIMEOUT_MINUTES', 20);
  assert.strictEqual(bot('utils/warnings.js').timeoutDue(4), false);
  assert.strictEqual(bot('utils/warnings.js').timeoutDue(5), true);
  assert.strictEqual(bot('utils/warnings.js').timeoutMinutes(), 20);
});

test('/security set: only administrators/owner/operator may change limits and every change has an actor and reason', async () => {
  fresh(); const command = bot('commands/security.js');
  const guild = fakeGuild(); const replies = [];
  const ask = id => ({ guild, user: { id }, member: { permissions: { has: () => false } },
    options: { getSubcommand: () => 'set', getString: key => key === 'setting' ? 'LINK_TIMEOUT_MINUTES' : 'Reduce repeat-link spam', getInteger: () => 23 },
    reply: async p => { replies.push(p); } });
  await command.execute(ask('mod1'));
  assert.strictEqual(bot('utils/threats.js').linkTimeoutMinutes(), 10);
  await command.execute(ask(guild.ownerId));
  assert.strictEqual(bot('utils/threats.js').linkTimeoutMinutes(), 23);
  assert.strictEqual(replies.at(-1).flags, 64);
  const saved = bot('utils/incidents.js').listIncidents(guild.id, { type: 'settings' });
  assert.strictEqual(saved.length, 1);
  assert.strictEqual(saved[0].by, guild.ownerId);
  assert.strictEqual(saved[0].reason, 'Reduce repeat-link spam');
});

test('member history: actual warnings, successful removals, timeouts and bans retain reasons and timestamps after restart', async () => {
  const dir = fresh(); const C = bot('utils/defenceSettings.js');
  bot('utils/protect.js').setSetting('SCAM_GUARD', 'on');
  C.set('LINK_TIMEOUT_AT', 1); C.set('SCAM_BAN_AFTER', 1);
  const guild = fakeGuild(); const ch = fakeTextChannel(guild, 'general', 'general');
  const member = chatMember('444444444444444444');
  const G = bot('events/LinkGuard.js');
  const start = Date.now();
  await G.check(chatMessage(guild, ch, member, 'https://example.com/shop'));
  await G.check(chatMessage(guild, ch, member, 'free crypto airdrop claim https://example.com/bonus'));
  const W = bot('utils/warnings.js');
  const w = W.add(guild.id, member.id, { by: 'mod1', reason: 'Repeated harassment' }).warning;
  await bot('utils/modlog.js').logModeration(guild, { action: 'warn', title: 'Member warned', target: member.user, moderator: { id: 'mod1' }, reason: w.reason, fields: [{ name: 'Warning ID', value: String(w.id) }] });
  bot('utils/incidents.js').flush(); bot('utils/logbook.js').flush();
  fresh(dir);
  const H = bot('utils/memberHistory.js'); const rows = H.list(guild.id, member.id);
  assert.strictEqual(rows.filter(r => r.type === 'removed').length, 2);
  assert.strictEqual(rows.filter(r => r.type === 'warning').length, 2, 'the formal warning is not counted twice');
  assert.strictEqual(rows.filter(r => r.type === 'timeout').length, 1);
  assert.strictEqual(rows.filter(r => r.type === 'ban').length, 1);
  assert.ok(rows.every(r => r.at >= start && r.reason.length > 0));
  assert.strictEqual(H.list(guild.id, 'mod1').length, 0, 'staff acting on someone else is not an offence on their own record');
  assert.strictEqual(H.list('other-guild', member.id).length, 0);
  assert.strictEqual(H.list(guild.id, member.id, { type: 'ban', from: start }).length, 1);
  assert.strictEqual(H.list(guild.id, member.id, { to: start - 1 }).length, 0);
});

test('member history: failed removal and timeout are not recorded as successful actions', async () => {
  fresh(); bot('utils/defenceSettings.js').set('LINK_TIMEOUT_AT', 1);
  const guild = fakeGuild(); const ch = fakeTextChannel(guild, 'general', 'general'); const member = chatMember('444444444444444444');
  member.timeout = async () => { throw new Error('Forbidden'); };
  const msg = chatMessage(guild, ch, member, 'https://example.com/broken');
  msg.delete = async () => { throw new Error('Missing Manage Messages'); };
  await bot('events/LinkGuard.js').check(msg);
  const rows = bot('utils/memberHistory.js').list(guild.id, member.id);
  assert.strictEqual(rows.filter(r => r.type === 'removed').length, 0);
  assert.strictEqual(rows.filter(r => r.type === 'timeout').length, 0);
  assert.strictEqual(rows.filter(r => r.type === 'warning').length, 1);
});

test('member history: manual Discord moderation includes recorded reason, and bot audit echoes are not counted twice', async () => {
  fresh();
  const guild = fakeGuild(); const member = chatMember('444444444444444444');
  await bot('utils/modlog.js').logModeration(guild, { action: 'timeout', title: 'Member timed out', target: member.user, moderator: { id: 'mod1' }, reason: 'Abuse' });
  const L = bot('utils/logbook.js');
  L.record({ guildId: guild.id, group: 'members', type: 'Timeout', n: 1, by: 'mod1', users: [member.id], reason: 'Abuse', actorKnown: true });
  L.record({ guildId: guild.id, group: 'members', type: 'Ban', n: 1, by: 'mod2', users: [member.id], reason: 'Raid attempt', actorKnown: true });
  const H = bot('utils/memberHistory.js');
  assert.strictEqual(H.list(guild.id, member.id, { type: 'timeout' }).length, 1);
  const bans = H.list(guild.id, member.id, { type: 'ban' });
  assert.strictEqual(bans.length, 1); assert.strictEqual(bans[0].reason, 'Raid attempt'); assert.strictEqual(bans[0].by, 'mod2');
});

test('/modhistory: staff-only pagination isolates the requester and rechecks access', async () => {
  fresh(); process.env.MOD_ROLE_IDS = 'modrole';
  const guild = fakeGuild(); const H = bot('utils/warnings.js'); const command = bot('commands/modhistory.js');
  const target = { id: '444444444444444444' };
  for (let i = 0; i < 12; i++) H.add(guild.id, target.id, { by: 'mod1', reason: `Rule violation ${i}`, at: Date.now() + i });
  const replies = []; const updates = [];
  const interaction = { guild, client: guild.client, user: { id: 'mod1' }, member: chatMember('mod1', ['modrole']),
    options: { getUser: () => target, getString: () => null }, reply: async p => { replies.push(p); }, deferReply: async p => { replies.push(p); },
    editReply: async p => { replies.push(p); return { id: 'view1' }; }, update: async p => { updates.push(p); } };
  await command.execute(interaction);
  assert.strictEqual(replies[0].flags, 64);
  assert.strictEqual(replies.at(-1).embeds[0].toJSON().description.includes('violation 11'), true);
  const button = { ...interaction, message: { id: 'view1' }, customId: 'modhistory:next' };
  await command.button(button);
  assert.strictEqual(updates.length, 1);
  assert.strictEqual(updates[0].embeds[0].toJSON().description.includes('violation 6'), true);
  await command.button({ ...button, user: { id: 'mod2' }, member: chatMember('mod2', ['modrole']) });
  assert.strictEqual(updates.length, 1);
  await command.button({ ...button, member: chatMember('ordinary') });
  assert.strictEqual(updates.length, 1);
  delete process.env.MOD_ROLE_IDS;
});


test('scam cleanup removes matching copies only, not unrelated recent messages', async () => {
  fresh(); const T = bot('utils/threats.js');
  const guild = fakeGuild(); const ch = fakeTextChannel(guild, 'general', 'general'); const other = fakeTextChannel(guild, 'other', 'other');
  const deleted = []; ch.messages.delete = async id => { deleted.push(id); }; other.messages.delete = async id => { deleted.push(id); };
  const member = chatMember('444444444444444444');
  const fine = chatMessage(guild, ch, member, 'This was an unrelated ordinary message', { id: 'fine' });
  const copy = chatMessage(guild, ch, member, 'free crypto claim https://example.com/scam', { id: 'copy' });
  T.crossPosted(fine); T.crossPosted(copy);
  const scam = chatMessage(guild, other, member, copy.content, { id: 'scam' });
  await T.punishScam(scam, member, 'Crypto scam');
  assert.deepStrictEqual(deleted, ['copy']);
  assert.strictEqual(scam.deleted, 1);
});


// ---- v1.6.7 ----
test('v1.6.7 settings audit: every change keeps who, when, before and after, survives a restart, and /security audit lists it', async () => {
  const dir = fresh(); let command = bot('commands/security.js');
  const guild = fakeGuild(); const replies = [];
  const ask = (sub, extra = {}) => ({ guild, client: guild.client, user: { id: guild.ownerId, tag: 'owner#0' }, member: { permissions: { has: () => true } },
    options: { getSubcommand: () => sub, getString: key => (key === 'setting' ? 'SCAM_TIMEOUT_MINUTES' : key === 'reason' ? 'Shorter first timeout' : null), getInteger: key => (key === 'value' ? 720 : null), getUser: () => extra.user || null },
    reply: async p => { replies.push(p); } });
  const before = Date.now();
  await command.execute(ask('set'));
  let A = bot('utils/settingsAudit.js');
  let rows = A.list({ guildId: guild.id });
  assert.strictEqual(rows.length, 1);
  assert.deepStrictEqual([rows[0].key, rows[0].before, rows[0].after, rows[0].by, rows[0].reason], ['SCAM_TIMEOUT_MINUTES', '1440', '720', guild.ownerId, 'Shorter first timeout']);
  assert.ok(rows[0].at >= before && rows[0].at <= Date.now());
  // The same value again changes nothing, so nothing is written.
  await command.execute(ask('set'));
  assert.strictEqual(A.list().length, 1);

  // Anti-raid changes are kept in the same log.
  const raid = bot('commands/antiraid.js');
  await raid.execute({ guild, user: { id: 'admin2', tag: 'admin2#0' }, member: { permissions: { has: () => true } },
    options: { getSubcommand: () => 'set', get: name => (name === 'join_limit' ? { value: 25 } : null) }, reply: async p => { replies.push(p); } });
  fresh(dir); A = bot('utils/settingsAudit.js'); command = bot('commands/security.js');
  rows = A.list({ guildId: guild.id });
  assert.deepStrictEqual(rows.map(r => [r.area, r.before, r.after, r.by]), [['Anti-raid', '18 joins', '25 joins', 'admin2'], ['Protection limits', '1440', '720', guild.ownerId]]);
  assert.strictEqual(A.list({ by: 'admin2' }).length, 1);
  assert.ok(bot('utils/store.js').NAMES.includes('settingsaudit'), 'the audit log is part of the backup');

  await command.execute(ask('audit'));
  const shown = replies.at(-1).embeds[0].toJSON();
  assert.strictEqual(replies.at(-1).flags, 64);
  assert.match(shown.description, /`1440` → `720`/);
  assert.match(shown.description, /`18 joins` → `25 joins`/);
  assert.match(shown.description, new RegExp(`<@${guild.ownerId}>`));
  assert.match(shown.description, /Reason: Shorter first timeout/);
  await command.execute(ask('audit', { user: { id: 'nobody' } }));
  assert.match(replies.at(-1).embeds[0].toJSON().description, /No setting changes/);
});

test('v1.6.7 anti-raid: 18 joins by default; a host still on the old 8 is raised once and noted, a chosen value is kept', () => {
  fresh(); delete process.env.ANTIRAID_JOIN_LIMIT;
  assert.strictEqual(bot('utils/protect.js').CFG.raidJoins(), 18);
  process.env.ANTIRAID_JOIN_LIMIT = '8';
  let P = bot('utils/protect.js');
  assert.deepStrictEqual(P.applyUpdateDefaults('guild1'), ['Anti-raid join limit raised from 8 to 18 joins.']);
  assert.strictEqual(P.CFG.raidJoins(), 18);
  assert.deepStrictEqual(P.applyUpdateDefaults('guild1'), [], 'done once only');
  const rows = bot('utils/settingsAudit.js').list();
  assert.deepStrictEqual([rows.length, rows[0].before, rows[0].after, rows[0].by], [1, '8 joins', '18 joins', null]);
  P.setSetting('ANTIRAID_JOIN_LIMIT', 8);
  assert.deepStrictEqual(P.applyUpdateDefaults('guild1'), []); assert.strictEqual(P.CFG.raidJoins(), 8, 'an admin who sets 8 afterwards keeps it');
  fresh(); process.env.ANTIRAID_JOIN_LIMIT = '12'; P = bot('utils/protect.js');
  assert.deepStrictEqual(P.applyUpdateDefaults('guild1'), []); assert.strictEqual(P.CFG.raidJoins(), 12);
  delete process.env.ANTIRAID_JOIN_LIMIT;
});

test('v1.6.7 home server: other servers get no events, no start-up work and only /recovery; with the home server gone every server counts', () => {
  fresh(); const H = bot('utils/home.js');
  const client = { guilds: { cache: new Collection() } };
  const mk = id => { const g = { id, ownerId: 'o', channels: {}, roles: {}, client }; client.guilds.cache.set(id, g); return g; };
  process.env.GUILD_ID = '111111111111111111';
  const main = mk('111111111111111111'); const backup = mk('222222222222222222');
  assert.deepStrictEqual(H.guilds(client).map(g => g.id), [main.id]);
  assert.strictEqual(H.ignored([{ guild: backup, content: 'hi' }], client), true);
  assert.strictEqual(H.ignored([{ guild: main, content: 'hi' }], client), false);
  assert.strictEqual(H.ignored([{ message: { guild: backup } }, { id: 'u' }], client), true, 'reactions');
  assert.strictEqual(H.ignored([{ id: 'entry' }, backup], client), true, 'audit log entries');
  assert.strictEqual(H.ignored([{ id: 'user-without-server' }], client), false);
  assert.strictEqual(H.ignored([{ guild: backup, commandName: 'recovery' }], client), false);
  assert.strictEqual(H.ignored([{ guild: backup, customId: 'rcv:approve' }], client), false);
  assert.strictEqual(H.ignored([{ guild: backup, commandName: 'ban' }], client), true);
  const all = [{ name: 'ban' }, { name: 'recovery' }];
  assert.deepStrictEqual(H.commandsFor(backup, all).map(c => c.name), ['recovery']);
  assert.strictEqual(H.commandsFor(main, all).length, 2);
  client.guilds.cache.delete(main.id);
  assert.strictEqual(H.isHome(backup), true, 'the home server is gone: a rebuilt server works');
  delete process.env.GUILD_ID;
  // Every command file is a real command: what is loaded is what is counted.
  const files = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.js'));
  for (const f of files) { const c = bot(`commands/${f}`); assert.ok(c.data && c.execute, `${f} is a real command`); }
  assert.strictEqual(files.length, 58);
  // The backup invite needs no settings line, and clearing it in Discord is respected.
  delete process.env.BACKUP_INVITE_URL;
  const R = bot('utils/recovery.js');
  assert.strictEqual(R.backupInvite(), 'https://discord.gg/your-backup-invite');
  R.setBackupInvite(''); assert.strictEqual(R.backupInvite(), '');
});

test('v1.6.7 webhooks: GIFs stay GIFs, links to pictures are read, buttons take a colour and an emoji', async () => {
  fresh(); const W = bot('utils/webhooks.js'); const handler = bot('events/Webhooks.js');
  const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(20)]);
  assert.strictEqual(W.imageFileFor(gif), 'image.gif'); assert.strictEqual(W.imageFileFor(png), 'image.png');
  assert.strictEqual(W.pictureKind(Buffer.from('<html><body>not a picture</body></html>')), null);
  assert.strictEqual(await W.pictureLink('https://cdn.example.com/a/wave.gif?x=1'), 'https://cdn.example.com/a/wave.gif?x=1');
  assert.strictEqual(await W.pictureLink('https://tenor.com/view/wave-123', async () => '<meta property="og:image" content="https://media.tenor.com/abc/wave.gif">'), 'https://media.tenor.com/abc/wave.gif');
  assert.strictEqual(await W.pictureLink('https://example.com/page', async () => '<p>nothing</p>'), null);
  for (const bad of ['http://localhost/a.png', 'http://127.0.0.1/a.gif', 'http://192.168.1.5/a.gif', 'ftp://x.com/a.gif', 'not a link']) assert.strictEqual(await W.pictureLink(bad), null, bad);
  assert.deepStrictEqual(W.buttonEmoji('<a:fire:100000000000075000>'), { id: '100000000000075000', name: 'fire', animated: true });
  assert.deepStrictEqual(W.buttonEmoji('🔥'), { name: '🔥' });
  assert.strictEqual(W.buttonEmoji('hello'), null);

  const guild = fakeGuild();
  const base = { guildId: 'guild1', text: 'Hi', buttonLabel: 'Open a ticket', buttonUrl: 'https://discord.com/channels/1/2' };
  const link = W.buildPayload(guild.client, base).components[0].toJSON().components[0];
  assert.strictEqual(link.style, 5); assert.strictEqual(link.url, base.buttonUrl);
  const green = W.buildPayload(guild.client, { ...base, buttonStyle: 'green', buttonEmoji: '<a:fire:100000000000075000>' }).components[0].toJSON().components[0];
  assert.deepStrictEqual([green.style, green.custom_id, green.url, green.emoji.id, green.emoji.animated], [3, 'whb:open', undefined, '100000000000075000', true]);
  assert.strictEqual(W.buildPayload(guild.client, { ...base, buttonStyle: 'red' }, { preview: true }).components[0].toJSON().components[0].disabled, true);
  for (const [name, style] of [['blue', 1], ['grey', 2], ['red', 4]]) assert.strictEqual(W.buildPayload(guild.client, { ...base, buttonStyle: name }).components[0].toJSON().components[0].style, style);

  // A posted GIF picture keeps its name, the chosen colour and emojis are saved, and the coloured button hands over the link.
  guild.emojis = { cache: new Collection() };
  const { hook } = hookChannel(guild, '100000000000021000', 'news');
  const saved = await W.post(guild.channels.cache.get('100000000000021000'), { ...base, name: 'News', color: 0x5865f2, buttonStyle: 'blue', headline: 'Big' }, { imageData: gif, by: 'staff1' });
  assert.strictEqual(saved.imageFile, 'image.gif');
  assert.strictEqual(hook.posts[0].embeds[0].image.url, 'attachment://image.gif');
  const press = fakeInteraction(guild, 'button', 'whb:open'); press.guildId = 'guild1'; press.message = { id: saved.messageId };
  await handler.execute(press);
  assert.strictEqual(press.shown.flags, 64);
  assert.strictEqual(press.shown.components[0].toJSON().components[0].url, base.buttonUrl);
  const stray = fakeInteraction(guild, 'button', 'whb:open'); stray.guildId = 'guild1'; stray.message = { id: 'preview' };
  await handler.execute(stray);
  assert.match(stray.shown.content, /only the preview/);

  // The form: a headline emoji picked in the command goes in front, and the chosen button look reaches the preview.
  const id = W.hold({ mode: 'create', chosen: { channelId: '100000000000021000', name: 'News', color: 0x5865f2, avatarUrl: null, imageUrl: null, pingRoleId: null, buttonStyle: 'green', buttonEmoji: '🔥', headlineEmoji: '🎉' } });
  const form = fakeInteraction(guild, 'modal', `wh:create:${id}`, { fields: { headline: 'Sale', text: 'Now on', buttonLabel: 'Shop', buttonUrl: 'https://example.com' } });
  await handler.execute(form);
  assert.strictEqual(form.shown.embeds[1].toJSON().description, '## 🎉 Sale\nNow on');
  const shownButton = form.shown.components[0].toJSON().components[0];
  assert.deepStrictEqual([shownButton.style, shownButton.emoji.name, shownButton.disabled], [3, '🔥', true]);
});

test('v1.6.7 links and logs: Pic Perms and listed people may post links; a deleted message shows its author, an animated emoji its GIF', async () => {
  fresh();
  process.env.PIC_PERMS_ROLE_ID = '100000000000077000'; process.env.LINK_EXEMPT_USER_IDS = '555555555555555555';
  let G = bot('events/LinkGuard.js');
  const holder = { id: '1', roles: { cache: new Collection([['100000000000077000', { id: '100000000000077000' }]]) } };
  const plain = { id: '2', roles: { cache: new Collection() } };
  const listed = { id: '555555555555555555', roles: { cache: new Collection() } };
  assert.strictEqual(G.mayPostLinks(holder), true);
  assert.strictEqual(G.mayPostLinks(plain), false);
  assert.strictEqual(G.mayPostLinks(listed), true);
  process.env.PIC_PERMS_LINKS = 'off'; fresh(); G = bot('events/LinkGuard.js');
  assert.strictEqual(G.mayPostLinks(holder), false);
  delete process.env.PIC_PERMS_LINKS; delete process.env.LINK_EXEMPT_USER_IDS; delete process.env.PIC_PERMS_ROLE_ID;

  const source = fs.readFileSync(path.join(ROOT, 'utils/serverlogs.js'), 'utf8');
  assert.match(source, /emoji\.animated \? 'gif' : 'png'/);
  assert.ok(!/setThumbnail\(emoji\.imageURL/.test(source), 'the still default picture link is not used for emojis');
  assert.match(source, /face: message\.author\.id/);
});

// ---------- v1.6.8 ----------
test('v1.6.8 recovery: a rebuild in a spare server changes no setting, an older broken save is put right, and the spare takes over only when the home server is gone', async () => {
  const HOME = '100000000000042000'; const SPARE = '100000000000021000';
  const OLD = '100000000000003000'; const NEW = '100000000000008000';
  // What an older version left behind: a list made in the backup server, which every setting then followed.
  const dir = fresh(); recoveryOff();
  delete process.env.GUILD_ID;
  fs.writeFileSync(path.join(dir, 'recoverymap.json'), JSON.stringify({ guildId: SPARE, map: { [OLD]: NEW }, rebuiltAt: 1 }));
  process.env.UNIT_STAFF_ROLE_IDS = OLD;
  let R = bot('utils/recovery.js');
  assert.strictEqual(R.applyIdMap(), 0, 'a list from another server is not applied before Discord has been asked');
  const fakeRest = ids => ({ get: async () => ids.map(id => ({ id })) });
  let out = await R.settle('token', { rest: fakeRest([HOME, SPARE]) });
  assert.strictEqual(out.use, false); assert.strictEqual(out.spare, SPARE);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, OLD, 'settings still name the home server');
  assert.strictEqual(R.mapId(OLD), OLD);
  assert.deepStrictEqual(R.state().spares[SPARE], { [OLD]: NEW }, 'what was made in the spare server is remembered');
  // Restart: still right, without asking again.
  fresh(dir); R = bot('utils/recovery.js');
  assert.strictEqual(R.applyIdMap(), 0);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, OLD);
  // The home server is lost: the spare takes over on the next start.
  out = await R.settle('token', { rest: fakeRest([SPARE]) });
  assert.strictEqual(out.use, true);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, NEW);
  assert.strictEqual(R.mapId(OLD), NEW);
  // The home server comes back (the bot was only removed for a while): settings return to it.
  out = await R.settle('token', { rest: fakeRest([HOME, SPARE]) });
  assert.strictEqual(out.use, false);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, OLD);
  // A failing check never throws and never swaps anything.
  assert.strictEqual(await R.settle('token', { rest: { get: async () => { throw new Error('offline'); } } }), null);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, OLD);
  // A list made in the home server itself (rebuilt after a nuke) keeps working, also when saved by an older version.
  const dir2 = fresh(); recoveryOff();
  fs.writeFileSync(path.join(dir2, 'recoverymap.json'), JSON.stringify({ guildId: HOME, map: { [OLD]: NEW }, rebuiltAt: 1 }));
  R = bot('utils/recovery.js');
  assert.strictEqual(R.applyIdMap(), 1);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, NEW);
  out = await R.settle('token', { rest: fakeRest([HOME, SPARE]) });
  assert.strictEqual(out.use, true);
  assert.strictEqual(process.env.UNIT_STAFF_ROLE_IDS, NEW);
  delete process.env.UNIT_STAFF_ROLE_IDS;
  // GUILD_ID itself is never rewritten, and the start-up asks Discord before logging in.
  const src = fs.readFileSync(path.join(ROOT, 'utils/recovery.js'), 'utf8');
  assert.match(src, /KEEP_KEYS = new Set\(\[[^\]]*'GUILD_ID'/);
  const index = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  assert.ok(index.indexOf('R.settle(token)') > 0 && index.indexOf('R.settle(token)') < index.indexOf('client.login(token)'), 'settled before logging in');
});

test('v1.6.8 recovery: /recovery rebuild in a spare server makes the layout there and leaves the home settings alone', async () => {
  const HOME = '100000000000042000';
  const dir = fresh(); recoveryOff();
  delete process.env.GUILD_ID;
  const OLD_ROLE = '100000000000006000';
  fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({ guildId: HOME, name: 'Old Gen Services', at: Date.now(), everyone: '0', roles: [{ id: OLD_ROLE, name: 'Moderator', permissions: '0', color: 0 }], channels: [], members: {} }));
  const Snapshot = bot('utils/snapshot.js');
  const snap = Snapshot.latest();
  assert.ok(snap, 'the saved layout is read');
  const R = bot('utils/recovery.js');
  const client = { guilds: { cache: new Collection() } };
  const roles = new Collection();
  const spare = { id: '100000000000021000', client, name: 'Backup', roles: { cache: roles, everyone: { setPermissions: async () => {} }, create: async (o) => { const r = { id: '100000000000010000', ...o }; roles.set(r.id, r); return r; } },
    channels: { cache: new Collection(), create: async () => ({ id: '2' }) }, members: { cache: new Collection(), me: { permissions: { has: () => true, bitfield: 8n }, roles: { highest: { position: 99 } } } } };
  client.guilds.cache.set(HOME, { id: HOME, client }); client.guilds.cache.set(spare.id, spare);
  process.env.UNIT_MOD_ROLE_IDS = OLD_ROLE;
  const out = await R.rebuild(spare);
  assert.strictEqual(out.roles, 1); assert.strictEqual(out.spare, true); assert.strictEqual(out.envKeys, 0);
  assert.strictEqual(process.env.UNIT_MOD_ROLE_IDS, OLD_ROLE, 'the home server keeps its staff role');
  assert.strictEqual(R.mapId(OLD_ROLE), OLD_ROLE);
  assert.strictEqual(R.state().spares[spare.id][OLD_ROLE], '100000000000010000');
  assert.strictEqual(R.plan(spare, snap).roles.length, 0, 'a second run makes nothing twice');
  delete process.env.UNIT_MOD_ROLE_IDS;
});

test('v1.6.8 appeals: one appeal per timeout, a weekly limit, staff approve or deny with a reason, and the timeout is lifted only on approval', async () => {
  fresh();
  delete process.env.APPEALS; delete process.env.APPEAL_LIMIT_PER_WEEK; delete process.env.APPEAL_MIN_LENGTH;
  process.env.APPEALS_CHANNEL_ID = 'appeals1';
  const A = bot('utils/appeals.js');
  const now = Date.now(); const until = now + 3600000;
  assert.match(A.blocked('g', 'u1', 0), /not timed out/);
  assert.strictEqual(A.blocked('g', 'u1', until), null);
  A.noteTimeout('g', 'u1', { until, reason: 'Posting scam links', by: 'mod9' });
  const first = A.create({ guildId: 'g', userId: 'u1', userTag: 'u1#0', until, text: 'I was hacked and did not send that message myself.' });
  assert.strictEqual(first.id, 1); assert.strictEqual(first.reason, 'Posting scam links'); assert.strictEqual(first.givenBy, 'mod9');
  assert.match(A.blocked('g', 'u1', until), /already sent appeal \*\*#1\*\*/);
  assert.strictEqual(A.close(1, 'denied', { by: 'mod1', note: 'Not convincing' }).status, 'denied');
  assert.strictEqual(A.close(1, 'approved', { by: 'mod2' }), null, 'an answered appeal cannot be answered again');
  assert.match(A.blocked('g', 'u1', until), /One appeal per timeout/);
  // New timeouts may be appealed, up to the weekly limit.
  A.create({ guildId: 'g', userId: 'u1', until: until + 1, text: 'x'.repeat(30) });
  A.create({ guildId: 'g', userId: 'u1', until: until + 2, text: 'x'.repeat(30) });
  assert.match(A.blocked('g', 'u1', until + 3), /limit/);
  assert.strictEqual(A.blocked('g', 'u2', until), null, 'another member is not affected');
  process.env.APPEALS = 'off'; assert.match(A.blocked('g', 'u2', until), /switched off/); delete process.env.APPEALS;
  // Saved, part of the backup, and still there after a restart.
  assert.ok(bot('utils/store.js').NAMES.includes('appeals'));
  A.reset(); assert.strictEqual(A.get(1).note, 'Not convincing');

  // The full flow with fake Discord objects.
  const sentToStaff = []; const dms = []; const logged = [];
  const client = { user: { id: 'bot1', displayAvatarURL: () => 'https://cdn.test/avatar.png' }, guilds: { cache: new Collection() } };
  const member = { id: 'u5', user: { id: 'u5', tag: 'u5#0', bot: false }, client, communicationDisabledUntilTimestamp: until, timeoutCalls: [],
    send: async (m) => { dms.push(m); }, displayAvatarURL: () => 'https://cdn.test/u5.png',
    timeout: async (ms, reason) => { member.timeoutCalls.push({ ms, reason }); member.communicationDisabledUntilTimestamp = null; } };
  const staffMessage = { id: 'm1', edits: [], edit: async (p) => { staffMessage.edits.push(p); } };
  const channel = { id: 'appeals1', isTextBased: () => true, send: async (p) => { sentToStaff.push(p); return staffMessage; }, messages: { fetch: async () => staffMessage } };
  const guild = { id: '100000000000042000', name: 'Old Gen Services', ownerId: 'owner1', client, channels: { cache: new Collection([['appeals1', channel]]) },
    members: { cache: new Collection([['u5', member]]), fetch: async () => member, me: { id: 'bot1' } }, roles: { everyone: { id: 'g' }, cache: new Collection() } };
  member.guild = guild; client.guilds.cache.set(guild.id, guild);
  bot('utils/modlog.js').logModeration = async (g, o) => { logged.push(o); };
  const json = p => JSON.parse(JSON.stringify(p));

  // 1. The timeout: one private message with the reason and an Appeal button, not repeated for the same timeout.
  assert.strictEqual(await A.offer(member, { reason: 'Spamming the chat', by: 'mod9' }), 'dm');
  assert.strictEqual(await A.offer(member, {}), 'told');
  assert.strictEqual(dms.length, 1);
  const offer = json(dms[0]);
  assert.match(offer.embeds[0].description, /Spamming the chat/);
  assert.match(offer.embeds[0].footer.text, timed('Groovix | Appeals'));
  assert.strictEqual(offer.components[0].components[0].custom_id, `appeal:open:${guild.id}`);
  // 2. The button opens the form; the form posts the appeal for staff.
  const it = (userId, extra = {}) => { const i = { client, user: { id: userId, tag: `${userId}#0` }, replies: [], modals: [], reply: async (p) => { i.replies.push(p); }, showModal: async (m) => { i.modals.push(m); },
    deferReply: async () => { i.deferred = true; }, editReply: async (p) => { i.replies.push(p); }, ...extra }; return i; };
  const press = it('u5'); await A.start(press, guild.id);
  assert.strictEqual(json(press.modals[0]).custom_id, `appeal:form:${guild.id}`);
  const short = it('u5', { fields: { getTextInputValue: () => 'no' } }); await A.submit(short, guild.id);
  assert.match(short.replies[0].content, /at least 20 characters/); assert.strictEqual(sentToStaff.length, 0);
  const form = it('u5', { fields: { getTextInputValue: () => 'My little brother used my account, it will not happen again.' } }); await A.submit(form, guild.id);
  assert.match(form.replies[0].content, /Appeal \*\*#\d+\*\* was sent/);
  const posted = json(sentToStaff[0]);
  const appealId = Number(/#(\d+)/.exec(posted.embeds[0].title)[1]);
  assert.deepStrictEqual(posted.components[0].components.map(c => [c.label, c.disabled === true]), [['Approve', false], ['Deny', false], ['History', false]]);
  const fieldsOf = e => Object.fromEntries(e.fields.map(f => [f.name, f.value]));
  assert.match(fieldsOf(posted.embeds[0])['Their explanation'], /little brother/);
  assert.strictEqual(fieldsOf(posted.embeds[0])['Reason for the timeout'], 'Spamming the chat');
  assert.match(fieldsOf(posted.embeds[0])['Timed out by'], /mod9/);
  const again = it('u5'); await A.start(again, guild.id);
  assert.match(again.replies[0].content, /already sent appeal/); assert.strictEqual(again.modals.length, 0);
  // 3. Only staff answer; a reason is required; denying leaves the timeout.
  const staff = { id: 'owner1', permissions: { has: () => true }, roles: { cache: new Collection() } };
  const plain = { id: 'u7', permissions: { has: () => false }, roles: { cache: new Collection() } };
  const nosy = it('u7', { guild, member: plain }); await A.askDecision(nosy, 'approve', appealId);
  assert.match(nosy.replies[0].content, /answered by staff/); assert.strictEqual(nosy.modals.length, 0);
  const forged = it('u7', { guild, member: plain, fields: { getTextInputValue: () => 'let me out' } }); await A.decide(forged, 'approve', appealId);
  assert.match(forged.replies[0].content, /answered by staff/); assert.strictEqual(member.timeoutCalls.length, 0);
  const ask = it('owner1', { guild, member: staff }); await A.askDecision(ask, 'deny', appealId);
  assert.strictEqual(json(ask.modals[0]).custom_id, `appeal:decide:deny:${appealId}`);
  const deny = it('owner1', { guild, member: staff, fields: { getTextInputValue: () => 'Third time this month' } }); await A.decide(deny, 'deny', appealId);
  assert.match(deny.replies[0].content, /denied: the timeout stays/);
  assert.strictEqual(member.timeoutCalls.length, 0, 'a denied appeal never touches the timeout');
  assert.strictEqual(A.get(appealId).status, 'denied');
  assert.strictEqual(logged[0].reason, 'Third time this month'); assert.strictEqual(logged[0].moderator.id, 'owner1');
  assert.ok(json(staffMessage.edits[0]).components[0].components.slice(0, 2).every(c => c.disabled === true), 'Approve and Deny are switched off once answered');
  assert.match(json(dms[1]).embeds[0].title, /denied/); assert.match(json(dms[1]).embeds[0].description, /Third time this month/);
  const late = it('owner1', { guild, member: staff }); await A.askDecision(late, 'approve', appealId);
  assert.match(late.replies[0].content, /already closed/);
  // 4. A new timeout, approved: the timeout is lifted, logged and the member told.
  member.communicationDisabledUntilTimestamp = until + 60000;
  await A.offer(member, { reason: 'Link spam', by: 'mod9' });
  const form2 = it('u5', { fields: { getTextInputValue: () => 'That link was to the official Xbox support page.' } }); await A.submit(form2, guild.id);
  const id2 = Number(/#(\d+)/.exec(form2.replies[0].content)[1]);
  const approve = it('owner1', { guild, member: staff, fields: { getTextInputValue: () => 'Checked the link, it was fine' } }); await A.decide(approve, 'approve', id2);
  assert.match(approve.replies[0].content, /approved: the timeout is lifted/);
  assert.strictEqual(member.timeoutCalls.length, 1); assert.strictEqual(member.timeoutCalls[0].ms, null);
  assert.match(member.timeoutCalls[0].reason, /Appeal #\d+ approved: Checked the link/);
  assert.strictEqual(logged[1].action, 'untimeout');
  assert.match(json(dms[dms.length - 1]).embeds[0].title, /approved/);
  // 5. A timeout that ends first closes its appeal without a decision.
  member.communicationDisabledUntilTimestamp = until + 120000;
  const form3 = it('u5', { fields: { getTextInputValue: () => 'Please look at this one too, thank you.' } }); await A.submit(form3, guild.id);
  const id3 = Number(/#(\d+)/.exec(form3.replies[0].content)[1]);
  member.communicationDisabledUntilTimestamp = null;
  await A.onTimeoutGone(member);
  assert.strictEqual(A.get(id3).status, 'ended');
  delete process.env.APPEALS_CHANNEL_ID;
});

test('v1.6.8 appeals: /appeal is for private chats only, /appeals is a staff command, and the version notes name both', () => {
  fresh();
  const appeal = bot('commands/appeal.js');
  assert.strictEqual(appeal.dmOnly, true);
  assert.deepStrictEqual(appeal.data.toJSON().contexts, [1], 'private chat with the bot only');
  const appeals = bot('commands/appeals.js');
  assert.deepStrictEqual(appeals.data.toJSON().options.map(o => o.name), ['list', 'view', 'channel']);
  assert.strictEqual(bot('utils/access.js').tierOf('appeals'), 'staff');
  const index = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  assert.match(index, /c\.data\.name !== 'ping' && !c\.dmOnly/, 'a server never lists the private-chat command');
  const entry = bot('data/changelog.json').find(e => e.version === '1.6.8');
  assert.ok(entry && entry.changes.some(c => /Appeals/.test(c)) && entry.changes.some(c => /recovery rebuild/.test(c)));
  for (const c of entry.changes) assert.match(c, /^\*\*[^*]+:\*\* /, 'every line starts with a bold section');
  const envText = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  assert.match(envText, /^APPEALS=on$/m); assert.match(envText, /^APPEALS_CHANNEL_ID=\d+$/m);
});


test('timeout appeals default to Groovix Review Log 100000000000179000 and respect an explicit channel', async () => {
  fresh();
  const previous = process.env.APPEALS_CHANNEL_ID;
  try {
    delete process.env.APPEALS_CHANNEL_ID;
    const A = bot('utils/appeals.js');
    const review = { id: '100000000000179000', isTextBased: () => true };
    const custom = { id: '111111111111111111', isTextBased: () => true };
    const guild = { channels: { cache: new Collection([[review.id, review], [custom.id, custom]]) } };
    assert.strictEqual(A.channelId(), '100000000000179000');
    assert.strictEqual(await A.staffChannel(guild), review);
    process.env.APPEALS_CHANNEL_ID = '';
    assert.strictEqual(await A.staffChannel(guild), review);
    process.env.APPEALS_CHANNEL_ID = custom.id;
    assert.strictEqual(await A.staffChannel(guild), custom);
  } finally {
    if (previous === undefined) delete process.env.APPEALS_CHANNEL_ID;
    else process.env.APPEALS_CHANNEL_ID = previous;
  }
});

// ---------- v1.6.9 ----------
test('v1.6.9 commands: every command passes Discord\'s rules, a doubled option is caught, and one refused command no longer stops the others', async () => {
  fresh();
  const C = bot('utils/commandCheck.js');
  const files = fs.readdirSync(path.join(ROOT, 'commands')).filter(f => f.endsWith('.js'));
  for (const f of files) assert.deepStrictEqual(C.problems(bot(`commands/${f}`).data.toJSON()), [], f);
  // The fault that stopped the sync: /giveaway edit had the option "colour" twice.
  const edit = bot('commands/giveaway.js').data.toJSON().options.find(o => o.name === 'edit');
  assert.strictEqual(edit.options.filter(o => o.name === 'colour').length, 1);
  const good = name => ({ name, description: 'Fine', type: 1, options: [] });
  const doubled = { name: 'broken', description: 'Two of the same', type: 1, options: [{ type: 1, name: 'edit', description: 'x', options: [{ type: 3, name: 'colour', description: 'a' }, { type: 3, name: 'colour', description: 'b' }] }] };
  assert.match(C.problems(doubled)[0], /the option "colour" is there twice/);
  assert.match(C.problems({ name: 'Bad Name', description: 'x' })[0], /name must be/);
  assert.match(C.problems({ name: 'long', description: 'x'.repeat(101) })[0], /1-100 characters/);
  assert.match(C.problems({ name: 'order', description: 'x', options: [{ type: 3, name: 'a', description: 'a' }, { type: 3, name: 'b', description: 'b', required: true }] })[0], /required option must come before/);
  // A command with a fault is left out before anything is sent, and the rest go through.
  const sent = [];
  const rest = { put: async (route, { body }) => { sent.push(body.map(c => c.name)); } };
  const first = await C.sync(rest, '/x', [good('one'), doubled, good('two')], { label: 'Test', key: 'g1' });
  assert.deepStrictEqual([first.ok, first.sent, first.skipped.map(s => s.name)], [true, 2, ['broken']]);
  assert.deepStrictEqual(sent, [['one', 'two']]);
  assert.strictEqual(C.health('g1').level, 'fail'); assert.match(C.health('g1').text, /`\/broken`/);
  // Something only Discord knows about: its answer names the command by its place in the list; the others are sent again.
  let calls = 0;
  const picky = { put: async (route, { body }) => { calls++; if (body.some(c => c.name === 'two')) { const e = new Error('Invalid Form Body'); e.rawError = { errors: { [body.findIndex(c => c.name === 'two')]: { options: { 0: { name: { _errors: [{ code: 'X', message: 'Name already used' }] } } } } } }; throw e; } } };
  const second = await C.sync(picky, '/x', [good('one'), good('two'), good('three')], { label: 'Test', key: 'g2' });
  assert.deepStrictEqual([second.ok, second.sent, calls], [true, 2, 2]);
  assert.match(second.skipped[0].why, /options\.0\.name: Name already used/);
  // A refusal that names nothing is reported in full and never throws.
  const third = await C.sync({ put: async () => { throw new Error('Invalid Form Body\napplication_id: not snowflake'); } }, '/x', [good('one')], { label: 'Test', key: 'g3' });
  assert.strictEqual(third.ok, false); assert.match(third.error, /Invalid Form Body \| application_id/);
  const clean = await C.sync(rest, '/x', [good('one')], { label: 'Test', key: 'g4' });
  assert.strictEqual(clean.ok, true); assert.strictEqual(C.health('g4').level, 'ok'); assert.strictEqual(C.health('nowhere'), null);
  assert.match(fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8'), /require\('\.\/utils\/commandCheck'\)/);
});

test('v1.6.9 appeals channel: the saved choice wins over the settings file, is only tested with a real post, and reset goes back', async () => {
  fresh();
  const previous = process.env.APPEALS_CHANNEL_ID;
  try {
    process.env.APPEALS_CHANNEL_ID = 'envchannel';
    const A = bot('utils/appeals.js');
    const everyone = { id: 'everyone' }; const me = { id: 'bot1' };
    const made = [];
    const channel = (id, { lacks = [], open = false, refuse = false } = {}) => ({
      id, guild: { id: 'g1' }, isTextBased: () => true, isThread: () => false, isVoiceBased: () => false,
      permissionsFor: who => ({ has: flag => (who === me ? !lacks.includes(flag) : open) }),
      send: async (payload) => { if (refuse) throw new Error('Missing Access'); const m = { payload, edited: 0, deleted: false, edit: async () => { m.edited++; }, delete: async () => { m.deleted = true; } }; made.push(m); return m; },
    });
    const guild = { id: 'g1', client: { user: { displayAvatarURL: () => 'https://cdn.discordapp.com/avatars/1/a.png' } }, members: { me }, roles: { everyone, cache: new Collection() }, channels: { cache: new Collection() } };
    assert.strictEqual(A.channelId(), 'envchannel');
    const ok = await A.testChannel(guild, channel('c1'));
    assert.deepStrictEqual([ok.ok, ok.steps, ok.missing], [true, ['posted a message with buttons', 'changed it', 'removed it'], []]);
    const row = made[0].payload.components[0].toJSON().components;
    assert.deepStrictEqual(row.map(c => [c.label, c.disabled]), [['Approve', true], ['Deny', true], ['History', true]]);
    assert.match(made[0].payload.embeds[0].toJSON().footer.text, timed('Groovix | Appeals'));
    assert.ok(made[0].edited === 1 && made[0].deleted, 'the test message is changed and then removed');
    const blind = await A.testChannel(guild, channel('c2', { lacks: ['SendMessages', 'EmbedLinks'] }));
    assert.deepStrictEqual([blind.ok, blind.missing], [false, ['Send Messages', 'Embed Links']]);
    assert.strictEqual(made.length, 1, 'nothing is posted without permission');
    const refused = await A.testChannel(guild, channel('c3', { refuse: true }));
    assert.strictEqual(refused.ok, false); assert.match(refused.error, /Missing Access/);
    assert.deepStrictEqual((await A.testChannel(guild, channel('c4', { open: true }))).seenBy, ['@everyone']);
    assert.match((await A.testChannel(guild, { id: 'x', guild: { id: 'other' }, isTextBased: () => true })).error, /not a text channel in this server/);
    // The saved choice wins, survives a restart, and reset goes back to the settings file.
    assert.deepStrictEqual(A.setChannel({ id: 'c1' }), { before: 'envchannel', after: 'c1' });
    A.reset(); assert.strictEqual(A.channelId(), 'c1'); assert.strictEqual(A.savedChannelId(), 'c1');
    assert.deepStrictEqual(A.setChannel(null), { before: 'c1', after: 'envchannel' });
    const sub = bot('commands/appeals.js').data.toJSON().options.find(o => o.name === 'channel');
    assert.deepStrictEqual(sub.options.map(o => [o.name, !!o.required]), [['channel', false], ['reset', false], ['reason', false]]);
    assert.ok(bot('commands/security.js').data.toJSON().options.find(o => o.name === 'audit').options.find(o => o.name === 'area').choices.some(c => c.value === 'Appeals'));
    const entry = bot('data/changelog.json').find(e => e.version === '1.6.9');
    assert.ok(entry.changes.some(c => /\/appeals channel/.test(c)) && entry.changes.some(c => /giveaway edit/.test(c)));
    for (const c of entry.changes) assert.match(c, /^\*\*[^*]+:\*\* /, 'every line starts with a bold section');
  } finally {
    if (previous === undefined) delete process.env.APPEALS_CHANNEL_ID; else process.env.APPEALS_CHANNEL_ID = previous;
  }
});

test('v1.6.9 revised tickets: each hoster group handles only its service, while staff and Ticket Support handle all three', async () => {
  fresh();
  const T = bot('utils/tickets.js');
  const member = roles => ({ id: 'm1', permissions: { has: () => false }, roles: { cache: new Collection(roles.map(id => [id, { id }])) } });
  for (const [roles, expected] of [[T.CFG.oldGen(), [true, false, false]], [T.CFG.nextGen(), [false, true, false]], [[], [false, false, false]]]) {
    assert.deepStrictEqual(['oldgen', 'nextgen', 'general'].map(type => T.isHosterFor(member(roles), type)), expected);
  }
  for (const role of [...T.CFG.staff(), ...T.CFG.senior()]) {
    assert.deepStrictEqual(['oldgen', 'nextgen', 'general'].map(type => T.isHosterFor(member([role]), type)), [true, true, true]);
  }
  const event = bot('events/Tickets.js');
  for (const type of ['oldgen', 'nextgen', 'general']) {
    T.save({ tickets: { c1: { type, ownerId: 'customer', closed: false } } });
    const stranger = type === 'nextgen' ? member(T.CFG.oldGen()) : member(T.CFG.nextGen());
    for (const action of ['close', 'confirm', 'reason:completed', 'transcript', 'reopen', 'delete', 'manage', 'status:completed']) {
      let refused = false;
      await event.execute({ guild: { id: 'guild1' }, customId: `tk:${action}`, channelId: 'c1', channel: {}, member: stranger, user: { id: 'stranger' }, isButton: () => true, isUserSelectMenu: () => false, isModalSubmit: () => false, reply: async payload => { refused = /Only staff/.test(payload.content); } });
      assert.strictEqual(refused, true, `${type}: wrong-service hoster must be refused ${action}`);
      assert.strictEqual(T.getTicket('c1').closed, false);
    }
  }
});

test('v1.6.9 revised ticket access: new tickets grant only the matching hosters and all staff roles', () => {
  fresh(); const T = bot('utils/tickets.js'); const guild = fakeGuild();
  for (const id of [...T.CFG.staff(), ...T.CFG.senior(), ...T.CFG.oldGen(), ...T.CFG.nextGen()]) guild.roles.cache.set(id, { id });
  for (const type of ['oldgen', 'nextgen', 'general']) {
    const rules = T.ticketOverwrites(guild, { id: 'customer' }, type);
    for (const id of [...T.CFG.staff(), ...T.CFG.senior()]) assert.ok(rules.find(o => o.id === id).allow.includes(T.P.ViewChannel));
    for (const [group, service] of [[T.CFG.oldGen(), 'oldgen'], [T.CFG.nextGen(), 'nextgen']]) {
      for (const id of group) {
        const rule = rules.find(o => o.id === id);
        if (type === service) assert.ok(rule.allow.includes(T.P.SendMessages));
        else assert.ok(rule.deny.includes(T.P.ViewChannel) && rule.deny.includes(T.P.SendMessages));
      }
    }
  }
});

test('v1.6.9 revised ticket repair: customer and added-member permissions survive, including closed restrictions', async () => {
  fresh(); const T = bot('utils/tickets.js'); const guild = fakeGuild();
  for (const id of [...T.CFG.staff(), ...T.CFG.senior(), ...T.CFG.oldGen(), ...T.CFG.nextGen()]) guild.roles.cache.set(id, { id });
  const customer = { id: 'customer', type: 1, allow: 1024n, deny: 2048n };
  const guest = { id: 'guest', type: 1, allow: 3072n, deny: 0n };
  let saved;
  guild.channels.cache.set('c1', { permissionOverwrites: { cache: new Collection([['customer', customer], ['guest', guest], ['wrong', { id: 'wrong', type: 0, allow: 1024n, deny: 0n }]]), set: async rules => { saved = rules; } } });
  T.save({ tickets: { c1: { type: 'oldgen', ownerId: 'customer', closed: true }, missing: { type: 'general' } } });
  assert.strictEqual(await T.repairTicketAccess(guild), 1);
  assert.deepStrictEqual(saved.find(o => o.id === 'customer'), customer);
  assert.deepStrictEqual(saved.find(o => o.id === 'guest'), guest);
  assert.strictEqual(saved.some(o => o.id === 'wrong'), false);
  assert.ok(saved.find(o => o.id === T.CFG.nextGen()[0]).deny.includes(T.P.ViewChannel));
  assert.strictEqual(T.getTicket('c1').closed, true);
});

// ---- v1.7.0 ----
test('v1.7.0 purple: every embed is purple, a picked colour is kept, and EMBED_COLOR changes the house colour', () => {
  fresh();
  const B = bot('utils/branding.js');
  const { EmbedBuilder } = require('discord.js');
  delete process.env.EMBED_COLOR;
  assert.strictEqual(new EmbedBuilder().setColor(0xed4245).setDescription('x').toJSON().color, 0x9b59b6, 'a built-in red becomes purple');
  assert.strictEqual(new EmbedBuilder().setDescription('x').toJSON().color, 0x9b59b6, 'no colour becomes purple');
  assert.strictEqual(B.ownColor(new EmbedBuilder().setColor(0xf1c40f), 0xf1c40f).toJSON().color, 0xf1c40f, 'a picked colour stays');
  assert.strictEqual(B.ownColor(new EmbedBuilder().setColor(0x5865f2), 0x5865f2).toJSON().color, 0x9b59b6, 'the old built-in default is not a pick');
  assert.strictEqual(B.ownColor(new EmbedBuilder().setColor(0x5865f2), null).toJSON().color, 0x9b59b6);
  const blurple = B.picked(0x5865f2);
  assert.strictEqual(B.ownColor(new EmbedBuilder().setColor(blurple), blurple).toJSON().color, blurple, 'Blurple picked on purpose stays blurple');
  process.env.EMBED_COLOR = '#7851A9';
  try { assert.strictEqual(new EmbedBuilder().setDescription('x').toJSON().color, 0x7851a9); } finally { delete process.env.EMBED_COLOR; }
});

test('v1.7.0 ticket analytics: opened, closed, reopened, deleted and blocked attempts are counted per service and per period', () => {
  fresh();
  const S = bot('utils/ticketStats.js');
  assert.ok(bot('utils/store.js').NAMES.includes('ticketstats'), 'analytics are part of the backup');
  S.record('opened', { type: 'oldgen', number: '600', channelId: 'c1', by: 'u1', ownerId: 'u1' });
  S.record('opened', { type: 'nextgen', number: '82', channelId: 'c2', by: 'u2', ownerId: 'u2' });
  S.record('closed', { type: 'oldgen', number: '600', channelId: 'c1', by: 'h1', ownerId: 'u1', reason: 'Order Completed', ms: 30 * 60000 });
  S.record('closed', { type: 'nextgen', number: '82', channelId: 'c2', by: 'h2', ownerId: 'u2', ms: 90 * 60000 });
  S.record('reopened', { type: 'oldgen', number: '600', channelId: 'c1', by: 'h1' });
  S.record('deleted', { type: 'oldgen', number: '600', channelId: 'c1', by: 'h1' });
  S.record('blocked', { type: 'oldgen', number: '600', channelId: 'c1', by: 'h2', action: 'Close' });
  assert.strictEqual(S.record('nonsense', { type: 'oldgen' }), false);
  assert.strictEqual(S.record('opened', {}), false, 'an event without a service is not counted');
  const all = S.summary();
  assert.deepStrictEqual([all.opened, all.closed, all.reopened, all.deleted, all.blocked], [2, 2, 1, 1, 1]);
  assert.strictEqual(all.averageCloseMs, 60 * 60000);
  assert.strictEqual(S.duration(all.averageCloseMs), '1h 0m');
  const old = S.summary({ service: 'oldgen', days: 1 });
  assert.deepStrictEqual([old.opened, old.closed, old.deleted, old.blocked], [1, 1, 1, 1]);
  assert.strictEqual(S.summary({ service: 'general' }).opened, 0);
  const hits = S.recent('blocked');
  assert.strictEqual(hits.length, 1);
  assert.deepStrictEqual([hits[0].by, hits[0].action, hits[0].type, hits[0].number], ['h2', 'Close', 'oldgen', '600']);
  assert.strictEqual(S.recent('blocked', { service: 'nextgen' }).length, 0);
});

test('v1.7.0 ticket analytics: only a hoster of another service counts as a blocked attempt, once a minute, and /ticket has stats periods and blocked', () => {
  fresh();
  const T = bot('utils/tickets.js'); const S = bot('utils/ticketStats.js');
  const { Collection, PermissionsBitField } = require('discord.js');
  const person = (id, roles) => ({ id, guild: null, permissions: new PermissionsBitField(0n), roles: { cache: new Collection(roles.map(r => [r, { id: r }])) } });
  const t = { type: 'oldgen', number: '601', ownerId: 'cust' };
  const nextHoster = person('n1', T.CFG.nextGen()); const oldHoster = person('o1', T.CFG.oldGen()); const customer = person('cust', []);
  assert.strictEqual(T.noteBlocked(nextHoster, t, 'chan1', 'Close'), true, 'a Next Gen hoster on an Old Gen ticket is counted');
  assert.strictEqual(T.noteBlocked(nextHoster, t, 'chan1', 'Close'), false, 'the same press within a minute is counted once');
  assert.strictEqual(T.noteBlocked(nextHoster, t, 'chan1', 'Claim'), true, 'another action is its own attempt');
  assert.strictEqual(T.noteBlocked(oldHoster, t, 'chan1', 'Close'), false, 'the right hoster is not blocked');
  assert.strictEqual(T.noteBlocked(customer, t, 'chan1', 'Close'), false, 'a customer pressing a staff button is not a cross-service attempt');
  assert.strictEqual(S.summary({ service: 'oldgen' }).blocked, 2);
  const options = bot('commands/ticket.js').data.toJSON().options;
  assert.ok(options.some(o => o.name === 'blocked'));
  assert.deepStrictEqual(options.find(o => o.name === 'stats').options.find(o => o.name === 'timeframe').choices.map(c => c.value), ['all', 'today', '7d', '30d']);
});

test('v1.7.0 log channels: the owner\'s own channels are used and none is ever created unless LOG_CHANNELS_CREATE=on', async () => {
  fresh();
  const L = bot('utils/serverlogs.js');
  const { Collection, ChannelType } = require('discord.js');
  let created = 0;
  const text = (id, name, parentId = '100000000000064000') => ({ id, name, parentId, type: ChannelType.GuildText, isTextBased: () => true });
  const guild = { id: 'g1', roles: { everyone: { id: 'g1' } }, members: { me: { id: 'bot1' } }, client: { user: { id: 'bot1' } },
    channels: { cache: new Collection(), create: async (o) => { created++; const ch = text(`made${created}`, o.name); guild.channels.cache.set(ch.id, ch); return ch; } } };
  for (const key of Object.keys(process.env)) if (/^LOG_.*_CHANNEL_ID$/.test(key) || key === 'LOG_CHANNELS_CREATE') delete process.env[key];
  assert.strictEqual(await L.channelFor(guild, 'members'), null, 'nothing found: nothing made');
  assert.strictEqual(created, 0);
  guild.channels.cache.set('100000000000155000', text('100000000000155000', 'fancy-member-logs'));
  assert.strictEqual((await L.channelFor(guild, 'members')).id, '100000000000155000', 'the built-in channel wins whatever it is called');
  process.env.LOG_ROLE_CHANNEL_ID = 'mine';
  guild.channels.cache.set('mine', text('mine', 'my-roles'));
  try { assert.strictEqual((await L.channelFor(guild, 'roles')).id, 'mine', '.env wins over the built-in ID'); } finally { delete process.env.LOG_ROLE_CHANNEL_ID; }
  process.env.LOG_CHANNELS_CREATE = 'on';
  try { assert.strictEqual((await L.channelFor(guild, 'voice')).name, 'voice-logs'); assert.strictEqual(created, 1, 'created only when asked to'); } finally { delete process.env.LOG_CHANNELS_CREATE; }
});

test('v1.7.0 one copy: a second copy on the host waits, and messages this copy did not send are noticed after three', async () => {
  fresh();
  const I = bot('utils/instance.js');
  fs.mkdirSync(path.dirname(I.FILE), { recursive: true });
  fs.writeFileSync(I.FILE, JSON.stringify({ pid: process.ppid, at: Date.now() }));
  assert.ok(I.other(), 'a live copy with another process number is seen');
  const said = [];
  assert.strictEqual(await I.claim({ log: t => said.push(t), wait: 5, tries: 2 }), false, 'the second copy does not start');
  assert.strictEqual(said.length, 1);
  fs.writeFileSync(I.FILE, JSON.stringify({ pid: process.ppid, at: Date.now() - 120000 }));
  assert.strictEqual(I.other(), null, 'a copy that stopped beating is gone');
  assert.strictEqual(await I.claim({ wait: 5 }), true);
  assert.strictEqual(JSON.parse(fs.readFileSync(I.FILE, 'utf8')).pid, process.pid);
  I.release();
  assert.ok(!fs.existsSync(I.FILE));
  assert.ok(!bot('utils/store.js').NAMES.includes('.instance'), 'the lock is not saved data');
  assert.strictEqual(I.health().level, 'ok');
  const warned = [];
  I.noteStranger(t => warned.push(t)); I.noteStranger(t => warned.push(t));
  assert.strictEqual(I.doubled(), false);
  I.noteStranger(t => warned.push(t));
  assert.strictEqual(I.doubled(), true);
  assert.strictEqual(warned.length, 1); assert.match(warned[0], /Reset Token/);
  assert.strictEqual(I.health().level, 'fail');
  const index = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8');
  assert.ok(index.indexOf('instance.claim(') > 0 && index.indexOf('instance.claim(') < index.indexOf('client.login(token)'), 'claimed before logging in');
});

test('v1.7.0 transcripts: every avatar is inside the file, and a picture that cannot be fetched becomes the initial', async () => {
  fresh();
  const T = bot('utils/tickets.js');
  const asked = [];
  T.setAvatarDownload(async (url) => { asked.push(url); if (url.includes('broken')) throw new Error('gone'); return 'data:image/png;base64,QUJD'; });
  const pics = await T.avatarPictures([{ id: 'a', name: 'Alpha', url: 'https://cdn.test/a.png' }, { id: 'a', name: 'Alpha', url: 'https://cdn.test/a.png' }, { id: 'b', name: 'beta', url: 'https://cdn.test/broken.png' }, { id: 'c', name: 'Cee', url: null }]);
  assert.strictEqual(asked.length, 2, 'each person is fetched once');
  assert.strictEqual(pics.get('a'), 'data:image/png;base64,QUJD');
  assert.match(pics.get('b'), /^data:image\/svg\+xml;base64,/);
  assert.match(Buffer.from(pics.get('b').split(',')[1], 'base64').toString(), />B<\/text>/, 'the initial letter stands in');
  assert.match(pics.get('c'), /^data:image\/svg\+xml/);
  const src = fs.readFileSync(path.join(ROOT, 'utils/tickets.js'), 'utf8');
  assert.ok(!/class="av" src="\$\{esc\([a-z.]*displayAvatarURL/.test(src), 'no transcript picture links to Discord');
});

test('v1.7.0 verification: no approval button, only an optional pointer to the Updates channel, and nothing once approved', () => {
  fresh();
  const src = fs.readFileSync(path.join(ROOT, 'utils/verify.js'), 'utf8');
  assert.ok(!src.includes('approvalRow('), 'verifying never shows the Approve button');
  const V = bot('utils/verify.js');
  assert.strictEqual(V.approvalLink(), 'https://discord.com/channels/100000000000042000/100000000000067000/100000000000178000');
  const hint = V.approvalHint({ id: 'm1' });
  assert.ok(hint === '' || (/Optional/.test(hint) && hint.includes(V.approvalLink())));
});

test('v1.7.0 release notes: version, changelog and the new settings', () => {
  assert.strictEqual(require(path.join(ROOT, 'package.json')).version, '1.7.0');
  const entry = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/changelog.json'), 'utf8')).at(-1);
  assert.strictEqual(entry.version, '1.7.0');
  for (const word of [/analytics/i, /purple/i, /log channels/i, /transcript/i, /second copy|two copies/i]) assert.ok(entry.changes.some(c => word.test(c)), String(word));
  const env = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf8');
  for (const key of ['EMBED_COLOR=#9B59B6', 'LOG_CHANNELS_CREATE=off', 'GROOVIX_LOG_CHANNEL_ID=100000000000148000', 'RECOVERY_APPROVAL_LINK=']) assert.ok(env.includes(key), key);
});
