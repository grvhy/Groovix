// Console + file logging. The log file is a convenience only: a missing folder, a full disk or a
// read-only host must never stop the bot, so every file write is guarded and the folder is made on demand.
const fs = require('fs');
const path = require('path');

const logDir = process.env.LOG_DIR ? path.resolve(process.env.LOG_DIR) : path.join(__dirname, '..', 'logs');
const logFilePath = path.join(logDir, 'ticket.log');
const MAX_LOG_BYTES = 5 * 1024 * 1024; // start a fresh file after 5 MB so the host disk never fills up

const colors = { reset: '\x1b[0m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', white: '\x1b[37m' };
const levelColor = { INFO: colors.green, ERROR: colors.red, WARN: colors.yellow };

let fileWarningShown = false;

function writeToFile(line) {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    try {
      if (fs.statSync(logFilePath).size > MAX_LOG_BYTES) fs.renameSync(logFilePath, `${logFilePath}.old`);
    } catch { /* no log file yet */ }
    fs.appendFileSync(logFilePath, line, 'utf8');
  } catch (error) {
    if (!fileWarningShown) {
      fileWarningShown = true;
      try { console.log(`[Groovix] Could not write to ${logFilePath} (${error.code || error.message}). Logging to the console only.`); } catch { /* nothing else to do */ }
    }
  }
}

function xeonLog(level, message) {
  try {
    const name = String(level || 'INFO').toUpperCase();
    const time = new Date().toLocaleString('en-GB', { timeZone: process.env.LOG_TIMEZONE || 'Europe/London', hour12: false });
    const text = message instanceof Error ? `${message.message}\n${message.stack}` : String(message);
    const tag = `${colors.white}[${colors.cyan}Groovix${colors.white}]${colors.reset}`;
    try { console.log(`[${time}] ${levelColor[name] || ''}${name}${colors.reset} ${tag} ${text}`); } catch { /* console closed */ }
    writeToFile(`[${time}] ${name} [Groovix] ${text}\n`);
  } catch { /* logging must never throw */ }
}

module.exports = { xeonLog, logFilePath };
