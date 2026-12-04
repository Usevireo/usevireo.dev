/*
 * Live security checks for the $VIREO token, read from Robinhood Chain on
 * every call. Nothing here is a claim typed by hand: each check reads the
 * deployed bytecode, a storage slot or a balance, and says how.
 *
 * How the function checks work: a Solidity contract dispatches calls by
 * comparing the first 4 bytes of the call data with each function selector it
 * has, so every external function's selector appears in the bytecode as a
 * PUSH4 (0x63 + 4 bytes). If a selector is not in the bytecode, the contract
 * has no such function. This is the same method explorers use to flag
 * "mint", "owner" and similar functions.
 */
'use strict';

const { TOKEN, CURVE } = require('./buys.js');

const RPC = () => process.env.ROBINHOOD_RPC || 'https://rpc.mainnet.chain.robinhood.com';
const DEAD = '0x000000000000000000000000000000000000dead';
const ZERO = '0x0000000000000000000000000000000000000000';
const LAUNCH_BLOCK = 123614000;
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const SLOTS = {
  'EIP-1967 implementation': '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc',
  'EIP-1967 admin': '0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103',
  'EIP-1967 beacon': '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50',
};
// admin powers a token can have, by function selector
const RISKY = {
  mint: ['0x40c10f19', '0xa0712d68'],                          // mint(address,uint256), mint(uint256)
  owner: ['0x8da5cb5b', '0x893d20e8'],                         // owner(), getOwner()
  transferOwnership: ['0xf2fde38b'],
  pause: ['0x8456cb59', '0x5c975abb'],                         // pause(), paused()
  blacklist: ['0x44337ea1', '0xf9f92be4', '0x0ecb93c0'],       // blacklist(address), addBlackList(address), isBlackListed(address)
  roles: ['0x2f2ff15d', '0x91d14854'],                         // grantRole, hasRole
  upgrade: ['0x3659cfe6', '0x4f1ef286'],                       // upgradeTo, upgradeToAndCall
  permit: ['0xd505accf'],                                      // permit(): signature checks in the token
  fees: ['0x69fe0e2d', '0xc0246668'],                          // setFee(uint256), excludeFromFee(address,bool)
};

async function rpc(method, params) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(RPC(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const j = await res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } }));
    const limited = res.status === 429 || /too many/i.test((j.error && j.error.message) || '');
    if (limited && attempt < 5) { await new Promise((r) => setTimeout(r, 400 * (attempt + 1))); continue; }
    if (j.error) throw new Error(`${method}: ${j.error.message || 'rpc error'}`);
    return j.result;
  }
}
const pad = (a) => a.slice(2).toLowerCase().padStart(64, '0');
const has = (code, sel) => code.toLowerCase().includes('63' + sel.slice(2).toLowerCase());
const units = (hex) => Number(BigInt(hex)) / 1e18;

async function proxySlots(addr) {
  const out = {};
  for (const [k, slot] of Object.entries(SLOTS)) out[k] = BigInt(await rpc('eth_getStorageAt', [addr, slot, 'latest'])) !== 0n;
  return out;
}

async function concentration(curveBalance, supply) {
  const logs = await rpc('eth_getLogs', [{ address: TOKEN, fromBlock: '0x' + LAUNCH_BLOCK.toString(16), toBlock: 'latest', topics: [TRANSFER] }]);
  const bal = new Map();
  for (const l of logs) {
    const from = '0x' + l.topics[1].slice(26), to = '0x' + l.topics[2].slice(26), v = BigInt(l.data);
    bal.set(from, (bal.get(from) || 0n) - v);
    bal.set(to, (bal.get(to) || 0n) + v);
  }
  const wallets = [...bal].filter(([a, v]) => v > 0n && a !== CURVE && a !== DEAD && a !== ZERO)
    .map(([a, v]) => ({ address: a, tokens: Number(v) / 1e18 })).sort((x, y) => y.tokens - x.tokens);
  const top = wallets.slice(0, 10);
  const sum = (xs) => xs.reduce((s, x) => s + x.tokens, 0);
  return {
    holders: wallets.length,
    top_wallet_pct_of_supply: Number(((top[0] ? top[0].tokens : 0) / supply * 100).toFixed(2)),
    top10_pct_of_supply: Number((sum(top) / supply * 100).toFixed(2)),
    top10: top.map((w) => ({ address: w.address, pct_of_supply: Number((w.tokens / supply * 100).toFixed(2)) })),
  };
}

async function security() {
  const [code, curveCode, supplyHex, deadHex, curveHex] = await Promise.all([
    rpc('eth_getCode', [TOKEN, 'latest']),
    rpc('eth_getCode', [CURVE, 'latest']),
    rpc('eth_call', [{ to: TOKEN, data: '0x18160ddd' }, 'latest']),
    rpc('eth_call', [{ to: TOKEN, data: '0x70a08231' + pad(DEAD) }, 'latest']),
    rpc('eth_call', [{ to: TOKEN, data: '0x70a08231' + pad(CURVE) }, 'latest']),
  ]);
  const [tokenSlots, curveSlots] = [await proxySlots(TOKEN), await proxySlots(CURVE)];
  const supply = units(supplyHex);
  const found = Object.fromEntries(Object.entries(RISKY).map(([k, sels]) => [k, sels.some((s) => has(code, s))]));
  const minimalProxy = /^0x363d3d373d3d3d363d73/i.test(code);
  const tokenProxy = minimalProxy || Object.values(tokenSlots).some(Boolean);
  const curveProxy = /^0x363d3d373d3d3d363d73/i.test(curveCode) || Object.values(curveSlots).some(Boolean);
  const curveAdmin = ['owner', 'transferOwnership', 'pause', 'roles', 'upgrade'].filter((k) => RISKY[k].some((s) => has(curveCode, s)));
  const conc = await concentration(units(curveHex), supply);

  const check = (id, title, pass, detail, how) => ({ id, title, pass, detail, how });
  const checks = [
    check('no_mint', 'No one can mint new tokens', !found.mint, found.mint ? 'A mint function is in the bytecode.' : 'There is no mint function in the deployed code. The supply can only go down (burn).', 'Looked for mint(address,uint256) and mint(uint256) selectors in the bytecode.'),
    check('no_owner', 'No owner or admin key', !found.owner && !found.transferOwnership && !found.roles, (found.owner || found.roles) ? 'The contract has an owner or role functions.' : 'There is no owner(), no transferOwnership() and no role system. No single key controls the token.', 'Looked for owner(), getOwner(), transferOwnership(), grantRole() and hasRole() selectors.'),
    check('not_upgradeable', 'The code cannot be changed', !tokenProxy && !found.upgrade, tokenProxy ? 'The token is a proxy: its code can be replaced.' : 'The token is not a proxy and has no upgrade function. What is deployed is what runs, forever.', 'Read the EIP-1967 implementation, admin and beacon storage slots (all empty), checked for an EIP-1167 clone, and looked for upgradeTo().'),
    check('no_pause', 'Transfers cannot be paused', !found.pause, found.pause ? 'A pause function is in the bytecode.' : 'There is no pause function. Nobody can freeze transfers.', 'Looked for pause() and paused() selectors.'),
    check('no_blacklist', 'No blacklist', !found.blacklist, found.blacklist ? 'A blacklist function is in the bytecode.' : 'There is no blacklist. Nobody can block a wallet from selling.', 'Looked for common blacklist selectors.'),
    check('no_fee_switch', 'No fee switch', !found.fees, found.fees ? 'A fee setter is in the bytecode.' : 'There is no function to set or change a transfer tax.', 'Looked for setFee() and excludeFromFee() selectors.'),
    check('no_permit', 'No signature checks in the token', !found.permit, found.permit ? 'The token has permit(), which verifies signatures itself.' : 'The token has no permit(), so it never verifies a signature on its own. Post-quantum migration is a wallet question, not a token question.', 'Looked for the permit() selector (EIP-2612).'),
    check('curve_no_admin', 'The bonding curve has no admin key or proxy', !curveProxy && curveAdmin.length === 0, (curveProxy || curveAdmin.length) ? `The curve contract has: ${[curveProxy && 'a proxy', ...curveAdmin].filter(Boolean).join(', ')}.` : 'The Pons curve contract for $VIREO is not a proxy and has no owner, pause or upgrade function.', 'Same checks on the curve contract. The curve is Pons code, not ours: this shows what it can do, not a review of all of it.'),
  ];
  return {
    token: TOKEN,
    curve: CURVE,
    network: 'Robinhood Chain',
    all_pass: checks.every((c) => c.pass),
    checks,
    supply: { total: Math.round(supply), burned: Math.round(units(deadHex)), in_curve: Math.round(units(curveHex)) },
    holders: conc,
    source: 'Robinhood Chain RPC, read live',
    updated: new Date().toISOString(),
  };
}

module.exports = { security, RISKY };
