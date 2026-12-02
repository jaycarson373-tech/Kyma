import {TOKEN, X_URL} from './config.js';
import {lineChart} from './chart.js';
import {DEFAULTS, feeOf} from './fee.js';

const $ = (id) => document.getElementById(id);
const app = $('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const usd = (n) => { if (n == null || !isFinite(n)) return '—'; const a = Math.abs(n); return (n < 0 ? '−$' : '$') + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a >= 1 ? a.toFixed(2) : a.toPrecision(3)); };
const pct = (n, d = 1) => n == null || !isFinite(n) ? '—' : (n * 100).toFixed(d) + '%';
const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n * 100).toFixed(2) + '%';
const tone = (n) => n > 0 ? 'up' : n < 0 ? 'down' : '';
const apr = (n) => n >= 10 ? Math.round(n * 100).toLocaleString() + '%' : pct(n, 0);
const buy = TOKEN.address ? `https://montramarkets.xyz/token/${TOKEN.address}` : TOKEN.buyUrl;
$('buy').href = buy; $('xlink').href = X_URL;

let poolsCache = null;
async function getPools() { if (!poolsCache) { const r = await fetch('/api/pools'); if (!r.ok) throw Error('Pool data is unavailable right now.'); poolsCache = await r.json(); setTimeout(() => { poolsCache = null; }, 120000); } return poolsCache; }

// ---------- liquidity math
// A position on [a, b] around price p, per unit of liquidity.
const val = (p, a, b) => p <= a ? (1 / Math.sqrt(a) - 1 / Math.sqrt(b)) * p : p >= b ? Math.sqrt(b) - Math.sqrt(a) : 2 * Math.sqrt(p) - Math.sqrt(a) - p / Math.sqrt(b);
const amounts = (p, a, b) => { const sp = Math.min(Math.max(Math.sqrt(p), Math.sqrt(a)), Math.sqrt(b)); return {x: 1 / sp - 1 / Math.sqrt(b), y: sp - Math.sqrt(a)}; }; // token, quote
export function efficiency(r) { const a = 1 - r, b = 1 + r; return 2 / val(1, a, b); }               // vs full range, at the centre
function lossAt(move, r) {                                                                               // vs holding the deposit, at a price move
  const a = 1 - r, b = 1 + r, p = 1 + move, x0 = amounts(1, a, b);
  return val(p, a, b) / (x0.x * p + x0.y) - 1;
}
function shapeWeights(shape, n = 25) {
  return Array.from({length: n}, (_, i) => { const z = (i - (n - 1) / 2) / ((n - 1) / 2); return shape === 'curve' ? Math.exp(-z * z * 3) : shape === 'bidask' ? 0.12 + z * z : 1; });
}
function bins(shape) {
  const w = shapeWeights(shape), m = Math.max(...w);
  return `<div class="bins">${w.map((v, i) => `<i style="height:${(v / m * 100).toFixed(1)}%" class="${i === (w.length - 1) / 2 ? 'mid' : ''}"></i>`).join('')}</div>`;
}
// Share of last week's hours the price spent within ±r of today's price.
function timeIn(series, r) { if (!series?.length) return null; const last = series[series.length - 1][1]; return series.filter((p) => Math.abs(p[1] / last - 1) <= r).length / series.length; }

// ---------- home
async function home() {
  app.innerHTML = `
    <section class="hero">
      <svg class="waves" viewBox="0 0 1200 420" preserveAspectRatio="none" aria-hidden="true">${Array.from({length: 9}, (_, i) => `<path style="animation-delay:-${i * 1.3}s" d="M0 ${200 + i * 22} C 200 ${150 + i * 22}, 400 ${250 + i * 22}, 600 ${200 + i * 22} S 1000 ${150 + i * 22}, 1200 ${200 + i * 22}"/>`).join('')}</svg>
      <p class="kicker">The free port of Elysium</p>
      <h1>Every pool on Elysium<br><em>docks at Delos.</em></h1>
      <p class="lede">Screen every Montra pool by depth, volume and what liquidity providers really earn. Read a token's safety before you deposit a thing. Shape a range, then replay the last day of real trades through the Delos fee and see what your liquidity would have made.</p>
      <div class="actions"><a class="btn bronze" href="#/pools">Open the pools</a><a class="btn" href="#/replay">Replay the fees</a></div>
      <dl class="stats" id="stats"><div><dt>Pools screened</dt><dd>—</dd></div><div><dt>Liquidity in range</dt><dd>—</dd></div><div><dt>Volume, 24h</dt><dd>—</dd></div><div><dt>Paid to LPs, 24h</dt><dd>—</dd></div></dl>
    </section>
    <section class="block">
      <div class="head"><p class="kicker">Today's best pools</p><h2>Where the fees are falling.</h2></div>
      <div class="cards" id="top"><p class="loading small">Reading Montra…</p></div>
      <a class="more" href="#/pools">All pools →</a>
    </section>
    <section class="block" id="how">
      <div class="head"><p class="kicker">Instruments</p><h2>Four instruments. One harbor.</h2></div>
      <div class="pillars">
        <article><span>I</span><h3>Screen</h3><p>Every pool's in-range liquidity, volume, the fee liquidity providers are paid and the APR a new position earns, side by side.</p></article>
        <article><span>II</span><h3>Read</h3><p>Holder concentration outside the pool, the creator's stake, what was bought in the launch transaction, age and holders. One score, every reason.</p></article>
        <article><span>III</span><h3>Shape</h3><p>Spot, Curve or Bid-Ask over any range, checked against the real last seven days: how often price stayed inside, and what you lose if it walks out.</p></article>
        <article><span>IV</span><h3>Replay</h3><p>Run a pool's real trades through the Delos dynamic fee, trade by trade, and see what liquidity providers would have earned next to Montra's fixed fee.</p></article>
      </div>
    </section>
    <section class="block hook">
      <div><p class="kicker">The Delos hook</p><h2>A fee that rises with the tide.</h2><p>A fixed fee lets bots buy every bin of a range at one flat price during a pump. The Delos hook for Uniswap v4 measures how far the price has travelled, raises the fee while it moves and lets it fall back when the market calms. Liquidity providers are paid most exactly when they carry the most risk.</p>
        <div class="teaser" id="teaser"><p class="loading small">Replaying today's biggest mover…</p></div></div>
      <div class="ladder"><div class="ladder-head"><span>Price moved</span><span>Fee on the next swap</span></div>${[0, 1, 2, 4, 7, 9, 10].map((n) => { const f = feeOf(DEFAULTS, n * 10000) / 1e6; return `<div><span>${n ? `${n} ${n === 1 ? 'bin' : 'bins'} · ${(n * DEFAULTS.tickSpacing / 100).toFixed(1)}%` : 'Calm'}</span><b>${pct(f, 2)}</b><i style="width:${(f / (DEFAULTS.maxFee / 1e6) * 100).toFixed(1)}%"></i></div>`; }).join('')}<p class="note">Default pool: 0.6% bins, 0.25% base fee, 10% cap. Calm returns the fee to base within ten minutes.</p></div>
    </section>
    <section class="block why">
      <div><p class="kicker">Why a range</p><h2>Forty times the work from the same dollar.</h2><p>Liquidity spread over every possible price sits idle almost all the time. Gather it within ±5% of the price and each dollar does the work of about forty. Delos shows you that number for any range, and the price you pay for it when price leaves.</p></div>
      <div class="effs">${[0.02, 0.05, 0.1, 0.25, 0.5].map((r) => `<div><span>±${r * 100}%</span><b>${efficiency(r).toFixed(1)}×</b><i style="width:${Math.min(100, efficiency(r) / efficiency(0.02) * 100).toFixed(1)}%"></i></div>`).join('')}</div>
    </section>
    <section class="block token"><div><p class="kicker">$DELOS</p><h2>The port keeps a share.</h2><p>Positions shaped through Delos pay a small builder fee. Those fees buy back $DELOS.</p></div><a class="btn bronze" href="${buy}" target="_blank" rel="noopener noreferrer">Buy $DELOS</a></section>`;
  try {
    const d = await getPools();
    const st = $('stats').querySelectorAll('dd');
    st[0].textContent = d.totals.pools; st[1].textContent = usd(d.totals.tvlUsd); st[2].textContent = usd(d.totals.volume24hUsd); st[3].textContent = usd(d.totals.lpFeesDayUsd);
    const best = d.pools.filter((p) => p.lpFee > 0 && p.tvlUsd >= 20000).sort((a, b) => b.feesDayUsd - a.feesDayUsd).slice(0, 6);
    teaser(d);
    $('top').innerHTML = best.map((p) => `<a class="card" href="#/p/${p.address}"><div class="card-top"><b>${esc(p.symbol)}</b><span class="${tone(p.change24h)}">${signed(p.change24h)}</span></div><span class="muted">${esc(p.symbol)} / ${esc(p.quote)} · LP fee ${pct(p.lpFee, 2)}</span><div class="card-apr"><span>Full-range APR</span><strong>${apr(p.aprFullRange)}</strong></div><div class="card-foot"><span>In range <b>${usd(p.tvlUsd)}</b></span><span>Fees 24h <b>${usd(p.feesDayUsd)}</b></span></div></a>`).join('');
  } catch (e) { $('top').innerHTML = `<p class="loading small">${esc(e.message)}</p>`; }
}

// ---------- pools
let sort = {k: 'volume24hUsd', dir: -1};
async function poolsView() {
  app.innerHTML = `<section class="block first"><div class="head"><p class="kicker">Pools · live from Montra</p><h2>Every pool, side by side.</h2><p>APR is what a new full-range position would earn at today's volume and the fee liquidity providers are paid now. Concentrate the range and it multiplies.</p></div>
    <div class="filters"><input id="q" placeholder="Search a pool" autocomplete="off" aria-label="Search pools"><label><input type="checkbox" id="earning" checked> Paying LPs now</label><label>Min liquidity <select id="mintvl"><option value="0">Any</option><option value="10000" selected>$10K</option><option value="50000">$50K</option><option value="250000">$250K</option></select></label></div>
    <div class="table-wrap"><table class="grid" id="ptable"><thead><tr><th data-k="symbol">Pool</th><th data-k="tvlUsd" class="r">In range</th><th data-k="volume24hUsd" class="r">Volume 24h</th><th data-k="lpFee" class="r">LP fee</th><th data-k="feesDayUsd" class="r">Fees 24h</th><th data-k="aprFullRange" class="r">APR, full range</th><th data-k="outsideShare" class="r">Outside LPs</th><th data-k="depth2Usd" class="r">Depth ±2%</th></tr></thead><tbody><tr><td colspan="8" class="loading small">Reading every pool…</td></tr></tbody></table></div>
    <p class="note" id="pnote"></p></section>`;
  let d;
  try { d = await getPools(); } catch (e) { app.querySelector('tbody').innerHTML = `<tr><td colspan="8" class="loading small">${esc(e.message)}</td></tr>`; return; }
  const render = () => {
    const q = $('q').value.trim().toUpperCase(), earning = $('earning').checked, min = +$('mintvl').value;
    const rows = d.pools.filter((p) => (!q || p.symbol.toUpperCase().includes(q) || p.name.toUpperCase().includes(q)) && (!earning || p.lpFee > 0) && p.tvlUsd >= min)
      .sort((a, b) => (typeof a[sort.k] === 'string' ? a[sort.k].localeCompare(b[sort.k]) : a[sort.k] - b[sort.k]) * sort.dir);
    app.querySelector('tbody').innerHTML = rows.map((p) => `<tr class="click" data-a="${p.address}"><td><b>${esc(p.symbol)}</b><small>${esc(p.symbol)} / ${esc(p.quote)}${p.lpLineActive ? '' : ` · LP line ${pct(p.lpLineProgress, 0)}`}</small></td><td class="r">${usd(p.tvlUsd)}</td><td class="r">${usd(p.volume24hUsd)}</td><td class="r">${pct(p.lpFee, 2)}</td><td class="r">${usd(p.feesDayUsd)}</td><td class="r bronze-t"><b>${apr(p.aprFullRange)}</b></td><td class="r">${pct(p.outsideShare, 0)}</td><td class="r">${usd(p.depth2Usd)}</td></tr>`).join('') || '<tr><td colspan="8" class="loading small">No pools match.</td></tr>';
    $('pnote').textContent = `${rows.length} of ${d.pools.length} pools · read from ${d.source} ${new Date(d.asOf).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}. Pools before their LP line pay liquidity providers nothing yet.`;
    for (const th of $('ptable').tHead.rows[0].cells) th.classList.toggle('sorted', th.dataset.k === sort.k);
  };
  for (const id of ['q', 'earning', 'mintvl']) $(id).addEventListener('input', render);
  $('ptable').tHead.addEventListener('click', (e) => { const k = e.target.closest('th')?.dataset.k; if (!k) return; sort = {k, dir: sort.k === k ? -sort.dir : k === 'symbol' ? 1 : -1}; render(); });
  app.querySelector('tbody').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-a]'); if (tr) location.hash = '#/p/' + tr.dataset.a; });
  render();
}

// ---------- one pool
function simulator(p) {
  return `<div class="sim" id="sim">
    <div class="sim-controls">
      <div class="seg" id="shape" role="group" aria-label="Shape"><button data-s="spot" class="on">Spot</button><button data-s="curve">Curve</button><button data-s="bidask">Bid-Ask</button></div>
      <label>Range <b id="rlabel">±10%</b><input type="range" id="range" min="1" max="60" value="10"></label>
      <label>Deposit (USD)<input id="dep" inputmode="decimal" value="1000"></label>
    </div>
    <div id="binsview"></div>
    <div class="sim-out" id="simout"></div>
  </div>`;
}
function runSim(p) {
  const shape = document.querySelector('#shape .on').dataset.s, r = +$('range').value / 100, dep = +$('dep').value || 0;
  $('rlabel').textContent = `±${Math.round(r * 100)}%`;
  $('binsview').innerHTML = bins(shape);
  const w = shapeWeights(shape), mid = w[(w.length - 1) / 2], avg = w.reduce((a, b) => a + b, 0) / w.length;
  const eff = efficiency(r) * (mid / avg);                      // liquidity at the current price relative to full range
  const inside = timeIn(p.series, r);
  const aprIn = p.aprFullRange * eff;
  const aprExpected = inside == null ? null : aprIn * inside;
  const feesDay = dep * aprIn / 365;
  const down = lossAt(-r, r), up = lossAt(r, r);
  $('simout').innerHTML = `
    <div><span>Capital efficiency</span><b>${eff.toFixed(1)}×</b><small>vs full range, at today's price</small></div>
    <div><span>APR while in range</span><b class="bronze-t">${apr(aprIn)}</b><small>${usd(feesDay)} a day on ${usd(dep)}</small></div>
    <div><span>Last week inside the range</span><b>${inside == null ? '—' : pct(inside, 0)}</b><small>${aprExpected == null ? '' : `about ${apr(aprExpected)} over a week like the last one`}</small></div>
    <div><span>If price walks to an edge</span><b class="down">${pct(down, 1)} / ${pct(up, 1)}</b><small>vs holding, at −${Math.round(r * 100)}% / +${Math.round(r * 100)}%</small></div>`;
}

async function poolView(addr) {
  app.innerHTML = '<p class="loading">Reading the pool…</p>';
  const r = await fetch(`/api/pool?token=${addr}`); const j = await r.json();
  if (!r.ok) { app.innerHTML = `<p class="loading">${esc(j.error)}</p>`; return; }
  const p = j.pool, s = p.safety;
  const fmt = (c) => c.key === 'holders' ? Math.round(c.value).toLocaleString() : c.key === 'age' ? (c.value < 1 ? (c.value * 24).toFixed(0) + ' hours' : c.value.toFixed(1) + ' days') : pct(c.value, 1);
  app.innerHTML = `<section class="block first">
    <a class="back" href="#/pools">← All pools</a>
    <div class="pool-head"><div><p class="kicker">${esc(p.symbol)} / ${esc(p.quote)} · Montra v4</p><h2>${esc(p.name)}</h2>${p.description ? `<p class="desc">${esc(p.description)}</p>` : ''}</div>
      <div class="grade g${s.grade}"><span>Safety</span><b>${s.grade}</b><small>${s.score} / 100</small></div></div>
    <dl class="stats"><div><dt>Price</dt><dd>${usd(p.priceUsd)} <i class="${tone(p.change24h)}">${signed(p.change24h)}</i></dd></div><div><dt>In range</dt><dd>${usd(p.tvlUsd)}</dd></div><div><dt>Volume 24h</dt><dd>${usd(p.volume24hUsd)}</dd></div><div><dt>LP fee now</dt><dd>${pct(p.lpFee, 2)}${p.lpLineActive ? '' : ` <i class="muted">line ${pct(p.lpLineProgress, 0)}</i>`}</dd></div><div><dt>APR, full range</dt><dd class="bronze-t">${apr(p.aprFullRange)}</dd></div><div><dt>Outside LPs</dt><dd>${pct(p.outsideShare, 0)} <i class="muted">${p.outsidePositions} positions</i></dd></div></dl>
    <div class="two">
      <div>${lineChart(p.series, {label: 'Price in USD, 7 days hourly', fmt: usd, color: '#c8a05a'})}
        <h3 class="sub">Shape a position</h3>${simulator(p)}</div>
      <aside class="safety"><h3 class="sub">Safety read</h3><ul>${s.checks.map((c) => `<li class="${c.ok ? 'ok' : c.warn ? 'warn' : 'bad'}"><span>${esc(c.label)}</span><b>${fmt(c)}</b></li>`).join('')}</ul>
        <dl class="facts"><div><dt>Fees go to</dt><dd>${esc(s.facts.feeRecipient || '—')}</dd></div><div><dt>Fee rate locked</dt><dd>${s.facts.feeLocked ? 'Yes' : 'No'}</dd></div><div><dt>Holders</dt><dd>${s.facts.holders.toLocaleString()}</dd></div><div><dt>In the pool</dt><dd>${pct(s.facts.inPool, 1)}</dd></div></dl>
        <h3 class="sub small">Largest holders</h3><ol class="holders">${p.topHolders.map((h) => `<li><a href="https://elysium.kinetiq.xyz/address/${h.address}" target="_blank" rel="noopener noreferrer"><code>${h.address.slice(0, 6)}…${h.address.slice(-4)}</code></a>${h.isCreator ? '<em>creator</em>' : ''}<b>${pct(h.pct, 2)}</b></li>`).join('')}</ol>
        <a class="btn bronze wide" href="#/replay/${p.address}">Replay its trades through Delos</a><a class="btn wide" href="https://montramarkets.xyz/token/${p.address}" target="_blank" rel="noopener noreferrer">Add liquidity on Montra ↗</a></aside>
    </div></section>`;
  const go = () => runSim(p);
  $('shape').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; for (const x of $('shape').children) x.classList.toggle('on', x === b); go(); });
  $('range').addEventListener('input', go); $('dep').addEventListener('input', go); go();
}

// ---------- fee replay
const replayCache = new Map();
async function getReplay(addr) {
  if (!replayCache.has(addr)) replayCache.set(addr, fetch(`/api/replay?token=${addr}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw Error(j.error); return j.replay; }).catch((e) => { replayCache.delete(addr); throw e; }));
  return replayCache.get(addr);
}
const span = (h) => h >= 1.5 ? `${h.toFixed(h >= 10 ? 0 : 1)} hours` : `${Math.max(1, Math.round(h * 60))} minutes`;
const mult = (a, b) => b > 0 ? a / b : null;

// Of the five most traded pools, the one whose price moved most today.
const biggestMover = (d) => [...d.pools].sort((a, b) => b.volume24hUsd - a.volume24hUsd).slice(0, 5).sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h))[0];
async function teaser(d) {
  const box = $('teaser'); if (!box) return;
  const mover = biggestMover(d);
  if (!mover) { box.remove(); return; }
  try {
    const r = await getReplay(mover.address), m = mult(r.delosLpUsd, r.montraLpUsd);
    box.innerHTML = `<p class="kicker">Today's biggest mover · ${esc(r.symbol)}</p>
      <div class="vs"><div><span>Montra paid LPs</span><b>${usd(r.montraLpUsd)}</b><small>fixed ${pct(r.montraFee, 2)}</small></div><div class="win"><span>A Delos pool pays</span><b>${usd(r.delosLpUsd)}</b><small>average ${pct(r.avgFee, 2)}${m && m >= 1.1 ? ` · ${m >= 10 ? Math.round(m) : m.toFixed(1)}×` : ''}</small></div></div>
      <p class="note">The last ${span(r.hours)} of ${esc(r.symbol)}: ${r.trades.toLocaleString()} real trades, ${usd(r.volumeUsd)} traded. <a href="#/replay/${r.address}">Replay it →</a></p>`;
  } catch { box.remove(); }
}

async function replayView(addr) {
  app.innerHTML = `<section class="block first"><div class="head"><p class="kicker">Fee replay · real trades</p><h2>What Delos would have paid.</h2><p>Pick a pool. Delos takes its last day of real trades, in order, and prices every one with the Delos hook's dynamic fee, exactly as the contract would. Then it puts the result next to the fixed fee Montra paid liquidity providers.</p></div>
    <div class="filters"><label>Pool <select id="rpick" aria-label="Pool to replay"><option>Loading pools…</option></select></label></div>
    <div id="rout"><p class="loading small">Choose a pool to replay.</p></div></section>`;
  let d; try { d = await getPools(); } catch (e) { $('rout').innerHTML = `<p class="loading small">${esc(e.message)}</p>`; return; }
  const list = [...d.pools].sort((a, b) => b.volume24hUsd - a.volume24hUsd).slice(0, 40);
  if (!addr) addr = biggestMover(d)?.address;
  if (addr && !list.some((p) => p.address === addr)) list.unshift({address: addr, symbol: 'This pool', volume24hUsd: 0});
  $('rpick').innerHTML = list.map((p) => `<option value="${p.address}"${p.address === addr ? ' selected' : ''}>${esc(p.symbol)}${p.volume24hUsd ? ` · ${usd(p.volume24hUsd)} 24h` : ''}</option>`).join('');
  $('rpick').addEventListener('change', (e) => { location.hash = '#/replay/' + e.target.value; });
  if (!addr) return;
  $('rout').innerHTML = `<p class="loading small">Replaying every trade…</p>`;
  let r; try { r = await getReplay(addr); } catch (e) { $('rout').innerHTML = `<p class="loading small">${esc(e.message || 'Trades could not be read right now.')}</p>`; return; }
  if (!r.trades) { $('rout').innerHTML = `<p class="loading small">${esc(r.symbol)} has not traded in the last day.</p>`; return; }
  const m = mult(r.delosLpUsd, r.montraLpUsd), c = r.config;
  $('rout').innerHTML = `
    <dl class="stats"><div><dt>Trades replayed</dt><dd>${r.trades.toLocaleString()}</dd></div><div><dt>Window</dt><dd>${span(r.hours)}</dd></div><div><dt>Volume</dt><dd>${usd(r.volumeUsd)}</dd></div><div><dt>Peak Delos fee</dt><dd>${pct(r.peakFee, 2)}</dd></div></dl>
    <div class="vs big"><div><span>Montra paid liquidity providers</span><b>${usd(r.montraLpUsd)}</b><small>at a fixed ${pct(r.montraFee, 2)}</small></div>
      <div class="win"><span>A Delos pool pays them</span><b>${usd(r.delosLpUsd)}</b><small>at an average ${pct(r.avgFee, 2)}${m == null ? '' : m >= 1.1 ? ` · ${m >= 10 ? Math.round(m) : m.toFixed(1)}× Montra` : m >= 0.9 ? ' · level with Montra in calm water' : ` · ${pct(1 - m, 0)} less in calm water`}</small></div></div>
    <div class="two">
      <div>${lineChart(r.series.map((x) => [x[0], x[1]]), {label: 'Delos fee per trade, %', fmt: (v) => v.toFixed(2) + '%', color: '#7fd6cf'})}</div>
      <div>${lineChart(r.series.map((x) => [x[0], x[2]]), {label: `${r.symbol} price in USD`, fmt: usd, color: '#c8a05a'})}</div>
    </div>
    <div class="method"><h3 class="sub small">How the replay works</h3>
      <p>Each trade is priced at the bin it starts in. The hook counts how many ${(c.tickSpacing / 100).toFixed(1)}% bins the price has travelled from its reference and charges ${pct(c.baseFee / 1e6, 2)} plus a part that grows with the square of that distance, up to ${pct(c.maxFee / 1e6, 0)}. Trades closer together than ${c.filterPeriod} seconds keep the reference fixed, so a run of buys keeps lifting the fee. After a pause the reference moves to the current price and half the volatility carries over. After ${c.decayPeriod / 60} quiet minutes the fee is back at base.</p>
      <p>${pct(r.shareAboveBase, 0)} of this window's volume traded while the price was moving and paid above base. Every trade keeps its real size and timing.</p>
      <a class="btn" href="#/p/${r.address}">Open the ${esc(r.symbol)} pool</a></div>`;
}

async function simulateView() {
  app.innerHTML = '<p class="loading">Loading the deepest pool…</p>';
  try { const d = await getPools(); const best = [...d.pools].sort((a, b) => b.tvlUsd - a.tvlUsd)[0]; location.replace('#/p/' + best.address); }
  catch (e) { app.innerHTML = `<p class="loading">${esc(e.message)}</p>`; }
}

async function route() {
  const h = location.hash || '#/';
  for (const a of document.querySelectorAll('.nav nav a')) a.classList.toggle('on', h.startsWith('#/' + a.dataset.tab));
  const m = h.match(/^#\/p\/(0x[0-9a-fA-F]{40})/);
  try {
    if (m) await poolView(m[1].toLowerCase());
    else if (h.startsWith('#/pools')) await poolsView();
    else if (h.startsWith('#/simulate')) await simulateView();
    else if (h.startsWith('#/replay')) await replayView((h.match(/^#\/replay\/(0x[0-9a-fA-F]{40})/)?.[1] || '').toLowerCase() || null);
    else { await home(); if (h.includes('#how')) document.getElementById('how')?.scrollIntoView(); return; }
    scrollTo({top: 0});
  } catch (e) { app.innerHTML = `<p class="loading">${esc(e.message)}</p>`; }
}
addEventListener('hashchange', route);
route();
