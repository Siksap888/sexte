// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SexteBlocks} from "../src/SexteBlocks.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

contract SexteBlocksTest is Test {
    SexteBlocks blocks;
    FeeVault vault;
    MockERC20 usd;
    address owner = makeAddr("owner");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address judge = makeAddr("judge");
    address stranger = makeAddr("stranger");
    uint64 T0 = 1_800_000_000;

    function setUp() public {
        vm.warp(T0);
        vault = new FeeVault(owner);
        blocks = new SexteBlocks(owner, address(vault), 100);
        usd = new MockERC20("USD Mock", "USD");
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        usd.mint(alice, 1_000e18);
        usd.mint(bob, 1_000e18);
        vm.prank(alice);
        usd.approve(address(blocks), type(uint256).max);
        vm.prank(bob);
        usd.approve(address(blocks), type(uint256).max);
    }

    // ---------------------------------------------------------------- swap

    function test_SwapSettlesBothLegs() public {
        vm.prank(alice);
        uint256 id = blocks.openSwap{value: 1 ether}(
            address(0), 1 ether, address(usd), 100e18, address(0), T0 + 1 days, bytes32(0)
        );
        vm.prank(bob);
        blocks.takeSwap(id);
        assertEq(usd.balanceOf(alice), 1_000e18 + 99e18);
        assertEq(bob.balance, 100 ether + 0.99 ether);
        assertEq(usd.balanceOf(address(vault)), 1e18);
        assertEq(address(vault).balance, 0.01 ether);
        assertEq(uint8(blocks.get(id).status), uint8(SexteBlocks.Status.Done));
    }

    function test_SwapNativeForTokenAndPrivateTaker() public {
        vm.prank(alice);
        uint256 id = blocks.openSwap(address(usd), 50e18, address(0), 2 ether, bob, T0 + 1 days, bytes32(0));
        vm.prank(carol);
        vm.expectRevert(SexteBlocks.NotAllowed.selector);
        blocks.takeSwap(id);
        vm.prank(bob);
        vm.expectRevert(SexteBlocks.WrongValue.selector);
        blocks.takeSwap{value: 1 ether}(id);
        vm.prank(bob);
        blocks.takeSwap{value: 2 ether}(id);
        assertEq(alice.balance, 100 ether + 1.98 ether);
        assertEq(usd.balanceOf(bob), 1_000e18 + 49.5e18);
    }

    function test_SwapExpiresAndCancels() public {
        vm.prank(alice);
        uint256 id = blocks.openSwap{value: 1 ether}(
            address(0), 1 ether, address(usd), 1e18, address(0), T0 + 1 hours, bytes32(0)
        );
        vm.warp(T0 + 2 hours);
        vm.prank(bob);
        vm.expectRevert(SexteBlocks.TooLate.selector);
        blocks.takeSwap(id);
        vm.prank(bob);
        vm.expectRevert(SexteBlocks.NotAllowed.selector);
        blocks.cancelSwap(id);
        vm.prank(alice);
        blocks.cancelSwap(id);
        assertEq(alice.balance, 100 ether);
        vm.prank(bob);
        vm.expectRevert(SexteBlocks.WrongState.selector);
        blocks.takeSwap(id);
    }

    // ---------------------------------------------------------------- schedule

    function test_ScheduleUnlocksAtTime() public {
        vm.prank(alice);
        uint256 id = blocks.openSchedule{value: 1 ether}(bob, address(0), 1 ether, T0 + 7 days, bytes32(0));
        vm.expectRevert(SexteBlocks.TooEarly.selector);
        blocks.releaseSchedule(id);
        vm.warp(T0 + 7 days);
        vm.prank(stranger);
        blocks.releaseSchedule(id);
        assertEq(bob.balance, 100 ether + 0.99 ether);
        vm.expectRevert(SexteBlocks.WrongState.selector);
        blocks.releaseSchedule(id);
    }

    // ---------------------------------------------------------------- split

    function test_SplitPaysEveryone() public {
        address[] memory to = new address[](3);
        to[0] = bob;
        to[1] = carol;
        to[2] = judge;
        uint16[] memory sh = new uint16[](3);
        sh[0] = 5000;
        sh[1] = 3000;
        sh[2] = 2000;
        vm.prank(alice);
        blocks.split(address(usd), 100e18, to, sh, bytes32(0));
        assertEq(usd.balanceOf(address(vault)), 1e18);
        assertEq(usd.balanceOf(bob), 1_000e18 + 49.5e18);
        assertEq(usd.balanceOf(carol), 29.7e18);
        assertEq(usd.balanceOf(judge), 19.8e18);
        assertEq(usd.balanceOf(address(blocks)), 0);
    }

    function test_RevertWhen_SplitSharesWrong() public {
        address[] memory to = new address[](2);
        to[0] = bob;
        to[1] = carol;
        uint16[] memory sh = new uint16[](2);
        sh[0] = 5000;
        sh[1] = 4000;
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.InvalidTerms.selector);
        blocks.split{value: 1 ether}(address(0), 1 ether, to, sh, bytes32(0));
    }

    // ---------------------------------------------------------------- stream

    function test_StreamUnlocksLinearly() public {
        vm.prank(alice);
        uint256 id = blocks.openStream{value: 10 ether}(bob, address(0), 10 ether, T0, T0 + 100, false, bytes32(0));
        vm.warp(T0 + 25);
        assertEq(blocks.streamed(id), 2.5 ether);
        blocks.withdrawStream(id);
        assertEq(bob.balance, 100 ether + 2.475 ether);
        vm.expectRevert(SexteBlocks.NothingDue.selector);
        blocks.withdrawStream(id);
        vm.warp(T0 + 500);
        blocks.withdrawStream(id);
        assertEq(bob.balance, 100 ether + 9.9 ether);
        assertEq(uint8(blocks.get(id).status), uint8(SexteBlocks.Status.Done));
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.WrongState.selector);
        blocks.cancelStream(id);
    }

    function test_CancelStreamSplitsVested() public {
        vm.prank(alice);
        uint256 id = blocks.openStream{value: 10 ether}(bob, address(0), 10 ether, T0, T0 + 100, true, bytes32(0));
        vm.warp(T0 + 40);
        vm.prank(bob);
        vm.expectRevert(SexteBlocks.NotAllowed.selector);
        blocks.cancelStream(id);
        vm.prank(alice);
        blocks.cancelStream(id);
        assertEq(bob.balance, 100 ether + 3.96 ether);
        assertEq(alice.balance, 90 ether + 6 ether);
    }

    function test_RevertWhen_CancelNonCancelableStream() public {
        vm.prank(alice);
        uint256 id = blocks.openStream{value: 1 ether}(bob, address(0), 1 ether, T0, T0 + 100, false, bytes32(0));
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.NotAllowed.selector);
        blocks.cancelStream(id);
    }

    // ---------------------------------------------------------------- milestones

    function _milestones() internal returns (uint256 id) {
        uint256[] memory a = new uint256[](3);
        a[0] = 10e18;
        a[1] = 20e18;
        a[2] = 30e18;
        vm.prank(alice);
        id = blocks.openMilestones(bob, address(usd), a, judge, T0 + 30 days, bytes32(0));
    }

    function test_MilestonesReleaseInOrder() public {
        uint256 id = _milestones();
        vm.prank(stranger);
        vm.expectRevert(SexteBlocks.NotAllowed.selector);
        blocks.approveStep(id);
        vm.prank(judge);
        blocks.approveStep(id);
        assertEq(usd.balanceOf(bob), 1_000e18 + 9.9e18);
        vm.prank(alice); // the payer can always release too
        blocks.approveStep(id);
        vm.prank(judge);
        blocks.approveStep(id);
        assertEq(usd.balanceOf(bob), 1_000e18 + 59.4e18);
        assertEq(uint8(blocks.get(id).status), uint8(SexteBlocks.Status.Done));
    }

    function test_MilestonesRefundRest() public {
        uint256 id = _milestones();
        vm.prank(judge);
        blocks.approveStep(id);
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.TooEarly.selector);
        blocks.refundMilestones(id);
        vm.warp(T0 + 31 days);
        vm.prank(alice);
        blocks.refundMilestones(id);
        assertEq(usd.balanceOf(alice), 1_000e18 - 10e18);
    }

    function test_PayeeCanRefundMilestonesAnytime() public {
        uint256 id = _milestones();
        vm.prank(bob);
        blocks.refundMilestones(id);
        assertEq(usd.balanceOf(alice), 1_000e18);
    }

    // ---------------------------------------------------------------- misc

    function test_RevertWhen_BadInputs() public {
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.WrongValue.selector);
        blocks.openSchedule{value: 1}(bob, address(0), 2, T0 + 1, bytes32(0));
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.InvalidTerms.selector);
        blocks.openSchedule{value: 1}(alice, address(0), 1, T0 + 1, bytes32(0));
        vm.prank(alice);
        vm.expectRevert(SexteBlocks.InvalidTerms.selector);
        blocks.openStream{value: 1}(bob, address(0), 1, T0 + 10, T0 + 5, false, bytes32(0));
    }

    function testFuzz_StreamNeverOverpays(uint64 dt1, uint64 dt2, uint96 amount) public {
        amount = uint96(bound(amount, 1, 50 ether));
        dt1 = uint64(bound(dt1, 0, 2_000));
        dt2 = uint64(bound(dt2, 0, 2_000));
        vm.prank(alice);
        uint256 id = blocks.openStream{value: amount}(bob, address(0), amount, T0, T0 + 1_000, false, bytes32(0));
        vm.warp(T0 + dt1);
        if (blocks.streamed(id) > 0) blocks.withdrawStream(id);
        vm.warp(T0 + dt1 + dt2);
        if (blocks.streamed(id) > blocks.get(id).paid) blocks.withdrawStream(id);
        assertLe(blocks.get(id).paid, amount);
        assertEq(bob.balance - 100 ether + address(vault).balance + address(blocks).balance, amount);
    }
}
