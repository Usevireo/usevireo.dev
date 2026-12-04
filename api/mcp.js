/*
 * /api/mcp : Vireo as a remote MCP server, so AI agents can use it as a tool.
 *
 * Streamable HTTP transport, stateless: every POST carries one JSON-RPC
 * message (or a batch) and gets a JSON reply. No key, nothing stored.
 *
 * Tools
 *   scam_check              is this message a crypto scam or spam? (same check as the Telegram guard)
 *   decide                  run a Vireo template on a message: typed values, confidence, route
 *   vireo_bonding_progress  live $VIREO bonding progress, read from Robinhood Chain
 *   vireo_security          live checks on the $VIREO contract: mint, owner, proxy, pause, blacklist, fees
 *
 * Add it to an MCP client as a remote server: https://www.usevireo.dev/api/mcp
 */
'use strict';

const engine = require('../pg-core.js');
const g = require('./_lib/guard.js');
const { progress } = require('./_lib/progress.js');
const { security } = require('./_lib/security.js');
const { VERSION, cors, send, readJson } = require('./_lib/http.js');

const SERVER = { name: 'vireo', title: 'Vireo', version: '1.0.0' };
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_INPUT = 4000;
const TEMPLATES = Object.keys(engine.PRESETS);

const INSTRUCTIONS = 'Vireo turns a message into typed answers with a confidence score. ' +
  'Use scam_check before trusting a DM, link or "support" message about crypto. ' +
  'Use decide to label a message with a template (support, payments, moderation, leads); ' +
  'each field has a route: "auto" when confident, "review" when a human should look. ' +
  'The engine is rule-based and open source; a message that passes scam_check can still be a scam.';

const TOOLS = [
  {
    name: 'scam_check',
    title: 'Scam check',
    description: 'Check a message (DM, group post, email) for common crypto scam and spam patterns: seed phrase requests, "connect wallet", fake airdrops, "send and I will double it". Returns a verdict (scam, unsure, spam or ok) and the words that matched.',
    inputSchema: {
      type: 'object',
      properties: { message: { type: 'string', description: 'The message to check (max 4,000 characters).' } },
      required: ['message'],
    },
    outputSchema: {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['scam', 'unsure', 'spam', 'ok'] },
        matched: { type: 'array', items: { type: 'string' } },
        advice: { type: 'string' },
      },
      required: ['verdict', 'matched', 'advice'],
    },
    annotations: { title: 'Scam check', readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'decide',
    title: 'Decide with a Vireo template',
    description: `Run a Vireo template on one message and get typed values per field, each with a confidence score and a route ("auto" if the confidence clears the threshold, otherwise "review"). Templates: ${TEMPLATES.join(', ')}.`,
    inputSchema: {
      type: 'object',
      properties: {
        input: { type: 'string', description: 'The message (max 4,000 characters).' },
        template: { type: 'string', enum: TEMPLATES, description: 'Which template to use. Default: support.' },
        threshold: { type: 'number', minimum: 0, maximum: 1, description: 'Confidence needed for route "auto". Default 0.8.' },
      },
      required: ['input'],
    },
    annotations: { title: 'Decide', readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'vireo_bonding_progress',
    title: '$VIREO bonding progress',
    description: 'Live bonding progress of the $VIREO token on Pons (Robinhood Chain): ETH in the bonding curve, ETH to go to 4.20 ETH, holders and tokens sold. Read straight from the chain.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { title: '$VIREO bonding progress', readOnlyHint: true, openWorldHint: true },
  },  {
    name: 'vireo_security',
    title: '$VIREO security checks',
    description: 'Live checks on the $VIREO token contract on Robinhood Chain: can anyone mint, pause, blacklist, set fees or upgrade the code; is there an owner key; burned supply and holder concentration. Each check says how it was read from the chain.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { title: '$VIREO security checks', readOnlyHint: true, openWorldHint: true },
  },
];

const ADVICE = {
  scam: 'Likely scam. Do not reply, do not open links in it, never share a seed phrase or private key.',
  unsure: 'Might be a scam. Check with the project on its official channels before doing anything.',
  spam: 'Looks like spam. Be careful with any link in it.',
  ok: 'No common scam patterns found. That does not prove it is safe: anything asking for keys, a seed phrase or money is still a scam.',
};

class ToolInputError extends Error {}
const text = (s) => [{ type: 'text', text: s }];
const str = (v, name) => {
  if (typeof v !== 'string' || !v.trim()) throw new ToolInputError(`${name} must be a non-empty string`);
  if (v.length > MAX_INPUT) throw new ToolInputError(`${name} is longer than ${MAX_INPUT} characters`);
  return v;
};

async function callTool(name, args) {
  args = args && typeof args === 'object' ? args : {};
  if (name === 'scam_check') {
    const r = g.check(str(args.message, 'message'));
    const out = { verdict: r.verdict, matched: r.words, advice: ADVICE[r.verdict] };
    return { content: text(JSON.stringify(out, null, 2)), structuredContent: out };
  }
  if (name === 'decide') {
    const input = str(args.input, 'input');
    const template = args.template === undefined ? 'support' : args.template;
    if (!TEMPLATES.includes(template)) throw new ToolInputError(`template must be one of: ${TEMPLATES.join(', ')}`);
    const th = args.threshold === undefined ? 0.8 : args.threshold;
    if (typeof th !== 'number' || !(th >= 0 && th <= 1)) throw new ToolInputError('threshold must be a number between 0 and 1');
    const result = engine.decide(input, engine.PRESETS[template].fields, { negation: true, wholeWords: false });
    const decision = {};
    for (const [k, x] of Object.entries(result)) decision[k] = { value: x.value, confidence: x.p, route: x.p >= th ? 'auto' : 'review', why: x.why };
    const out = { template, threshold: th, route: Object.values(decision).every((d) => d.route === 'auto') ? 'auto' : 'review', decision, engine: VERSION };
    return { content: text(JSON.stringify(out, null, 2)), structuredContent: out };
  }
  if (name === 'vireo_bonding_progress') {
    try {
      const p = await progress();
      return { content: text(JSON.stringify(p, null, 2)), structuredContent: p };
    } catch (e) {
      return { content: text('Could not read Robinhood Chain right now. Try again in a minute.'), isError: true };
    }
  }
  if (name === 'vireo_security') {
    try {
      const r = await security();
      return { content: text(JSON.stringify(r, null, 2)), structuredContent: r };
    } catch (e) {
      return { content: text('Could not read Robinhood Chain right now. Try again in a minute.'), isError: true };
    }
  }
  return null;
}

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } });

/* One JSON-RPC message in, one response out (null for notifications). */
async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    // a response from the client (we never send requests) or junk
    return msg && msg.method === undefined && (msg.result !== undefined || msg.error !== undefined) ? null : err(msg && msg.id, -32600, 'Invalid Request');
  }
  const isNotification = msg.id === undefined || msg.id === null;
  const p = msg.params || {};
  if (isNotification) return null;
  switch (msg.method) {
    case 'initialize': {
      const asked = p.protocolVersion;
      return ok(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return ok(msg.id, {});
    case 'tools/list': return ok(msg.id, { tools: TOOLS });
    case 'tools/call': {
      try {
        const r = await callTool(p.name, p.arguments);
        return r ? ok(msg.id, r) : err(msg.id, -32602, `Unknown tool: ${p.name}`);
      } catch (e) {
        if (e instanceof ToolInputError) return ok(msg.id, { content: text(e.message), isError: true });
        return err(msg.id, -32603, 'Internal error');
      }
    }
    case 'resources/list': return ok(msg.id, { resources: [] });
    case 'prompts/list': return ok(msg.id, { prompts: [] });
    default: return err(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

module.exports = async function handler(req, res) {
  cors(res);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') {
    // no server-to-client stream: this server only answers POSTs
    res.setHeader('Allow', 'POST');
    return send(res, 405, {
      name: 'Vireo MCP server', transport: 'streamable-http (stateless, JSON responses)', url: 'https://www.usevireo.dev/api/mcp',
      tools: TOOLS.map((t) => t.name), docs: 'https://www.usevireo.dev/docs#mcp',
      note: 'Add this URL to your MCP client as a remote server. Send JSON-RPC with POST.',
    });
  }
  let body;
  try { body = await readJson(req); } catch (e) { return send(res, 400, err(null, -32700, 'Parse error')); }
  if (Array.isArray(body)) {
    if (!body.length) return send(res, 400, err(null, -32600, 'Invalid Request'));
    const out = (await Promise.all(body.map(handleMessage))).filter(Boolean);
    if (!out.length) { res.statusCode = 202; return res.end(); }
    return send(res, 200, out);
  }
  const out = await handleMessage(body);
  if (!out) { res.statusCode = 202; return res.end(); }
  return send(res, 200, out);
};

module.exports.handleMessage = handleMessage;
module.exports.TOOLS = TOOLS;
