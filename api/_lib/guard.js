/*
 * What the Vireo Telegram bot says and does. Pure functions, no network, so
 * they can be tested on their own. Same rules as the open-source guard in
 * github.com/Usevireo/vireo-playground/tree/main/examples/telegram-guard.
 */
'use strict';

const engine = require('../../pg-core.js');

const CA = '0x1db2985a29fcd16a6c70f1c9f169440bd299bddf';
// strict bars: only act when the engine is sure
const THRESHOLD = { scam_risk: 0.85, spam: 0.9, '*': 0.8 };
const OPTIONS = { negation: true, wholeWords: true };

function wordsOf(why) {
  const m = /matched: ([^;]+)/.exec(why || '');
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
}

/* Check one message. Returns { verdict: 'scam' | 'unsure' | 'spam' | 'ok', words }. */
function check(text) {
  const r = engine.decide(String(text).slice(0, 4000), engine.PRESETS.moderation.fields, OPTIONS);
  const sure = (k) => r[k] && r[k].p >= engine.thresholdFor(THRESHOLD, k);
  const scamHigh = r.scam_risk && r.scam_risk.value === 'high';
  if (scamHigh && sure('scam_risk')) return { verdict: 'scam', words: wordsOf(r.scam_risk.why) };
  if (r.spam && r.spam.value === true && sure('spam')) return { verdict: 'spam', words: wordsOf(r.spam.why) };
  // with no matched words the engine still picks a value at low confidence: that is not a signal
  if (scamHigh && wordsOf(r.scam_risk.why).length) return { verdict: 'unsure', words: wordsOf(r.scam_risk.why) };
  return { verdict: 'ok', words: [] };
}

const why = (words) => (words.length ? ` (matched: ${words.slice(0, 4).join(', ')})` : '');

/* Warning posted in a group. Only for verdicts the guard acts on. */
function groupWarning(res) {
  if (res.verdict === 'scam') {
    return `⚠️ Careful: this message looks like a scam${why(res.words)}. Admins never DM first, and nobody legit asks for a seed phrase or private key.\nGot a DM like this? Check it at usevireo.dev/scam-check`;
  }
  if (res.verdict === 'spam') return `⚠️ This message looks like spam${why(res.words)}.`;
  return null;
}

/* Answer to /check or a private message. Always says something. */
function checkReply(res) {
  switch (res.verdict) {
    case 'scam': return `🚩 Likely scam${why(res.words)}.\nDo not reply, do not click links in it, never share your seed phrase or private key.`;
    case 'unsure': return `⚠️ Be careful: this might be a scam${why(res.words)}. Check with the project on its official channels before you do anything.`;
    case 'spam': return `⚠️ Looks like spam${why(res.words)}. Be careful with any link in it.`;
    default: return '✅ No common scam patterns found.\nThat does not prove it is safe: if it asks for keys, a seed phrase or money, it is still a scam.';
  }
}

const LINKS = [
  'Website: usevireo.dev',
  'Scam Check: usevireo.dev/scam-check',
  'Bonding progress: usevireo.dev/progress',
  'Security, checked live: usevireo.dev/security',
  'Docs and free API: usevireo.dev/docs',
  'GitHub: github.com/Usevireo/vireo-playground',
  'Build record: heyresearch.xyz/project/vireo',
  'X: x.com/Usevireo',
].join('\n');

const CA_TEXT = `Official $VIREO contract (Robinhood Chain):\n${CA}\n\nOnly trust this address. It is also on usevireo.dev. Anyone sending a different one is not us.`;

function welcome(names) {
  const who = names.length ? names.join(', ') : 'there';
  return `Welcome, ${who}! 👋\n\nThis is the Vireo community. Vireo builds decision models: typed answers with a confidence score. This chat is guarded by our own scam check.\n\n• Admins never DM you first.\n• Never share your seed phrase.\n• The only official contract is ${CA}\n\n/check a message · /ca contract · /links`;
}

/* Other groups: Vireo Guard works in any Telegram group, without $VIREO talk. */
const GUARDED = '🛡 Guarded by Vireo · usevireo.dev/guard';
function welcomeOther(names) {
  const who = names.length ? names.join(', ') : 'there';
  return `Welcome, ${who}! 👋\n\nThis group is protected by Vireo Guard.\n\n• Admins never DM you first.\n• Never share your seed phrase.\n• Not sure about a message? Reply /check to it.\n\n${GUARDED}`;
}
const GROUP_INTRO = `Hi! I'm Vireo Guard. I help keep this group safe:\n\n• New members tap a button to prove they are human (give me the "Ban users" admin right)\n• I warn about likely scams and spam (give me "Delete messages" too)\n• /check <message> checks any message\n\nMake me an admin with those two rights and I start right away. Free, and message text is never stored.\n\nusevireo.dev/guard`;
const HELP_OTHER = `I am Vireo Guard. In this group I verify new members and warn about likely scams and spam.\n\n/check <message> check any message (or reply /check to one)\n\nAdd me to your own group for free: usevireo.dev/guard`;

/* Join check: new members are muted until they tap the right picture. */
const VERIFY_CHOICES = ['🐦', '🐟', '🐸', '🐢'];
const verifyPrompt = (name) => `Welcome, ${name}! 👋\n\nTo keep bots out, please tap the bird 🐦 below. You can chat once you have.`;

const HELP = `I am the Vireo guard. In a group I warn about likely scams and spam. Here you can:\n\n/check <message> check any message (or reply /check to one)\n/ca official $VIREO contract\n/progress live bonding progress\n/security live contract checks\n/links website, docs, GitHub\n\nIn a private chat, just send or forward me a message and I will check it.\n\nRun a Telegram group? Add me for free: usevireo.dev/guard`;

/* Parse "/cmd@bot args" into { cmd, args }. */
function parseCommand(text) {
  const m = /^\/([a-z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(String(text || '').trim());
  return m ? { cmd: m[1].toLowerCase(), args: (m[2] || '').trim() } : null;
}

module.exports = { CA, THRESHOLD, check, groupWarning, checkReply, welcome, parseCommand, LINKS, CA_TEXT, HELP, wordsOf, VERIFY_CHOICES, verifyPrompt, welcomeOther, GROUP_INTRO, HELP_OTHER, GUARDED };
