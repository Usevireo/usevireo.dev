/*
 * GET /api/progress : $VIREO bonding progress, read live from Robinhood Chain.
 * Cached for 60 s at the edge. Used by usevireo.dev/progress and /progress in
 * the Telegram bot.
 */
'use strict';

const { progress } = require('./_lib/progress.js');
const { send, cors } = require('./_lib/http.js');

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET') return send(res, 405, { ok: false });
  try {
    const p = await progress();
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=60, stale-while-revalidate=120');
    return send(res, 200, p);
  } catch (e) {
    return send(res, 502, { ok: false, error: 'Could not read Robinhood Chain right now. Try again in a minute.' });
  }
};
