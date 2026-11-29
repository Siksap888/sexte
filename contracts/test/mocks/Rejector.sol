// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PactEscrow} from "../../src/PactEscrow.sol";

/// A payee contract that refuses native transfers until told otherwise.
contract Rejector {
    bool public accept;

    function setAccept(bool a) external {
        accept = a;
    }

    function deliver(PactEscrow escrow, uint256 id) external {
        escrow.deliver(id, keccak256("work"));
    }

    function withdraw(PactEscrow escrow) external {
        escrow.withdraw(address(0));
    }

    receive() external payable {
        require(accept, "no");
    }
}
