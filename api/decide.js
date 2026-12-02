/*
 * POST /api/decide
 *
 * Free, public v0 of the Vireo API. It runs the same open-source, rule-based
 * engine as the playground (github.com/Usevireo/vireo-playground). It is not
 * the trained model. Nothing you send is stored or logged.
 *
 * Body (JSON):
 *   input      string           one message (max 4,000 characters)
 *   inputs     string[]         or a batch (max 200 messages)
 *   template   string           support | payments | moderation | leads
 *   fields     object[]         or your own fields (instead of template)
 *   threshold  number | object  0.8 by default, or { field: 0.6, "*": 0.8 }
 *   options    object           { negation: true, wholeWords: false }
 */
'use strict';

const engine = require('../pg-core.js');
const { validateFields, normalizeFields } = require('./_lib/schema.js');
const { VERSION, cors, send, fail, readJson } = require('./_lib/http.js');

const MAX_INPUT = 4000;
const MAX_BATCH = 200;

function usage() {
  return {
    name: 'Vireo API v0',
    engine: VERSION,
    note: 'Free and public. Runs the open-source rule-based engine, not the trained model. Nothing is stored.',
    method: 'POST',
    url: 'https://www.usevireo.dev/api/decide',
    body: {
      input: 'I was charged twice for my November invoice, please refund one of them.',
      template: 'support',
      threshold: 0.8,
    },
    templates: Object.keys(engine.PRESETS),
    docs: 'https://www.usevireo.dev/docs#api-v0',
    source: 'https://github.com/Usevireo/vireo-playground',
  };
}

function cleanThreshold(th) {
  if (th === undefined || th === null) return { value: 0.8 };
  const ok = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;
  if (typeof th === 'number') return ok(th) ? { value: th } : { error: 'threshold must be a number between 0 and 1' };
  if (typeof th === 'object' && !Array.isArray(th)) {
    const out = {};
    for (const [k, v] of Object.entries(th)) {
      if (!/^(\*|[a-z][a-z0-9_]{0,39})$/.test(k)) return { error: `threshold key "${k}" is not a field name or "*"` };
      if (!ok(v)) return { error: `threshold for "${k}" must be a number between 0 and 1` };
      out[k] = v;
    }
    return { value: out };
  }
  return { error: 'threshold must be a number or an object of field thresholds' };
}

module.exports = async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method === 'GET') return send(res, 200, usage());
  if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'Use POST with a JSON body, or GET for usage.');

  let body;
  try {
    body = await readJson(req);
  } catch (e) {
    if (e.code === 'too_large') return fail(res, 413, 'too_large', 'The request body is larger than 512 KB.');
    return fail(res, 400, 'bad_json', 'The request body is not valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(res, 400, 'bad_body', 'Send a JSON object.');

  // fields: a built-in template or the caller's own
  let fields;
  let template = null;
  if (body.fields !== undefined) {
    if (!Array.isArray(body.fields)) return fail(res, 400, 'bad_fields', 'fields must be a list.');
    fields = normalizeFields(body.fields);
    const check = validateFields(fields);
    if (!check.ok) return fail(res, 400, 'invalid_fields', 'Some fields are not valid.', { details: check.errors });
  } else {
    template = body.template === undefined ? 'support' : body.template;
    if (typeof template !== 'string' || !Object.prototype.hasOwnProperty.call(engine.PRESETS, template)) {
      return fail(res, 400, 'unknown_template', `template must be one of: ${Object.keys(engine.PRESETS).join(', ')}.`);
    }
    fields = engine.PRESETS[template].fields;
  }

  const th = cleanThreshold(body.threshold);
  if (th.error) return fail(res, 400, 'bad_threshold', th.error);

  const o = body.options || {};
  if (typeof o !== 'object' || Array.isArray(o)) return fail(res, 400, 'bad_options', 'options must be an object.');
  const options = { negation: o.negation !== false, wholeWords: o.wholeWords === true };

  const meta = { engine: VERSION, template, threshold: th.value, options };

  if (body.inputs !== undefined) {
    if (!Array.isArray(body.inputs) || !body.inputs.every((m) => typeof m === 'string')) {
      return fail(res, 400, 'bad_inputs', 'inputs must be a list of strings.');
    }
    if (body.inputs.length > MAX_BATCH) return fail(res, 400, 'too_many_inputs', `Send at most ${MAX_BATCH} inputs per request.`);
    const long = body.inputs.findIndex((m) => m.length > MAX_INPUT);
    if (long >= 0) return fail(res, 400, 'input_too_long', `inputs[${long}] is longer than ${MAX_INPUT} characters.`);
    const batch = engine.decideBatch(body.inputs, fields, th.value, MAX_BATCH, options);
    return send(res, 200, {
      ...meta,
      count: batch.items.length,
      fully_auto: batch.fullyAuto,
      need_review: batch.needReview,
      results: batch.items.map((it) => ({
        input: it.message,
        route: it.auto ? 'auto' : 'review',
        decision: decisionOf(it.result, th.value),
      })),
    });
  }

  if (typeof body.input !== 'string' || !body.input.trim()) return fail(res, 400, 'missing_input', 'Send input (a string) or inputs (a list of strings).');
  if (body.input.length > MAX_INPUT) return fail(res, 400, 'input_too_long', `input is longer than ${MAX_INPUT} characters.`);

  const result = engine.decide(body.input, fields, options);
  const decision = decisionOf(result, th.value);
  const auto = Object.values(decision).every((d) => d.route === 'auto');
  return send(res, 200, { ...meta, route: auto ? 'auto' : 'review', decision });
};

function decisionOf(result, threshold) {
  const out = {};
  for (const [k, x] of Object.entries(result)) {
    const bar = engine.thresholdFor(threshold, k);
    out[k] = { value: x.value, confidence: x.p, threshold: bar, route: x.p >= bar ? 'auto' : 'review', why: x.why };
  }
  return out;
}
