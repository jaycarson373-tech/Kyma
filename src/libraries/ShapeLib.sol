// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {TickMath} from "v4-core/src/libraries/TickMath.sol";

/// @title ShapeLib
/// @notice Splits one liquidity amount across a run of bins in a chosen shape, the way Meteora's
///         DLMM strategies do. A bin is one tick-spacing wide: bin `b` covers ticks
///         [b * spacing, (b + 1) * spacing).
///
///         Shapes are measured from the anchor bin, which is the active bin clamped into the range:
///           - Spot:   the same liquidity in every bin.
///           - Curve:  most liquidity next to the price, thinning out toward the far end.
///           - BidAsk: least liquidity next to the price, growing toward the far end.
///
///         A range entirely below the price holds only token1 (a "buy the dip" ladder); a range
///         entirely above holds only token0 ("sell the pump"); a range spanning the price holds both.
library ShapeLib {
    enum Shape {
        Spot,
        Curve,
        BidAsk
    }

    enum Side {
        Token1Only,
        Both,
        Token0Only
    }

    struct Bin {
        int24 tickLower;
        int24 tickUpper;
        uint128 liquidity;
    }

    /// @notice Maximum bins in one planned position.
    uint256 internal constant MAX_BINS = 70;

    error BadRange();
    error TooManyBins();
    error ZeroLiquidity();

    /// @notice The bin that contains `tick`, rounding toward negative infinity.
    function binOf(int24 tick, int24 tickSpacing) internal pure returns (int24 b) {
        b = tick / tickSpacing;
        if (tick < 0 && tick % tickSpacing != 0) b--;
    }

    /// @notice Which tokens a range will hold, given the active bin.
    function side(int24 lowerBin, int24 upperBin, int24 activeBin) internal pure returns (Side) {
        if (upperBin < activeBin) return Side.Token1Only;
        if (lowerBin > activeBin) return Side.Token0Only;
        return Side.Both;
    }

    /// @notice Plan per-bin liquidity for bins `lowerBin..upperBin` (inclusive).
    /// @dev The bins' liquidity sums exactly to `totalLiquidity`; rounding dust goes to the last bin.
    function plan(
        Shape shape,
        int24 lowerBin,
        int24 upperBin,
        int24 activeBin,
        int24 tickSpacing,
        uint128 totalLiquidity
    ) internal pure returns (Bin[] memory bins) {
        if (upperBin < lowerBin || tickSpacing <= 0) revert BadRange();
        if (totalLiquidity == 0) revert ZeroLiquidity();
        if (
            int256(lowerBin) * tickSpacing < TickMath.MIN_TICK
                || (int256(upperBin) + 1) * tickSpacing > TickMath.MAX_TICK
        ) revert BadRange();

        uint256 n = uint256(int256(upperBin) - int256(lowerBin)) + 1;
        if (n > MAX_BINS) revert TooManyBins();

        int24 anchor = activeBin < lowerBin ? lowerBin : (activeBin > upperBin ? upperBin : activeBin);
        (uint256[] memory w, uint256 sum) = _weights(shape, lowerBin, upperBin, anchor);
        bins = _build(w, sum, lowerBin, tickSpacing, totalLiquidity);
    }

    function _weights(Shape shape, int24 lowerBin, int24 upperBin, int24 anchor)
        private
        pure
        returns (uint256[] memory w, uint256 sum)
    {
        uint256 n = uint256(int256(upperBin) - int256(lowerBin)) + 1;
        uint256 dLow = _dist(anchor, lowerBin);
        uint256 dHigh = _dist(anchor, upperBin);
        uint256 maxD = dLow > dHigh ? dLow : dHigh;
        w = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            uint256 d = _dist(anchor, lowerBin + int24(int256(i)));
            uint256 wi = shape == Shape.Spot ? 1 : (shape == Shape.Curve ? maxD - d + 1 : d + 1);
            w[i] = wi;
            sum += wi;
        }
    }

    function _build(uint256[] memory w, uint256 sum, int24 lowerBin, int24 tickSpacing, uint128 totalLiquidity)
        private
        pure
        returns (Bin[] memory bins)
    {
        uint256 n = w.length;
        bins = new Bin[](n);
        uint256 assigned;
        for (uint256 i; i < n; ++i) {
            int24 b = lowerBin + int24(int256(i));
            uint256 liq = i == n - 1 ? uint256(totalLiquidity) - assigned : (uint256(totalLiquidity) * w[i]) / sum;
            assigned += liq;
            bins[i] = Bin({tickLower: b * tickSpacing, tickUpper: (b + 1) * tickSpacing, liquidity: uint128(liq)});
        }
    }

    function _dist(int24 a, int24 b) private pure returns (uint256) {
        return a > b ? uint256(int256(a) - int256(b)) : uint256(int256(b) - int256(a));
    }
}
