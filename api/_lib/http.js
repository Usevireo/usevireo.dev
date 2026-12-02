/* Small helpers shared by the API routes. Files under api/_lib are not routes. */
'use strict';

const VERSION = 'vireo-playground-1.5.0';

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Vireo-Engine', VERSION);
  res.end(JSON.stringify(body, null, 2));
}

function fail(res, status, code, message, extra) {
  send(res, status, { error: { code, message, ...(extra || {}) } });
}

/* Read a JSON body whether or not the platform already parsed it. */
async function readJson(req, limit = 512 * 1024) {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = typeof req.body === 'string' ? req.body : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!raw && req.readable !== false && typeof req.on === 'function') {
    raw = await new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { reject(Object.assign(new Error('too large'), { code: 'too_large' })); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }
  if (raw.length > limit) throw Object.assign(new Error('too large'), { code: 'too_large' });
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw Object.assign(new Error('bad json'), { code: 'bad_json' });
  }
}

module.exports = { VERSION, cors, send, fail, readJson };
