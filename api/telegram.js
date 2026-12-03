/*
 * /api/telegram: webhook for the Vireo Telegram bot.
 *
 * In a group it checks every message with the Vireo engine (moderation
 * template, strict thresholds, whole words) and warns about likely scams and
 * spam, or deletes them when GUARD_MODE=delete and the bot is an admin.
 * It welcomes new members with the official contract and answers /check,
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

const say = (chat, text, replyTo) => tg('sendMessage', {
  chat_id: chat, text, disable_web_page_preview: true,
  ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
});

/* Everything the bot does for one update. `api` is injectable for tests. */
async function handleUpdate(update, api = { say, tg, mode: MODE }) {
  const m = update && update.message;
  if (!m || !m.chat || (m.from && m.from.is_bot)) return 'ignored';
  const chat = m.chat.id;
  const isPrivate = m.chat.type === 'private';

  if (Array.isArray(m.new_chat_members) && m.new_chat_members.length) {
    const people = m.new_chat_members.filter((u) => !u.is_bot);
    if (!people.length) { await api.say(chat, g.HELP); return 'intro'; }
    await api.say(chat, g.welcome(people.map((u) => u.first_name || 'friend').slice(0, 5)));
    return 'welcome';
  }

  const text = m.text || m.caption || '';
  if (!text) return 'ignored';

  const c = g.parseCommand(text);
  if (c) {
    if (c.cmd === 'ca' || c.cmd === 'contract') { await api.say(chat, g.CA_TEXT, m.message_id); return 'ca'; }
    if (c.cmd === 'links') { await api.say(chat, g.LINKS, m.message_id); return 'links'; }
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
    if (c.cmd === 'start' || c.cmd === 'help') { await api.say(chat, g.HELP, m.message_id); return 'help'; }
    if (isPrivate) { await api.say(chat, g.HELP); return 'help'; }
    return 'ignored';
  }

  const res = g.check(text);
  if (isPrivate) { await api.say(chat, g.checkReply(res), m.message_id); return 'check'; }

  const warning = g.groupWarning(res);
  if (!warning) return 'ok';
  if (res.verdict === 'scam' && api.mode() === 'delete') {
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
  await tg('setWebhook', { url, secret_token: SECRET(), allowed_updates: ['message'] });
  await tg('setMyCommands', { commands: [
    { command: 'check', description: 'Check a message for scam patterns' },
    { command: 'ca', description: 'Official $VIREO contract' },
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
