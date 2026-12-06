// Display and role icons only: this module never creates roles, changes permissions, or changes role members.
const path=require('path'),fs=require('fs'),crypto=require('crypto');
const {EmbedBuilder,PermissionsBitField}=require('discord.js');
const store=require('./store'),B=require('./branding');
const definitions=require('../data/hoster-icons.json');
const channelId=()=>process.env.HOSTER_ROLES_CHANNEL_ID||'100000000000072000';
const key=guild=>`HOSTER_ICONS_${guild.id}`;
const settings=()=>store.read('settings',()=>({}))||{};
function save(guild,state) {const all=settings();all[key(guild)]=state;store.write('settings',all);}
const roleId=d=>{const remap=store.read('recoverymap',()=>({}));return remap?.map?.[d.roleId]||d.roleId;};
const reports=new Map();
async function ensureIcons(guild) {
  const out={set:[],failed:[],unsupported:!guild.features?.includes('ROLE_ICONS')};
  if(out.unsupported){reports.set(guild.id,out);return out;}
  const state=settings()[key(guild)]||{};state.icons=state.icons||{};
  // If both storage and backup were lost, a retained bot-owned panel proves this setup already ran.
  const ch=guild.channels.cache.get(channelId());
  const history=!Object.keys(state.icons).length && ch?.messages?.fetch ? await ch.messages.fetch({limit:50}).catch(()=>null) : null;
  const retained=history?.find(m=>m.author.id===guild.client.user.id && m.embeds.some(e=>e.title==='Hoster Roles'));
  for(const d of definitions) {
    const role=guild.roles.cache.get(roleId(d));
    if(!role){out.failed.push(`${d.name} role is missing.`);continue;}
    const me=guild.members.me;
    if(role.managed || !me?.permissions?.has(PermissionsBitField.Flags.ManageRoles) || me.roles.highest.comparePositionTo(role)<=0){out.failed.push(`I cannot edit ${d.name}; check Manage Roles and role order.`);continue;}
    try {
      const file=fs.readFileSync(path.join(__dirname,'..','assets','hosters',d.file));
      const source=crypto.createHash('sha256').update(file).digest('hex'),old=state.icons[role.id];
      if(old?.source===source && old.icon===role.icon && role.icon)continue;
      if(!old && role.icon && retained?.embeds.some(e=>e.description?.includes(`<@&${role.id}>`))) {state.icons[role.id]={source,icon:role.icon};save(guild,{...settings()[key(guild)],icons:state.icons});continue;}
      await role.setIcon(file,`Groovix: ${d.name} hoster icon`);
      state.icons[role.id]={source,icon:role.icon};save(guild,{...settings()[key(guild)],icons:state.icons});out.set.push(role.id);
    } catch(e){out.failed.push(`${d.name}: ${e.message}`);}
  }
  reports.set(guild.id,out);return out;
}
const panelJobs=new Map();
async function ensurePanel(guild,options={}) {
  if(panelJobs.has(guild.id))return panelJobs.get(guild.id);
  const job=syncPanel(guild,options);panelJobs.set(guild.id,job);
  try{return await job;}finally{panelJobs.delete(guild.id);}
}
async function syncPanel(guild,{onlyIfPosted=false}={}) {
  const channel=guild.channels.cache.get(channelId());
  if(!channel?.isTextBased?.())return null;
  const state=settings()[key(guild)]||{};
  let message=state.panelId ? await channel.messages.fetch(state.panelId).catch(()=>null) : null;
  if(!message && !state.panelId) {
    const history=await channel.messages.fetch({limit:50}).catch(()=>null);
    message=history?.find(m=>m.author.id===guild.client.user.id&&m.embeds.some(e=>e.title==='Hoster Roles'))||null;
  }
  if(!message && (onlyIfPosted || state.panelId))return null; // manually deleted panels stay deleted
  const at=state.panelAt||message?.createdTimestamp||Date.now();
  const embed=new EmbedBuilder().setTitle('Hoster Roles').setColor(0x5865f2)
    .setDescription(definitions.map(d=>`${d.emoji} **${d.name}** — ${require('./mentions').role(roleId(d),guild.id)}`).join('\n'))
    .setFooter(B.footer(guild.client,'Hoster Roles')).setTimestamp(at);
  const json=embed.toJSON(),hash=crypto.createHash('sha256').update(JSON.stringify(json)).digest('hex');
  if(message && state.panelHash===hash)return message;
  const payload={embeds:[embed],allowedMentions:{parse:[]}};
  if(message)await message.edit(payload);else message=await channel.send(payload);
  // Re-read so an icon update cannot overwrite a concurrently refreshed panel (and vice versa).
  save(guild,{...settings()[key(guild)],panelId:message.id,panelAt:at,panelHash:hash});return message;
}
function health(guild) {
  const out=[];
  if(!guild.channels.cache.has(channelId()))out.push({level:'warn',text:`Hoster Roles channel ${channelId()} is missing.`});
  for(const d of definitions)if(!guild.roles.cache.has(roleId(d)))out.push({level:'warn',text:`${d.name} hoster role ${roleId(d)} is missing.`});
  if(!guild.features?.includes('ROLE_ICONS'))out.push({level:'warn',text:'This server does not support custom role icons. The three emojis still appear in the Hoster Roles message; no role members are changed.'});
  for(const text of reports.get(guild.id)?.failed||[])out.push({level:'warn',text});
  return out.length?out:[{level:'ok',text:'Cipher, xbG and XBLX icon setup ready; role members and permissions stay unchanged.'}];
}
module.exports={definitions,channelId,ensureIcons,ensurePanel,health};
