// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {ModifyLiquidityParams} from "v4-core/src/types/PoolOperation.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {HookMiner} from "./utils/HookMiner.sol";

import {DelosHook} from "../src/DelosHook.sol";
import {DelosLens} from "../src/DelosLens.sol";
import {IDelos} from "../src/interfaces/IDelos.sol";
import {ShapeLib} from "../src/libraries/ShapeLib.sol";

contract DelosHookTest is Test, Deployers {
    using StateLibrary for IPoolManager;

    DelosHook delos;
    PoolId id;
    address owner = address(0xA11CE);

    uint24 constant BASE = 2_500; // 0.25%
    uint24 constant MAX = 100_000; // 10%

    function _cfg() internal pure returns (IDelos.FeeConfig memory) {
        return IDelos.FeeConfig({
            baseFee: BASE,
            maxFee: MAX,
            variableFeeControl: 32_000_000,
            filterPeriod: 30,
            decayPeriod: 600,
            reductionFactor: 5_000,
            maxVolatilityAccumulator: 350_000
        });
    }

    /// @dev Mirror of DelosHook._fee, used to check exact values.
    function _expectedFee(uint256 va) internal view returns (uint24) {
        IDelos.FeeConfig memory c = delos.configOf(id);
        uint256 x = va * uint256(uint24(key.tickSpacing));
        uint256 fee = uint256(c.baseFee) + (uint256(c.variableFeeControl) * x * x) / 1e16;
        if (fee > c.maxFee) fee = c.maxFee;
        return uint24(fee);
    }

    function _bin() internal view returns (int24) {
        (, int24 tick,,) = manager.getSlot0(id);
        return ShapeLib.binOf(tick, key.tickSpacing);
    }

    function _abs(int24 b) internal pure returns (uint256) {
        return b < 0 ? uint256(int256(-b)) : uint256(int256(b));
    }

    function setUp() public {
        deployFreshManagerAndRouters();
        (currency0, currency1) = deployMintAndApprove2Currencies();

        uint160 flags = uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG
                | Hooks.AFTER_SWAP_FLAG
        );
        bytes memory args = abi.encode(IPoolManager(address(manager)), owner, _cfg());
        (address addr, bytes32 salt) = HookMiner.find(address(this), flags, type(DelosHook).creationCode, args);
        delos = new DelosHook{salt: salt}(IPoolManager(address(manager)), owner, _cfg());
        assertEq(address(delos), addr, "hook flags");

        // dynamic-fee pool at price 1.0 (tick spacing 60 = 0.6% bins) with wide liquidity
        (key, id) = initPool(currency0, currency1, IHooks(address(delos)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SQRT_PRICE_1_1);
        modifyLiquidityRouter.modifyLiquidity(
            key, ModifyLiquidityParams({tickLower: -6000, tickUpper: 6000, liquidityDelta: 100e18, salt: 0}), ZERO_BYTES
        );
    }

    function test_requires_dynamic_fee_pool() public {
        (Currency c0, Currency c1) = deployMintAndApprove2Currencies();
        vm.expectRevert();
        initPool(c0, c1, IHooks(address(delos)), 3000, SQRT_PRICE_1_1);
    }

    function test_fresh_pool_charges_base_fee() public view {
        assertEq(delos.previewFee(key), BASE);
        IDelos.VolatilityState memory s = delos.stateOf(id);
        assertEq(s.volatilityAccumulator, 0);
        assertEq(s.indexReference, 0);
    }

    function test_price_move_raises_fee() public {
        swap(key, true, -1e18, ZERO_BYTES);
        int24 b = _bin();
        assertLt(b, 0, "price moved down");
        uint256 va = _abs(b) * 10_000;
        assertEq(delos.stateOf(id).volatilityAccumulator, va);
        assertEq(delos.previewFee(key), _expectedFee(va));
        assertGt(delos.previewFee(key), BASE);
    }

    function test_rapid_swaps_keep_raising_fee() public {
        swap(key, true, -1e18, ZERO_BYTES);
        uint24 f1 = delos.previewFee(key);
        vm.warp(block.timestamp + 10); // inside the 30s filter period
        swap(key, true, -1e18, ZERO_BYTES);
        uint24 f2 = delos.previewFee(key);
        assertGt(f2, f1, "same reference, price further away");
        assertEq(delos.stateOf(id).indexReference, 0, "reference held through the burst");
    }

    function test_volatility_partly_carries_over_after_filter_period() public {
        swap(key, true, -1e18, ZERO_BYTES);
        uint256 va = delos.stateOf(id).volatilityAccumulator;
        vm.warp(block.timestamp + 31); // past filter, before decay
        assertEq(delos.previewFee(key), _expectedFee((va * 5_000) / 10_000));
        assertGt(delos.previewFee(key), BASE);
    }

    function test_fee_returns_to_base_after_decay_period() public {
        swap(key, true, -1e18, ZERO_BYTES);
        assertGt(delos.previewFee(key), BASE);
        vm.warp(block.timestamp + 601);
        assertEq(delos.previewFee(key), BASE);
    }

    function test_fee_caps_at_max() public {
        // drain the range: price runs far past every bin, accumulator hits its cap
        swap(key, true, -500e18, ZERO_BYTES);
        assertEq(delos.stateOf(id).volatilityAccumulator, 350_000);
        assertEq(delos.previewFee(key), MAX);
    }

    function test_swap_still_works_at_high_fee() public {
        swap(key, true, -1e18, ZERO_BYTES);
        vm.warp(block.timestamp + 5);
        swap(key, false, -1e18, ZERO_BYTES); // trade back while the fee is elevated
        assertGt(delos.stateOf(id).lastUpdate, 0);
    }

    function test_only_owner_configures() public {
        vm.expectRevert(DelosHook.NotOwner.selector);
        delos.setPoolConfig(key, _cfg());
        vm.expectRevert(DelosHook.NotOwner.selector);
        delos.setDefaultConfig(_cfg());
    }

    function test_owner_tunes_a_pool() public {
        IDelos.FeeConfig memory c = _cfg();
        c.baseFee = 1_000;
        vm.prank(owner);
        delos.setPoolConfig(key, c);
        assertEq(delos.previewFee(key), 1_000);
    }

    function test_bad_configs_rejected() public {
        IDelos.FeeConfig memory c = _cfg();
        vm.startPrank(owner);

        c.baseFee = MAX + 1; // base above max
        vm.expectRevert(DelosHook.BadConfig.selector);
        delos.setDefaultConfig(c);

        c = _cfg();
        c.maxFee = delos.MAX_FEE_CEILING() + 1; // above the 20% ceiling
        vm.expectRevert(DelosHook.BadConfig.selector);
        delos.setDefaultConfig(c);

        c = _cfg();
        c.decayPeriod = c.filterPeriod; // decay must outlast filter
        vm.expectRevert(DelosHook.BadConfig.selector);
        delos.setDefaultConfig(c);

        c = _cfg();
        c.reductionFactor = 10_001; // keep at most 100%
        vm.expectRevert(DelosHook.BadConfig.selector);
        delos.setDefaultConfig(c);

        vm.stopPrank();
    }

    function test_shaped_position_from_lens_trades() public {
        DelosLens lens = new DelosLens(IPoolManager(address(manager)));
        (ShapeLib.Bin[] memory bins, ShapeLib.Side side) = lens.plan(key, ShapeLib.Shape.Curve, -5, 5, 50e18);
        assertEq(uint8(side), uint8(ShapeLib.Side.Both));
        for (uint256 i; i < bins.length; ++i) {
            modifyLiquidityRouter.modifyLiquidity(
                key,
                ModifyLiquidityParams({
                    tickLower: bins[i].tickLower,
                    tickUpper: bins[i].tickUpper,
                    liquidityDelta: int256(uint256(bins[i].liquidity)),
                    salt: bytes32(i)
                }),
                ZERO_BYTES
            );
        }
        swap(key, true, -1e18, ZERO_BYTES);
        swap(key, false, -1e18, ZERO_BYTES);
        assertGt(delos.stateOf(id).volatilityAccumulator, 0);
    }
}
