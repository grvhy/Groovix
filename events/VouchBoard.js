const {Events}=require('discord.js');
module.exports={name:Events.InteractionCreate,async execute(i) {
  if (!i.guild || !i.isButton() || !i.customId.startsWith('vlb:')) return;
  const [,per,page]=i.customId.split(':');
  await i.update(await require('../commands/vouchlb').payload(i.guild,{per:Number(per),page:Number(page)}));
}};
