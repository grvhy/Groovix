/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
const { SlashCommandBuilder, PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { xeonLog } = require('../utils/logger');
const { loadConfig } = require('../utils/configManager');
const { isTrusted, removedByGuard } = require('../utils/protect');
const { cleanReason, auditReason, logModeration } = require('../utils/modlog');

// Timeout / Kick / Ban buttons under the list.
const P = PermissionsBitField.Flags;
const ACTIONS = {
  timeout: { label: 'Timeout', emoji: '⏳', done: 'timed out', permission: P.ModerateMembers, needs: 'Timeout Members', style: ButtonStyle.Secondary, can: m => m.moderatable },
  kick: { label: 'Kick', emoji: '👢', done: 'kicked', permission: P.KickMembers, needs: 'Kick Members', style: ButtonStyle.Secondary, can: m => m.kickable },
  ban: { label: 'Ban', emoji: '🔨', done: 'banned', permission: P.BanMembers, needs: 'Ban Members', style: ButtonStyle.Danger, can: m => m.bannable },
};
const DURATIONS = [['10 minutes', 10], ['1 hour', 60], ['6 hours', 360], ['1 day', 1440], ['1 week', 10080], ['28 days', 40319]];
// Acting on more people than this in one go is only for the server owner and ANTINUKE_TRUSTED_IDS,
// so a stolen staff account can't use /inrole to empty the server.
const bulkLimit = () => { const n = Number(process.env.INROLE_BULK_LIMIT); return Number.isFinite(n) && n > 0 ? n : 25; };

// Carries out the action on each user. Returns { done, skipped: [text] }.
async function actOnMembers(guild, moderator, action, ids, minutes, listName, why) {
  const a = ACTIONS[action];
  const reason = auditReason(moderator.user, why, `/inrole ${a.label.toLowerCase()} (${listName})`);
  const isOwner = moderator.id === guild.ownerId;
  let done = 0; const skipped = [];
  for (const id of ids) {
    const target = await guild.members.fetch(id).catch(() => null);
    if (!target) { skipped.push(`<@${id}>: no longer in the server`); continue; }
    if (id === moderator.id) { skipped.push(`<@${id}>: that's you`); continue; }
    if (id === guild.client.user.id) { skipped.push(`<@${id}>: that's me`); continue; }
    if (isTrusted(guild, id)) { skipped.push(`<@${id}>: owner or trusted`); continue; }
    if (!isOwner && target.roles.highest.position >= moderator.roles.highest.position) { skipped.push(`<@${id}>: their role is not below yours`); continue; }
    if (!a.can(target)) { skipped.push(`<@${id}>: their role is above mine`); continue; }
    try {
      if (action === 'timeout') await target.timeout(minutes * 60000, reason);
      else {
        removedByGuard.add(id); // no goodbye message for people removed in bulk
        setTimeout(() => removedByGuard.delete(id), 10 * 60000).unref?.();
        if (action === 'kick') await target.kick(reason); else await target.ban({ reason });
      }
      done++;
    } catch (error) { removedByGuard.delete(id); skipped.push(`<@${id}>: ${error.message}`); }
  }
  return { done, skipped };
}

module.exports = {
  actOnMembers,
  data: new SlashCommandBuilder()
    .setName('inrole')
    .setDescription('List all users in a specified role, or those with no roles if none is provided.')
    .setDMPermission(false)
    .addRoleOption(option =>
      option.setName('role')
        .setDescription('Select a role to list users for. Leave empty to search for users with no roles.')
        .setRequired(false)),

  async execute(interaction) {
    if (!interaction.guild) {
      return interaction.reply({
        content: 'This command can only be used in a server.',
        flags: 64,
      });
    }
    
    const selectedRole = interaction.options.getRole('role');
    const member = interaction.member;

    const config = loadConfig();
    const guildId = interaction.guild.id;
    const guildConfig = config[guildId] || {};
    const closeRoleId = guildConfig.close;

    if (!member.permissions.has(PermissionsBitField.Flags.ManageMessages)) {
      xeonLog('warn', `${interaction.user.tag} tried to use /inrole without permission.`);
      return await interaction.reply({
        content: 'You do not have permission to use this command.',
        flags: 64,
      });
    }

    try {
      await interaction.deferReply();

      const fetchedMembers = await interaction.guild.members.fetch({ force: true });

      const roleMembers = fetchedMembers
        .filter(member => {
          if (selectedRole) {
            return member.roles.cache.has(selectedRole.id);
          } else {
            return member.roles.cache.size === 1;
          }
        })
        .map(member => ({ id: member.user.id, line: `- @\u200B${member.user.tag}\u00A0(<@${member.user.id}>)` }));
      const memberIds = roleMembers.map(m => m.id);

      if (roleMembers.length === 0) {
        if (selectedRole) {
          return await interaction.editReply({
            content: `No members found with the role ${selectedRole.name}.`,
          });
        } else {
          return await interaction.editReply({
            content: `No members found with no roles.`,
          });
        }
      }

      const itemsPerPage = 20; // Users per page
      const totalPages = Math.ceil(roleMembers.length / itemsPerPage);
      let currentPage = 0;

      const generateEmbed = (page) => {
        const start = page * itemsPerPage;
        const end = start + itemsPerPage;
        const pageMembers = roleMembers.slice(start, end).map(m => m.line);
        const displayEnd = Math.min(end, roleMembers.length);

        const title = selectedRole ? `Users with role: ${selectedRole.name}` : "Users with no roles";

        return new EmbedBuilder()
          .setTitle(title)
          .setDescription(pageMembers.join('\n') + "\n-# Clickable profiles will appear if they're cached.")
          .setColor('Blue')
          .setFooter({ text: `${start + 1}-${displayEnd} of ${roleMembers.length} | Page ${page + 1} of ${totalPages}` })
          .setTimestamp();
      };

      const getActionRow = (currentPage) => {
        const buttons = [];
        buttons.push(
          new ButtonBuilder()
            .setCustomId('first_page')
            .setLabel('⏮️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(currentPage === 0)
        );
        buttons.push(
          new ButtonBuilder()
            .setCustomId('prev_page')
            .setLabel('⏪')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(currentPage === 0)
        );
        buttons.push(
          new ButtonBuilder()
            .setCustomId('next_page')
            .setLabel('⏩')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(currentPage === totalPages - 1)
        );
        buttons.push(
          new ButtonBuilder()
            .setCustomId('last_page')
            .setLabel('⏭️')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(currentPage === totalPages - 1)
        );
        return new ActionRowBuilder().addComponents(buttons);
      };

      const listName = selectedRole ? `role: ${selectedRole.name}` : 'users with no roles';
      const moderationRow = () => new ActionRowBuilder().addComponents(Object.entries(ACTIONS).map(([key, a]) =>
        new ButtonBuilder().setCustomId(`act_${key}`).setLabel(a.label).setEmoji(a.emoji).setStyle(a.style)));
      const rows = (page) => (totalPages > 1 ? [getActionRow(page), moderationRow()] : [moderationRow()]);

      const replyMessage = await interaction.editReply({
        embeds: [generateEmbed(currentPage)],
        components: rows(currentPage),
      });

      const collector = replyMessage.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: 5 * 60000,
      });

      // Timeout / Kick / Ban: asks who (this page or everyone listed), then does it and reports back privately.
      const startAction = async (btnInteraction, action) => {
        const a = ACTIONS[action];
        const mod = btnInteraction.member;
        if (!mod.permissions.has(a.permission)) {
          return btnInteraction.reply({ content: `You need the **${a.needs}** permission to do that.`, flags: 64 });
        }
        const page = currentPage;
        const pageIds = memberIds.slice(page * itemsPerPage, (page + 1) * itemsPerPage);
        let minutes = 60;
        const controls = () => {
          const out = [];
          if (action === 'timeout') {
            out.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('dur').setPlaceholder('How long?')
              .addOptions(DURATIONS.map(([label, value]) => ({ label, value: String(value), default: value === minutes })))));
          }
          const buttons = [];
          if (totalPages > 1) buttons.push(new ButtonBuilder().setCustomId('go_page').setLabel(`This page (${pageIds.length})`).setStyle(ButtonStyle.Danger));
          buttons.push(new ButtonBuilder().setCustomId('go_all').setLabel(`Everyone listed (${memberIds.length})`).setStyle(ButtonStyle.Danger));
          buttons.push(new ButtonBuilder().setCustomId('cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary));
          out.push(new ActionRowBuilder().addComponents(buttons));
          return out;
        };
        await btnInteraction.reply({
          content: `${a.emoji} **${a.label}** — ${listName}\nWho should be ${a.done}? You, me, the server owner and anyone whose role isn't below yours are skipped.`,
          components: controls(), flags: 64,
        });
        const prompt = await btnInteraction.fetchReply();
        const confirm = prompt.createMessageComponentCollector({ time: 60000 });
        confirm.on('collect', async (i) => {
          if (i.customId === 'dur') { minutes = Number(i.values[0]) || 60; return i.update({ components: controls() }); }
          confirm.stop('answered');
          if (i.customId === 'cancel') return i.update({ content: 'Cancelled. Nobody was touched.', components: [] });
          const ids = i.customId === 'go_all' ? memberIds : pageIds;
          if (ids.length > bulkLimit() && !isTrusted(interaction.guild, mod.id)) {
            return i.update({ content: `That is ${ids.length} people. Only the server owner and trusted admins can ${a.label.toLowerCase()} more than ${bulkLimit()} at once. Use **This page** instead.`, components: [] });
          }
          // Ask why first. The reason is saved and posted in the server logs.
          const modalId = `inrole_reason_${i.id}`;
          await i.showModal(new ModalBuilder().setCustomId(modalId).setTitle(`${a.label}: reason`).addComponents(
            new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('reason').setLabel(`Why are these users being ${a.done}?`)
              .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(500).setPlaceholder('Leave empty for "No reason given"'))));
          const form = await i.awaitModalSubmit({ time: 120000, filter: m => m.customId === modalId && m.user.id === mod.id }).catch(() => null);
          if (!form) return btnInteraction.editReply({ content: 'No reason was sent in time. Nobody was touched.', components: [] }).catch(() => {});
          const why = cleanReason(form.fields.getTextInputValue('reason'));
          i = form;
          await i.update({ content: `Working on ${ids.length} user${ids.length === 1 ? '' : 's'}…`, components: [] });
          const result = await actOnMembers(interaction.guild, mod, action, ids, minutes, listName, why);
          const length = action === 'timeout' ? ` for ${DURATIONS.find(d => d[1] === minutes)[0]}` : '';
          const skippedText = result.skipped.length ? `\n**Skipped ${result.skipped.length}:**\n${result.skipped.slice(0, 15).join('\n')}${result.skipped.length > 15 ? `\n…and ${result.skipped.length - 15} more` : ''}` : '';
          await i.editReply({ content: `${a.emoji} ${result.done} user${result.done === 1 ? '' : 's'} ${a.done}${length}.\n**Reason:** ${why}${skippedText}`.slice(0, 1900) }).catch(() => {});
          xeonLog('warn', `${mod.user.tag} used /inrole to ${action} ${result.done} users (${listName}).`);
          if (result.done > 0) {
            await logModeration(interaction.guild, {
              type: 'mod', action: 'mass', emoji: a.emoji, color: 0xeb459e, title: `/inrole: ${result.done} ${a.done}${length}`,
              moderator: mod.user, reason: why,
              fields: [{ name: 'List', value: listName }, { name: 'Skipped', value: String(result.skipped.length) }],
            });
          }
        });
        confirm.on('end', (_, why) => { if (why !== 'answered') btnInteraction.editReply({ content: 'Timed out. Nobody was touched.', components: [] }).catch(() => {}); });
      };

      collector.on('collect', async (btnInteraction) => {
        if (btnInteraction.user.id !== interaction.user.id) {
          return btnInteraction.reply({ content: "Only the person who ran the command can use these buttons.", flags: 64 });
        }
        if (btnInteraction.customId.startsWith('act_')) {
          return startAction(btnInteraction, btnInteraction.customId.slice(4)).catch(error => xeonLog('error', `/inrole action failed: ${error.message}`));
        }

        switch (btnInteraction.customId) {
          case 'first_page':
            currentPage = 0;
            break;
          case 'prev_page':
            if (currentPage > 0) currentPage--;
            break;
          case 'next_page':
            if (currentPage < totalPages - 1) currentPage++;
            break;
          case 'last_page':
            currentPage = totalPages - 1;
            break;
          default:
            break;
        }

        await btnInteraction.update({
          embeds: [generateEmbed(currentPage)],
          components: rows(currentPage),
        });
      });

      collector.on('end', async () => {
        await interaction.editReply({ components: [] }).catch(() => {});
      });

    } catch (error) {
      xeonLog('error', `Error fetching members: ${error.message}`);
      await interaction.editReply({
        content: 'There was an error while fetching members. Please try again later.',
      });
    }
  },
};
