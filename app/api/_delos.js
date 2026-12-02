// Delos data layer: every Montra pool on Elysium, read from Montra's public API.
const MONTRA = 'https://api.montramarkets.xyz';
const cache = new Map();
export async function get(path, ttl = 60000) {
  const hit = cache.get(path); if (hit && Date.now() - hit.t < ttl) return hit.v;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(MONTRA + path, {signal: AbortSignal.timeout(12000)});
    if (r.ok) { const v = await r.json(); cache.set(path, {t: Date.now(), v}); return v; }
    if (r.status !== 429 && r.status < 500) throw Error(`Montra ${r.status}`);
    await new Promise((s) => setTimeout(s, 700 * (i + 1)));
  }
  throw Error('Montra is rate limiting');
}
const big = (s) => Number(BigInt(s ?? '0')) / 1e18;

// The pool's active Uniswap v4 liquidity as a constant-product curve: L^2 = Rt * Rq, price = Rq / Rt.
export function poolMath(t) {
  const L = big(t.liquidity?.active), p = +t.price, qUsd = t.quote?.usd || 0;
  if (!(L > 0) || !(p > 0)) return null;
  const Rq = L * Math.sqrt(p);
  return {tvlUsd: 2 * Rq * qUsd, depth2Usd: Rq * (1 - Math.sqrt(0.98)) * qUsd, depth10Usd: Rq * (1 - Math.sqrt(0.9)) * qUsd};
}

// One pool row: depth, fees and the APR a new full-range position would earn today.
export function poolRow(t) {
  const pm = poolMath(t), lpFee = (t.pool?.lpFeeChargedPips ?? 0) / 1e6, lpFeeAfterLine = (t.pool?.lpFeePips ?? 0) / 1e6;
  const feesDayUsd = t.volume24hUsd * lpFee;
  return {
    address: t.address, symbol: t.symbol, name: t.name, imageUrl: t.imageUrl, quote: t.quote?.symbol,
    priceUsd: t.priceUsd, change24h: (t.change24hPct || 0) / 100, marketCapUsd: t.marketCapUsd, volume24hUsd: t.volume24hUsd,
    holders: t.holders, ageDays: (Date.now() - t.launchedAt) / 86400000, stage: t.graduation?.stage,
    tvlUsd: pm?.tvlUsd ?? 0, depth2Usd: pm?.depth2Usd ?? 0, depth10Usd: pm?.depth10Usd ?? 0,
    lpFee, lpFeeAfterLine, lpLineActive: !!t.lpLine?.active, lpLineProgress: (t.lpLine?.progressBps ?? 0) / 10000,
    feesDayUsd, aprFullRange: pm?.tvlUsd ? feesDayUsd * 365 / pm.tvlUsd : 0,
    outsideShare: (t.liquidity?.outsideShareBps ?? 0) / 10000, outsidePositions: t.liquidity?.outsidePositions ?? 0,
  };
}

// Safety read: concentration, creator, launch buy, fee route and age, scored 0 to 100.
export function safety(t, h) {
  const supply = big(t.supply) - big(t.burned);
  const launchShare = supply > 0 ? Math.min(1, big(t.firstBuy?.out) / big(t.supply)) : 0;
  const top10 = (h?.top10Pct ?? 0) / 100, inPool = (h?.inPoolPct ?? 0) / 100, creator = (h?.creatorPct ?? 0) / 100;
  const topExPool = Math.max(0, top10 - inPool);
  const age = (Date.now() - t.launchedAt) / 86400000;
  const checks = [
    {key: 'concentration', label: 'Top 10 wallets, outside the pool', value: topExPool, ok: topExPool <= 0.35, warn: topExPool <= 0.55, weight: 30},
    {key: 'creator', label: 'Creator still holds', value: creator, ok: creator <= 0.05, warn: creator <= 0.15, weight: 20},
    {key: 'launch', label: 'Bought in the launch transaction', value: launchShare, ok: launchShare <= 0.10, warn: launchShare <= 0.30, weight: 20},
    {key: 'holders', label: 'Holders', value: t.holders, ok: t.holders >= 1000, warn: t.holders >= 250, weight: 15},
    {key: 'age', label: 'Days trading', value: age, ok: age >= 7, warn: age >= 2, weight: 15},
  ];
  let score = 0;
  for (const c of checks) score += c.weight * (c.ok ? 1 : c.warn ? 0.5 : 0);
  return {score: Math.round(score), grade: score >= 80 ? 'A' : score >= 65 ? 'B' : score >= 50 ? 'C' : score >= 35 ? 'D' : 'E', checks,
    facts: {feeRecipient: t.recipientKind, feeLocked: !!t.pool?.feeLocked, creator: t.creator, launchTx: t.launchTx, holders: t.holders, top10, inPool, creatorPct: creator}};
}

export async function pools(limit = 60) {
  const list = await get(`/api/tokens?sort=volume&limit=${limit}`, 90000);
  const rows = [];
  for (let i = 0; i < list.tokens.length; i += 6) {
    rows.push(...(await Promise.all(list.tokens.slice(i, i + 6).map((t) => get(`/api/tokens/${t.address}`, 120000).then(poolRow).catch(() => null)))));
  }
  return rows.filter(Boolean);
}

export async function pool(address) {
  const [t, h, c] = await Promise.all([get(`/api/tokens/${address}`, 60000), get(`/api/tokens/${address}/holders?limit=10`, 120000).catch(() => null), get(`/api/tokens/${address}/candles?interval=1h&limit=168`, 300000).catch(() => ({candles: []}))]);
  const row = poolRow(t);
  const px = (c.candles || []).map((k) => [k.t, +k.close * (k.quoteUsd || t.quote?.usd || 0)]).filter((p) => p[1] > 0);
  // Realised range: how far price travelled over the week, to suggest a range that would have stayed in.
  let sd = null;
  if (px.length > 24) { const r = px.slice(1).map((p, i) => Math.log(p[1] / px[i][1])); const m = r.reduce((a, b) => a + b, 0) / r.length; sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)); }
  return {...row, description: t.description, website: t.metadata?.website ?? null, safety: safety(t, h), hourlyVol: sd, dailyVol: sd ? sd * Math.sqrt(24) : null,
    series: px, topHolders: (h?.holders ?? []).slice(0, 10).map((x) => ({address: x.address, pct: x.pct / 100, isCreator: !!x.isCreator}))};
}

// Replay: the last day of real trades in a Montra pool, priced by a Delos pool with the default hook config.
export async function replayPool(address, hours = 24, maxPages = 10) {
  const {DEFAULTS, replay} = await import('../fee.js');
  const t = await get(`/api/tokens/${address}`, 60000);
  const qUsd = t.quote?.usd || 0, since = Date.now() - hours * 3600e3, raw = [];
  let before = '';
  for (let i = 0; i < maxPages; i++) {
    const page = (await get(`/api/tokens/${address}/trades?limit=200${before}`, 60000)).trades ?? [];
    raw.push(...page);
    if (page.length < 200 || page[page.length - 1].t < since) break;
    before = `&before=${page[page.length - 1].id}`;
  }
  const trades = raw.filter((x) => x.t >= since && +x.price > 0).sort((a, b) => a.t - b.t || a.id - b.id)
    .map((x) => ({t: Math.floor(x.t / 1000), price: +x.price, notionalUsd: big(x.quoteAmount) * qUsd, isBuy: x.isBuy}));
  const fees = replay(trades);
  const montraFee = (t.pool?.lpFeeChargedPips ?? 0) / 1e6;
  let volume = 0, montraUsd = 0, delosUsd = 0, aboveBase = 0, peak = 0;
  trades.forEach((tr, i) => {
    const f = fees[i] / 1e6;
    volume += tr.notionalUsd; montraUsd += tr.notionalUsd * montraFee; delosUsd += tr.notionalUsd * f;
    if (fees[i] > DEFAULTS.baseFee) aboveBase += tr.notionalUsd;
    peak = Math.max(peak, fees[i]);
  });
  // Up to 360 points for the chart: the highest fee in each slice, so spikes stay visible.
  const step = Math.max(1, Math.ceil(trades.length / 360)), series = [];
  for (let i = 0; i < trades.length; i += step) {
    let j = i; for (let k = i; k < Math.min(trades.length, i + step); k++) if (fees[k] > fees[j]) j = k;
    series.push([trades[j].t * 1000, fees[j] / 1e4, trades[j].price * qUsd]);
  }
  const first = trades[0]?.t, last = trades[trades.length - 1]?.t;
  return {
    address: t.address, symbol: t.symbol, name: t.name, quote: t.quote?.symbol, priceUsd: t.priceUsd, config: DEFAULTS,
    trades: trades.length, hours: first ? (last - first) / 3600 : 0, volumeUsd: volume,
    montraFee, montraLpUsd: montraUsd, delosLpUsd: delosUsd, avgFee: volume ? delosUsd / volume : 0, peakFee: peak / 1e6,
    shareAboveBase: volume ? aboveBase / volume : 0, series,
  };
}
