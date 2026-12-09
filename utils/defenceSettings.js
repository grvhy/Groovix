// Editable protection limits reuse the existing backed-up settings store.
const { setting, setSetting, resetSettings } = require('./protect');
const DEFINITIONS = [
  ['LINK_TIMEOUT_AT', 'Link warnings before timeout (0 disables)', 3, 0, 50],
  ['LINK_STRIKE_MINUTES', 'Link warning window in minutes', 10, 1, 1440],
  ['LINK_TIMEOUT_MINUTES', 'Link timeout in minutes', 10, 1, 40320],
  ['SCAM_TIMEOUT_MINUTES', 'First scam timeout in minutes', 1440, 1, 40320],
  ['SCAM_REPEAT_TIMEOUT_MINUTES', 'Repeat scam timeout in minutes', 10080, 1, 40320],
  ['SCAM_REPEAT_AT', 'Scam strike for longer timeout', 2, 2, 50],
  ['SCAM_BAN_AFTER', 'Scam strikes before ban (0 disables)', 3, 0, 50],
  ['STRIKE_DAYS', 'Scam and picture strike window in days', 30, 1, 365],
  ['CROSS_POST_TIMEOUT_MINUTES', 'Cross-channel spam timeout in minutes', 60, 1, 40320],
  ['CROSS_POST_CHANNELS', 'Cross-post channel limit (links/pictures trigger one sooner)', 3, 2, 20],
  ['CROSS_POST_SECONDS', 'Cross-post window in seconds', 60, 10, 600],
  ['MEME_GUARD_TIMEOUT_MINUTES', 'Picture timeout in minutes', 60, 0, 40320],
  ['NSFW_REPEAT_TIMEOUT_MINUTES', 'Repeat picture timeout in minutes', 1440, 1, 40320],
  ['NSFW_BAN_AFTER', 'Picture strikes before ban (0 disables)', 4, 0, 50],
  ['WARN_TIMEOUT_AT', 'Formal warnings before timeout (0 disables)', 3, 0, 50],
  ['WARN_TIMEOUT_MINUTES', 'Formal warning timeout in minutes', 60, 1, 40320],
];
const definitions = DEFINITIONS.map(([key, label, fallback, min, max]) => ({ key, label, fallback, min, max }));
function value(key) {
  const rule = definitions.find(d => d.key === key);
  if (!rule) return null;
  const raw = setting(key).trim();
  const n = Number(raw);
  return raw !== '' && Number.isInteger(n) && n >= rule.min && n <= rule.max ? n : rule.fallback;
}
function validate(key, n) {
  const rule = definitions.find(d => d.key === key);
  if (!rule) return 'Unknown protection setting.';
  if (!Number.isInteger(n) || n < rule.min || n > rule.max) return `Use a whole number from ${rule.min} to ${rule.max}.`;
  const first = key === 'SCAM_TIMEOUT_MINUTES' ? n : value('SCAM_TIMEOUT_MINUTES');
  const repeat = key === 'SCAM_REPEAT_TIMEOUT_MINUTES' ? n : value('SCAM_REPEAT_TIMEOUT_MINUTES');
  if (repeat < first) return 'The repeat scam timeout cannot be shorter than the first timeout.';
  return null;
}
function set(key, n) {
  const error = validate(key, n);
  if (error !== null) return { error };
  const before = value(key);
  setSetting(key, n);
  return { before, after: value(key) };
}
function reset(key) {
  const rule = definitions.find(d => d.key === key);
  if (!rule) return { error: 'Unknown protection setting.' };
  const raw = (process.env[key] || '').trim();
  const n = Number(raw);
  const candidate = raw !== '' && Number.isInteger(n) && n >= rule.min && n <= rule.max ? n : rule.fallback;
  const error = validate(key, candidate);
  if (error !== null) return { error };
  const before = value(key);
  resetSettings([key]);
  return { before, after: value(key) };
}
module.exports = { definitions, value, validate, set, reset };
