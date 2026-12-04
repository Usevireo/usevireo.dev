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
  const res = await fetch(RPC(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await res.json();
  if (j.error) throw new Error(`${method}: ${j.error.message || 'rpc error'}`);
  return j.result;
}
const pad = (a) => '0x' + a.slice(2).padStart(64, '0');

async function holders() {
  const logs = await rpc('eth_getLogs', [{ address: TOKEN, fromBlock: '0x' + LAUNCH_BLOCK.toString(16), toBlock: 'latest', topics: [TRANSFER] }]);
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

module.exports = { progress, progressText, holders, TARGET_ETH };
