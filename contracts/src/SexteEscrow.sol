// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title SexteEscrow
/// @notice Settlement for deals between agents. The payer locks funds, the payee delivers,
/// and the funds are released by the payer, by silence after a review period, or by a
/// k-of-n vote of arbiters if either side disputes. A fee is taken on release only.
contract SexteEscrow is ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Funded,
        Delivered,
        Disputed,
        Released,
        Refunded
    }

    struct Terms {
        address payee;
        address token; // address(0) = native gas token (HYPE on Elysium)
        uint256 amount;
        uint64 deliverBy; // payee must deliver before this time or the payer can take the funds back
        uint32 reviewPeriod; // after delivery, funds release to the payee if nobody disputes in this window
        uint8 threshold; // votes needed to settle a dispute; 0 when there are no arbiters
        address[] arbiters;
        bytes32 termsHash; // hash of the off-chain terms both sides agreed to
    }

    struct Agreement {
        address payer;
        address payee;
        address token;
        uint96 feeBps; // fee locked in at creation
        uint256 amount;
        uint64 deliverBy;
        uint64 reviewEnds;
        uint64 disputedAt;
        uint32 reviewPeriod;
        uint8 threshold;
        uint8 releaseVotes;
        uint8 refundVotes;
        Status status;
        bytes32 termsHash;
        bytes32 deliveryHash;
    }

    uint96 public constant MAX_FEE_BPS = 200; // 2%
    uint256 public constant MAX_ARBITERS = 15;
    /// @notice If arbiters never reach a verdict, the payer can be refunded after this long.
    uint256 public constant DISPUTE_TIMEOUT = 30 days;

    uint96 public feeBps;
    address public feeVault;
    uint256 public nextId = 1;

    mapping(uint256 => Agreement) private _agreements;
    mapping(uint256 => address[]) private _arbiters;
    mapping(uint256 => mapping(address => bool)) public isArbiter;
    mapping(uint256 => mapping(address => bool)) public hasVoted;
    /// @notice Payouts that could not be pushed (a payee contract that rejects native transfers).
    mapping(address => mapping(address => uint256)) public owed;

    event Created(
        uint256 indexed id,
        address indexed payer,
        address indexed payee,
        address token,
        uint256 amount,
        bytes32 termsHash
    );
    event Delivered(uint256 indexed id, bytes32 deliveryHash, uint64 reviewEnds);
    event Disputed(uint256 indexed id, address by);
    event Voted(uint256 indexed id, address indexed arbiter, bool release);
    event Released(uint256 indexed id, uint256 toPayee, uint256 fee);
    event Refunded(uint256 indexed id, uint256 amount);
    event Owed(address indexed account, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, uint256 amount);
    event FeeUpdated(uint96 feeBps, address feeVault);

    error InvalidTerms();
    error WrongValue();
    error WrongStatus(Status status);
    error NotAllowed();
    error TooEarly();
    error TooLate();
    error AlreadyVoted();
    error NothingOwed();
    error TransferFailed();

    constructor(address owner_, address feeVault_, uint96 feeBps_) Ownable(owner_) {
        _setFee(feeBps_, feeVault_);
    }

    // ---------------------------------------------------------------- create

    /// @notice Lock funds for a new agreement. For native deals send exactly `amount` as value.
    function create(Terms calldata t) external payable nonReentrant returns (uint256 id) {
        if (t.payee == address(0) || t.payee == msg.sender || t.amount == 0) revert InvalidTerms();
        if (t.deliverBy <= block.timestamp) revert InvalidTerms();
        uint256 n = t.arbiters.length;
        if (n > MAX_ARBITERS || t.threshold > n || (n > 0 && t.threshold == 0)) revert InvalidTerms();

        uint256 amount = t.amount;
        if (t.token == address(0)) {
            if (msg.value != amount) revert WrongValue();
        } else {
            if (msg.value != 0) revert WrongValue();
            uint256 before = IERC20(t.token).balanceOf(address(this));
            IERC20(t.token).safeTransferFrom(msg.sender, address(this), amount);
            amount = IERC20(t.token).balanceOf(address(this)) - before; // fee-on-transfer tokens
            if (amount == 0) revert InvalidTerms();
        }

        id = nextId++;
        Agreement storage a = _agreements[id];
        a.payer = msg.sender;
        a.payee = t.payee;
        a.token = t.token;
        a.feeBps = feeBps;
        a.amount = amount;
        a.deliverBy = t.deliverBy;
        a.reviewPeriod = t.reviewPeriod;
        a.threshold = t.threshold;
        a.status = Status.Funded;
        a.termsHash = t.termsHash;

        for (uint256 i; i < n; ++i) {
            address arb = t.arbiters[i];
            if (arb == address(0) || arb == msg.sender || arb == t.payee || isArbiter[id][arb]) revert InvalidTerms();
            isArbiter[id][arb] = true;
        }
        _arbiters[id] = t.arbiters;

        emit Created(id, msg.sender, t.payee, t.token, amount, t.termsHash);
    }

    // ---------------------------------------------------------------- lifecycle

    /// @notice Payee marks the work as delivered and starts the review window.
    function deliver(uint256 id, bytes32 deliveryHash) external {
        Agreement storage a = _agreements[id];
        if (msg.sender != a.payee) revert NotAllowed();
        if (a.status != Status.Funded) revert WrongStatus(a.status);
        if (block.timestamp > a.deliverBy) revert TooLate();
        a.status = Status.Delivered;
        a.deliveryHash = deliveryHash;
        a.reviewEnds = uint64(block.timestamp) + a.reviewPeriod;
        emit Delivered(id, deliveryHash, a.reviewEnds);
    }

    /// @notice Payer accepts and pays out, before or after delivery.
    function release(uint256 id) external nonReentrant {
        Agreement storage a = _agreements[id];
        if (msg.sender != a.payer) revert NotAllowed();
        if (a.status != Status.Funded && a.status != Status.Delivered) revert WrongStatus(a.status);
        _release(id, a);
    }

    /// @notice Anyone can settle to the payee once the review window passed without a dispute.
    function claim(uint256 id) external nonReentrant {
        Agreement storage a = _agreements[id];
        if (a.status != Status.Delivered) revert WrongStatus(a.status);
        if (block.timestamp < a.reviewEnds) revert TooEarly();
        _release(id, a);
    }

    /// @notice Payee gives the money back, for example when it can't do the job.
    function cancel(uint256 id) external nonReentrant {
        Agreement storage a = _agreements[id];
        if (msg.sender != a.payee) revert NotAllowed();
        if (a.status != Status.Funded && a.status != Status.Delivered) revert WrongStatus(a.status);
        _refund(id, a);
    }

    /// @notice Payer takes the funds back when nothing was delivered in time.
    function reclaim(uint256 id) external nonReentrant {
        Agreement storage a = _agreements[id];
        if (msg.sender != a.payer) revert NotAllowed();
        if (a.status != Status.Funded) revert WrongStatus(a.status);
        if (block.timestamp <= a.deliverBy) revert TooEarly();
        _refund(id, a);
    }

    /// @notice Either side freezes the deal and hands it to the arbiters.
    function dispute(uint256 id) external {
        Agreement storage a = _agreements[id];
        if (msg.sender != a.payer && msg.sender != a.payee) revert NotAllowed();
        if (a.threshold == 0) revert NotAllowed();
        if (a.status == Status.Funded) {
            // the payee can dispute anytime; the payer only once the delivery deadline passed
            if (msg.sender == a.payer && block.timestamp <= a.deliverBy) revert TooEarly();
        } else if (a.status == Status.Delivered) {
            if (block.timestamp >= a.reviewEnds) revert TooLate();
        } else {
            revert WrongStatus(a.status);
        }
        a.status = Status.Disputed;
        a.disputedAt = uint64(block.timestamp);
        emit Disputed(id, msg.sender);
    }

    /// @notice Arbiter vote. The first side to reach the threshold wins.
    function vote(uint256 id, bool releaseToPayee) external nonReentrant {
        Agreement storage a = _agreements[id];
        if (!isArbiter[id][msg.sender]) revert NotAllowed();
        if (a.status != Status.Disputed) revert WrongStatus(a.status);
        if (hasVoted[id][msg.sender]) revert AlreadyVoted();
        hasVoted[id][msg.sender] = true;
        emit Voted(id, msg.sender, releaseToPayee);

        if (releaseToPayee) {
            if (++a.releaseVotes >= a.threshold) _release(id, a);
        } else {
            if (++a.refundVotes >= a.threshold) _refund(id, a);
        }
    }

    /// @notice Unblocks a dispute the arbiters left hanging: anyone can refund the payer after the timeout.
    function expireDispute(uint256 id) external nonReentrant {
        Agreement storage a = _agreements[id];
        if (a.status != Status.Disputed) revert WrongStatus(a.status);
        if (block.timestamp < a.disputedAt + DISPUTE_TIMEOUT) revert TooEarly();
        _refund(id, a);
    }

    /// @notice Collect a payout that could not be pushed.
    function withdraw(address token) external nonReentrant {
        uint256 amount = owed[msg.sender][token];
        if (amount == 0) revert NothingOwed();
        owed[msg.sender][token] = 0;
        if (token == address(0)) {
            (bool ok,) = msg.sender.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(msg.sender, amount);
        }
        emit Withdrawn(msg.sender, token, amount);
    }

    // ---------------------------------------------------------------- views

    function get(uint256 id) external view returns (Agreement memory) {
        return _agreements[id];
    }

    function arbitersOf(uint256 id) external view returns (address[] memory) {
        return _arbiters[id];
    }

    // ---------------------------------------------------------------- admin

    /// @notice Fee changes only apply to agreements created afterwards.
    function setFee(uint96 feeBps_, address feeVault_) external onlyOwner {
        _setFee(feeBps_, feeVault_);
    }

    // ---------------------------------------------------------------- internal

    function _setFee(uint96 feeBps_, address feeVault_) private {
        if (feeBps_ > MAX_FEE_BPS || (feeBps_ > 0 && feeVault_ == address(0))) revert InvalidTerms();
        feeBps = feeBps_;
        feeVault = feeVault_;
        emit FeeUpdated(feeBps_, feeVault_);
    }

    function _release(uint256 id, Agreement storage a) private {
        a.status = Status.Released;
        uint256 fee = a.amount * a.feeBps / 10_000;
        uint256 toPayee = a.amount - fee;
        if (fee > 0) _pay(feeVault, a.token, fee);
        _pay(a.payee, a.token, toPayee);
        emit Released(id, toPayee, fee);
    }

    function _refund(uint256 id, Agreement storage a) private {
        a.status = Status.Refunded;
        _pay(a.payer, a.token, a.amount);
        emit Refunded(id, a.amount);
    }

    function _pay(address to, address token, uint256 amount) private {
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount, gas: 50_000}("");
            if (ok) return;
        } else {
            (bool ok, bytes memory ret) = token.call(abi.encodeCall(IERC20.transfer, (to, amount)));
            if (ok && (ret.length == 0 || abi.decode(ret, (bool))) && token.code.length > 0) return;
        }
        owed[to][token] += amount;
        emit Owed(to, token, amount);
    }
}
