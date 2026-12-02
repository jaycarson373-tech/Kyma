# Delos terminal

The free port of Elysium. Every Montra pool on one screen, a safety read for every token, a range simulator tested against last week's real prices, and a fee replay that runs real trades through the Delos hook.

## Backend (Vercel functions, no database)

- `GET /api/pools`: the 60 most traded Montra pools with in-range liquidity, 24h volume, the fee liquidity providers are paid now (`lpFeeChargedPips`, zero until a pool's LP line is reached), fees paid in 24h, full-range APR, outside-LP share and ±2% depth.
- `GET /api/pool?token=0x…`: one pool in full: the above plus a safety read, the ten largest holders and a week of hourly prices.
- `GET /api/replay?token=0x…`: the pool's last day of trades (up to 2,000, paged with `before`), each priced by `fee.js`, the JavaScript port of the hook's fee math. Each trade is priced at the bin of the previous trade's price, then the bin it ends in updates the accumulator, as `beforeSwap` and `afterSwap` do on-chain. Default config: 0.6% bins, 0.25% base, 10% cap, 30s filter, 10 min decay, 50% carry.

Pool math treats the pool's active Uniswap v4 liquidity as a constant-product curve (L² = token reserve × quote reserve). In-range liquidity is twice the quote reserve in dollars; full-range APR is 24h LP fees × 365 over that.

Safety score (0 to 100): top-10 holders outside the pool (30), creator's stake (20), share bought in the launch transaction (20), holders (15), days trading (15). Each check is shown with its value.

The range simulator (in the browser) computes capital efficiency against full range for Spot, Curve and Bid-Ask shapes, the APR while in range, the share of last week's hours price spent inside the range, and the loss against holding if price walks to either edge.

## Run

    npm run dev    # http://localhost:3000

Deploy on Vercel with the root directory set to `app` (framework preset Other, no build command). Set the token address and X link in `config.js`. Data comes from Montra's public API; nothing here holds keys or sends transactions.
