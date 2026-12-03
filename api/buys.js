/*
 * GET /api/buys?key=...  : post new $VIREO buys to the Vireo Telegram group.
 *
 * Meant to be called once a minute by a cron service. Each call handles the
 * previous whole minute (15 s behind, so blocks are in), so calls a minute
 * apart cover every buy exactly once. Add &dry=1 to see the buys without
 * posting. The key comes from /buybot in a private chat with the bot (group
 * admins only), or from BUYBOT_KEY.
 *
 * Env: TELEGRAM_BOT_TOKEN (required), TELEGRAM_CHAT_ID (default @usevireo),
 *      BUY_MIN_ETH (default 0.001), BUYBOT_KEY (optional), ROBINHOOD_RPC (optional)
 */
'use strict';

const crypto = require('node:crypto');
const b = require('./_lib/buys.js');
const { send } = require('./_lib/http.js');

const same = (x, y) => { const a = Buffer.from(String(x)), c = Buffer.from(String(y)); return a.length === c.length && a.length > 0 && crypto.timingSafeEqual(a, c); };

module.exports = async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const key = b.buybotKey();
  if (!key) return send(res, 503, { ok: false, error: 'TELEGRAM_BOT_TOKEN is not set.' });
  if (!same(q.get('key') || '', key)) return send(res, 401, { ok: false });

  const now = Math.floor(Date.now() / 1000);
  const to = Math.floor((now - 15) / 60) * 60;
  const from = to - 60;
  const min = Number(process.env.BUY_MIN_ETH || 0.001);
  const chat = process.env.TELEGRAM_CHAT_ID || '@usevireo';
  const dry = q.get('dry') === '1';

  let buys;
  try { buys = (await b.buysBetween(from, to)).filter((x) => x.eth >= min); } catch (e) { return send(res, 502, { ok: false, error: e.message }); }
  if (!buys.length || dry) return send(res, 200, { ok: true, window: [from, to], posted: 0, buys: dry ? buys : undefined });

  const usd = await b.ethUsd();
  let posted = 0;
  for (const x of buys) {
    const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: b.buyMessage(x, usd), parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: b.BUTTONS }),
    }).then((r) => r.json()).catch(() => ({}));
    if (r.ok) posted++;
  }
  return send(res, 200, { ok: true, window: [from, to], posted });
};
