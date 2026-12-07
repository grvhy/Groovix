// Hoster stealth server roles (Cipher, xbG, XBLX): their role icons and the Hoster Roles message.
// Setting up never creates roles, changes permissions or moves members. Members only change through the buttons
// under the message: a hoster presses one to take or give back the role of the stealth server they own, or
// Clear Roles to give all three back. Anyone who is not a hoster is refused.
const path=require('path'),fs=require('fs'),crypto=require('crypto');
const {EmbedBuilder,PermissionsBitField,ActionRowBuilder,ButtonBuilder,ButtonStyle}=require('discord.js');
const store=require('./store'),B=require('./branding');
const definitions=require('../data/hoster-icons.json');
const channelId=()=>process.env.HOSTER_ROLES_CHANNEL_ID||'100000000000074000';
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
    .setDescription([
      '**Hosters:** press a button to show which Stealth Server you use. Press it again to take the role off.',
      '',
      ...definitions.map(d=>`${d.emoji} **${d.name}** — ${require('./mentions').role(roleId(d),guild.id)}`),
      '',
      '**Only pick a Stealth Server you own.** Clear Roles takes all three off.',
    ].join('\n'))
    .setFooter(B.footer(guild.client,'Hoster Roles')).setTimestamp(at);
  const usable=require('./levels').usableEmoji;
  const buttons=definitions.map((d)=>{
    const b=new ButtonBuilder().setCustomId(`hr:${d.name.toLowerCase()}`).setLabel(d.name).setStyle(ButtonStyle.Secondary);
    const emoji=usable(guild,d.emoji,null);
    if(emoji){try{b.setEmoji(emoji);}catch{/* the name alone is enough */}}
    return b;
  });
  buttons.push(new ButtonBuilder().setCustomId('hr:clear').setLabel('Clear Roles').setStyle(ButtonStyle.Danger));
  const row=new ActionRowBuilder().addComponents(buttons);
  const json=embed.toJSON(),hash=crypto.createHash('sha256').update(JSON.stringify([json,row.toJSON()])).digest('hex');
  if(message && state.panelHash===hash)return message;
  const payload={embeds:[embed],components:[row],allowedMentions:{parse:[]}};
  if(message)await message.edit(payload);else message=await channel.send(payload);
  // Re-read so an icon update cannot overwrite a concurrently refreshed panel (and vice versa).
  save(guild,{...settings()[key(guild)],panelId:message.id,panelAt:at,panelHash:hash});return message;
}
// Who may use the buttons: every hoster role (Owner, Co-Owner, Admin, Moderator, Old Gen Hoster, Next Gen Hoster, Ticket Support).
const list=name=>String(process.env[name]||'').split(',').map(x=>x.trim()).filter(Boolean);
const hosterRoles=()=>[...new Set([...list('HOSTER_ROLE_ID'),...list('OLD_GEN_HOSTER_ROLE_ID'),...list('NEXT_GEN_HOSTER_ROLE_ID'),
  ...(list('HOSTER_ROLE_ID').length?[]:['100000000000055000','100000000000068000','100000000000046000','100000000000081000','100000000000038000','100000000000045000','100000000000047000'])])];
function isHoster(member) {
  if(!member)return false;
  if(member.id===member.guild?.ownerId || member.permissions?.has?.(PermissionsBitField.Flags.Administrator))return true;
  return hosterRoles().some(id=>member.roles.cache.has(id));
}
const DANGEROUS=['Administrator','ManageGuild','ManageRoles','ManageChannels','ManageWebhooks','BanMembers','KickMembers','ModerateMembers','ManageMessages','MentionEveryone'].map(n=>PermissionsBitField.Flags[n]);
// Why the bot can't hand a role out, or null when it can.
function blocked(guild,role) {
  if(role.managed || role.id===guild.id)return 'it is managed by Discord or another bot';
  if(DANGEROUS.some(flag=>role.permissions?.has?.(flag)))return 'it carries staff permissions';
  const me=guild.members.me;
  if(!me?.permissions?.has(PermissionsBitField.Flags.ManageRoles))return 'I need the Manage Roles permission';
  if(me.roles.highest.comparePositionTo(role)<=0)return 'it sits above my own role (drag my role above it in Server Settings > Roles)';
  return null;
}
// A button under the Hoster Roles message was pressed. `choice` is a stealth server name or "clear". Returns the reply.
async function toggle(member,choice) {
  const guild=member.guild;
  if(!isHoster(member))return '**Hosters only.** These roles are for hosters who own a Stealth Server.';
  if(choice==='clear') {
    const held=definitions.map(d=>guild.roles.cache.get(roleId(d))).filter(role=>role && member.roles.cache.has(role.id));
    if(!held.length)return 'You have no Stealth Server role to clear.';
    const removed=[];const kept=[];
    for(const role of held){ if(blocked(guild,role)){kept.push(role);continue;} try{await member.roles.remove(role.id,'Hoster Roles: cleared by the hoster');removed.push(role);}catch{kept.push(role);} }
    return [removed.length?`**Cleared:** ${removed.map(r=>`<@&${r.id}>`).join(' ')}`:'',kept.length?`I could not remove ${kept.map(r=>`<@&${r.id}>`).join(' ')}. Check my role is above them.`:''].filter(Boolean).join('\n');
  }
  const d=definitions.find(x=>x.name.toLowerCase()===String(choice).toLowerCase());
  const role=d?guild.roles.cache.get(roleId(d)):null;
  if(!d || !role)return 'That Stealth Server role no longer exists. Ask an admin to check the Hoster Roles setup with `/healthcheck`.';
  const why=blocked(guild,role);
  if(why)return `I can't hand out <@&${role.id}> because ${why}.`;
  if(member.roles.cache.has(role.id)) {
    await member.roles.remove(role.id,'Hoster Roles: taken off by the hoster');
    return `**Removed:** <@&${role.id}>`;
  }
  await member.roles.add(role.id,'Hoster Roles: picked by the hoster');
  return `**Added:** <@&${role.id}>\nOnly keep this role if you own the **${d.name}** Stealth Server.`;
}
function health(guild) {
  const out=[];
  if(!guild.channels.cache.has(channelId()))out.push({level:'warn',text:`Hoster Roles channel ${channelId()} is missing.`});
  for(const d of definitions)if(!guild.roles.cache.has(roleId(d)))out.push({level:'warn',text:`${d.name} hoster role ${roleId(d)} is missing.`});
  if(!guild.features?.includes('ROLE_ICONS'))out.push({level:'warn',text:'This server does not support custom role icons. The three emojis still appear in the Hoster Roles message; no role members are changed.'});
  for(const text of reports.get(guild.id)?.failed||[])out.push({level:'warn',text});
  for(const d of definitions){const role=guild.roles.cache.get(roleId(d));const why=role?blocked(guild,role):null;if(why)out.push({level:'warn',text:`The ${d.name} button can't hand out its role because ${why}.`});}
  return out.length?out:[{level:'ok',text:'Cipher, xbG and XBLX roles, icons and buttons ready. Only hosters can use the buttons.'}];
}
module.exports={definitions,channelId,ensureIcons,ensurePanel,health,toggle,isHoster,hosterRoles,blocked};
