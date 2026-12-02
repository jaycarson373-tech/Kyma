// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseHook} from "./BaseHook.sol";
import {IDelos} from "./interfaces/IDelos.sol";
import {ShapeLib} from "./libraries/ShapeLib.sol";

import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/src/types/PoolOperation.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";

/// @title DelosHook
/// @notice Meteora-style volatility fees for Uniswap v4 pools on Elysium.
///
///         Each pool tracks how far its price has travelled, measured in bins (one tick-spacing
///         each). That distance feeds a volatility accumulator, and the swap fee is the pool's base
///         fee plus a variable fee that grows with the square of the accumulator:
///
///             fee = baseFee + variableFeeControl * (accumulator * binStep)^2 / 1e16   (capped at maxFee)
///
///         Volatility persists through bursts of trading and fades when the market is quiet:
///           - swaps less than `filterPeriod` apart keep the same reference, so a run of buys keeps
///             raising the fee as the price climbs;
///           - after `filterPeriod`, the reference moves to the current bin and only
///             `reductionFactor` of the old volatility carries over;
///           - after `decayPeriod` with no swaps, volatility resets and the fee returns to base.
///
///         The effect: during a pump or dump the pool charges more, so LPs are paid for the risk
///         and arbitrage bots can't drain them at a flat fee. In calm markets the fee sits at base.
/// @dev    Sets the LP fee per swap through v4's dynamic-fee override. It never touches swap deltas,
///         holds funds, or blocks swaps. Pools must be created with the dynamic-fee flag. A swap pays
///         the fee measured when it starts; the bins it crosses raise the fee for the next swap.
contract DelosHook is BaseHook, IDelos {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using LPFeeLibrary for uint24;

    /// @notice Accumulator units added per bin of price movement.
    uint256 public constant BASIS = 10_000;
    /// @notice Divisor that turns variableFeeControl * (accumulator * binStep)^2 into pips.
    uint256 public constant VF_SCALE = 1e16;
    /// @notice Hard ceiling on any pool's max fee (20%), so no config can set an abusive fee.
    uint24 public constant MAX_FEE_CEILING = 200_000;

    address public owner;
    FeeConfig internal _defaultConfig;

    mapping(PoolId => FeeConfig) internal _configs;
    mapping(PoolId => VolatilityState) internal _states;

    error NotOwner();
    error ZeroAddress();
    error NotDynamicFee();
    error BadConfig();
    error PoolNotInitialized();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IPoolManager _poolManager, address _owner, FeeConfig memory defaultConfig_) BaseHook(_poolManager) {
        if (_owner == address(0)) revert ZeroAddress();
        _validate(defaultConfig_);
        owner = _owner;
        _defaultConfig = defaultConfig_;
        emit DefaultConfigSet(defaultConfig_);
    }

    // --------------------------------------------------------------- hook wiring

    function getHookPermissions() public pure override returns (Hooks.Permissions memory p) {
        p.beforeInitialize = true; // only dynamic-fee pools
        p.afterInitialize = true; // seed config and the starting reference bin
        p.beforeSwap = true; // refresh references for elapsed time, price the fee
        p.afterSwap = true; // record how far this swap moved the price
    }

    function beforeInitialize(address, PoolKey calldata key, uint160)
        external
        view
        override
        onlyPoolManager
        returns (bytes4)
    {
        if (!key.fee.isDynamicFee()) revert NotDynamicFee();
        return IHooks.beforeInitialize.selector;
    }

    function afterInitialize(address, PoolKey calldata key, uint160, int24 tick)
        external
        override
        onlyPoolManager
        returns (bytes4)
    {
        PoolId id = key.toId();
        FeeConfig memory cfg = _defaultConfig;
        _configs[id] = cfg;
        _states[id] = VolatilityState({
            volatilityAccumulator: 0,
            volatilityReference: 0,
            indexReference: ShapeLib.binOf(tick, key.tickSpacing),
            lastUpdate: uint40(block.timestamp)
        });
        emit PoolConfigSet(id, cfg);
        return IHooks.afterInitialize.selector;
    }

    function beforeSwap(address, PoolKey calldata key, SwapParams calldata, bytes calldata)
        external
        override
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        PoolId id = key.toId();
        FeeConfig memory cfg = _configs[id];
        VolatilityState memory s = _refresh(_states[id], cfg, _activeBin(id, key.tickSpacing), block.timestamp);
        _states[id] = s;
        uint24 fee = _fee(cfg, s.volatilityAccumulator, key.tickSpacing);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, fee | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function afterSwap(address, PoolKey calldata key, SwapParams calldata, BalanceDelta, bytes calldata)
        external
        override
        onlyPoolManager
        returns (bytes4, int128)
    {
        PoolId id = key.toId();
        VolatilityState storage s = _states[id];
        int24 bin = _activeBin(id, key.tickSpacing);
        uint32 va = _accumulate(s.volatilityReference, s.indexReference, bin, _configs[id].maxVolatilityAccumulator);
        s.volatilityAccumulator = va;
        s.lastUpdate = uint40(block.timestamp);
        emit VolatilityUpdated(id, bin, va);
        return (IHooks.afterSwap.selector, 0);
    }

    // --------------------------------------------------------------- views

    /// @inheritdoc IDelos
    function previewFee(PoolKey calldata key) external view returns (uint24) {
        PoolId id = key.toId();
        VolatilityState memory s = _states[id];
        if (s.lastUpdate == 0) revert PoolNotInitialized();
        FeeConfig memory cfg = _configs[id];
        s = _refresh(s, cfg, _activeBin(id, key.tickSpacing), block.timestamp);
        return _fee(cfg, s.volatilityAccumulator, key.tickSpacing);
    }

    function configOf(PoolId id) external view returns (FeeConfig memory) {
        return _configs[id];
    }

    function stateOf(PoolId id) external view returns (VolatilityState memory) {
        return _states[id];
    }

    function defaultConfig() external view returns (FeeConfig memory) {
        return _defaultConfig;
    }

    // --------------------------------------------------------------- fee math

    /// @dev Roll the references forward for the time since the last swap, then measure the
    ///      accumulator at the current bin.
    function _refresh(VolatilityState memory s, FeeConfig memory cfg, int24 bin, uint256 nowTs)
        internal
        pure
        returns (VolatilityState memory)
    {
        uint256 elapsed = nowTs - s.lastUpdate;
        if (elapsed >= cfg.filterPeriod) {
            s.indexReference = bin;
            if (elapsed < cfg.decayPeriod) {
                s.volatilityReference = uint32((uint256(s.volatilityAccumulator) * cfg.reductionFactor) / BASIS);
            } else {
                s.volatilityReference = 0;
            }
        }
        s.volatilityAccumulator = _accumulate(s.volatilityReference, s.indexReference, bin, cfg.maxVolatilityAccumulator);
        s.lastUpdate = uint40(nowTs);
        return s;
    }

    function _accumulate(uint32 vRef, int24 indexReference, int24 bin, uint32 maxVa)
        internal
        pure
        returns (uint32)
    {
        uint256 moved = indexReference > bin
            ? uint256(int256(indexReference) - int256(bin))
            : uint256(int256(bin) - int256(indexReference));
        uint256 va = uint256(vRef) + moved * BASIS;
        if (va > maxVa) va = maxVa;
        return uint32(va);
    }

    function _fee(FeeConfig memory cfg, uint32 va, int24 tickSpacing) internal pure returns (uint24) {
        uint256 x = uint256(va) * uint256(uint24(tickSpacing)); // bin step in bps = tick spacing
        uint256 fee = uint256(cfg.baseFee) + (uint256(cfg.variableFeeControl) * x * x) / VF_SCALE;
        if (fee > cfg.maxFee) fee = cfg.maxFee;
        return uint24(fee);
    }

    function _activeBin(PoolId id, int24 tickSpacing) internal view returns (int24) {
        (, int24 tick,,) = poolManager.getSlot0(id);
        return ShapeLib.binOf(tick, tickSpacing);
    }

    // --------------------------------------------------------------- owner

    /// @notice Config applied to pools created from now on.
    function setDefaultConfig(FeeConfig calldata cfg) external onlyOwner {
        _validate(cfg);
        _defaultConfig = cfg;
        emit DefaultConfigSet(cfg);
    }

    /// @notice Tune one existing pool, e.g. a calmer config for a major pair.
    function setPoolConfig(PoolKey calldata key, FeeConfig calldata cfg) external onlyOwner {
        PoolId id = key.toId();
        if (_states[id].lastUpdate == 0) revert PoolNotInitialized();
        _validate(cfg);
        _configs[id] = cfg;
        emit PoolConfigSet(id, cfg);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        owner = newOwner;
    }

    function _validate(FeeConfig memory cfg) internal pure {
        if (
            cfg.baseFee > cfg.maxFee || cfg.maxFee > MAX_FEE_CEILING || cfg.decayPeriod <= cfg.filterPeriod
                || cfg.reductionFactor > BASIS || cfg.maxVolatilityAccumulator == 0
        ) revert BadConfig();
    }
}
