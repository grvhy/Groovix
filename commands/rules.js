// /rules: keep the rules message up to date from Discord, without touching the bot's files.
//   panel   post a fresh copy            edit    change one rule (title and text)
//   add     add a rule                   remove  delete a rule
//   text    change the introduction and the reminder at the bottom
//   reset   go back to the original wording
// Changes are saved in storage/rules.json, shown in the rules channel straight away and written to the server logs.
const { SlashCommandBuilder, PermissionsBitField, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const rules = require('../utils/rules');
const { logModeration } = require('../utils/modlog');

const eph = { flags: 64 };
const input = (id, label, style, value, max, required = true) => new ActionRowBuilder().addComponents(
  new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setMaxLength(max).setRequired(required).setValue(String(value || '').slice(0, max)));

function form(kind, index, rule) {
  if (kind === 'text') {
    const now = rules.current();
    return new ModalBuilder().setCustomId('rules:text').setTitle('Rules introduction and reminder').addComponents(
      input('intro', 'Introduction (top of the rules)', TextInputStyle.Paragraph, now.intro, 1000),
      input('reminder', 'Reminder (bottom of the rules)', TextInputStyle.Paragraph, now.reminder, 1024));
  }
  return new ModalBuilder().setCustomId(kind === 'edit' ? `rules:edit:${index}` : `rules:add:${index}`).setTitle(kind === 'edit' ? `Edit rule ${index + 1}` : 'Add a rule').addComponents(
    input('name', 'Title (for example: 13. No Spoilers)', TextInputStyle.Short, rule ? rule.name : '', 256),
    input('value', 'Rule text (Discord formatting works)', TextInputStyle.Paragraph, rule ? rule.value : '', 1024));
}

// Saves the new wording, redraws the rules message and writes the change to the server logs.
async function apply(interaction, content, what) {
  const problem = rules.saveContent(content, interaction.user);
  if (problem) return `❌ Nothing was changed. ${problem}`;
  const note = await rules.ensurePanel(interaction.guild).catch(error => `I could not update the rules message: ${error.message}`);
  await logModeration(interaction.guild, { action: 'settings', type: 'settings', title: 'Server rules updated', emoji: '📜', color: 0x5865f2, moderator: interaction.user, reason: what }).catch(() => {});
  return `✅ ${what}. ${note}\n-# ${rules.size(rules.current())} of ${rules.LIMIT} characters used.`;
}

const numberOption = (o, text) => o.setName('number').setDescription(text).setRequired(true).setMinValue(1).setMaxValue(rules.MAX_RULES).setAutocomplete(true);

module.exports = {
  form, apply,
  data: new SlashCommandBuilder()
    .setName('rules')
    .setDescription('Server rules message tools.')
    .setDefaultMemberPermissions(PermissionsBitField.Flags.ManageGuild)
    .setDMPermission(false)
    .addSubcommand(s => s.setName('panel').setDescription('Post a fresh server rules message in the rules channel.'))
    .addSubcommand(s => s.setName('edit').setDescription('Change the title and text of one rule.').addIntegerOption(o => numberOption(o, 'Which rule to change')))
    .addSubcommand(s => s.setName('add').setDescription('Add a new rule.')
      .addIntegerOption(o => o.setName('position').setDescription('Where it goes (default: after the last rule)').setMinValue(1).setMaxValue(rules.MAX_RULES)))
    .addSubcommand(s => s.setName('remove').setDescription('Delete one rule.').addIntegerOption(o => numberOption(o, 'Which rule to delete')))
    .addSubcommand(s => s.setName('text').setDescription('Change the introduction at the top and the reminder at the bottom.'))
    .addSubcommand(s => s.setName('reset').setDescription('Put the original rules back, undoing every change made with /rules.')
      .addBooleanOption(o => o.setName('confirm').setDescription('Choose True to confirm').setRequired(true))),

  async autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const list = rules.current().rules.map((r, i) => ({ name: `${i + 1} — ${r.name}`.slice(0, 100), value: i + 1 }));
    await interaction.respond(list.filter(c => !typed || c.name.toLowerCase().includes(typed)).slice(0, 25));
  },

  async execute(interaction) {
    if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) return interaction.reply({ content: 'Only admins can change the rules.', ...eph });
    const sub = interaction.options.getSubcommand();
    const now = rules.current();
    if (sub === 'text') return interaction.showModal(form('text'));
    if (sub === 'add') {
      const position = Math.min(interaction.options.getInteger('position') || now.rules.length + 1, now.rules.length + 1);
      return interaction.showModal(form('add', position - 1));
    }
    if (sub === 'edit' || sub === 'remove') {
      const index = interaction.options.getInteger('number') - 1;
      const rule = now.rules[index];
      if (!rule) return interaction.reply({ content: `There is no rule ${index + 1}. There are ${now.rules.length} rules.`, ...eph });
      if (sub === 'edit') return interaction.showModal(form('edit', index, rule));
      await interaction.deferReply(eph);
      return interaction.editReply(await apply(interaction, { ...now, rules: now.rules.filter((_, i) => i !== index) }, `Rule removed: ${rule.name.slice(0, 100)}`));
    }
    await interaction.deferReply(eph);
    if (sub === 'reset') {
      if (!interaction.options.getBoolean('confirm')) return interaction.editReply('Nothing was changed. Choose **True** for `confirm` to put the original rules back.');
      rules.resetContent(interaction.user);
      const note = await rules.ensurePanel(interaction.guild).catch(error => `I could not update the rules message: ${error.message}`);
      await logModeration(interaction.guild, { action: 'settings', type: 'settings', title: 'Server rules updated', emoji: '📜', color: 0x5865f2, moderator: interaction.user, reason: 'Rules reset to the original wording' }).catch(() => {});
      return interaction.editReply(`✅ The original rules are back. ${note}`);
    }
    return interaction.editReply(await rules.ensurePanel(interaction.guild, { fresh: true }));
  },
};
