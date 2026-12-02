// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ShapeLib} from "../src/libraries/ShapeLib.sol";

/// @dev Exposes the library externally so reverts can be asserted.
contract ShapeHarness {
    function plan(ShapeLib.Shape s, int24 lo, int24 hi, int24 active, int24 spacing, uint128 total)
        external
        pure
        returns (ShapeLib.Bin[] memory)
    {
        return ShapeLib.plan(s, lo, hi, active, spacing, total);
    }

    function side(int24 lo, int24 hi, int24 active) external pure returns (ShapeLib.Side) {
        return ShapeLib.side(lo, hi, active);
    }

    function binOf(int24 tick, int24 spacing) external pure returns (int24) {
        return ShapeLib.binOf(tick, spacing);
    }
}

contract ShapeLibTest is Test {
    ShapeHarness h;

    function setUp() public {
        h = new ShapeHarness();
    }

    function _sum(ShapeLib.Bin[] memory b) internal pure returns (uint256 s) {
        for (uint256 i; i < b.length; ++i) s += b[i].liquidity;
    }

    function test_spot_is_uniform() public view {
        ShapeLib.Bin[] memory b = h.plan(ShapeLib.Shape.Spot, -2, 2, 0, 60, 1000);
        assertEq(b.length, 5);
        for (uint256 i; i < 5; ++i) assertEq(b[i].liquidity, 200);
    }

    function test_curve_peaks_at_the_price() public view {
        ShapeLib.Bin[] memory b = h.plan(ShapeLib.Shape.Curve, -3, 3, 0, 60, 7e18);
        for (uint256 i; i < 3; ++i) {
            assertLt(b[i].liquidity, b[i + 1].liquidity, "rises toward the price");
            assertGt(b[i + 3].liquidity, b[i + 4].liquidity, "falls away from the price");
        }
        assertEq(b[0].liquidity, b[6].liquidity, "symmetric");
    }

    function test_bidask_is_heaviest_at_the_edges() public view {
        ShapeLib.Bin[] memory b = h.plan(ShapeLib.Shape.BidAsk, -3, 3, 0, 60, 7e18);
        assertGt(b[0].liquidity, b[3].liquidity);
        assertGt(b[6].liquidity, b[3].liquidity);
        assertEq(b[1].liquidity, b[5].liquidity, "symmetric");
    }

    function test_buy_the_dip_ladder() public view {
        // range entirely below the price: token1 only; Curve is heaviest just under the price
        ShapeLib.Bin[] memory c = h.plan(ShapeLib.Shape.Curve, -10, -1, 0, 60, 1e18);
        assertGt(c[9].liquidity, c[0].liquidity);
        // BidAsk on the same range is heaviest at the deepest bin
        ShapeLib.Bin[] memory d = h.plan(ShapeLib.Shape.BidAsk, -10, -1, 0, 60, 1e18);
        assertGt(d[0].liquidity, d[9].liquidity);
        assertEq(uint8(h.side(-10, -1, 0)), uint8(ShapeLib.Side.Token1Only));
    }

    function test_sell_the_pump_side() public view {
        assertEq(uint8(h.side(1, 10, 0)), uint8(ShapeLib.Side.Token0Only));
        assertEq(uint8(h.side(-5, 5, 0)), uint8(ShapeLib.Side.Both));
    }

    function test_liquidity_sums_exactly(uint128 total, uint8 shapeRaw, int8 loRaw, uint8 widthRaw, int8 activeRaw)
        public
        view
    {
        vm.assume(total > 0);
        ShapeLib.Shape s = ShapeLib.Shape(shapeRaw % 3);
        int24 lo = int24(loRaw);
        int24 hi = lo + int24(uint24(widthRaw % 70));
        ShapeLib.Bin[] memory b = h.plan(s, lo, hi, int24(activeRaw), 60, total);
        assertEq(_sum(b), total);
    }

    function test_bins_align_to_tick_spacing() public view {
        ShapeLib.Bin[] memory b = h.plan(ShapeLib.Shape.Spot, -2, 1, 0, 60, 4);
        assertEq(b[0].tickLower, -120);
        assertEq(b[0].tickUpper, -60);
        assertEq(b[3].tickLower, 60);
        assertEq(b[3].tickUpper, 120);
    }

    function test_binOf_rounds_down() public view {
        assertEq(h.binOf(0, 60), 0);
        assertEq(h.binOf(59, 60), 0);
        assertEq(h.binOf(60, 60), 1);
        assertEq(h.binOf(-1, 60), -1);
        assertEq(h.binOf(-60, 60), -1);
        assertEq(h.binOf(-61, 60), -2);
    }

    function test_rejects_bad_ranges() public {
        vm.expectRevert(ShapeLib.BadRange.selector);
        h.plan(ShapeLib.Shape.Spot, 2, 1, 0, 60, 1);

        vm.expectRevert(ShapeLib.ZeroLiquidity.selector);
        h.plan(ShapeLib.Shape.Spot, 0, 1, 0, 60, 0);

        vm.expectRevert(ShapeLib.TooManyBins.selector);
        h.plan(ShapeLib.Shape.Spot, 0, 70, 0, 60, 1e18);

        vm.expectRevert(ShapeLib.BadRange.selector);
        h.plan(ShapeLib.Shape.Spot, 15000, 15001, 0, 60, 1e18); // beyond MAX_TICK
    }
}
