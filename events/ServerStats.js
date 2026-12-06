const {Events}=require('discord.js');
const Stats=require('../utils/serverStats');
module.exports={name:Events.ClientReady,once:true,execute(client) {
  // Initial refresh is ordered in StartupSync. This listener only maintains the counters afterward.
  for (const event of [Events.GuildMemberAdd,Events.GuildMemberRemove]) client.on(event,m=>Stats.schedule(m.guild));
  client.on(Events.GuildMemberUpdate,(_old,m)=>Stats.schedule(m.guild));
  const timer=setInterval(()=>{for(const g of client.guilds.cache.values()) Stats.schedule(g);},Stats.intervalMs);
  timer.unref?.();
}};
