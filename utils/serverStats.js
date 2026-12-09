// Statistics use the five existing channels, not new ones. Count a complete member list (never a partial cache).
// Rename at most once every six minutes per guild, coalescing joins/leaves/role changes, to respect Discord's
// channel-name rate limit. Counts are derived from Discord, not stored member/XP/ticket state.
const {PermissionsBitField}=require('discord.js');
const intervalMs=6*60000;
const categoryId=()=>process.env.STATS_CATEGORY_ID||'100000000000056000';
const definitions=()=>[
  {key:'members',label:'Members',channel:process.env.STATS_MEMBERS_CHANNEL_ID||'100000000000098000'},
  {key:'oldgen',label:'Old Gen Hoster',channel:process.env.STATS_OLD_GEN_CHANNEL_ID||'100000000000096000',role:process.env.OLD_GEN_HOSTER_ROLE_ID||'100000000000043000'},
  {key:'nextgen',label:'Next Gen Hoster',channel:process.env.STATS_NEXT_GEN_CHANNEL_ID||'100000000000099000',role:process.env.NEXT_GEN_HOSTER_ROLE_ID||'100000000000053000'},
  {key:'bots',label:'Bots',channel:process.env.STATS_BOTS_CHANNEL_ID||'100000000000097000'},
  {key:'unverified',label:'Unverified',channel:process.env.STATS_UNVERIFIED_CHANNEL_ID||'100000000000095000',role:process.env.UNVERIFIED_ROLE_ID||'100000000000059000'},
];
function counts(members, defs=definitions()) {
  const all=[...members.values()];
  return Object.fromEntries(defs.map(d=>[d.key,all.filter(m=>d.key==='bots' ? m.user.bot : !m.user.bot && (!d.role || m.roles.cache.has(d.role))).length]));
}
const running=new Set(), pending=new Map(), last=new Map(), failures=new Map();
async function refresh(guild) {
  const defs=definitions();
  if (!guild.channels.cache.has(categoryId()) || !defs.some(d=>guild.channels.cache.has(d.channel))) return false;
  if (running.has(guild.id)) return false;
  running.add(guild.id);
  try {
    // Fetch rejects rather than returning an incomplete count: keep old channel names if Discord cannot answer.
    const all=await guild.members.fetch();
    if (!all || all.size<guild.memberCount) throw new Error('Complete member list unavailable; existing counts retained.');
    const totals=counts(all,defs);
    for (const d of defs) {
      const ch=guild.channels.cache.get(d.channel);
      if (!ch || ch.parentId!==categoryId()) continue;
      const name=`${d.label}: ${totals[d.key]}`;
      if (ch.name!==name) await ch.setName(name,'Groovix server statistics');
    }
    failures.delete(guild.id); return true;
  } catch (e) { failures.set(guild.id,String(e.message)); return false; }
  finally { last.set(guild.id,Date.now()); running.delete(guild.id); }
}
function schedule(guild) {
  if (pending.has(guild.id)) return;
  const delay=Math.max(1000,intervalMs-(Date.now()-(last.get(guild.id)||0)));
  const timer=setTimeout(()=>{pending.delete(guild.id); refresh(guild).catch(()=>{});},delay);
  timer.unref?.(); pending.set(guild.id,timer);
}
function health(guild) {
  if (!guild.channels.cache.has(categoryId())) return [{level:'warn',text:`Server statistics category ${categoryId()} is missing.`}];
  const out=[];
  for (const d of definitions()) {
    const ch=guild.channels.cache.get(d.channel);
    if (!ch) out.push({level:'warn',text:`${d.label} statistics channel ${d.channel} is missing.`});
    else if (ch.parentId!==categoryId()) out.push({level:'warn',text:`${d.label} counter is outside the Server Statistics category; its name is left alone.`});
    else if (!ch.permissionsFor(guild.members.me)?.has(PermissionsBitField.Flags.ManageChannels)) out.push({level:'fail',text:`I need Manage Channels to update ${d.label} statistics.`});
    if (d.role && !guild.roles.cache.has(d.role)) out.push({level:'warn',text:`${d.label} statistics role ${d.role} is missing.`});
  }
  if (failures.has(guild.id)) out.push({level:'warn',text:`Statistics could not update: ${failures.get(guild.id)}`});
  return out.length ? out : [{level:'ok',text:'Five statistics channels ready; human members exclude bots. Counts update within six minutes.'}];
}
module.exports={definitions,categoryId,counts,refresh,schedule,health,intervalMs};
