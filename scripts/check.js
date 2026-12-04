// Run with: npm run check
// Logs in, runs the setup health check for every server the bot is in, prints the result and logs out again.
// Nothing is posted in Discord. Use it before starting the bot for real.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { Client, IntentsBitField, Events } = require('discord.js');
const health = require('../utils/health');

const token = process.env.BOT_TOKEN;
if (!token || token === 'paste_your_bot_token_here') {
  console.log('❌ No bot token. Rename .env.example to .env and put your token after BOT_TOKEN=');
  console.log(health.toText({ sections: [{ title: 'Saved data', items: health.checkStorage() }], ok: 0, warn: 0, fail: 1 }));
  process.exit(1);
}
const client = new Client({ intents: [IntentsBitField.Flags.Guilds] });
client.once(Events.ClientReady, async () => {
  let failed = 0;
  if (!client.guilds.cache.size) { console.log('❌ The bot is not in any server yet. Invite it first.'); failed++; }
  for (const guild of client.guilds.cache.values()) {
    await guild.roles.fetch().catch(() => {});
    await guild.members.fetchMe().catch(() => {});
    const result = health.run(guild);
    failed += result.fail;
    console.log(`\n===== ${guild.name} =====${health.toText(result)}`);
  }
  await client.destroy();
  process.exit(failed ? 1 : 0);
});
client.login(token).catch((error) => { console.log(`❌ Could not log in: ${error.message}`); process.exit(1); });
