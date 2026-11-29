// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title FeeVault
/// @notice Receives every SexteEscrow fee. Fees can only leave by being swapped into the
/// project token, which is then sent to the dead address. There is no withdraw.
contract FeeVault is ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;

    IERC20 public buybackToken; // set once, when the token exists
    mapping(address => bool) public isRouter;
    mapping(address => bool) public isKeeper;
    uint256 public totalBurned;

    event TokenSet(address token);
    event RouterSet(address router, bool allowed);
    event KeeperSet(address keeper, bool allowed);
    event BoughtBackAndBurned(address indexed tokenIn, uint256 amountIn, uint256 burned);

    error TokenAlreadySet();
    error TokenNotSet();
    error NotAllowed();
    error SwapFailed(bytes reason);
    error InsufficientOutput(uint256 received, uint256 minimum);
    error ZeroAddress();

    constructor(address owner_) Ownable(owner_) {}

    receive() external payable {}

    function setBuybackToken(address token) external onlyOwner {
        if (address(buybackToken) != address(0)) revert TokenAlreadySet();
        if (token == address(0)) revert ZeroAddress();
        buybackToken = IERC20(token);
        emit TokenSet(token);
    }

    function setRouter(address router, bool allowed) external onlyOwner {
        isRouter[router] = allowed;
        emit RouterSet(router, allowed);
    }

    function setKeeper(address keeper, bool allowed) external onlyOwner {
        isKeeper[keeper] = allowed;
        emit KeeperSet(keeper, allowed);
    }

    /// @notice Swap collected fees into the buyback token and burn the output.
    /// @param tokenIn fee asset to sell, address(0) for native
    /// @param amountIn how much of it to sell
    /// @param router allowlisted swap router
    /// @param swapData calldata for the router; output must land in this contract
    /// @param minOut minimum buyback tokens to receive, protects against bad prices
    function buybackAndBurn(address tokenIn, uint256 amountIn, address router, bytes calldata swapData, uint256 minOut)
        external
        nonReentrant
        returns (uint256 burned)
    {
        if (msg.sender != owner() && !isKeeper[msg.sender]) revert NotAllowed();
        if (!isRouter[router]) revert NotAllowed();
        IERC20 out = buybackToken;
        if (address(out) == address(0)) revert TokenNotSet();

        uint256 before = out.balanceOf(address(this));
        bool ok;
        bytes memory ret;
        if (tokenIn == address(0)) {
            (ok, ret) = router.call{value: amountIn}(swapData);
        } else {
            IERC20(tokenIn).forceApprove(router, amountIn);
            (ok, ret) = router.call(swapData);
            IERC20(tokenIn).forceApprove(router, 0);
        }
        if (!ok) revert SwapFailed(ret);

        burned = out.balanceOf(address(this)) - before;
        if (burned < minOut) revert InsufficientOutput(burned, minOut);
        out.safeTransfer(DEAD, burned);
        totalBurned += burned;
        emit BoughtBackAndBurned(tokenIn, amountIn, burned);
    }

    /// @notice Burn buyback tokens that were sent here directly (fees paid in the token itself).
    function burnHeld() external nonReentrant returns (uint256 amount) {
        IERC20 out = buybackToken;
        if (address(out) == address(0)) revert TokenNotSet();
        amount = out.balanceOf(address(this));
        out.safeTransfer(DEAD, amount);
        totalBurned += amount;
        emit BoughtBackAndBurned(address(out), amount, amount);
    }
}
