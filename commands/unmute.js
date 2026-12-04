// /unmute: the same as /untimeout. The reason is logged.
const { untimeoutCommand } = require('../utils/moderation');

module.exports = untimeoutCommand('unmute', 'Unmute a user early.');
