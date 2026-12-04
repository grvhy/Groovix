// Undoing a protective action. Anti-raid bans, spam trap bans, anti-spam timeouts and anti-nuke bans or quarantines
// can be reversed by an admin with /incidents undo. The undo is logged with its reason, and the incident is marked
// so it can never be undone twice.
const { logModeration, auditReason, cleanReason } = require('./modlog');
const { markUndone } = require('./incidents');

const field = (item, name) => String((item.fields || []).find(f => f.name === name)?.value || '');

// What the bot did for this incident: 'ban', 'timeout', 'quarantine', 'kick' (nothing to undo) or null (not a protective action).
function undoKind(item) {
  if (!item) return null;
  if (item.undo && item.undo.kind) return item.undo.kind;
  // Incidents saved before v1.5.5 have no undo details, so they are worked out from what was written down.
  const title = String(item.title || '');
  if (item.type === 'honeypot') return /trapped and banned/i.test(title) ? 'ban' : null;
  if (item.type === 'spam') return /Spam stopped/i.test(title) && field(item, 'Timeout') && !/^Could not/i.test(field(item, 'Timeout')) ? 'timeout' : null;
  if (item.type === 'raid') return /Account banned/i.test(title) ? 'ban' : /Account kicked/i.test(title) ? 'kick' : null;
  if (item.type === 'nuke') {
    const done = field(item, 'Action taken');
    return /^Banned/i.test(done) ? 'ban' : /^All roles removed/i.test(done) ? 'quarantine' : /^Kicked/i.test(done) ? 'kick' : null;
  }
  return null;
}
const canUndo = item => !!item && !item.undone && !!item.userId && ['ban', 'timeout', 'quarantine'].includes(undoKind(item));

// Reverses what the bot did. Returns { ok, message }. `moderator` is the user who asked.
async function undoIncident(guild, item, moderator, reasonText) {
  if (!item) return { ok: false, message: 'There is no incident with that number.' };
  if (item.undone) return { ok: false, message: `Incident #${item.id} was already undone by <@${item.undone.by}> <t:${Math.floor(item.undone.t / 1000)}:R>.` };
  const kind = undoKind(item);
  if (kind === 'kick') return { ok: false, message: `Incident #${item.id} was a kick. A kick can't be undone: the person can simply join again with the invite link.` };
  if (!kind || !item.userId) return { ok: false, message: `Incident #${item.id} is not a protective action I can undo. Bans and timeouts given by staff are lifted with \`/unban\` and \`/untimeout\`.` };

  const reason = cleanReason(reasonText);
  const audit = auditReason(moderator, reason, `Undo of incident #${item.id}`);
  const done = [];
  const notes = [];

  if (kind === 'ban') {
    const error = await guild.bans.remove(item.userId, audit).then(() => null).catch(e => e);
    if (error && error.code !== 10026) return { ok: false, message: `I could not unban <@${item.userId}>: ${error.message}. I need the Ban Members permission.` };
    done.push(error ? 'They were no longer banned' : 'Unbanned');
  } else {
    const member = await guild.members.fetch(item.userId).catch(() => null);
    if (!member) return { ok: false, message: `<@${item.userId}> is no longer in the server, so there is nothing to give back.` };
    const lifted = await member.timeout(null, audit).then(() => true).catch(() => false);
    if (lifted) done.push('Timeout removed'); else notes.push('I could not remove the timeout (their role is above mine).');
    if (kind === 'quarantine') {
      const wanted = Array.isArray(item.undo?.roles) ? item.undo.roles : [];
      const given = []; const missed = [];
      for (const id of wanted) {
        const role = guild.roles.cache.get(id);
        if (!role) { missed.push(id); continue; }
        const ok = await member.roles.add(id, audit).then(() => true).catch(() => false);
        (ok ? given : missed).push(id);
      }
      if (given.length) done.push(`Roles given back: ${given.map(id => `<@&${id}>`).join(' ')}`);
      if (missed.length) notes.push(`${missed.length} role${missed.length === 1 ? '' : 's'} could not be given back (deleted, or above my role).`);
      if (!wanted.length) notes.push('The roles they had were not recorded for this incident, so give those back by hand.');
    }
    if (!done.length) return { ok: false, message: notes.join(' ') };
  }

  markUndone(guild.id, item.id, { by: moderator.id, byTag: moderator.tag || null, reason });
  await logModeration(guild, {
    action: 'undo', title: `Protective action undone: incident #${item.id}`, emoji: '↩️', color: 0x57f287,
    targetId: item.userId, target: item.userTag ? { id: item.userId, tag: item.userTag } : undefined, moderator, reason,
    fields: [{ name: 'Undone', value: done.join('\n'), inline: false }, ...(notes.length ? [{ name: 'Still to do', value: notes.join('\n'), inline: false }] : [])],
  });
  return { ok: true, message: `↩️ Incident #${item.id} undone for <@${item.userId}>.\n${[...done, ...notes].join('\n')}` };
}

module.exports = { undoKind, canUndo, undoIncident };
