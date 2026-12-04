// /mute: the same as /timeout (a Discord timeout stops someone typing and talking). The reason is logged.
const { timeoutCommand } = require('../utils/moderation');

module.exports = timeoutCommand('mute', 'Mute a user (stops them typing and talking for a set time).');
