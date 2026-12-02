// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";

/// @title IDelos
/// @notice Read and admin surface of the Delos volatility-fee hook.
interface IDelos {
    /// @notice Fee parameters for one pool. Fees are in pips (1_000_000 = 100%).
    struct FeeConfig {
        uint24 baseFee; // charged on every swap
        uint24 maxFee; // cap on base + variable fee
        uint32 variableFeeControl; // scales the volatility term (see DelosHook._fee)
        uint16 filterPeriod; // seconds: swaps closer together than this share one reference
        uint16 decayPeriod; // seconds: after this long without a swap, volatility resets to zero
        uint16 reductionFactor; // bps of the accumulator kept as the new reference after the filter period
        uint32 maxVolatilityAccumulator; // cap on the accumulator, in units of 10_000 per bin
    }

    /// @notice Per-pool volatility state, updated on every swap.
    struct VolatilityState {
        uint32 volatilityAccumulator; // 10_000 per bin the price has moved from the reference
        uint32 volatilityReference; // carried-over volatility from earlier activity
        int24 indexReference; // the bin volatility is measured from
        uint40 lastUpdate; // timestamp of the last swap (or pool creation)
    }

    event DefaultConfigSet(FeeConfig config);
    event PoolConfigSet(PoolId indexed id, FeeConfig config);
    event VolatilityUpdated(PoolId indexed id, int24 activeBin, uint32 volatilityAccumulator);

    /// @notice The fee the next swap in this pool would pay right now, in pips.
    function previewFee(PoolKey calldata key) external view returns (uint24);

    function configOf(PoolId id) external view returns (FeeConfig memory);

    function stateOf(PoolId id) external view returns (VolatilityState memory);
}
