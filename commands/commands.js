/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
require('dotenv').config();
const { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } = require('discord.js');
const { footer } = require('../utils/branding');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('commands')
    .setDescription('Displays a list of available commands.')
	.setDMPermission(false),
  async execute(interaction) {
    await interaction.deferReply();
    const developerBlock = `__***Developer Commands***__
🚫 __**Cmdreload**__
Reloads commands with options to specify.
🚫 __**Errortest**__
Sends a dummy error to the console.
-------------------------\n`;
    
    const adminBlock = `__***Admin Commands***__
⛔ __**Hackban**__
Bans a user who is not in the server by user ID.
⛔ __**Kickrole**__
Kicks all users in a specified role from the server.
⛔ __**Detect**__
Finds bot and suspicious accounts (new, no profile picture, posted dodgy links). Pick accounts, then kick, ban, ban + wipe messages or wipe messages only. \`/detect user\` deals with one account straight away.
⛔ __**Verify**__
\`/verify panel\` posts the verification message, \`/verify lock\` sets the channels so Unverified people only see the verify channel, \`/verify user\` verifies someone by hand, \`/verify emoji\` changes the emoji on the Verify button.
⛔ __**Leveladmin / Selfroles / Notice / Recovery**__
\`/leveladmin\` manages levels. \`/selfroles\` posts the self role messages. \`/notice\` keeps the Xbox notice and vouch reminder. \`/recovery\` rebuilds the server and adds members back.
⛔ __**Antiraid**__
\`/antiraid status\` shows raid mode and the limits. \`/antiraid on\` and \`/antiraid off\` switch raid mode by hand. \`/antiraid set\` changes the join limit, detection window, raid mode length, kick or ban, and minimum account age. \`/antiraid reset\` undoes those changes.
⛔ __**Antinuke**__
\`/antinuke status\` shows the limits, what is watched and who is trusted. \`/antinuke set\` changes the action limit, detection window and quarantine or ban. \`/antinuke trust\` and \`/antinuke untrust\` change who is never touched.
⛔ __**Incidents**__
\`/incidents review\` opens the review panel: filter the server log by user, moderation action and date. \`/incidents export\` sends the full PDF audit report. \`/incidents view\` and \`/incidents stats\` show one incident or the totals. \`/incidents undo\` reverses a protective action: unbans, removes the timeout or gives roles back.
⛔ __**Honeypot**__
\`/honeypot panel\` posts the spam trap message, \`/honeypot emoji\` sets the Groovix Shield emoji, \`/honeypot status\` shows how many accounts were trapped.
⛔ __**Healthcheck**__
Tests my permissions, role order, verification channels and saved data, and lists what needs fixing.
⛔ __**Rules**__
\`/rules edit\`, \`/rules add\`, \`/rules remove\` and \`/rules text\` change the rules message from Discord. \`/rules panel\` posts a fresh copy and \`/rules reset\` puts the original wording back.
⛔ __**Webhook**__
\`/webhook create\` posts a branded message (colour, headline, avatar, picture, button, custom emojis). \`/webhook edit\` and \`/webhook delete\` change or remove it. Create and edit show a preview first.
⛔ __**Counts**__
\`/counts check\` compares the saved vouch counts and ticket numbers with the server and corrects mismatches. \`/counts undo\` puts the last correction back. \`/counts history\` shows who corrected what. \`/counts export\` sends the full count correction PDF. \`/counts backupcheck\` tests backups without changing live data.
-------------------------\n`;
    
    const staffBlock = `__***Staff Commands***__
⚠️ __**Ban**__
Bans a user. Add a reason: it is saved and posted in the server logs.
⚠️ __**Embedcreator**__
An interactive JSON embed creator. Edit all fields of an embed with a live visual preview, then send it to any channel in the server.
⚠️ __**Embedextract**__
Extracts JSON embeds via message URL with the option to specify text reply or file reply.
⚠️ __**Setvouchcount**__
Sets a hoster's current vouch count, so the next vouch counts up from there.
⚠️ __**Vouchscan**__
Counts every @mention vouch in the vouches channel history and shows a board per hoster. Use apply:true to save the totals.
⚠️ __**Ticket**__
Posts the Create-A-Ticket menu in the current channel.
⚠️ __**Giveaway**__
\`/giveaway preview\` shows a giveaway privately first, with Publish and Discard. \`/giveaway start\` posts a giveaway with an Enter button. \`/giveaway edit\`, \`end\`, \`reroll\`, \`cancel\` and \`list\` manage it. For Owner, Co-Owner, Admins, Moderators and the Giveaways role.
⚠️ __**Kick**__
Kicks a user from the server. Add a reason: it is logged.
⚠️ __**Say**__
Speak as the bot. Input a text string and optionally specify a channel for the bot to send your message.
⚠️ __**Serverinfo**__
Shows information about the server including channel count, server owner, and more.
⚠️ __**Timeout / Mute**__
Times a user out for a specified duration. \`/untimeout\` and \`/unmute\` end it early. Add a reason: it is logged.
⚠️ __**Unban**__
Unbans a user. Add a reason: it is logged.
⚠️ __**Userinfo**__
Shows detailed user information about the selected user.
⚠️ __**Inchannel**__
Shows what users have access to a channel in an embed with pages.
⚠️ __**Inrole**__
Shows what users have a specified role in an embed with pages, with Timeout, Kick and Ban buttons underneath.
⚠️ __**Poll**__
\`/poll create\` posts a poll with a button per answer (up to 10), a timer, live results, optional multiple choice, anonymous voting, hidden results, a voters-only role, a role ping, a picture and a colour from a list or your own hex code. \`/poll end\`, \`/poll results\` and \`/poll list\` manage them.
⚠️ __**Resourceusage**__
Shows system metrics.
⚠️ __**Banner / Info / Ping / Rank**__
The server banner, bot information, network and uptime, and a member's level.
-------------------------\n`;
    
    const allUsersBlock = `__***All Users Commands***__
✅ __**Vouch**__
Vouch for a hoster in the vouches channel.
✅ __**Vouchlb**__
Shows hosters ranked by their total vouches.
✅ __**Levelslb**__
The level leaderboards: XP, weekly, monthly, messages and reactions.
✅ __**Levels opt in / opt out**__
\`/levels opt out\` stops your XP and level-up messages. \`/levels opt in\` starts them again.
✅ __**Commands**__
This command. Shows a list of commands based on permissions. 
-------------------------\n`;
    
    const commandBlocks = [];
    let showDeveloper = false;
    let showAdmin = false;
    let showStaff = false;
    
    if (interaction.user.id === process.env.OPERATOR) {
      commandBlocks.push(developerBlock);
      showDeveloper = true;
    }
    
    if (
      interaction.user.id === process.env.OPERATOR ||
      interaction.member.permissions.has(PermissionsBitField.Flags.Administrator)
    ) {
      commandBlocks.push(adminBlock);
      showAdmin = true;
    }
    
    if (
      interaction.user.id === process.env.OPERATOR ||
      interaction.member.permissions.has(PermissionsBitField.Flags.Administrator) ||
      interaction.member.permissions.has(PermissionsBitField.Flags.ManageMessages)
    ) {
      commandBlocks.push(staffBlock);
      showStaff = true;
    }
    
    commandBlocks.push(allUsersBlock);
    
    let legendBlock = "";
    if (showDeveloper) legendBlock += "-# 🚫 = Developer Command\n";
    if (showAdmin) legendBlock += "-# ⛔ = Admin Command\n";
    if (showStaff) legendBlock += "-# ⚠️ = Staff Command\n";
    legendBlock += "-# ✅ = All Users Command";
    
    commandBlocks.push(legendBlock);

    // Each permission section stays below Discord's 4096-character description limit.
    // The old combined operator list exceeded that limit before it could be sent.
    const embeds = commandBlocks.map((block, index) => new EmbedBuilder()
      .setTitle(index === 0 ? 'Command List' : 'Command List — Continued')
      .setDescription(block)
      .setColor('Blue'));
    // One footer under the whole list: bot avatar + "Groovix | Commands | date time".
    embeds.at(-1).setFooter(footer(interaction.client, 'Commands')).setTimestamp();
    await interaction.editReply({ embeds });
  },
};
