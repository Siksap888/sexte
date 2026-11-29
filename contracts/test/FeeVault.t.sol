// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockSwapRouter} from "./mocks/MockSwapRouter.sol";

contract FeeVaultTest is Test {
    FeeVault vault;
    MockERC20 sexte;
    MockERC20 usd;
    MockSwapRouter router;
    address owner = makeAddr("owner");
    address keeper = makeAddr("keeper");
    address stranger = makeAddr("stranger");
    address constant DEAD = 0x000000000000000000000000000000000000dEaD;

    function setUp() public {
        vault = new FeeVault(owner);
        sexte = new MockERC20("Sexte", "Sexte");
        usd = new MockERC20("USD Mock", "USD");
        router = new MockSwapRouter(sexte, 10);
        vm.startPrank(owner);
        vault.setBuybackToken(address(sexte));
        vault.setRouter(address(router), true);
        vault.setKeeper(keeper, true);
        vm.stopPrank();
        vm.deal(address(vault), 2 ether);
        usd.mint(address(vault), 100e18);
    }

    function test_BuybackNativeBurns() public {
        vm.prank(keeper);
        uint256 burned =
            vault.buybackAndBurn(address(0), 1 ether, address(router), abi.encodeCall(router.swapNative, ()), 10 ether);
        assertEq(burned, 10 ether);
        assertEq(sexte.balanceOf(DEAD), 10 ether);
        assertEq(vault.totalBurned(), 10 ether);
        assertEq(address(vault).balance, 1 ether);
    }

    function test_BuybackTokenBurnsAndClearsApproval() public {
        vm.prank(owner);
        vault.buybackAndBurn(
            address(usd), 40e18, address(router), abi.encodeCall(router.swapToken, (address(usd), 40e18)), 0
        );
        assertEq(sexte.balanceOf(DEAD), 400e18);
        assertEq(usd.allowance(address(vault), address(router)), 0);
    }

    function test_RevertWhen_OutputTooLow() public {
        vm.prank(keeper);
        vm.expectRevert(abi.encodeWithSelector(FeeVault.InsufficientOutput.selector, 10 ether, 11 ether));
        vault.buybackAndBurn(address(0), 1 ether, address(router), abi.encodeCall(router.swapNative, ()), 11 ether);
    }

    function test_RevertWhen_NotKeeperOrRouterNotAllowed() public {
        bytes memory data = abi.encodeCall(router.swapNative, ());
        vm.prank(stranger);
        vm.expectRevert(FeeVault.NotAllowed.selector);
        vault.buybackAndBurn(address(0), 1 ether, address(router), data, 0);
        vm.prank(keeper);
        vm.expectRevert(FeeVault.NotAllowed.selector);
        vault.buybackAndBurn(address(0), 1 ether, stranger, data, 0);
    }

    function test_RevertWhen_SwapFails() public {
        vm.prank(keeper);
        vm.expectRevert();
        vault.buybackAndBurn(address(0), 1 ether, address(router), abi.encodeCall(router.fail, ()), 0);
    }

    function test_TokenSetOnce() public {
        vm.prank(owner);
        vm.expectRevert(FeeVault.TokenAlreadySet.selector);
        vault.setBuybackToken(address(usd));
    }

    function test_BurnHeld() public {
        sexte.mint(address(vault), 5e18);
        vault.burnHeld();
        assertEq(sexte.balanceOf(DEAD), 5e18);
    }

    function test_RevertWhen_TokenNotSet() public {
        FeeVault fresh = new FeeVault(owner);
        vm.prank(owner);
        fresh.setRouter(address(router), true);
        vm.prank(owner);
        vm.expectRevert(FeeVault.TokenNotSet.selector);
        fresh.buybackAndBurn(address(0), 0, address(router), "", 0);
    }
}
