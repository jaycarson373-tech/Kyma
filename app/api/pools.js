// GET /api/pools: the most traded Montra pools on Elysium with depth, fees and full-range LP APR.
import {pools} from './_delos.js';
export default async function handler(req, res) {
  try {
    const rows = await pools(60);
    const totals = {pools: rows.length, tvlUsd: rows.reduce((s, r) => s + r.tvlUsd, 0), volume24hUsd: rows.reduce((s, r) => s + r.volume24hUsd, 0), lpFeesDayUsd: rows.reduce((s, r) => s + r.feesDayUsd, 0)};
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    res.status(200).json({asOf: new Date().toISOString(), source: 'Montra', totals, pools: rows});
  } catch (e) { res.status(502).json({error: 'Pool data unavailable'}); }
}
