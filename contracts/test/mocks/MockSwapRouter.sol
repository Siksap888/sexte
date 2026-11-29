// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockERC20} from "./MockERC20.sol";

/// Pays out `rate` buyback tokens per unit of input, to the caller.
contract MockSwapRouter {
    MockERC20 public immutable out;
    uint256 public rate;

    constructor(MockERC20 out_, uint256 rate_) {
        out = out_;
        rate = rate_;
    }

    function swapNative() external payable {
        out.mint(msg.sender, msg.value * rate);
    }

    function swapToken(address tokenIn, uint256 amountIn) external {
        IERC20(tokenIn).transferFrom(msg.sender, address(this), amountIn);
        out.mint(msg.sender, amountIn * rate);
    }

    function fail() external pure {
        revert("nope");
    }
}
