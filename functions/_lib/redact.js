// Server-side twin of fsearch/redact.py and site/analytics.js. Keep the three in step:
// tests/test_redact.py runs all of them on the same samples.
export const MAX_QUERY = 80;
export const MAX_REQUEST = 120;
export const MAX_NOTE = 300;
export const REDACTED = "[redacted]";

const WS = /[ \t\n\r\f\v ]+/g;
const DIGITS = /[0-9]{6,}/;
// Eight or more digits with at most two separator characters between digits: a phone number.
const PHONE = /\+?[0-9](?:[ \t()\-]{0,2}[0-9]){7,}/;
const URLISH = /(?:[a-z][a-z0-9+.\-]*:\/\/|\bwww\.|\b[a-z0-9\-]+\.(?:com|org|net|edu|gov|io|in|co|info|me|ly|app|dev|uk|us|xyz|ru|cn|de)\b)/i;

export function isSensitive(text) {
  return text.indexOf("@") !== -1 || DIGITS.test(text) || PHONE.test(text) || URLISH.test(text);
}

export function normalise(text, limit) {
  text = text.toLowerCase().replace(WS, " ").replace(/^ +| +$/g, "");
  return Array.from(text).slice(0, limit).join("").replace(/^ +| +$/g, "");
}

export function analyticsText(text, limit) {
  return isSensitive(text) ? REDACTED : normalise(text, limit);
}
