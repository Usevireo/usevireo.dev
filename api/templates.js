/*
 * GET /api/templates
 * The built-in templates and their fields, ready to copy into your own schema.
 */
'use strict';

const engine = require('../pg-core.js');
const { VERSION, cors, send, fail } = require('./_lib/http.js');

module.exports = function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET') return fail(res, 405, 'method_not_allowed', 'Use GET.');
  const templates = Object.entries(engine.PRESETS).map(([id, p]) => ({
    id,
    name: p.name,
    fields: p.fields,
    examples: p.examples,
  }));
  send(res, 200, { engine: VERSION, templates });
};
