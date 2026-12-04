// /untimeout: end a member's timeout early. The reason is saved and posted in the server logs.
const { untimeoutCommand } = require('../utils/moderation');

module.exports = untimeoutCommand('untimeout', "Remove a user's timeout early.");
