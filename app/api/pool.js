// GET /api/pool?token=0x…: one pool in full, with its safety read, top holders and a week of hourly prices.
import {pool} from './_delos.js';
export default async function handler(req, res) {
  const token = String(req.query?.token || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(token)) return res.status(400).json({error: 'Pass token=0x…'});
  try { res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300'); res.status(200).json({asOf: new Date().toISOString(), pool: await pool(token)}); }
  catch (e) { res.status(502).json({error: 'That pool could not be read from Montra'}); }
}
