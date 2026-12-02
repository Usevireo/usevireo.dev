/*
 * Vireo Playground engine.
 *
 * A small, transparent, rule-based stand-in for Vireo Decide. Every field gets
 * a typed value, a confidence score between 0 and 1, and the words that led to
 * it. A threshold then routes each field to "auto" or "review".
 *
 * This is the same code that runs the playground on https://www.usevireo.dev.
 * It is a prototype that shows how Vireo Decide behaves. It is not the model.
 *
 * Negated keywords ("I do not want a refund") do not count as evidence, and
 * thresholds can be one number or a different bar for each field.
 *
 * Works in the browser (window.Vireo) and in Node (require / import).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') {
    window.Vireo = api;
    // names used by the website
    window.VIREO_PRESETS = api.PRESETS;
    window.vireoDecide = api.decide;
  }
})(this, function () {
  'use strict';

  /**
   * Templates. Each field is either:
   *   { name, type: 'boolean', options: [{ v: 'true', k: 'comma, separated, keywords' }] }
   *   { name, type: 'enum',    options: [{ v: 'value', k: 'keywords' }, ...] }
   */
  const PRESETS = {
    support: {
      name: 'Support triage',
      examples: [
        'I was charged twice for my November invoice, please refund one of them.',
        'The app crashes every time I upload a photo. I need this fixed today, it is blocking my whole team.',
        'We have 40 support agents and want to see pricing for a team plan before Q1.',
        'Hey, quick question about how your product works?',
      ],
      fields: [
        { name: 'team', type: 'enum', options: [
          { v: 'billing', k: 'charge, charged, invoice, refund, payment, billing, card, paid, receipt' },
          { v: 'support', k: 'crash, bug, error, broken, not working, fix, upload, login, slow, issue, problem' },
          { v: 'sales', k: 'pricing, plan, team plan, demo, agents, seats, quote, enterprise, buy, trial' },
        ] },
        { name: 'urgency', type: 'enum', options: [
          { v: 'high', k: "today, urgent, asap, immediately, blocking, down, twice, cannot, can't" },
          { v: 'medium', k: 'soon, this week, before, please, need' },
          { v: 'low', k: 'quick question, curious, wondering, no rush, not urgent, whenever, how' },
        ] },
        { name: 'is_refund_request', type: 'boolean', options: [
          { v: 'true', k: 'refund, money back, charged twice, reimburse' },
        ] },
      ],
    },
    payments: {
      name: 'Payment risk',
      examples: [
        '$2,400 purchase on a brand new card, third attempt in 5 minutes, shipping to a different country.',
        'Regular monthly $15 purchase from an existing customer, same card as usual.',
        'Customer disputes a charge, says they never made this order.',
      ],
      fields: [
        { name: 'risk', type: 'enum', options: [
          { v: 'high', k: 'new card, brand new, third attempt, attempts, different country, never made, dispute, stolen' },
          { v: 'low', k: 'regular, monthly, existing customer, same card, usual' },
        ] },
        { name: 'action', type: 'enum', options: [
          { v: 'hold', k: 'new card, attempts, different country, dispute, stolen' },
          { v: 'approve', k: 'regular, monthly, existing customer, same card' },
        ] },
        { name: 'is_dispute', type: 'boolean', options: [
          { v: 'true', k: 'dispute, chargeback, never made, did not order' },
        ] },
      ],
    },
    moderation: {
      name: 'Moderation',
      examples: [
        'DM me for a free airdrop link 🎁 limited spots!',
        'Send me your seed phrase to claim your free reward.',
        'Great update today, looking forward to v2!',
      ],
      fields: [
        { name: 'spam', type: 'boolean', options: [
          { v: 'true', k: 'dm me, free, airdrop, limited, giveaway, click, reward, claim' },
        ] },
        { name: 'scam_risk', type: 'enum', options: [
          { v: 'high', k: 'seed phrase, private key, airdrop link, send me, connect wallet, double' },
          { v: 'low', k: 'great, update, thanks, looking forward, nice' },
        ] },
        { name: 'tone', type: 'enum', options: [
          { v: 'positive', k: 'great, thanks, love, looking forward, nice' },
          { v: 'negative', k: 'scam, worst, hate, angry, terrible' },
          { v: 'neutral', k: 'question, how, when, what' },
        ] },
      ],
    },
    leads: {
      name: 'Lead qualification',
      examples: [
        'We are a fintech with SSO and an annual contract in mind. Can we book a demo this week?',
        'Just a student looking around, how does the free plan work?',
        'Our team wants to switch from our current tool next quarter, what does pricing look like?',
      ],
      fields: [
        { name: 'intent', type: 'enum', options: [
          { v: 'buying', k: 'book a demo, demo, pricing, contract, quote, switch from, purchase, buy, annual, trial for our' },
          { v: 'exploring', k: 'looking around, curious, student, free plan, just checking, how does, wondering' },
        ] },
        { name: 'company_size', type: 'enum', options: [
          { v: 'enterprise', k: 'enterprise, sso, procurement, security review, annual contract, compliance, hundreds of' },
          { v: 'team', k: 'our team, team of, startup, small business, small team, agency' },
          { v: 'individual', k: 'student, personal, hobby, just me, freelancer, side project' },
        ] },
        { name: 'timeline', type: 'enum', options: [
          { v: 'now', k: 'this week, asap, today, urgent, right away, immediately' },
          { v: 'this_quarter', k: 'next quarter, this month, next month, soon, before the end' },
          { v: 'no_rush', k: 'looking around, someday, later, no rush, just checking, eventually' },
        ] },
        { name: 'wants_demo', type: 'boolean', options: [
          { v: 'true', k: 'demo, call, walkthrough, meeting, talk to sales' },
        ] },
      ],
    },
  };

  const round2 = (x) => +x.toFixed(2);
  const keywords = (k) => k.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

  /*
   * Negation. A keyword does not count when one of these words appears up to
   * four words before it, inside the same clause. "I do not want a refund"
   * no longer counts as a refund request. "can't" and "cannot" are left out on
   * purpose: "can't log in" describes a problem, it does not deny one.
   */
  const NEGATORS = new Set([
    'not', 'no', 'never', 'without', 'nor', 'neither',
    "don't", 'dont', "didn't", 'didnt', "doesn't", 'doesnt',
    "isn't", 'isnt', "wasn't", 'wasnt', "aren't", 'arent', "haven't", 'havent',
  ]);
  const NEGATION_WINDOW = 4;

  function isNegated(t, index) {
    let before = t.slice(Math.max(0, index - 80), index);
    const cut = Math.max(...['.', '!', '?', ';', ',', ':'].map((c) => before.lastIndexOf(c)));
    if (cut >= 0) before = before.slice(cut + 1);
    const but = before.lastIndexOf(' but ');
    if (but >= 0) before = before.slice(but + 5);
    return before
      .trim()
      .split(/\s+/)
      .slice(-NEGATION_WINDOW)
      .some((w) => NEGATORS.has(w.replace(/[^a-z']/g, '')));
  }

  /*
   * Whole words. By default a keyword matches anywhere, so "how" also matches
   * inside "show". Pass { wholeWords: true } to require word boundaries for
   * every keyword, or write a single keyword as "=how" to require it for that
   * keyword only.
   */
  const isWordChar = (c) => !!c && /[a-z0-9]/.test(c);
  const atWordBoundary = (t, at, len) => !isWordChar(t[at - 1]) && !isWordChar(t[at + len]);

  /** Split keywords into ones that really matched and ones that only matched negated. */
  function match(t, kws, negation, wholeWords = false) {
    const hits = [];
    const negated = [];
    for (const raw of kws) {
      const exact = raw.startsWith('=');
      const k = exact ? raw.slice(1).trim() : raw;
      if (!k) continue;
      const whole = wholeWords || exact;
      let at = t.indexOf(k);
      let seenNegated = false;
      let counted = false;
      while (at >= 0) {
        if (whole && !atWordBoundary(t, at, k.length)) { at = t.indexOf(k, at + 1); continue; }
        if (negation && isNegated(t, at)) seenNegated = true;
        else { counted = true; break; }
        at = t.indexOf(k, at + 1);
      }
      if (counted) hits.push(k);
      else if (seenNegated) negated.push(k);
    }
    return { hits, negated };
  }

  const note = (negated) => (negated.length ? `; ignored, negated: ${negated.join(', ')}` : '');

  /**
   * Decide every field for one message.
   * Returns { [field]: { value, p, why } } where p is the confidence (0..1).
   * Options: { negation: true } turns negation handling on (the default).
   *          { wholeWords: true } makes every keyword match whole words only.
   */
  function decide(text, fields, options = {}) {
    const negation = options.negation !== false;
    const wholeWords = options.wholeWords === true;
    const t = ' ' + String(text).toLowerCase().replace(/[‘’]/g, "'") + ' ';
    const out = {};
    for (const f of fields) {
      const opts = f.options.map((o) => ({ v: o.v, kws: keywords(o.k) }));

      if (f.type === 'boolean') {
        const { hits, negated } = match(t, (opts[0] || { kws: [] }).kws, negation, wholeWords);
        const n = hits.length;
        if (n) {
          out[f.name] = { value: true, p: round2(Math.min(0.97, 0.72 + 0.12 * n)), why: `matched: ${hits.join(', ')}${note(negated)}` };
        } else if (negated.length) {
          out[f.name] = { value: false, p: round2(Math.min(0.95, 0.84 + 0.05 * negated.length)), why: `negated: ${negated.join(', ')}` };
        } else {
          out[f.name] = { value: false, p: 0.8, why: 'no matching words, assumed false' };
        }
        continue;
      }

      const scored = opts.map((o) => ({ v: o.v, ...match(t, o.kws, negation, wholeWords) }));
      const total = scored.reduce((a, o) => a + o.hits.length, 0);
      const allNegated = scored.flatMap((o) => o.negated);
      if (!total) {
        out[f.name] = {
          value: (scored[0] || { v: '' }).v,
          p: 0.4,
          why: allNegated.length ? `only negated matches (${allNegated.join(', ')}), low confidence` : 'no strong signals, low confidence',
        };
        continue;
      }
      scored.sort((a, b) => b.hits.length - a.hits.length);
      const best = scored[0];
      const share = best.hits.length / total;
      const strength = 1 - Math.exp(-best.hits.length * 0.9);
      out[f.name] = {
        value: best.v,
        p: round2(Math.min(0.97, 0.35 + 0.62 * share * strength)),
        why: `matched: ${best.hits.join(', ')}${note(allNegated)}`,
      };
    }
    return out;
  }

  /*
   * Thresholds. Pass a number to use one bar for every field, or an object to
   * give fields their own bar: { urgency: 0.6, '*': 0.85 }. '*' is the default
   * for fields that are not listed. Without '*', unlisted fields use 0.8.
   */
  const DEFAULT_THRESHOLD = 0.8;
  function thresholdFor(threshold, field) {
    if (threshold && typeof threshold === 'object') {
      const v = Object.prototype.hasOwnProperty.call(threshold, field) ? threshold[field] : threshold['*'];
      return Number.isFinite(v) ? v : DEFAULT_THRESHOLD;
    }
    return Number.isFinite(threshold) ? threshold : DEFAULT_THRESHOLD;
  }

  /** Attach "auto" or "review" to each field of a decision. */
  function route(result, threshold = DEFAULT_THRESHOLD) {
    const out = {};
    for (const [k, x] of Object.entries(result)) {
      const th = thresholdFor(threshold, k);
      out[k] = { value: x.value, confidence: x.p, threshold: th, route: x.p >= th ? 'auto' : 'review' };
    }
    return out;
  }

  /**
   * Decide many messages at once.
   * Returns { items: [{ message, result, auto }], fullyAuto, needReview }.
   * A message is fully auto only when every field clears its threshold.
   */
  function decideBatch(messages, fields, threshold = DEFAULT_THRESHOLD, limit = 200, options = {}) {
    const items = messages
      .map((m) => String(m).trim())
      .filter(Boolean)
      .slice(0, limit)
      .map((message) => {
        const result = decide(message, fields, options);
        const auto = Object.entries(result).every(([k, x]) => x.p >= thresholdFor(threshold, k));
        return { message, result, auto };
      });
    const fullyAuto = items.filter((i) => i.auto).length;
    return { items, fullyAuto, needReview: items.length - fullyAuto };
  }

  /** CSV with one row per message: value, confidence and route for every field. */
  function toCSV(batch, fields, threshold = DEFAULT_THRESHOLD) {
    const names = fields.map((f) => f.name);
    const q = (v) => {
      v = String(v);
      // never let a spreadsheet run a cell as a formula
      if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
      return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    const head = ['message', ...names.flatMap((n) => [n, n + '_confidence', n + '_route']), 'route'];
    const rows = batch.items.map((it) => [
      it.message,
      ...names.flatMap((n) => {
        const x = it.result[n];
        return [x.value, x.p, x.p >= thresholdFor(threshold, n) ? 'auto' : 'review'];
      }),
      it.auto ? 'auto' : 'review',
    ].map(q).join(','));
    return [head.join(','), ...rows].join('\r\n');
  }

  /** Parse CSV text into rows of cells. Handles quotes, escaped quotes and line breaks inside quotes. */
  function parseCSV(text) {
    const s = String(text).replace(/^﻿/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quoted) {
        if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"' && cell === '') quoted = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }

  const MESSAGE_COLUMNS = ['message', 'messages', 'text', 'body', 'content', 'comment', 'ticket', 'description', 'note', 'post'];

  /**
   * Read the messages out of a CSV file.
   * Uses a column called message, text, body, content (and similar) when the
   * header has one, otherwise the first column. Pass column to choose one by
   * name or index. CSV exported by toCSV() reads straight back in.
   * Returns { messages, column, header }.
   */
  function fromCSV(text, column) {
    const rows = parseCSV(text);
    if (!rows.length) return { messages: [], column: null, header: false };
    const first = rows[0].map((c) => c.trim().toLowerCase().replace(/^'/, ''));
    let index = -1;
    let header = false;
    if (typeof column === 'number') {
      index = column;
      header = rows.length > 1 && /^[a-z_][a-z0-9_-]{0,30}$/.test(first[index] || '');
    }
    else if (typeof column === 'string') { index = first.indexOf(column.toLowerCase()); header = index >= 0; }
    if (index < 0) {
      index = first.findIndex((c) => MESSAGE_COLUMNS.includes(c));
      header = index >= 0;
    }
    if (index < 0) {
      index = 0;
      // a lone short word with no spaces in the first row is almost always a header
      header = rows.length > 1 && /^[a-z_][a-z0-9_-]{0,30}$/.test(first[0]);
    }
    const body = header ? rows.slice(1) : rows;
    const messages = body
      .map((r) => String(r[index] || '').replace(/^'(?=[=+\-@])/, '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    return { messages, column: header ? rows[0][index].trim() : index, header };
  }

  return { PRESETS, decide, route, decideBatch, toCSV, fromCSV, parseCSV, thresholdFor, NEGATORS };
});
