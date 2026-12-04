/*
 * /api/telegram: webhook for the Vireo Telegram bot.
 *
 * In a group it checks every message with the Vireo engine (moderation
 * template, strict thresholds, whole words) and warns about likely scams and
 * spam, or deletes them when GUARD_MODE=delete and the bot is an admin.
 * Works in any group: the $VIREO group (@usevireo) also gets /ca, /links,
 * /progress and /security; other groups get the guard only (usevireo.dev/guard).
 * New members are muted until they tap the right button (needs the bot's
 * "Ban users" admin right), then welcomed with the official contract. It answers /check,
 * /ca, /links and /help. In a private chat, any message is checked.
 * Message text is never stored or logged.
 *
 * Environment variables (set in Vercel, never in code). Only the token is required:
 *   TELEGRAM_BOT_TOKEN       from @BotFather
 *   TELEGRAM_WEBHOOK_SECRET  optional; derived from the token when not set
 *   GUARD_MODE               warn (default) or delete
 *
 * One-time setup, after deploying: open
 *   https://www.usevireo.dev/api/telegram?setup
 */
'use strict';

const crypto = require('node:crypto');
const g = require('./_lib/guard.js');
const { send, readJson } = require('./_lib/http.js');
const { buybotKey } = require('./_lib/buys.js');
const { progress, progressText } = require('./_lib/progress.js');
const { security } = require('./_lib/security.js');
const GROUP = () => process.env.TELEGRAM_CHAT_ID || '@usevireo';

const TOKEN = () => process.env.TELEGRAM_BOT_TOKEN || '';
// webhook secret: set one, or it is derived from the token (so only the token is needed)
const SECRET = () => process.env.TELEGRAM_WEBHOOK_SECRET ||
  (TOKEN() ? crypto.createHash('sha256').update('vireo-webhook:' + TOKEN()).digest('hex').slice(0, 48) : '');
const MODE = () => (process.env.GUARD_MODE === 'delete' ? 'delete' : 'warn');

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function tg(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`${method} failed: ${data.description || res.status}`);
  return data.result;
}

const say = (chat, text, replyTo, extra) => tg('sendMessage', {
  chat_id: chat, text, disable_web_page_preview: true,
  ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
  ...(extra || {}),
});

/* Join check. Each button carries a signature that says whether it is the
 * right one, so nothing needs to be stored and the answer cannot be forged. */
const sig = (chat, uid, idx, ok) => crypto.createHmac('sha256', 'vireo-verify:' + SECRET())
  .update(`${chat}:${uid}:${idx}:${ok ? 1 : 0}`).digest('hex').slice(0, 16);
const MUTED = { can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false,
  can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false,
  can_send_other_messages: false, can_add_web_page_previews: false };
const OPEN = Object.fromEntries(Object.keys(MUTED).map((k) => [k, true]));
const cleanName = (u) => String((u && u.first_name) || 'friend').slice(0, 40);

/* The $VIREO community group gets $VIREO talk; any other group gets plain Vireo Guard. */
const isHome = (c) => Boolean(c) && (String(c.username || '').toLowerCase() === 'usevireo' ||
  (Boolean(process.env.TELEGRAM_CHAT_ID) && String(c.id) === String(process.env.TELEGRAM_CHAT_ID)));
const welcomeFor = (c, names) => (isHome(c) ? g.welcome(names) : g.welcomeOther(names));
const VIREO_ONLY = new Set(['ca', 'contract', 'links', 'security', 'audit', 'progress', 'bonding']);

function verifyKeyboard(chat, uid) {
  const order = g.VERIFY_CHOICES.map((e, i) => i).sort(() => Math.random() - 0.5);
  return { inline_keyboard: [order.map((i) => ({ text: g.VERIFY_CHOICES[i], callback_data: `v:${uid}:${i}:${sig(chat, uid, i, i === 0)}` }))] };
}

async function handleVerify(q, api) {
  const [kind, uid, idx, s] = String(q.data || '').split(':');
  if (kind !== 'v' || !q.message) return 'ignored';
  const chat = q.message.chat.id;
  const answer = (text) => api.tg('answerCallbackQuery', { callback_query_id: q.id, text }).catch(() => {});
  if (String(q.from.id) !== uid) { await answer('This button is for the new member.'); return 'verify-other'; }
  if (s !== sig(chat, uid, idx, true)) { await answer('Not quite. Tap the bird 🐦.'); return 'verify-wrong'; }
  // give back the group's normal permissions
  const info = await api.tg('getChat', { chat_id: chat }).catch(() => null);
  const perms = (info && info.permissions) || OPEN;
  await api.tg('restrictChatMember', { chat_id: chat, user_id: Number(uid), permissions: perms, use_independent_chat_permissions: true });
  await answer('Thanks, you are verified!');
  await api.tg('deleteMessage', { chat_id: chat, message_id: q.message.message_id }).catch(() => {});
  await api.say(chat, welcomeFor(q.message.chat, [cleanName(q.from)]));
  return 'verified';
}

/* Everything the bot does for one update. `api` is injectable for tests. */
async function handleUpdate(update, api = { say, tg, mode: MODE }) {
  if (update && update.callback_query) return handleVerify(update.callback_query, api);
  const m = update && update.message;
  if (!m || !m.chat || (m.from && m.from.is_bot)) return 'ignored';
  const chat = m.chat.id;
  const isPrivate = m.chat.type === 'private';
  const home = isHome(m.chat);

  if (Array.isArray(m.new_chat_members) && m.new_chat_members.length) {
    const people = m.new_chat_members.filter((u) => !u.is_bot);
    if (!people.length) { await api.say(chat, home ? g.HELP : g.GROUP_INTRO); return 'intro'; }
    let asked = 0;
    for (const u of people.slice(0, 5)) {
      // mute until they pass the check; without the right to restrict, just welcome
      const muted = await api.tg('restrictChatMember', { chat_id: chat, user_id: u.id, permissions: MUTED, use_independent_chat_permissions: true }).then(() => true, () => false);
      if (!muted) continue;
      await api.say(chat, g.verifyPrompt(cleanName(u)), undefined, { reply_markup: verifyKeyboard(chat, u.id) });
      asked++;
    }
    if (asked) return 'verify';
    await api.say(chat, welcomeFor(m.chat, people.map(cleanName).slice(0, 5)));
    return 'welcome';
  }

  const text = m.text || m.caption || '';
  if (!text) return 'ignored';

  const c = g.parseCommand(text);
  if (c) {
    // other groups only get the guard: no $VIREO commands there
    if (!home && !isPrivate && VIREO_ONLY.has(c.cmd)) return 'ignored';
    if (c.cmd === 'ca' || c.cmd === 'contract') { await api.say(chat, g.CA_TEXT, m.message_id); return 'ca'; }
    if (c.cmd === 'links') { await api.say(chat, g.LINKS, m.message_id); return 'links'; }
    if (c.cmd === 'security' || c.cmd === 'audit') {
      const r = await (api.security || security)().catch(() => null);
      const msg = r
        ? `$VIREO security, read live from the contract

${r.checks.map((x) => `${x.pass ? '✅' : '⚠️'} ${x.title}`).join('\n')}

Burned: ${r.supply.burned.toLocaleString('en-US')} VIREO
Largest wallet: ${r.holders.top_wallet_pct_of_supply}% of supply

How each check works: usevireo.dev/security`
        : 'Could not read Robinhood Chain right now. See usevireo.dev/security';
      await api.say(chat, msg, m.message_id);
      return 'security';
    }
    if (c.cmd === 'progress' || c.cmd === 'bonding') {
      const p = await (api.progress || progress)().catch(() => null);
      await api.say(chat, p ? progressText(p) : 'Could not read Robinhood Chain right now. See usevireo.dev/progress', m.message_id);
      return 'progress';
    }
    if (c.cmd === 'check') {
      const target = c.args || (m.reply_to_message && (m.reply_to_message.text || m.reply_to_message.caption)) || '';
      if (!target) { await api.say(chat, 'Send /check followed by the message, or reply /check to a message.', m.message_id); return 'check-empty'; }
      await api.say(chat, g.checkReply(g.check(target)), m.message_id);
      return 'check';
    }
    if (c.cmd === 'buybot' && isPrivate) {
      // only admins of the community group get the cron link
      const member = await api.tg('getChatMember', { chat_id: GROUP(), user_id: m.from.id }).catch(() => null);
      if (!member || !['creator', 'administrator'].includes(member.status)) {
        await api.say(chat, `Only admins of ${GROUP()} can set up buy alerts.`); return 'buybot-denied';
      }
      await api.say(chat, `Buy alerts for ${GROUP()}.\n\nAsk a cron service (for example cron-job.org) to open this link every minute. Keep it private:\n\nhttps://www.usevireo.dev/api/buys?key=${buybotKey()}\n\nAdd &dry=1 to the end to see buys without posting.`);
      return 'buybot';
    }
    if (c.cmd === 'start' || c.cmd === 'help') { await api.say(chat, home || isPrivate ? g.HELP : g.HELP_OTHER, m.message_id); return 'help'; }
    if (isPrivate) { await api.say(chat, g.HELP); return 'help'; }
    return 'ignored';
  }

  const res = g.check(text);
  if (isPrivate) { await api.say(chat, g.checkReply(res), m.message_id); return 'check'; }

  let warning = g.groupWarning(res);
  if (!warning) return 'ok';
  if (!home) warning += `\n\n${g.GUARDED}`;
  if (res.verdict === 'scam' && home && api.mode() === 'delete') {
    const gone = await api.tg('deleteMessage', { chat_id: chat, message_id: m.message_id }).then(() => true, () => false);
    await api.say(chat, warning, gone ? undefined : m.message_id);
    return gone ? 'deleted' : 'warned';
  }
  await api.say(chat, warning, m.message_id);
  return 'warned';
}

// The webhook always points at this site, so opening the setup link again is harmless.
const WEBHOOK_URL = () => process.env.TELEGRAM_WEBHOOK_URL || 'https://www.usevireo.dev/api/telegram';

async function setup(res) {
  const url = WEBHOOK_URL();
  await tg('setWebhook', { url, secret_token: SECRET(), allowed_updates: ['message', 'callback_query'] });
  await tg('setMyCommands', { commands: [
    { command: 'check', description: 'Check a message for scam patterns' },
    { command: 'ca', description: 'Official $VIREO contract' },
    { command: 'progress', description: 'Live $VIREO bonding progress' },
    { command: 'security', description: 'Live checks on the $VIREO contract' },
    { command: 'links', description: 'Website, docs, GitHub' },
    { command: 'help', description: 'What this bot does' },
  ] });
  const me = await tg('getMe');
  return send(res, 200, { ok: true, bot: `@${me.username}`, webhook: url, mode: MODE() });
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const configured = Boolean(TOKEN());
    if (q.has('setup')) {
      if (!configured) return send(res, 503, { ok: false, error: 'Add TELEGRAM_BOT_TOKEN in Vercel (Settings > Environment Variables), redeploy, then open this link again.' });
      try { return await setup(res); } catch (e) { return send(res, 502, { ok: false, error: e.message.replace(TOKEN(), '***') }); }
    }
    return send(res, 200, { name: 'Vireo Telegram bot webhook', configured });
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false });
  if (!SECRET() || !same(req.headers['x-telegram-bot-api-secret-token'] || '', SECRET())) return send(res, 401, { ok: false });

  let update;
  try { update = await readJson(req); } catch (e) { return send(res, 200, { ok: true }); }
  try { await handleUpdate(update); } catch (e) { console.error('telegram update failed:', e.message); }
  // always 200 so Telegram does not retry the same update
  return send(res, 200, { ok: true });
};

module.exports.handleUpdate = handleUpdate;
