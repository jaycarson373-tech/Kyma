// The DelosHook fee model in JavaScript, line for line with src/DelosHook.sol (_refresh, _accumulate, _fee).
// Used to replay real Montra trades through a Delos pool and compare what liquidity providers earn.
export const DEFAULTS = {
  baseFee: 2500, maxFee: 100000, variableFeeControl: 32000000, filterPeriod: 30, decayPeriod: 600,
  reductionFactor: 5000, maxVolatilityAccumulator: 350000, tickSpacing: 60,
};
const BASIS = 10000, VF_SCALE = 1e16, LN_TICK = Math.log(1.0001);

export const binOf = (price, spacing) => Math.floor(Math.floor(Math.log(price) / LN_TICK) / spacing);
export function feeOf(cfg, va) {
  const x = va * cfg.tickSpacing;
  return Math.min(cfg.maxFee, cfg.baseFee + Math.floor((cfg.variableFeeControl * x * x) / VF_SCALE));
}
const accumulate = (vRef, ref, bin, maxVa) => Math.min(maxVa, vRef + Math.abs(ref - bin) * BASIS);

// trades: [{t: seconds, price, notionalUsd}] oldest first. Each trade's pre-swap price is the previous trade's price.
export function replay(trades, cfg = DEFAULTS) {
  if (!trades.length) return [];
  const s = {va: 0, vRef: 0, ref: binOf(trades[0].price, cfg.tickSpacing), last: trades[0].t};
  let prev = trades[0].price;
  return trades.map((tr) => {
    // beforeSwap: roll references forward for the time elapsed, then price the swap at the pre-swap bin.
    const before = binOf(prev, cfg.tickSpacing), elapsed = tr.t - s.last;
    if (elapsed >= cfg.filterPeriod) {
      s.ref = before;
      s.vRef = elapsed < cfg.decayPeriod ? Math.floor((s.va * cfg.reductionFactor) / BASIS) : 0;
    }
    s.va = accumulate(s.vRef, s.ref, before, cfg.maxVolatilityAccumulator);
    const fee = feeOf(cfg, s.va);
    // afterSwap: record how far this swap moved the price.
    s.va = accumulate(s.vRef, s.ref, binOf(tr.price, cfg.tickSpacing), cfg.maxVolatilityAccumulator);
    s.last = tr.t; prev = tr.price;
    return fee;
  });
}
