/*
 * Bonding progress for $VIREO, read straight from Robinhood Chain.
 * On Pons each launch has its own bonding curve contract; the ETH it holds is
 * the curve's progress toward the 4.20 ETH target (this matches the
 * "Curve x% of 4.20 ETH" figure on Pons). Holders are counted from every
 * VIREO Transfer since launch, leaving out the curve itself (the same count Pons shows).
 */
'use strict';

const { TOKEN, CURVE, ethUsd } = require('./buys.js');

const RPC = () => process.env.ROBINHOOD_RPC || 'https://rpc.mainnet.chain.robinhood.com';
const TARGET_ETH = 4.2;
const LAUNCH_BLOCK = 123614000; // just before the first VIREO trade (26 Nov 2026)
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SKIP = new Set([CURVE, '0x0000000000000000000000000000000000000000']);

async function rpc(method, params) {
  // the public RPC rate-limits bursts: back off and retry a few times
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
    const limited = res.status === 429 || /too many/i.test((j.error && j.error.message) || '');
    if (limited && attempt < 5) { await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); continue; }
    if (j.error) throw new Error(`${method}: ${j.error.message || 'rpc error'}`);
    return j.result;
  }
}
const pad = (a) => '0x' + a.slice(2).padStart(64, '0');

async function holders(toBlock = 'latest') {
  const logs = await rpc('eth_getLogs', [{ address: TOKEN, fromBlock: '0x' + LAUNCH_BLOCK.toString(16), toBlock, topics: [TRANSFER] }]);
  const bal = new Map();
  for (const l of logs) {
    const from = '0x' + l.topics[1].slice(26), to = '0x' + l.topics[2].slice(26), v = BigInt(l.data);
    bal.set(from, (bal.get(from) || 0n) - v);
    bal.set(to, (bal.get(to) || 0n) + v);
  }
  let n = 0;
  for (const [a, v] of bal) if (v > 0n && !SKIP.has(a)) n++;
  return n;
}

async function progress() {
  const [wei, curveTokens, count, usd] = await Promise.all([
    rpc('eth_getBalance', [CURVE, 'latest']),
    rpc('eth_call', [{ to: TOKEN, data: '0x70a08231' + pad(CURVE).slice(2) }, 'latest']),
    holders(),
    ethUsd(),
  ]);
  const eth = Number(BigInt(wei)) / 1e18;
  const pct = Math.min(100, (eth / TARGET_ETH) * 100);
  return {
    token: TOKEN,
    curve: CURVE,
    eth: Number(eth.toFixed(4)),
    target_eth: TARGET_ETH,
    percent: Number(pct.toFixed(1)),
    eth_to_go: Number(Math.max(0, TARGET_ETH - eth).toFixed(4)),
    tokens_sold: Math.round(1e9 - Number(BigInt(curveTokens)) / 1e18),
    holders: count,
    eth_usd: usd,
    bonded: eth >= TARGET_ETH,
    source: 'Robinhood Chain RPC',
    updated: new Date().toISOString(),
  };
}

function progressText(p) {
  const filled = Math.round(p.percent / 10);
  const bar = '🟩'.repeat(filled) + '⬜'.repeat(10 - filled);
  const usd = (x) => (p.eth_usd ? ` (~$${Math.round(x * p.eth_usd).toLocaleString('en-US')})` : '');
  if (p.bonded) return `$VIREO has bonded! 🎉\n${bar}\n\n${p.eth} ETH in the curve. Holders: ${p.holders}`;
  return `$VIREO bonding progress\n${bar} ${p.percent}%\n\n${p.eth} of ${p.target_eth} ETH in the curve\n${p.eth_to_go} ETH to go${usd(p.eth_to_go)}\nHolders: ${p.holders}\n\nRead live from Robinhood Chain. Live page: usevireo.dev/progress`;
}

/* --- Daily update and milestones (called once a minute by /api/buys) --- */

const LAUNCH_TS = Date.UTC(2026, 10, 26, 13) / 1000; // 26 Nov 2026, 13:00 UTC
const MILESTONES = [10, 25, 50, 75, 90, 100];
const hex = (n) => '0x' + n.toString(16);

/* Latest block, its time and blocks per second, to turn a time into a block. */
async function chainClock() {
  const latest = parseInt(await rpc('eth_blockNumber', []), 16);
  const [a, b] = await Promise.all([rpc('eth_getBlockByNumber', [hex(latest), false]), rpc('eth_getBlockByNumber', [hex(latest - 20000), false])]);
  const ts = parseInt(a.timestamp, 16);
  return { latest, ts, bps: 20000 / Math.max(1, ts - parseInt(b.timestamp, 16)) };
}
const blockAt = (clock, t) => Math.min(clock.latest, Math.max(LAUNCH_BLOCK, Math.round(clock.latest - (clock.ts - t) * clock.bps)));
/* Sells: VIREO sent back to the curve between two blocks. */
async function sellsBetween(fromBlock, toBlock) {
  const logs = await rpc('eth_getLogs', [{ address: TOKEN, fromBlock: hex(fromBlock), toBlock: hex(toBlock), topics: [TRANSFER, null, pad(CURVE)] }]);
  return logs.length;
}
const curveEthAt = async (block) => Number(BigInt(await rpc('eth_getBalance', [CURVE, hex(block)]))) / 1e18;

/* Milestones crossed (upward) between two times, e.g. one minute apart. Recent state only. */
async function milestonesBetween(clock, from, to) {
  const [a, b] = await Promise.all([curveEthAt(blockAt(clock, from)), curveEthAt(blockAt(clock, to))]);
  const pa = (a / TARGET_ETH) * 100, pb = (b / TARGET_ETH) * 100;
  return MILESTONES.filter((m) => pa < m && pb >= m);
}

function milestoneText(m, p) {
  if (m >= 100) return `🎉 $VIREO has bonded!

The curve reached ${p.target_eth} ETH. Thank you to every one of the ${p.holders} holders.

usevireo.dev/progress`;
  const filled = Math.round(p.percent / 10);
  return `🚀 $VIREO bonding passed ${m}%
${'🟩'.repeat(filled)}${'⬜'.repeat(10 - filled)} ${p.percent}%

${p.eth} of ${p.target_eth} ETH in the curve, ${p.eth_to_go} ETH to go.
Holders: ${p.holders}

Read live from Robinhood Chain: usevireo.dev/progress`;
}

function dailyText(p, holdersBefore, buys, now, sells = 0) {
  const day = Math.floor((now - LAUNCH_TS) / 86400) + 1;
  const filled = Math.round(p.percent / 10);
  const dh = p.holders - holdersBefore;
  const vol = buys.reduce((s, b) => s + b.eth, 0);
  const lines = [
    `📊 $VIREO daily update · day ${day}`,
    `${'🟩'.repeat(filled)}${'⬜'.repeat(10 - filled)} ${p.percent}%`,
    '',
    `Curve: ${p.eth} of ${p.target_eth} ETH (${p.eth_to_go} to go)`,
    `Holders: ${p.holders} (${dh >= 0 ? '+' : ''}${dh} in 24h)`,
    `Last 24h: ${buys.length} buys${buys.length ? ` (${vol.toFixed(4)} ETH)` : ''}, ${sells} sells`,
    '',
    'Read live from Robinhood Chain: usevireo.dev/progress',
  ];
  return lines.join('\n');
}

module.exports = { progress, progressText, holders, TARGET_ETH, chainClock, blockAt, milestonesBetween, milestoneText, dailyText, sellsBetween, MILESTONES, LAUNCH_TS };
