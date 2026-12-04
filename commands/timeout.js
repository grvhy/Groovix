/*******************************************************************************************************
* @author: Xeon (https://github.com/Avexiis / https://discord.com/users/975580212236521512)
*******************************************************************************************************/
// /timeout: time a member out. The reason is saved and posted in the server logs.
const { timeoutCommand } = require('../utils/moderation');

module.exports = timeoutCommand('timeout', 'Timeout a user.');
