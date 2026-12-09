// When a member is timed out (by staff or by the bot) they get a private message with an Appeal button; when the
// timeout ends or is lifted another way, their open appeal is closed (utils/appeals.js). Never throws.
const { Events, AuditLogEvent } = require('discord.js');
const { botLog } = require('../utils/logger');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
// Why and by whom. A timeout given in Discord itself is named by the audit log. One given through the bot (a
// command or a guard) is named by the bot in the audit log, so the entry the bot files for it is read instead.
async function reasonFor(member) {
  const botId = member.client.user.id;
  let hit = null;
  try { hit = await require('../utils/serverlogs').doer(member.guild, AuditLogEvent.MemberUpdate, member.id); } catch { /* reason unknown */ }
  if (hit && hit.by && hit.by !== botId) return { reason: hit.reason || null, by: hit.by };
  const filed = () => {
    try { return require('../utils/incidents').listIncidents(member.guild.id, { userId: member.id }).filter(i => Date.now() - i.t < 20000).sort((a, b) => b.t - a.t)[0] || null; } catch { return null; }
  };
  let entry = filed();
  for (let i = 0; i < 4 && !entry; i++) { await sleep(500); entry = filed(); }
  if (entry) return { reason: entry.reason || ((entry.fields || []).find(f => f.name === 'Reason') || {}).value || entry.title || null, by: entry.by || botId };
  return { reason: hit?.reason || null, by: hit?.by || null };
}

module.exports = {
  name: Events.GuildMemberUpdate,
  async execute(oldMember, newMember) {
    try {
      const A = require('../utils/appeals');
      if (!A.enabled() || !newMember || !newMember.guild || newMember.user?.bot) return;
      const now = Date.now();
      const until = newMember.communicationDisabledUntilTimestamp || 0;
      const before = oldMember && !oldMember.partial ? oldMember.communicationDisabledUntilTimestamp || 0 : null;
      if (until > now) {
        if (before === until) return; // something else about the member changed
        const why = await reasonFor(newMember);
        await A.offer(newMember, why);
      } else if (before === null || before > now) {
        await A.onTimeoutGone(newMember);
      }
    } catch (error) { botLog('WARN', `Appeal offer skipped: ${error.message}`); }
  },
};
