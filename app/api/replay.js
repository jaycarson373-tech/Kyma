// GET /api/replay?token=0x…: the last day of a Montra pool's real trades, priced by a Delos pool's dynamic fee.
import {replayPool} from './_delos.js';
export default async function handler(req, res) {
  const token = String(req.query?.token || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(token)) return res.status(400).json({error: 'Pass token=0x…'});
  try { res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600'); res.status(200).json({asOf: new Date().toISOString(), replay: await replayPool(token)}); }
  catch (e) { res.status(502).json({error: 'Trades for that pool could not be read from Montra'}); }
}
