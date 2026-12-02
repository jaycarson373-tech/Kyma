# Kyma

**Meteora-style liquidity for Elysium: Uniswap v4 pools whose fee rises when the price moves fast, plus Spot / Curve / Bid-Ask liquidity shapes.**

*Kyma* is Greek for wave. Liquidity shapes are waves laid over the price, and the fee rides the market's volatility.

## The problem

On Elysium, launchpad tokens routinely move hundreds or thousands of percent in a day. Most LP apps let you pick a fixed fee tier when you open a position. During a pump, a fixed fee is what lets arbitrage bots buy every bin of your range at a flat price, so LPs lose to the very volatility that is supposed to pay them.

Meteora's DLMM on Solana solved this with **dynamic fees**: the fee climbs while the price is moving and relaxes when the market calms down. Kyma brings that model to Uniswap v4 on Elysium as a hook.

## How the fee works

Every Kyma pool is split into **bins**, each one tick-spacing wide. A pool with tick spacing 60 has 0.6% bins.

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

`ShapeLib` (read on-chain through `KymaLens.plan`) splits one liquidity amount across a run of bins:

| Shape | Distribution | Typical use |
|---|---|---|
| **Spot** | Even across every bin | Steady fee farming |
| **Curve** | Heaviest next to the price, thinning out | Tight market making |
| **Bid-Ask** | Lightest next to the price, heaviest at the far end | Catching big swings |

The range position sets which tokens you deposit:
- **Entirely below the price:** token1 only. This is a "buy the dip" ladder.
- **Entirely above the price:** token0 only. This is "sell the pump".
- **Spanning the price:** both tokens.

The lens returns exact ticks and per-bin liquidity. The app mints those positions through **Uniswap's own v4 PositionManager**, so liquidity stays in Uniswap's contracts and in the LP's wallet. Kyma never holds user funds.

## Contracts

| Path | What it does |
|---|---|
| `src/KymaHook.sol` | The v4 hook. It requires dynamic-fee pools, tracks per-pool volatility, prices each swap, and exposes `previewFee` for the app. |
| `src/libraries/ShapeLib.sol` | Bin math: `binOf`, `side`, and `plan` for Spot / Curve / Bid-Ask. |
| `src/KymaLens.sol` | A read-only helper that plans a shaped position against a pool's live price. |
| `src/interfaces/IKyma.sol` | Fee config, volatility state, and events. |
| `test/` | Foundry tests: fee rises on moves, holds through bursts, decays, caps, admin limits, a shaped position trading through the hook, and shape-math fuzzing. |
| `script/DeployKyma.s.sol` | Mines the hook address and deploys the hook and the lens. |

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
forge script script/DeployKyma.s.sol --rpc-url elysium --broadcast --account <your-keystore>
```

Fee parameters can be overridden with env vars (`BASE_FEE`, `MAX_FEE`, `VARIABLE_FEE_CONTROL`, `FILTER_PERIOD`, `DECAY_PERIOD`, `REDUCTION_FACTOR`, `MAX_VOLATILITY_ACCUMULATOR`). Deploy from a keystore or hardware wallet; never paste a private key.

## The app (next)

- **Front end:** pick a token (trending Montra and Uniswap pools), pick a shape and range, then see the live dynamic fee from `previewFee` and the bins from `KymaLens.plan` before you sign.
- **Back end:** an indexer that records each pool's fee and volatility over time, so LPs can see what their range actually earned during pumps. It can also send alerts when the price leaves a range.

## License

MIT
