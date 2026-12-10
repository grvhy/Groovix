// On start-up, in this order: repair the counts from the server, shorten old ticket names, redraw the buttons of open tickets, make sure the server log
// channels exist, close polls and end giveaways that ran out while the bot was off, refresh the invite and rules messages,
// make the level roles, badge emojis and role icons that are missing (nobody is moved in or out of a role), refresh
// the roadmap, leaderboard and self role messages, post the notices (Xbox Enforcement Notice, vouch reminder) once and keep them,
// save the server layout and test the recovery web page, post any update that has not been posted yet, the bio (left alone unless BIO_AUTO=on), read the newest messages of every
// channel into the message memory, then run the health check and report anything that needs fixing.
const { Events } = require('discord.js');
const { botLog } = require('../utils/logger');

module.exports = {
  name: Events.ClientReady,
  once: true,
  async execute(client) {
    for (const guild of require('../utils/home').guilds(client)) {
      const step = async (label, job) => {
        try { const note = await job(); if (note) botLog('INFO', `[${guild.name}] ${note}`); }
        catch (error) { botLog('WARN', `[${guild.name}] ${label} skipped: ${error.message}`); }
      };
      await step('Update defaults', () => require('../utils/protect').applyUpdateDefaults(guild.id).join(' ') || null);
      await step('Timeout appeals', async () => { const n = await require('../utils/appeals').sweep(guild); return n ? `Closed ${n} appeal(s) whose timeout ended while I was offline.` : null; });
      await step('Ticket number check', async () => {
        const carried = require('../utils/tickets').carryOver(guild.id);
        const raised = await require('../utils/tickets').reconcileCounters(guild);
        const names = [...Object.entries(carried || {}).map(([type, n]) => `${type} now counts on from Ticket Tool at #${n}`), ...Object.entries(raised).map(([type, n]) => `${type} continues after #${n}`)];
        return names.length ? `Ticket numbers found in the server: ${names.join(', ')}.` : 'Ticket numbers are in step with the server.';
      });
      await step('Ticket names', async () => {
        const renamed = await require('../utils/tickets').renameOldTickets(guild);
        return renamed ? `Renamed ${renamed} open ticket(s) to the short names.` : null;
      });
      await step('Vouch count check', async () => {
        const r = await require('../utils/vouches').syncFromChannel(guild);
        if (r.mode === 'rebuilt') return `Vouch counts were missing, so I rebuilt them from the vouches channel (${r.added} vouches from ${r.scanned} messages).`;
        if (r.mode === 'caught-up') return r.added ? `Counted ${r.added} vouch(es) posted while I was offline.` : 'Vouch counts are up to date.';
        return null;
      });
      await step('Ticket access', async () => {
        const n = await require('../utils/tickets').repairTicketAccess(guild);
        return n ? `Repaired role access in ${n} ticket channel(s).` : null;
      });
      await step('Ticket buttons', async () => {
        // Open tickets get the newest set of buttons (the Manage button) without anyone having to press something first.
        const T = require('../utils/tickets');
        let done = 0;
        for (const [channelId, t] of Object.entries(T.load().tickets || {})) {
          const ch = !t.closed && guild.channels.cache.get(channelId);
          if (!ch) continue;
          await T.refreshCard(ch); done++;
        }
        const relabelled = await T.relabelClosed(guild);
        return done || relabelled ? `Refreshed the buttons in ${done} open ticket(s)${relabelled ? ` and ${relabelled} closed ticket(s)` : ''}.` : null;
      });
      await step('Hoster role icons',async()=>{const H=require('../utils/hosterIcons');const result=await H.ensureIcons(guild);await H.ensurePanel(guild);return result.failed.join(' ')||null;});
      await step('Server statistics',()=>require('../utils/serverStats').refresh(guild));
      await step('Server log channels', () => require('../utils/serverlogs').ensureChannels(guild));
      await step('Polls', async () => { await require('../utils/polls').sweep(client); return null; });
      await step('Giveaways', async () => { await require('../utils/giveaways').sweep(client); return null; });
      await step('Invite message', () => (guild.channels.cache.has(require('../utils/invite').channelId()) ? require('../utils/invite').ensurePanel(guild) : null));
      await step('Rules message', () => (guild.channels.cache.has(require('../utils/rules').channelId()) ? require('../utils/rules').ensurePanel(guild) : null));
      await step('Updates feed', async () => (guild.channels.cache.has(require('../utils/updates').channelId()) ? (await require('../utils/updates').sync(guild)).note : null));
      await step('Temp roles', async () => { const ended = await require('../utils/autorole').sweep(client); return ended.length ? `Temp roles: ended ${ended.length} that ran out while I was offline.` : null; });
      await step('Perk roles', () => require('../utils/perks').ensure(guild));
      await step('Level roles and badges', async () => {
        const Levels = require('../utils/levels');
        if (!Levels.enabled()) return 'Levels are switched off (LEVELS=off).';
        const roles = (process.env.LEVEL_ROLES_AUTO || 'on').trim().toLowerCase() === 'off' ? { created: [], failed: [] } : await Levels.ensureRoles(guild);
        const emojis = await Levels.ensureEmojis(guild);
        const fresh = await Levels.refreshBadges(guild); // first, so each role icon is set once
        // Second look: a badge the swap could not put back is made again, so the roadmap never shows a gap.
        const repaired = await Levels.repairBadges(guild);
        emojis.added.push(...repaired.added); emojis.own.push(...repaired.own);
        emojis.failed = repaired.failed.length ? repaired.failed : repaired.missing.map(level => `${level}: no badge emoji yet`);
        const icons = await Levels.ensureIcons(guild, { skip: fresh.done || [] });
        const notes = [];
        if (roles.created.length) notes.push(`created the level role(s) for ${roles.created.join(', ')}`);
        if (emojis.added.length) notes.push(`uploaded the badge emoji(s) for ${emojis.added.join(', ')} to the server`);
        if (emojis.own.length) notes.push(`added the badge emoji(s) for ${emojis.own.join(', ')} to my own collection`);
        if (icons.set.length) notes.push(`put the badge icon on the level role(s) for ${icons.set.join(', ')}`);
        if (!fresh.skipped && fresh.done.length) notes.push(`swapped in the new badge picture(s) for ${fresh.done.join(', ')}`);
        if (fresh.failed.length) notes.push(`could not swap the badge picture(s): ${fresh.failed.join('; ')}`);
        if (roles.failed.length || emojis.failed.length || icons.failed.length) notes.push(`could not make: ${[...roles.failed, ...emojis.failed, ...icons.failed].join('; ')}`);
        return notes.length ? `Levels: ${notes.join('; ')}.` : null;
      });
      await step('Level roadmap', () => (require('../utils/levels').enabled() && guild.channels.cache.has(require('../utils/levels').roadmapChannelId()) ? require('../utils/levelPanels').ensureRoadmap(guild) : null));
      await step('Leaderboard members', () => require('../utils/roster').sync(guild));
      await step('Leaderboard', () => (require('../utils/levels').enabled() && guild.channels.cache.has(require('../utils/levels').leaderboardChannelId()) ? require('../utils/levelPanels').ensureLeaderboard(guild) : null));
      await step('Message counts', () => {
        // Reads the message history once, in the background, for the Messages leaderboard. Start-up does not wait for it.
        const Levels = require('../utils/levels');
        if (!Levels.enabled() || (process.env.LEVELS_MESSAGE_HISTORY || 'on').trim().toLowerCase() === 'off') return null;
        const state = Levels.historyStatus(guild).state;
        if (state === 'done') return null;
        Levels.countHistory(guild).then((r) => { Levels.markBoardDirty(); if (r && r.done && !r.already) botLog('INFO', `[${guild.name}] Message history counted: ${r.messages} messages from ${r.members} members.`); })
          .catch(error => botLog('WARN', `[${guild.name}] Message history count stopped: ${error.message}`));
        return state === 'paused' ? 'Message counts: carrying on reading the message history in the background.' : 'Message counts: reading the message history in the background (once).';
      });
      await step('Reaction counts', () => {
        // Counts every reaction ever left on the server's messages, once, in the background, for the Reactions
        // leaderboard. Nobody's count is ever lowered, and start-up does not wait for it.
        const Levels = require('../utils/levels');
        if (!Levels.enabled() || (process.env.LEVELS_REACTION_HISTORY || 'on').trim().toLowerCase() === 'off' || Levels.reactionsCounted()) return null;
        Levels.importReactions(guild, { perChannel: Infinity, budgetMs: 6 * 60 * 60000 })
          .then((r) => { Levels.markBoardDirty(); botLog('INFO', `[${guild.name}] Reaction history counted: ${r.messages} messages read, ${r.members} members${r.partial ? ' (not finished: carries on at the next start)' : ''}.`); })
          .catch(error => botLog('WARN', `[${guild.name}] Reaction history count stopped: ${error.message}`));
        return 'Reaction counts: reading every reaction in the message history in the background (once).';
      });
      await step('Self roles', () => (guild.channels.cache.has(require('../utils/selfroles').channelId()) ? require('../utils/selfroles').ensureOnStart(guild) : null));
      await step('Server layout', async () => {
        const S = require('../utils/snapshot');
        if (S.enabled() && guild.members.cache.size < guild.memberCount) await guild.members.fetch().catch(() => {}); // who holds which role
        const note = S.save(guild); S.startTimer(client); return note;
      });
      await step('Server recovery', async () => {
        const R = require('../utils/recovery');
        if (!R.enabled()) return null;
        const ok = await R.reachable({ fresh: true });
        return ok ? `Server recovery: the approval page answers at ${R.baseUrl()}; ${R.approvedCount()} member(s) have approved.`
          : `Server recovery: I could not load my own page at ${R.baseUrl()}, so members are verified without the approval step until it answers.`;
      });
      await step('Verification check', () => require('../utils/verifyWatch').scan(guild));
      await step('Notices', async () => { const notes = await require('../utils/notices').ensureAll(guild, { auto: true }); return notes.length ? `Notices: ${notes.join(' ')}` : null; });
      await step('Webhook messages', async () => { await require('../utils/webhooks').refreshAll(guild, { onlyStale: true }); return null; });
      await step('Bio', () => require('../utils/bio').sync(client, guild));
      await step('Message memory', () => require('../utils/messageMemory').backfill(guild));
      await step('Command visibility', async () => { await require('../utils/access').loadOverrides(guild); return null; });
      await step('Health check', () => require('../utils/health').reportOnStart(guild));
    }
  },
};
