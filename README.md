# Delos

**The free port of Elysium. Uniswap v4 pools whose fee rises when the price moves fast, Spot / Curve / Bid-Ask liquidity shapes, and a terminal that screens every pool and replays real trades through the fee.**

*Delos* was the Aegean island that became the free port of the ancient world, where every ship could dock and trade. Delos does the same for liquidity on Elysium: every pool, one harbor, and a fee that rises with the tide.

## The problem

On Elysium, launchpad tokens routinely move hundreds or thousands of percent in a day. Most LP apps let you pick a fixed fee tier when you open a position. During a pump, a fixed fee is what lets arbitrage bots buy every bin of your range at a flat price, so LPs lose to the very volatility that is supposed to pay them.

Meteora's DLMM on Solana solved this with **dynamic fees**: the fee climbs while the price is moving and relaxes when the market calms down. Delos brings that model to Uniswap v4 on Elysium as a hook.

## How the fee works

Every Delos pool is split into **bins**, each one tick-spacing wide. A pool with tick spacing 60 has 0.6% bins.

The hook tracks how many bins the price has travelled from a reference point. That distance feeds a **volatility accumulator** (10,000 units per bin), and every swap pays:

```
fee = baseFee + variableFeeControl × (accumulator × binStep)² / 1e16      capped at maxFee
```

Because the variable part is squared, the fee stays close to base for small moves and climbs quickly for big ones.

Volatility follows trading activity:

| Time since the last swap | What happens |
|---|---|
| Under `filterPeriod` (default 30s) | The reference stays put. A run of buys keeps pushing the fee up as the price climbs. |
| Between `filterPeriod` and `decayPeriod` | The reference moves to the current bin, and `reductionFactor` (default 50%) of the old volatility carries over. |
| Over `decayPeriod` (default 10 min) | Volatility resets. The fee returns to base. |

**Example** with the defaults (base 0.25%, 0.6% bins, control 32,000,000):

| Price moved | Fee |
|---|---|
| 0 bins | 0.25% |
| 1 bin | 0.37% |
| 4 bins | 2.09% |
| 7 bins | 5.89% |
| 9 bins | 9.58% |
| 10 bins or more | 10% (the default cap) |

A swap pays the fee measured when it starts. The bins it crosses raise the fee for the next swap, which is what stops a bot from walking up a range at a flat price.

## Liquidity shapes

`ShapeLib` (read on-chain through `DelosLens.plan`) splits one liquidity amount across a run of bins:

| Shape | Distribution | Typical use |
|---|---|---|
| **Spot** | Even across every bin | Steady fee farming |
| **Curve** | Heaviest next to the price, thinning out | Tight market making |
| **Bid-Ask** | Lightest next to the price, heaviest at the far end | Catching big swings |

The range position sets which tokens you deposit:
- **Entirely below the price:** token1 only. This is a "buy the dip" ladder.
- **Entirely above the price:** token0 only. This is "sell the pump".
- **Spanning the price:** both tokens.

The lens returns exact ticks and per-bin liquidity. The app mints those positions through **Uniswap's own v4 PositionManager**, so liquidity stays in Uniswap's contracts and in the LP's wallet. Delos never holds user funds.

## Contracts

| Path | What it does |
|---|---|
| `src/DelosHook.sol` | The v4 hook. It requires dynamic-fee pools, tracks per-pool volatility, prices each swap, and exposes `previewFee` for the app. |
| `src/libraries/ShapeLib.sol` | Bin math: `binOf`, `side`, and `plan` for Spot / Curve / Bid-Ask. |
| `src/DelosLens.sol` | A read-only helper that plans a shaped position against a pool's live price. |
| `src/interfaces/IDelos.sol` | Fee config, volatility state, and events. |
| `test/` | Foundry tests: fee rises on moves, holds through bursts, decays, caps, admin limits, a shaped position trading through the hook, and shape-math fuzzing. |
| `script/DeployDelos.s.sol` | Mines the hook address and deploys the hook and the lens. |

## Safety

- The hook only sets the LP fee. It never touches swap amounts, holds funds, or blocks swaps.
- No config can set a max fee above a hard **20% ceiling** (`MAX_FEE_CEILING`).
- The owner can tune the default config and individual pools. Put ownership behind a multisig with a timelock before mainnet.
- Unaudited. Get an audit before real liquidity.

## Build and test

```bash
git clone --recurse-submodules <this repo>
forge build --sizes
forge test -vvv
```

CI runs the same build and tests on every push.

## Deploy to Elysium (chain ID 99901)

```bash
export POOL_MANAGER=0x...   # the Uniswap v4 PoolManager on Elysium
forge script script/DeployDelos.s.sol --rpc-url elysium --broadcast --account <your-keystore>
```

Fee parameters can be overridden with env vars (`BASE_FEE`, `MAX_FEE`, `VARIABLE_FEE_CONTROL`, `FILTER_PERIOD`, `DECAY_PERIOD`, `REDUCTION_FACTOR`, `MAX_VOLATILITY_ACCUMULATOR`). Deploy from a keystore or hardware wallet; never paste a private key.

## The app

`app/` is the Delos terminal, a static site with Vercel functions and no database. Deploy it with the Vercel root directory set to `app`.

- **Pools:** the 60 most traded Montra pools with in-range liquidity, volume, the fee LPs are paid now, full-range APR, outside-LP share and depth.
- **Safety read:** holder concentration outside the pool, creator stake, launch-transaction buy, holders and age, scored 0 to 100.
- **Shape:** Spot, Curve or Bid-Ask over any range, with capital efficiency, APR in range, last week's time in range and loss at the edges.
- **Fee replay:** `GET /api/replay?token=0x…` pulls a pool's last day of real trades (up to 2,000) and prices each one with `app/fee.js`, a line-for-line port of `_refresh`, `_accumulate` and `_fee` from `DelosHook.sol`. It shows what LPs earned at Montra's fixed fee next to what a Delos pool pays.

```bash
cd app && npm run dev    # http://localhost:3000
```

Set the token address and X link in `app/config.js` at launch.

## License

MIT
