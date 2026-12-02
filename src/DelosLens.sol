// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ShapeLib} from "./libraries/ShapeLib.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";

/// @title DelosLens
/// @notice Read-only helper for the app. Given a pool and a shape, it returns the exact bins and
///         per-bin liquidity to open. The app then mints those positions through Uniswap's own
///         PositionManager, so liquidity stays in Uniswap's contracts and in the user's wallet.
contract DelosLens {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPoolManager public immutable poolManager;

    constructor(IPoolManager _poolManager) {
        poolManager = _poolManager;
    }

    function activeBin(PoolKey calldata key) public view returns (int24) {
        (, int24 tick,,) = poolManager.getSlot0(key.toId());
        return ShapeLib.binOf(tick, key.tickSpacing);
    }

    function plan(
        PoolKey calldata key,
        ShapeLib.Shape shape,
        int24 lowerBin,
        int24 upperBin,
        uint128 totalLiquidity
    ) external view returns (ShapeLib.Bin[] memory bins, ShapeLib.Side side) {
        int24 a = activeBin(key);
        bins = ShapeLib.plan(shape, lowerBin, upperBin, a, key.tickSpacing, totalLiquidity);
        side = ShapeLib.side(lowerBin, upperBin, a);
    }
}
