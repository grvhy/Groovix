// /recovery: the saved server layout, members' approvals, rebuilding and adding members back (utils/recovery.js).
const { SlashCommandBuilder, EmbedBuilder, MessageFlags, PermissionsBitField, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const Recovery = require('../utils/recovery');
const Snapshot = require('../utils/snapshot');
const { footer } = require('../utils/branding');
const { logModeration } = require('../utils/modlog');

const P = PermissionsBitField.Flags;
const isOwner = i => i.user.id === i.guild.ownerId || i.user.id === (process.env.OPERATOR || '').trim();
const isAdmin = i => isOwner(i) || !!i.member?.permissions?.has?.(P.Administrator);
const when = ms => (ms ? `<t:${Math.floor(ms / 1000)}:R>` : 'never');

function askPayload(client) {
  const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Stay with us, whatever happens')
    .setDescription('If this server is ever raided or lost, Groovix can rebuild it and **add you straight back**.\nPress **Approve Groovix** and approve on Discord\'s page. It takes a few seconds and you only do it once.\n-# Groovix can only add you to servers. It cannot read your messages or use your account. You can take the approval away at any time in Discord: User Settings > Authorised Apps.')
    .setFooter(footer(client, 'Verification'));
  const row = new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('rcv:approve').setLabel('Approve Groovix').setStyle(ButtonStyle.Primary));
  return { embeds: [embed], components: [row] };
}

module.exports = {
  askPayload,
  data: new SlashCommandBuilder()
    .setName('recovery')
    .setDescription('Admin: rebuild the server from the saved layout and add approved members back.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(P.Administrator)
    .addSubcommand(s => s.setName('status').setDescription('Shows the saved layout, the approval page and how many members have approved.'))
    .addSubcommand(s => s.setName('post').setDescription('Posts a message here asking members to approve Groovix.'))
    .addSubcommand(s => s.setName('backup').setDescription('Owner: saves the invite link of your backup server (or shows it).')
      .addStringOption(o => o.setName('link').setDescription('Invite link that never expires, e.g. https://discord.gg/abc123. Type off to remove it.')))
    .addSubcommand(s => s.setName('notify').setDescription('Owner: sends every member a private message with the backup server link.')
      .addStringOption(o => o.setName('message').setDescription('One extra line under the link (optional)').setMaxLength(300))
      .addBooleanOption(o => o.setName('confirm').setDescription('Leave empty to see the message and how many people; True to send it')))
    .addSubcommand(s => s.setName('save').setDescription('Owner: saves the server layout as it is right now, replacing the saved one.'))
    .addSubcommand(s => s.setName('rebuild').setDescription('Makes the roles, categories and channels that are missing from the saved layout.')
      .addBooleanOption(o => o.setName('confirm').setDescription('Leave empty to see what would be made; True to make it')))
    .addSubcommand(s => s.setName('addmembers').setDescription('Owner: adds every member who approved Groovix back to this server.')
      .addBooleanOption(o => o.setName('confirm').setDescription('Leave empty to see how many; True to add them'))),

  async execute(interaction) {
    const eph = { flags: MessageFlags.Ephemeral };
    const quiet = { allowedMentions: { parse: [] } };
    if (!interaction.guild) return interaction.reply({ content: 'This only works in a server.', ...eph });
    if (!isAdmin(interaction)) return interaction.reply({ content: '🚫 Only admins can use server recovery.', ...eph });
    const guild = interaction.guild;
    const sub = interaction.options.getSubcommand();
    const snap = Snapshot.latest();

    if (sub === 'status') {
      await interaction.deferReply(eph);
      const web = Recovery.webStatus();
      const reachable = web.enabled ? await Recovery.reachable({ fresh: true }).catch(() => false) : false;
      const lines = [];
      lines.push(snap ? `✅ **Layout saved** ${when(snap.at)}: ${snap.roles.length} roles, ${snap.channels.length} channels, roles of ${Object.keys(snap.members || {}).length} members${snap.guildId === guild.id ? '' : ` (from **${snap.name}**)`}.`
        : '⚠️ **No layout saved yet.** It is saved on the next start.');
      if (!web.enabled) lines.push('⚠️ **Adding members back is off.** Put the bot\'s client secret after `CLIENT_SECRET=` in `.env` on the host and restart.');
      else {
        lines.push(web.listening ? `✅ **Approval page** is running on port ${web.port}.` : `❌ **Approval page is not running**${web.listenError ? `: ${web.listenError}` : ''}.`);
        lines.push(reachable ? `✅ **Reachable** at ${web.url} (last member came through ${when(web.outsideAt)}).` : `⚠️ **I could not load** ${web.url}. Until it answers, members are verified without the approval step.`);
        lines.push(`• Discord Developer Portal > OAuth2 > Redirects must contain exactly: \`${web.redirect}\``);
        lines.push(`• When verifying: **${{ required: 'approval needed before Member is given', forced: 'approval needed (no fallback)', optional: 'verified at once, approval offered', off: 'approval never asked' }[web.mode]}**.`);
        lines.push(`• **${Recovery.approvedCount()}** member(s) have approved and can be added back.`);
      }
      { const link = Recovery.backupInvite(); lines.push(link ? `✅ **Backup server:** ${link} (\`/recovery notify\` sends it to every member).` : '• No backup server link saved. `/recovery backup` saves one, so members can be told where to go.'); }
      if (snap) { const p = Recovery.plan(guild, snap); lines.push(p.roles.length || p.channels.length ? `• Missing here: **${p.roles.length}** role(s) and **${p.channels.length}** channel(s). \`/recovery rebuild\` makes them.` : '• Nothing from the saved layout is missing here.'); }
      const embed = new EmbedBuilder().setColor(0x5865f2).setTitle('Server recovery').setDescription(lines.join('\n')).setFooter(footer(guild.client, 'Recovery'));
      return interaction.editReply({ embeds: [embed], ...quiet });
    }

    if (sub === 'post') {
      if (!Recovery.enabled()) return interaction.reply({ content: '⚠️ Approvals are off: `CLIENT_SECRET` is not set in `.env` on the host.', ...eph });
      await interaction.channel.send(askPayload(guild.client));
      return interaction.reply({ content: '✅ Posted. Members who press the button get their own approval link.', ...eph });
    }

    if (sub === 'backup') {
      if (!isOwner(interaction)) return interaction.reply({ content: '🚫 Only the server owner can set the backup server.', ...eph });
      const typed = (interaction.options.getString('link') || '').trim();
      if (!typed) { const now = Recovery.backupInvite(); return interaction.reply({ content: now ? `Backup server link: ${now}\n\`/recovery notify\` sends it to every member.` : 'No backup server link is saved yet. Make a second server, invite me to it, create an invite that **never expires** with **no limit of uses**, and save it with `/recovery backup link:`.', ...eph }); }
      if (/^(off|none|remove)$/i.test(typed)) { Recovery.setBackupInvite(''); return interaction.reply({ content: '✅ Backup server link removed.', ...eph }); }
      if (!Recovery.validInvite(typed)) return interaction.reply({ content: '⚠️ That is not a Discord invite link. It must look like `https://discord.gg/abc123`.', ...eph });
      Recovery.setBackupInvite(typed);
      await logModeration(guild, { action: 'settings', type: 'mod', title: 'Backup server link saved', color: 0x5865f2, moderator: interaction.user, reason: 'Server recovery', fields: [{ name: 'Link', value: typed }] }).catch(() => {});
      return interaction.reply({ content: `✅ Saved: ${typed}\nMake sure the invite **never expires** and has **no limit of uses**. If this server is ever lost, \`/recovery notify\` sends this link to every member.`, ...eph });
    }

    if (sub === 'notify') {
      if (!isOwner(interaction)) return interaction.reply({ content: '🚫 Only the server owner can message every member.', ...eph });
      const invite = Recovery.backupInvite();
      if (!invite) return interaction.reply({ content: '⚠️ No backup server link is saved. Set it first with `/recovery backup link:`.', ...eph });
      await interaction.deferReply(eph);
      const typed = interaction.options.getString('message');
      const note = typed ? (await require('../utils/emojis').resolveForSend(typed, guild)).text : '';
      if (interaction.options.getBoolean('confirm') !== true) {
        const t = await Recovery.noticeTargets(guild);
        const minutes = Math.max(1, Math.ceil(t.ids.length * 1.3 / 60));
        return interaction.editReply({ content: `This private message would go to **${t.ids.length}** member(s)${t.skipped ? ` (${t.skipped} already got it in the last day)` : ''}, one at a time, taking about ${minutes} minute(s). People who closed their private messages, or who no longer share a server with me, cannot be reached.\nRun \`/recovery notify confirm:True\` to send it.`,
          ...Recovery.noticePayload(guild.client, { serverName: t.serverName, invite, note }), ...quiet });
      }
      let out;
      const report = async (content) => { try { await interaction.editReply({ content, ...quiet }); } catch { await interaction.channel?.send({ content, ...quiet }).catch(() => {}); } };
      try { out = await Recovery.notify(guild, { note, progress: text => interaction.editReply({ content: `${text}` }).catch(() => {}) }); }
      catch (error) { return report(`⚠️ ${error.message}`); }
      await logModeration(guild, { action: 'settings', type: 'mod', title: 'Backup server link sent to members', color: 0x5865f2, moderator: interaction.user, reason: 'Server recovery',
        fields: [{ name: 'Sent', value: out.sent }, { name: 'Could not be reached', value: out.closed }, { name: 'Failed', value: out.failed }, { name: 'Link', value: invite }] }).catch(() => {});
      return report(`Sent the backup server link to **${out.sent}** member(s). Could not be reached (private messages closed or no shared server): ${out.closed}.${out.failed ? ` Failed: ${out.failed}.` : ''}${out.skipped ? ` Already had it: ${out.skipped}.` : ''}${out.stopped ? `\n⚠️ ${out.stopped}` : ''}`);
    }

    if (sub === 'save') {
      if (!isOwner(interaction)) return interaction.reply({ content: '🚫 Only the server owner can replace the saved layout.', ...eph });
      if (!Snapshot.enabled()) return interaction.reply({ content: '⚠️ The server layout is switched off (`SERVER_SNAPSHOT=off`).', ...eph });
      await interaction.deferReply(eph);
      if (guild.members.cache.size < guild.memberCount) await guild.members.fetch().catch(() => {});
      const note = Snapshot.save(guild, { force: true });
      await logModeration(guild, { action: 'settings', type: 'mod', title: 'Server layout saved by hand', color: 0x5865f2, moderator: interaction.user, reason: 'Server recovery' }).catch(() => {});
      return interaction.editReply({ content: `${note}`, ...quiet });
    }

    const confirm = interaction.options.getBoolean('confirm') === true;
    if (sub === 'rebuild') {
      if (!snap) return interaction.reply({ content: '⚠️ No server layout has been saved yet, so there is nothing to rebuild from.', ...eph });
      const p = Recovery.plan(guild, snap);
      if (!p.roles.length && !p.channels.length) return interaction.reply({ content: '✅ Nothing is missing: every role and channel of the saved layout exists here.', ...eph });
      if (!confirm) {
        const names = list => list.slice(0, 12).map(x => x.name).join(', ') + (list.length > 12 ? `… and ${list.length - 12} more` : '');
        return interaction.reply({ content: [`The saved layout${p.same ? '' : ` of **${snap.name}**`} (${when(snap.at)}) has **${p.roles.length}** role(s) and **${p.channels.length}** channel(s) that are missing here.`,
          p.roles.length ? `**Roles:** ${names(p.roles)}` : '', p.channels.length ? `**Channels:** ${names(p.channels)}` : '',
          'Nothing that exists is changed or deleted. Messages are not part of the layout. Run `/recovery rebuild confirm:True` to make them.'].filter(Boolean).join('\n').slice(0, 1900), ...eph, ...quiet });
      }
      if (!guild.members.me.permissions.has([P.ManageRoles, P.ManageChannels])) return interaction.reply({ content: '⚠️ I need **Manage Roles** and **Manage Channels** (best: Administrator) to rebuild.', ...eph });
      await interaction.deferReply(eph);
      let out;
      try { out = await Recovery.rebuild(guild, { progress: text => interaction.editReply({ content: `${text}` }).catch(() => {}) }); }
      catch (error) { return interaction.editReply({ content: `⚠️ ${error.message}` }); }
      await logModeration(guild, { action: 'settings', type: 'mod', title: 'Server layout rebuilt', color: 0x5865f2, moderator: interaction.user, reason: 'Server recovery',
        fields: [{ name: 'Roles made', value: out.roles }, { name: 'Channels made', value: out.channels }, { name: 'Roles handed back', value: out.rolesGiven }] }).catch(() => {});
      const lines = [`Rebuilt: **${out.roles}** role(s) and **${out.channels}** channel(s) made${out.rolesGiven ? `, **${out.rolesGiven}** role(s) handed back to members` : ''}.`,
        out.spare ? 'This is not the server I work in, so **none of my settings changed**: commands, panels and logs stay with the home server. If the home server is ever lost, I switch to this one on my next start.' : '',
        out.envKeys ? `My settings now point at the new channels and roles (${out.envKeys} setting(s)). **Restart me once** so every message and panel is posted in its new place.` : '',
        'Roles with staff powers were made but not handed out: give those by hand. New roles sit below my role; drag them where they belong.',
        out.failed.length ? `⚠️ Could not make ${out.failed.length}: ${out.failed.slice(0, 8).join('; ')}` : '',
        Recovery.enabled() && !out.same ? `Next: \`/recovery addmembers\` adds back the ${Recovery.approvedCount()} member(s) who approved.` : ''];
      return interaction.editReply({ content: lines.filter(Boolean).join('\n').slice(0, 1900), ...quiet });
    }

    if (sub === 'addmembers') {
      if (!isOwner(interaction)) return interaction.reply({ content: '🚫 Only the server owner can add members back.', ...eph });
      if (!Recovery.enabled()) return interaction.reply({ content: '⚠️ Adding members back is off: `CLIENT_SECRET` is not set in `.env` on the host.', ...eph });
      const total = Recovery.approvedCount();
      if (!total) return interaction.reply({ content: 'Nobody has approved Groovix yet, so there is nobody to add back.', ...eph });
      if (!confirm) return interaction.reply({ content: `**${total}** member(s) have approved. Those not already here are added to **${guild.name}** with the Member role and their ordinary roles; Discord tells each of them that Groovix added them. Banned people are skipped. Run \`/recovery addmembers confirm:True\` to start.`, ...eph, ...quiet });
      if (!guild.members.me.permissions.has(P.CreateInstantInvite)) return interaction.reply({ content: '⚠️ I need **Create Invite** in this server to add members.', ...eph });
      await interaction.deferReply(eph);
      let out;
      try { out = await Recovery.addMembers(guild, { progress: text => interaction.editReply({ content: `${text}` }).catch(() => {}) }); }
      catch (error) { return interaction.editReply({ content: `⚠️ ${error.message}` }); }
      await logModeration(guild, { action: 'settings', type: 'mod', title: 'Members added back', color: 0x57f287, moderator: interaction.user, reason: 'Server recovery',
        fields: [{ name: 'Added', value: out.added }, { name: 'Already here', value: out.already }, { name: 'Approval gone', value: out.expired }, { name: 'Banned (skipped)', value: out.banned }] }).catch(() => {});
      return interaction.editReply({ content: `Added **${out.added}** member(s) back. Already here: ${out.already}. Approval taken away or run out: ${out.expired}. Banned here (skipped): ${out.banned}.${out.failed ? ` Could not add: ${out.failed}.` : ''}`, ...quiet });
    }
    return null;
  },
};
