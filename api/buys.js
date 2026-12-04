/*
 * GET /api/buys?key=...  : post new $VIREO buys to the Vireo Telegram group.
 *
 * Meant to be called once a minute by a cron service. Each call handles the
 * previous whole minute (15 s behind, so blocks are in), so calls a minute
 * apart cover every buy exactly once. Add &dry=1 to see the buys without
 * posting. The key comes from /buybot in a private chat with the bot (group
 * admins only), or from BUYBOT_KEY.
 *
 * The same call also posts bonding milestones (10%, 25%, 50%, 75%, 90%,
 * bonded) the minute the curve passes one, and a daily update at
 * DAILY_POST_UTC (default 13, i.e. 13:00 UTC). &daily=1 with &dry=1 previews it.
 *
 * Env: TELEGRAM_BOT_TOKEN (required), TELEGRAM_CHAT_ID (default @usevireo),
 *      BUY_MIN_ETH (default 0.001), BUYBOT_KEY (optional), ROBINHOOD_RPC (optional),
 *      DAILY_POST_UTC (optional)
 */
'use strict';

const crypto = require('node:crypto');
const b = require('./_lib/buys.js');
const P = require('./_lib/progress.js');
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

  const post = (text, buttons) => fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true, ...(buttons ? { reply_markup: buttons } : {}) }),
  }).then((r) => r.json()).then((r) => Boolean(r.ok)).catch(() => false);
  const postHtml = (text) => fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: b.BUTTONS }),
  }).then((r) => r.json()).then((r) => Boolean(r.ok)).catch(() => false);

  let buys;
  try { buys = (await b.buysBetween(from, to)).filter((x) => x.eth >= min); } catch (e) { return send(res, 502, { ok: false, error: e.message }); }

  // milestones and the daily update; a failure here never blocks buy alerts
  const extra = [];
  let clock = null, p = null;
  const getP = async () => (p = p || await P.progress());
  try {
    clock = await P.chainClock();
    const crossed = await P.milestonesBetween(clock, from, to);
    if (crossed.length) extra.push(P.milestoneText(crossed[crossed.length - 1], await getP()));
  } catch (e) { /* recent state not available: skip this minute */ }
  const dailyHour = Number(process.env.DAILY_POST_UTC || 13);
  if ((to % 86400 === dailyHour * 3600) || (dry && q.get('daily') === '1')) {
    try {
      clock = clock || await P.chainClock();
      const dayStart = P.blockAt(clock, to - 86400), dayEnd = P.blockAt(clock, to);
      const [cur, before, day, sells] = await Promise.all([getP(), P.holders('0x' + dayStart.toString(16)), b.buysBetween(to - 86400, to), P.sellsBetween(dayStart, dayEnd)]);
      extra.push(P.dailyText(cur, before, day, to, sells));
    } catch (e) { /* try again tomorrow */ }
  }

  if (dry) return send(res, 200, { ok: true, window: [from, to], posted: 0, buys, extra });
  if (!buys.length && !extra.length) return send(res, 200, { ok: true, window: [from, to], posted: 0 });

  const usd = buys.length ? await b.ethUsd() : null;
  let posted = 0;
  for (const x of buys) if (await postHtml(b.buyMessage(x, usd))) posted++;
  for (const t of extra) if (await post(t, b.BUTTONS)) posted++;
  return send(res, 200, { ok: true, window: [from, to], posted });
};
