// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {SexteEscrow} from "../src/SexteEscrow.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {SexteBlocks} from "../src/SexteBlocks.sol";

/// forge script script/Deploy.s.sol --rpc-url elysium_testnet --account deployer --broadcast
contract Deploy is Script {
    function run() external returns (SexteEscrow escrow, SexteBlocks blocks, FeeVault vault) {
        uint96 feeBps = uint96(vm.envOr("FEE_BPS", uint256(100)));
        vm.startBroadcast();
        address owner = vm.envOr("OWNER", msg.sender);
        vault = new FeeVault(owner);
        escrow = new SexteEscrow(owner, address(vault), feeBps);
        blocks = new SexteBlocks(owner, address(vault), feeBps);
        vm.stopBroadcast();

        console2.log("chain id   ", block.chainid);
        console2.log("FeeVault   ", address(vault));
        console2.log("SexteEscrow ", address(escrow));
        console2.log("SexteBlocks ", address(blocks));
        console2.log("fee (bps)  ", feeBps);
    }
}
