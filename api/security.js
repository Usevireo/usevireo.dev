/*
 * GET /api/security : live security checks for the $VIREO token, read from
 * Robinhood Chain (bytecode, proxy slots, balances). Cached for 5 minutes.
 * Used by usevireo.dev/security.
 */
'use strict';

const { security } = require('./_lib/security.js');
const { send, cors } = require('./_lib/http.js');

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET') return send(res, 405, { ok: false });
  try {
    const s = await security();
    res.setHeader('CDN-Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return send(res, 200, s);
  } catch (e) {
    return send(res, 502, { ok: false, error: 'Could not read Robinhood Chain right now. Try again in a minute.' });
  }
};
