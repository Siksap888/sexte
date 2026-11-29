// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {SexteEscrow} from "../src/SexteEscrow.sol";
import {FeeVault} from "../src/FeeVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {Rejector} from "./mocks/Rejector.sol";

contract SexteEscrowTest is Test {
    SexteEscrow escrow;
    FeeVault vault;
    MockERC20 usd;

    address owner = makeAddr("owner");
    address payer = makeAddr("payer");
    address payee = makeAddr("payee");
    address arb1 = makeAddr("arb1");
    address arb2 = makeAddr("arb2");
    address arb3 = makeAddr("arb3");
    address stranger = makeAddr("stranger");

    uint96 constant FEE = 100; // 1%
    uint32 constant REVIEW = 1 hours;

    function setUp() public {
        vm.warp(1_800_000_000);
        vault = new FeeVault(owner);
        escrow = new SexteEscrow(owner, address(vault), FEE);
        usd = new MockERC20("USD Mock", "USD");
        vm.deal(payer, 100 ether);
        usd.mint(payer, 1_000e18);
        vm.prank(payer);
        usd.approve(address(escrow), type(uint256).max);
    }

    function _terms(address token, uint256 amount, uint8 threshold, uint256 nArb)
        internal
        view
        returns (SexteEscrow.Terms memory t)
    {
        address[] memory arbs = new address[](nArb);
        address[3] memory all = [arb1, arb2, arb3];
        for (uint256 i; i < nArb; ++i) {
            arbs[i] = all[i];
        }
        t = SexteEscrow.Terms({
            payee: payee,
            token: token,
            amount: amount,
            deliverBy: uint64(block.timestamp + 1 days),
            reviewPeriod: REVIEW,
            threshold: threshold,
            arbiters: arbs,
            termsHash: keccak256("translate 10 pages")
        });
    }

    function _createNative(uint256 amount) internal returns (uint256 id) {
        vm.prank(payer);
        id = escrow.create{value: amount}(_terms(address(0), amount, 2, 3));
    }

    // ------------------------------------------------------------ create

    function test_CreateNativeLocksFunds() public {
        uint256 id = _createNative(1 ether);
        SexteEscrow.Agreement memory a = escrow.get(id);
        assertEq(id, 1);
        assertEq(a.payer, payer);
        assertEq(a.payee, payee);
        assertEq(a.amount, 1 ether);
        assertEq(uint8(a.status), uint8(SexteEscrow.Status.Funded));
        assertEq(a.feeBps, FEE);
        assertEq(address(escrow).balance, 1 ether);
        assertEq(escrow.arbitersOf(id).length, 3);
        assertTrue(escrow.isArbiter(id, arb2));
    }

    function test_CreateTokenLocksFunds() public {
        vm.prank(payer);
        uint256 id = escrow.create(_terms(address(usd), 50e18, 0, 0));
        assertEq(usd.balanceOf(address(escrow)), 50e18);
        assertEq(escrow.get(id).amount, 50e18);
    }

    function test_RevertWhen_ValueMismatch() public {
        SexteEscrow.Terms memory t = _terms(address(0), 1 ether, 0, 0);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.WrongValue.selector);
        escrow.create{value: 0.5 ether}(t);
    }

    function test_RevertWhen_ValueSentWithToken() public {
        SexteEscrow.Terms memory t = _terms(address(usd), 1e18, 0, 0);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.WrongValue.selector);
        escrow.create{value: 1}(t);
    }

    function test_RevertWhen_BadTerms() public {
        SexteEscrow.Terms memory t = _terms(address(0), 1 ether, 2, 1); // threshold > arbiters
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.InvalidTerms.selector);
        escrow.create{value: 1 ether}(t);

        t = _terms(address(0), 1 ether, 0, 2); // arbiters but no threshold
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.InvalidTerms.selector);
        escrow.create{value: 1 ether}(t);

        t = _terms(address(0), 1 ether, 0, 0);
        t.deliverBy = uint64(block.timestamp);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.InvalidTerms.selector);
        escrow.create{value: 1 ether}(t);

        t = _terms(address(0), 1 ether, 1, 1);
        t.arbiters[0] = payee; // a party can't judge its own deal
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.InvalidTerms.selector);
        escrow.create{value: 1 ether}(t);
    }

    // ------------------------------------------------------------ happy paths

    function test_PayerReleasePaysPayeeAndFee() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, keccak256("done"));
        vm.prank(payer);
        escrow.release(id);
        assertEq(payee.balance, 0.99 ether);
        assertEq(address(vault).balance, 0.01 ether);
        assertEq(uint8(escrow.get(id).status), uint8(SexteEscrow.Status.Released));
    }

    function test_ClaimAfterSilentReview() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, keccak256("done"));

        vm.prank(stranger);
        vm.expectRevert(SexteEscrow.TooEarly.selector);
        escrow.claim(id);

        vm.warp(block.timestamp + REVIEW);
        vm.prank(stranger); // permissionless
        escrow.claim(id);
        assertEq(payee.balance, 0.99 ether);
    }

    function test_TokenDealRelease() public {
        vm.prank(payer);
        uint256 id = escrow.create(_terms(address(usd), 200e18, 0, 0));
        vm.prank(payer);
        escrow.release(id);
        assertEq(usd.balanceOf(payee), 198e18);
        assertEq(usd.balanceOf(address(vault)), 2e18);
    }

    function test_FeeLockedAtCreation() public {
        uint256 id = _createNative(1 ether);
        vm.prank(owner);
        escrow.setFee(200, address(vault));
        vm.prank(payer);
        escrow.release(id);
        assertEq(address(vault).balance, 0.01 ether);
    }

    // ------------------------------------------------------------ refunds

    function test_PayeeCancelRefundsInFull() public {
        uint256 id = _createNative(1 ether);
        uint256 before = payer.balance;
        vm.prank(payee);
        escrow.cancel(id);
        assertEq(payer.balance, before + 1 ether);
        assertEq(address(vault).balance, 0);
    }

    function test_ReclaimAfterMissedDeadline() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.TooEarly.selector);
        escrow.reclaim(id);

        vm.warp(block.timestamp + 1 days + 1);
        vm.prank(payee);
        vm.expectRevert(SexteEscrow.TooLate.selector);
        escrow.deliver(id, bytes32(0));

        uint256 before = payer.balance;
        vm.prank(payer);
        escrow.reclaim(id);
        assertEq(payer.balance, before + 1 ether);
    }

    function test_CannotReclaimAfterDelivery() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, bytes32(0));
        vm.warp(block.timestamp + 2 days);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(SexteEscrow.WrongStatus.selector, SexteEscrow.Status.Delivered));
        escrow.reclaim(id);
    }

    // ------------------------------------------------------------ disputes

    function test_DisputeFreezesClaim() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, bytes32(0));
        vm.prank(payer);
        escrow.dispute(id);
        vm.warp(block.timestamp + REVIEW);
        vm.expectRevert(abi.encodeWithSelector(SexteEscrow.WrongStatus.selector, SexteEscrow.Status.Disputed));
        escrow.claim(id);
    }

    function test_TwoOfThreeVoteRelease() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, bytes32(0));
        vm.prank(payer);
        escrow.dispute(id);

        vm.prank(arb1);
        escrow.vote(id, true);
        vm.prank(arb2);
        escrow.vote(id, false);
        assertEq(uint8(escrow.get(id).status), uint8(SexteEscrow.Status.Disputed));
        vm.prank(arb3);
        escrow.vote(id, true);

        assertEq(uint8(escrow.get(id).status), uint8(SexteEscrow.Status.Released));
        assertEq(payee.balance, 0.99 ether);
    }

    function test_TwoOfThreeVoteRefund() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, bytes32(0));
        vm.prank(payer);
        escrow.dispute(id);
        uint256 before = payer.balance;
        vm.prank(arb1);
        escrow.vote(id, false);
        vm.prank(arb3);
        escrow.vote(id, false);
        assertEq(payer.balance, before + 1 ether);
    }

    function test_RevertWhen_VoteTwiceOrOutsider() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.dispute(id);
        vm.prank(arb1);
        escrow.vote(id, true);
        vm.prank(arb1);
        vm.expectRevert(SexteEscrow.AlreadyVoted.selector);
        escrow.vote(id, true);
        vm.prank(stranger);
        vm.expectRevert(SexteEscrow.NotAllowed.selector);
        escrow.vote(id, true);
    }

    function test_RevertWhen_VoteBeforeDispute() public {
        uint256 id = _createNative(1 ether);
        vm.prank(arb1);
        vm.expectRevert(abi.encodeWithSelector(SexteEscrow.WrongStatus.selector, SexteEscrow.Status.Funded));
        escrow.vote(id, true);
    }

    function test_PayerCannotDisputeBeforeDeadlineWithoutDelivery() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.TooEarly.selector);
        escrow.dispute(id);
    }

    function test_RevertWhen_DisputeAfterReview() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.deliver(id, bytes32(0));
        vm.warp(block.timestamp + REVIEW);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.TooLate.selector);
        escrow.dispute(id);
    }

    function test_RevertWhen_DisputeWithoutArbiters() public {
        vm.prank(payer);
        uint256 id = escrow.create{value: 1 ether}(_terms(address(0), 1 ether, 0, 0));
        vm.prank(payee);
        escrow.deliver(id, bytes32(0));
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.NotAllowed.selector);
        escrow.dispute(id);
    }

    function test_StaleDisputeRefundsPayer() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payee);
        escrow.dispute(id);
        vm.prank(arb1);
        escrow.vote(id, true);
        vm.expectRevert(SexteEscrow.TooEarly.selector);
        escrow.expireDispute(id);
        vm.warp(block.timestamp + 30 days);
        uint256 before = payer.balance;
        vm.prank(stranger);
        escrow.expireDispute(id);
        assertEq(payer.balance, before + 1 ether);
    }

    // ------------------------------------------------------------ access

    function test_RevertWhen_WrongCaller() public {
        uint256 id = _createNative(1 ether);
        vm.prank(stranger);
        vm.expectRevert(SexteEscrow.NotAllowed.selector);
        escrow.release(id);
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.NotAllowed.selector);
        escrow.deliver(id, bytes32(0));
        vm.prank(payer);
        vm.expectRevert(SexteEscrow.NotAllowed.selector);
        escrow.cancel(id);
    }

    function test_RevertWhen_SettleTwice() public {
        uint256 id = _createNative(1 ether);
        vm.prank(payer);
        escrow.release(id);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(SexteEscrow.WrongStatus.selector, SexteEscrow.Status.Released));
        escrow.release(id);
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(SexteEscrow.WrongStatus.selector, SexteEscrow.Status.Released));
        escrow.cancel(id);
    }

    function test_OnlyOwnerSetsFee() public {
        vm.prank(stranger);
        vm.expectRevert();
        escrow.setFee(50, address(vault));
        vm.prank(owner);
        vm.expectRevert(SexteEscrow.InvalidTerms.selector);
        escrow.setFee(201, address(vault));
    }

    // ------------------------------------------------------------ stuck payouts

    function test_RejectingPayeeGetsOwedThenWithdraws() public {
        Rejector r = new Rejector();
        SexteEscrow.Terms memory t = _terms(address(0), 1 ether, 0, 0);
        t.payee = address(r);
        vm.prank(payer);
        uint256 id = escrow.create{value: 1 ether}(t);
        vm.prank(payer);
        escrow.release(id); // does not revert even though the payee rejects
        assertEq(escrow.owed(address(r), address(0)), 0.99 ether);

        r.setAccept(true);
        r.withdraw(escrow);
        assertEq(address(r).balance, 0.99 ether);
        assertEq(escrow.owed(address(r), address(0)), 0);
    }

    // ------------------------------------------------------------ fuzz

    function testFuzz_ReleaseConservesValue(uint96 amount, uint96 feeBps) public {
        amount = uint96(bound(amount, 1, 50 ether));
        feeBps = uint96(bound(feeBps, 0, 200));
        vm.prank(owner);
        escrow.setFee(feeBps, address(vault));
        vm.prank(payer);
        uint256 id = escrow.create{value: amount}(_terms(address(0), amount, 0, 0));
        vm.prank(payer);
        escrow.release(id);
        assertEq(payee.balance + address(vault).balance, amount);
        assertEq(address(vault).balance, uint256(amount) * feeBps / 10_000);
        assertEq(address(escrow).balance, 0);
    }
}
