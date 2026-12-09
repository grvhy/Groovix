const {Events}=require('discord.js');
const Stats=require('../utils/serverStats');
module.exports={name:Events.ClientReady,once:true,execute(client) {
  // Initial refresh is ordered in StartupSync. This listener only maintains the counters afterward.
  const Home=require('../utils/home');const go=g=>{if(Home.isHome(g)) Stats.schedule(g);};
  for (const event of [Events.GuildMemberAdd,Events.GuildMemberRemove]) client.on(event,m=>go(m.guild));
  client.on(Events.GuildMemberUpdate,(_old,m)=>go(m.guild));
  const timer=setInterval(()=>{for(const g of Home.guilds(client)) Stats.schedule(g);},Stats.intervalMs);
  timer.unref?.();
}};
