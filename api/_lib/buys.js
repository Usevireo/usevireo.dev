/*
 * Buy alerts for $VIREO: read buys from Robinhood Chain and format the
 * Telegram post. A buy on Pons is a VIREO Transfer from the bonding curve to
 * the buyer; the ETH paid is the first word of the curve's trade event in the
 * same transaction (or the transaction value as a fallback).
 */
'use strict';

const crypto = require('node:crypto');

const RPC = () => process.env.ROBINHOOD_RPC || 'https://rpc.mainnet.chain.robinhood.com';
const TOKEN = '0x1db2985a29fcd16a6c70f1c9f169440bd299bddf';
const CURVE = '0x7d248fda845edb39f605a4fc25cfa6c48a1a1335';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const CURVE_TRADE = '0xec36bf571f136799e8dc0b0b8bea4b04d8bd3d43de838aab0d5fc21d4cbfc455';
const pad = (addr) => '0x' + addr.slice(2).toLowerCase().padStart(64, '0');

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
const hex = (n) => '0x' + n.toString(16);
const num = (h) => parseInt(h, 16);

/* Buys whose block time is in [from, to) (unix seconds). */
async function buysBetween(from, to) {
  const latest = num(await rpc('eth_blockNumber', []));
  const [bl, b0] = await Promise.all([
    rpc('eth_getBlockByNumber', [hex(latest), false]),
    rpc('eth_getBlockByNumber', [hex(latest - 20000), false]),
  ]);
  const nowTs = num(bl.timestamp);
  const bps = 20000 / Math.max(1, nowTs - num(b0.timestamp));
  // generous range, filtered by exact block time below
  const start = Math.max(0, latest - Math.ceil((nowTs - from + 30) * bps));
  const logs = await rpc('eth_getLogs', [{ address: TOKEN, fromBlock: hex(start), toBlock: hex(latest), topics: [TRANSFER, pad(CURVE)] }]);
  // fetch block times and transactions in parallel batches (a day can have dozens of buys)
  const times = {};
  const blocks = [...new Set(logs.map((l) => l.blockNumber))];
  for (let i = 0; i < blocks.length; i += 8) {
    await Promise.all(blocks.slice(i, i + 8).map(async (bn) => { times[bn] = num((await rpc('eth_getBlockByNumber', [bn, false])).timestamp); }));
  }
  const inWindow = logs.filter((l) => times[l.blockNumber] >= from && times[l.blockNumber] < to);
  const out = [];
  for (let i = 0; i < inWindow.length; i += 8) {
    out.push(...await Promise.all(inWindow.slice(i, i + 8).map(async (l) => {
      // what the buyer paid: the transaction value; if the buy went through another
      // contract (value 0), fall back to the ETH in the curve's trade event
      let wei = BigInt((await rpc('eth_getTransactionByHash', [l.transactionHash])).value);
      if (!wei) {
        const receipt = await rpc('eth_getTransactionReceipt', [l.transactionHash]);
        const trade = receipt.logs.find((x) => x.address.toLowerCase() === CURVE && x.topics[0] === CURVE_TRADE);
        if (trade) wei = BigInt('0x' + trade.data.slice(2, 66));
      }
      return { tx: l.transactionHash, buyer: '0x' + l.topics[2].slice(26), tokens: Number(BigInt(l.data)) / 1e18, eth: Number(wei) / 1e18, ts: times[l.blockNumber] };
    })));
  }
  return out;
}

async function ethUsd() {
  try {
    const r = await fetch('https://api.coinbase.com/v2/prices/ETH-USD/spot');
    const j = await r.json();
    const p = Number(j && j.data && j.data.amount);
    return p > 0 ? p : null;
  } catch (e) { return null; }
}

const fmt = (n, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/* Telegram HTML message for one buy. */
function buyMessage(b, usd) {
  const dots = '🟢'.repeat(Math.max(1, Math.min(20, Math.round(b.eth / 0.002))));
  const ethTxt = b.eth >= 0.01 ? fmt(b.eth, 3) : fmt(b.eth, 4);
  const usdTxt = usd ? ` (~$${fmt(b.eth * usd, 2)})` : '';
  return [
    '<b>$VIREO buy!</b>',
    dots,
    '',
    `💰 <b>${ethTxt} ETH</b>${usdTxt}`,
    `🪙 ${fmt(b.tokens)} VIREO`,
    `👤 <a href="https://robinhoodchain.blockscout.com/address/${b.buyer}">${short(b.buyer)}</a>`,
    `🔗 <a href="https://robinhoodchain.blockscout.com/tx/${b.tx}">View transaction</a>`,
  ].join('\n');
}

const BUTTONS = { inline_keyboard: [[
  { text: 'Buy on Pons', url: `https://ponsfamily.com/launchpad/${TOKEN}` },
  { text: 'Chart', url: 'https://dexscreener.com/robinhood/0x5e4f605338b6dbfcdc8bb96273a3d6054c456b9a4485e3baf16cf02bbce1da63' },
]] };

/* Key for the cron URL: set BUYBOT_KEY, or it is derived from the bot token. */
function buybotKey() {
  if (process.env.BUYBOT_KEY) return process.env.BUYBOT_KEY;
  const t = process.env.TELEGRAM_BOT_TOKEN || '';
  return t ? crypto.createHash('sha256').update('vireo-buys:' + t).digest('hex').slice(0, 32) : '';
}

module.exports = { buysBetween, ethUsd, buyMessage, BUTTONS, buybotKey, TOKEN, CURVE };
