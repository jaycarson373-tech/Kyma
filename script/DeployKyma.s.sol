// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {HookMiner} from "../test/utils/HookMiner.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {KymaHook} from "../src/KymaHook.sol";
import {KymaLens} from "../src/KymaLens.sol";
import {IKyma} from "../src/interfaces/IKyma.sol";

/// @notice Deploys KymaHook (at a mined address whose low bits encode its permissions) and KymaLens.
///
/// Usage:
///   export POOL_MANAGER=0x...   # Uniswap v4 PoolManager on Elysium
///   forge script script/DeployKyma.s.sol --rpc-url elysium --broadcast --account <keystore-name>
contract DeployKyma is Script {
    address constant CREATE2_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;

    function run() external returns (KymaHook hook, KymaLens lens) {
        address manager = vm.envAddress("POOL_MANAGER");
        address owner = vm.envOr("OWNER", msg.sender);
        IKyma.FeeConfig memory cfg = IKyma.FeeConfig({
            baseFee: uint24(vm.envOr("BASE_FEE", uint256(2_500))), // 0.25%
            maxFee: uint24(vm.envOr("MAX_FEE", uint256(100_000))), // 10%
            variableFeeControl: uint32(vm.envOr("VARIABLE_FEE_CONTROL", uint256(32_000_000))),
            filterPeriod: uint16(vm.envOr("FILTER_PERIOD", uint256(30))),
            decayPeriod: uint16(vm.envOr("DECAY_PERIOD", uint256(600))),
            reductionFactor: uint16(vm.envOr("REDUCTION_FACTOR", uint256(5_000))),
            maxVolatilityAccumulator: uint32(vm.envOr("MAX_VOLATILITY_ACCUMULATOR", uint256(350_000)))
        });

        uint160 flags = uint160(
            Hooks.BEFORE_INITIALIZE_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_SWAP_FLAG
                | Hooks.AFTER_SWAP_FLAG
        );
        bytes memory args = abi.encode(IPoolManager(manager), owner, cfg);
        (address addr, bytes32 salt) = HookMiner.find(CREATE2_DEPLOYER, flags, type(KymaHook).creationCode, args);

        vm.startBroadcast();
        hook = new KymaHook{salt: salt}(IPoolManager(manager), owner, cfg);
        lens = new KymaLens(IPoolManager(manager));
        vm.stopBroadcast();

        require(address(hook) == addr, "DeployKyma: hook address mismatch");
        console2.log("KymaHook:", address(hook));
        console2.log("KymaLens:", address(lens));
    }
}
