// The server rules: one kept message in the rules channel, split into two embeds so every rule stays readable
// and within Discord's size limits. The wording below is the starting point; once an admin changes a rule with
// /rules edit, add, remove or text, the wording is saved in storage/rules.json and that copy is used from then on.
const { EmbedBuilder, PermissionsBitField } = require('discord.js');
const { footer } = require('./branding');
const store = require('./store');

const P = PermissionsBitField.Flags;
const FOOTER = 'Groovix | Rules';
const COLOR = 0x5865f2;
const channelId = () => (process.env.RULES_CHANNEL_ID || '100000000000048000').trim();

const RULES = [
  {
    name: '1. Services With Old Gen Are 100% FREE!',
    value: '> **1.1** All services are completely free.\n> **1.2** Asking for payment, tips or charging in DMs is strictly forbidden — **instant ban** for anyone caught.',
  },
  {
    name: '2. No Scamming, Threats or Malicious Behaviour',
    value: '> **2.1** No scams, impersonation or fake vouches.\n> **2.2** No malicious content, harassment or threats, including DDoS threats or blackmail.\n> **2.3** Keep it respectful — toxic behaviour will not be tolerated.',
  },
  {
    name: '3. No Advertising or Self-Promotion',
    value: '> **3.1** No promotion of servers, social media or services.\n> **3.2** Advertising yourself or others, even privately, will result in a **kick or ban**.',
  },
  {
    name: '4. Be Clear & Patient',
    value: '> **4.1** Respect the hoster’s time — no spam or repeated requests.\n> **4.2** When requesting a service, provide:\n> • The game you are requesting for\n> • What you want done\n> • Your gamertag (**capitalisation and space sensitive**)\n> **4.3** Be patient — spamming will get you ignored and/or **muted or timed out**.',
  },
  {
    name: '5. Use the Ticket System ONLY!',
    value: '> **5.1** All service requests must go through the ticket system in <#100000000000045000>.\n> **5.2** Do **not** DM Staff or Hosters unless told to.\n> **5.3** Inactive tickets may be closed after 24 hours. Create another ticket when you are next available.',
  },
  {
    name: '6. Vouch & Give Credit!',
    value: '> **6.1** After your service is completed, leave a vouch in <#100000000000046000>.\n> **6.2** Credit is appreciated — it helps grow trust in the community and supports the hosters.',
  },
  {
    name: '7. No Reselling Allowed!',
    value: '> **7.1** Services provided are for your use only.\n> **7.2** Reselling, redistributing or profiting from a service will result in a **kick or permanent ban**.',
  },
  {
    name: '8. No NSFW or Illegal Content',
    value: '> **8.1** No NSFW, illegal or harmful content — do not even ask.\n> **8.2** Violations will result in **immediate removal** from the server.',
  },
  {
    name: '9. Respect Staff, Hosters & Members',
    value: '> **9.1** This is a community — respect Staff, Hosters, the Server Owner and other members.\n> **9.2** Hosters do this for free. All they ask is patience and a vouch — give them the respect they deserve.',
  },
  {
    name: '10. Report Rule-Breakers',
    value: '> **10.1** If someone is breaking the rules, violating Discord’s Terms of Service or causing problems, report it to Staff **immediately**.\n> **10.2** Any issues or concerns will be dealt with appropriately and effectively.',
  },
  {
    name: '11. Need Help or Have Questions?',
    value: '> **11.1** Create a ticket if you have any questions or issues.\n> **11.2** We are here to help!',
  },
  {
    name: '12. Follow Discord’s Guidelines & Server Rules',
    value: '> **12.1** Follow Discord’s [Community Guidelines](https://discord.com/guidelines) and [Terms of Service](https://discord.com/terms) at all times.\n> **12.2** By being in this server, you agree to follow those terms and guidelines.\n> **12.3** Our server rules apply at all times — failure to follow them will result in appropriate action.',
  },
];

const INTRO = 'Welcome! Please read and follow every rule so we can keep this community safe, fair and enjoyable for everyone.';
const REMINDER = 'This server is built on **Trust & Respect**. Breaking the rules may result in a mute, kick or permanent ban, depending on severity.\n\n❤️ Thank you for joining us — and a big thanks to everyone who helps make this community possible. 🫡';
const MAX_RULES = 40;

// What is shown right now: the saved wording when an admin has changed it, the built-in wording otherwise.
function current() {
  const saved = store.exists('rules') ? store.read('rules', () => ({})) || {} : {};
  const rules = Array.isArray(saved.rules) && saved.rules.length ? saved.rules.filter(r => r && r.name && r.value).map(r => ({ name: String(r.name), value: String(r.value) })) : RULES.map(r => ({ ...r }));
  return { rules, intro: saved.intro || INTRO, reminder: saved.reminder || REMINDER, custom: Array.isArray(saved.rules) && saved.rules.length > 0 };
}

// Why Discord would refuse this wording, in plain words, or null when it fits.
function problemWith(content) {
  const { rules, intro, reminder } = content;
  if (!rules.length) return 'There has to be at least one rule.';
  if (rules.length > MAX_RULES) return `That is ${rules.length} rules; the message can hold ${MAX_RULES}.`;
  for (const [i, r] of rules.entries()) {
    if (!r.name.trim() || r.name.length > 256) return `The title of rule ${i + 1} must be 1 to 256 characters (it is ${r.name.length}).`;
    if (!r.value.trim() || r.value.length > 1024) return `The text of rule ${i + 1} must be 1 to 1024 characters (it is ${r.value.length}).`;
  }
  if (!intro.trim() || intro.length > 1000) return `The introduction must be 1 to 1000 characters (it is ${intro.length}).`;
  if (!reminder.trim() || reminder.length > 1024) return `The reminder must be 1 to 1024 characters (it is ${reminder.length}).`;
  const total = size(content);
  if (total > LIMIT) return `Discord allows ${LIMIT} characters in one rules message and this would be ${total}. Shorten it by ${total - LIMIT} characters.`;
  return null;
}
const LIMIT = 6000;
const TITLE = 'Old Gen / Next Gen Services';
const HEADING = '## 📜 Server Rules\n';
const size = ({ rules, intro, reminder }) => TITLE.length + HEADING.length + intro.length + FOOTER.length + '🧠 Reminder'.length + reminder.length
  + rules.reduce((sum, r) => sum + r.name.length + r.value.length, 0);

// Saves new wording after checking it fits. Returns the reason it was refused, or null when saved.
function saveContent(content, user) {
  const problem = problemWith(content);
  if (problem) return problem;
  store.write('rules', { rules: content.rules, intro: content.intro, reminder: content.reminder, updatedBy: user ? user.id : null, updatedAt: Date.now() });
  return null;
}
// Back to the built-in wording.
function resetContent(user) { store.write('rules', { rules: [], intro: '', reminder: '', updatedBy: user ? user.id : null, updatedAt: Date.now() }); }

function panelPayload(client) {
  const { rules, intro, reminder } = current();
  const half = Math.min(25, Math.max(Math.ceil(rules.length / 2), rules.length - 24));
  const first = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(TITLE)
    .setDescription(`${HEADING}${intro}`)
    .addFields(rules.slice(0, half));
  const second = new EmbedBuilder()
    .setColor(COLOR)
    .addFields([...rules.slice(half), { name: '🧠 Reminder', value: reminder }])
    .setFooter(footer(client, 'Rules'));
  return { embeds: [first, second] };
}

const isPanel = (message, client) => message.author.id === client.user.id
  && message.embeds.some(embed => embed.footer?.text === FOOTER);

// Keep exactly one current rules message. Existing panels are edited, never duplicated on restart.
async function ensurePanel(guild, { fresh = false, onlyIfPosted = false } = {}) {
  const channel = guild.channels.cache.get(channelId());
  if (!channel || !channel.isTextBased()) return 'I could not find the rules channel. Check RULES_CHANNEL_ID.';
  const permissions = channel.permissionsFor(guild.members.me);
  if (!permissions || !permissions.has([P.ViewChannel, P.SendMessages, P.EmbedLinks, P.ReadMessageHistory])) {
    return `I can't post in <#${channel.id}>. Give me View Channel, Send Messages, Embed Links and Read Message History there.`;
  }
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const old = recent ? [...recent.filter(message => isPanel(message, guild.client)).values()] : [];
  if (onlyIfPosted && !old.length) return 'No rules message has been posted yet.';
  if (!fresh && old.length) {
    await old[0].edit(panelPayload(guild.client));
    for (const extra of old.slice(1)) await extra.delete().catch(() => {});
    return `The rules message is already in <#${channel.id}> (refreshed).`;
  }
  for (const message of old) await message.delete().catch(() => {});
  await channel.send(panelPayload(guild.client));
  return `Rules message posted in <#${channel.id}>.`;
}

module.exports = { FOOTER, RULES, INTRO, REMINDER, MAX_RULES, LIMIT, channelId, current, problemWith, size, saveContent, resetContent, panelPayload, ensurePanel };
