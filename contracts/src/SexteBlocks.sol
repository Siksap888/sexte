// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable2Step, Ownable} from "@openzeppelin/contracts/access/Ownable2Step.sol";

/// @title SexteBlocks
/// @notice Settlement blocks for agents, next to the escrow in SexteEscrow:
///   swap       both legs settle in one transaction, or nothing happens
///   schedule   funds unlock for the payee at a set time
///   split      one payment shared between wallets by percentage, paid at once
///   stream     funds unlock every second, the payee withdraws whenever
///   milestones payment in steps, each step released by an approver
/// Every payout pays the fee locked at creation to the fee vault.
contract SexteBlocks is ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    enum Kind {
        None,
        Swap,
        Schedule,
        Stream,
        Milestones
    }

    enum Status {
        None,
        Open,
        Done,
        Cancelled
    }

    struct Deal {
        Kind kind;
        Status status;
        uint96 feeBps;
        address payer; // swap: maker
        address payee; // swap: the only allowed taker, or address(0) for anyone
        address token; // what the payer locked, address(0) = native HYPE
        uint256 amount; // total locked
        uint256 paid; // released so far (stream, milestones)
        uint64 start; // stream start, schedule unlock time
        uint64 end; // stream end, swap expiry, milestones deadline
        // swap: what the maker wants back
        address wantToken;
        uint256 wantAmount;
        // milestones
        address approver;
        uint32 step; // next milestone to release
        bool cancelable; // stream: payer may stop it
        bytes32 termsHash;
    }

    uint96 public constant MAX_FEE_BPS = 200;
    uint256 public constant MAX_SPLIT = 20;
    uint256 public constant MAX_STEPS = 20;

    uint96 public feeBps;
    address public feeVault;
    uint256 public nextId = 1;

    mapping(uint256 => Deal) private _deals;
    mapping(uint256 => uint256[]) private _steps;
    mapping(address => mapping(address => uint256)) public owed;

    event Opened(
        uint256 indexed id, Kind indexed kind, address indexed payer, address payee, address token, uint256 amount
    );
    event Swapped(uint256 indexed id, address indexed taker);
    event Paid(uint256 indexed id, address indexed to, uint256 amount, uint256 fee);
    event Closed(uint256 indexed id, Status status);
    event Split(address indexed payer, address token, uint256 amount, uint256 fee, bytes32 termsHash);
    event Owed(address indexed account, address indexed token, uint256 amount);
    event Withdrawn(address indexed account, address indexed token, uint256 amount);
    event FeeUpdated(uint96 feeBps, address feeVault);

    error InvalidTerms();
    error WrongValue();
    error WrongState();
    error NotAllowed();
    error TooEarly();
    error TooLate();
    error NothingDue();
    error TransferFailed();

    constructor(address owner_, address feeVault_, uint96 feeBps_) Ownable(owner_) {
        _setFee(feeBps_, feeVault_);
    }

    // ================================================================ swap

    /// @notice Lock `amount` of `token` and ask for `wantAmount` of `wantToken` in return.
    /// @param taker the only address allowed to take it, or address(0) for anyone
    function openSwap(
        address token,
        uint256 amount,
        address wantToken,
        uint256 wantAmount,
        address taker,
        uint64 expiry,
        bytes32 termsHash
    ) external payable nonReentrant returns (uint256 id) {
        if (wantAmount == 0 || expiry <= block.timestamp || taker == msg.sender) revert InvalidTerms();
        uint256 got = _pull(token, amount);
        id = _new(Kind.Swap, taker, token, got, termsHash);
        Deal storage d = _deals[id];
        d.wantToken = wantToken;
        d.wantAmount = wantAmount;
        d.end = expiry;
    }

    /// @notice Pay what the maker asked for and receive what they locked, in one transaction.
    function takeSwap(uint256 id) external payable nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Swap || d.status != Status.Open) revert WrongState();
        if (d.payee != address(0) && d.payee != msg.sender) revert NotAllowed();
        if (msg.sender == d.payer) revert NotAllowed();
        if (block.timestamp > d.end) revert TooLate();
        d.status = Status.Done;

        // taker's leg goes to the maker
        uint256 got = d.wantAmount;
        if (d.wantToken == address(0)) {
            if (msg.value != got) revert WrongValue();
        } else {
            if (msg.value != 0) revert WrongValue();
            uint256 before = IERC20(d.wantToken).balanceOf(address(this));
            IERC20(d.wantToken).safeTransferFrom(msg.sender, address(this), got);
            got = IERC20(d.wantToken).balanceOf(address(this)) - before;
        }
        _payWithFee(id, d.payer, d.wantToken, got, d.feeBps);
        // maker's leg goes to the taker
        _payWithFee(id, msg.sender, d.token, d.amount, d.feeBps);
        emit Swapped(id, msg.sender);
        emit Closed(id, Status.Done);
    }

    /// @notice Maker takes the locked side back while nobody has taken the swap.
    function cancelSwap(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Swap || d.status != Status.Open) revert WrongState();
        if (msg.sender != d.payer) revert NotAllowed();
        d.status = Status.Cancelled;
        _pay(d.payer, d.token, d.amount);
        emit Closed(id, Status.Cancelled);
    }

    // ================================================================ schedule

    /// @notice Lock a payment that anyone can release to the payee once `unlockAt` passes.
    function openSchedule(address payee, address token, uint256 amount, uint64 unlockAt, bytes32 termsHash)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (payee == address(0) || payee == msg.sender || unlockAt <= block.timestamp) revert InvalidTerms();
        uint256 got = _pull(token, amount);
        id = _new(Kind.Schedule, payee, token, got, termsHash);
        _deals[id].start = unlockAt;
    }

    function releaseSchedule(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Schedule || d.status != Status.Open) revert WrongState();
        if (block.timestamp < d.start) revert TooEarly();
        d.status = Status.Done;
        d.paid = d.amount;
        _payWithFee(id, d.payee, d.token, d.amount, d.feeBps);
        emit Closed(id, Status.Done);
    }

    // ================================================================ split

    /// @notice Pay several wallets at once. `shares` are basis points and must add up to 10,000.
    function split(address token, uint256 amount, address[] calldata to, uint16[] calldata shares, bytes32 termsHash)
        external
        payable
        nonReentrant
    {
        uint256 n = to.length;
        if (n == 0 || n > MAX_SPLIT || n != shares.length) revert InvalidTerms();
        uint256 total;
        for (uint256 i; i < n; ++i) {
            if (to[i] == address(0) || shares[i] == 0) revert InvalidTerms();
            total += shares[i];
        }
        if (total != 10_000) revert InvalidTerms();
        uint256 got = _pull(token, amount);
        uint256 fee = got * feeBps / 10_000;
        if (fee > 0) _pay(feeVault, token, fee);
        uint256 net = got - fee;
        uint256 sent;
        for (uint256 i; i < n; ++i) {
            uint256 part = i == n - 1 ? net - sent : net * shares[i] / 10_000;
            sent += part;
            _pay(to[i], token, part);
        }
        emit Split(msg.sender, token, got, fee, termsHash);
    }

    // ================================================================ stream

    /// @notice Lock funds that unlock linearly from `start` to `end`.
    /// @param cancelable when true the payer can stop the stream and take back what hasn't unlocked
    function openStream(
        address payee,
        address token,
        uint256 amount,
        uint64 start,
        uint64 end,
        bool cancelable,
        bytes32 termsHash
    ) external payable nonReentrant returns (uint256 id) {
        if (payee == address(0) || payee == msg.sender || end <= start || end <= block.timestamp) {
            revert InvalidTerms();
        }
        uint256 got = _pull(token, amount);
        id = _new(Kind.Stream, payee, token, got, termsHash);
        Deal storage d = _deals[id];
        d.start = start;
        d.end = end;
        d.cancelable = cancelable;
    }

    function streamed(uint256 id) public view returns (uint256) {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Stream) return 0;
        if (block.timestamp <= d.start) return 0;
        if (block.timestamp >= d.end) return d.amount;
        return d.amount * (block.timestamp - d.start) / (d.end - d.start);
    }

    /// @notice Anyone can push what has unlocked so far to the payee.
    function withdrawStream(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Stream || d.status != Status.Open) revert WrongState();
        uint256 due = streamed(id) - d.paid;
        if (due == 0) revert NothingDue();
        d.paid += due;
        if (d.paid == d.amount) {
            d.status = Status.Done;
            emit Closed(id, Status.Done);
        }
        _payWithFee(id, d.payee, d.token, due, d.feeBps);
    }

    function cancelStream(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Stream || d.status != Status.Open) revert WrongState();
        if (msg.sender != d.payer || !d.cancelable) revert NotAllowed();
        uint256 vested = streamed(id);
        uint256 due = vested - d.paid;
        uint256 back = d.amount - vested;
        d.paid = vested;
        d.status = Status.Cancelled;
        if (due > 0) _payWithFee(id, d.payee, d.token, due, d.feeBps);
        if (back > 0) _pay(d.payer, d.token, back);
        emit Closed(id, Status.Cancelled);
    }

    // ================================================================ milestones

    /// @notice Lock the sum of `amounts`, released step by step by `approver` (the payer if zero).
    /// If the deadline passes, the payer can take back whatever wasn't released.
    function openMilestones(
        address payee,
        address token,
        uint256[] calldata amounts,
        address approver,
        uint64 deadline,
        bytes32 termsHash
    ) external payable nonReentrant returns (uint256 id) {
        uint256 n = amounts.length;
        if (payee == address(0) || payee == msg.sender || n == 0 || n > MAX_STEPS || deadline <= block.timestamp) {
            revert InvalidTerms();
        }
        if (approver == payee) revert InvalidTerms();
        uint256 total;
        for (uint256 i; i < n; ++i) {
            if (amounts[i] == 0) revert InvalidTerms();
            total += amounts[i];
        }
        uint256 got = _pull(token, total);
        if (got != total) revert InvalidTerms(); // milestone amounts need an exact balance
        id = _new(Kind.Milestones, payee, token, got, termsHash);
        Deal storage d = _deals[id];
        d.approver = approver == address(0) ? msg.sender : approver;
        d.end = deadline;
        _steps[id] = amounts;
    }

    /// @notice Release the next milestone to the payee.
    function approveStep(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Milestones || d.status != Status.Open) revert WrongState();
        if (msg.sender != d.approver && msg.sender != d.payer) revert NotAllowed();
        uint256 amount = _steps[id][d.step];
        d.step += 1;
        d.paid += amount;
        if (d.step == _steps[id].length) {
            d.status = Status.Done;
            emit Closed(id, Status.Done);
        }
        _payWithFee(id, d.payee, d.token, amount, d.feeBps);
    }

    /// @notice Refund the unreleased steps: by the payee anytime, or by the payer after the deadline.
    function refundMilestones(uint256 id) external nonReentrant {
        Deal storage d = _deals[id];
        if (d.kind != Kind.Milestones || d.status != Status.Open) revert WrongState();
        if (msg.sender == d.payer) {
            if (block.timestamp <= d.end) revert TooEarly();
        } else if (msg.sender != d.payee) {
            revert NotAllowed();
        }
        uint256 back = d.amount - d.paid;
        d.status = Status.Cancelled;
        _pay(d.payer, d.token, back);
        emit Closed(id, Status.Cancelled);
    }

    // ================================================================ shared

    function get(uint256 id) external view returns (Deal memory) {
        return _deals[id];
    }

    function stepsOf(uint256 id) external view returns (uint256[] memory) {
        return _steps[id];
    }

    function withdraw(address token) external nonReentrant {
        uint256 amount = owed[msg.sender][token];
        if (amount == 0) revert NothingDue();
        owed[msg.sender][token] = 0;
        if (token == address(0)) {
            (bool ok,) = msg.sender.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            IERC20(token).safeTransfer(msg.sender, amount);
        }
        emit Withdrawn(msg.sender, token, amount);
    }

    function setFee(uint96 feeBps_, address feeVault_) external onlyOwner {
        _setFee(feeBps_, feeVault_);
    }

    function _setFee(uint96 feeBps_, address feeVault_) private {
        if (feeBps_ > MAX_FEE_BPS || (feeBps_ > 0 && feeVault_ == address(0))) revert InvalidTerms();
        feeBps = feeBps_;
        feeVault = feeVault_;
        emit FeeUpdated(feeBps_, feeVault_);
    }

    function _new(Kind kind, address payee, address token, uint256 amount, bytes32 termsHash)
        private
        returns (uint256 id)
    {
        id = nextId++;
        Deal storage d = _deals[id];
        d.kind = kind;
        d.status = Status.Open;
        d.feeBps = feeBps;
        d.payer = msg.sender;
        d.payee = payee;
        d.token = token;
        d.amount = amount;
        d.termsHash = termsHash;
        emit Opened(id, kind, msg.sender, payee, token, amount);
    }

    /// @dev Takes the payer's funds and returns what actually arrived.
    function _pull(address token, uint256 amount) private returns (uint256 got) {
        if (amount == 0) revert InvalidTerms();
        if (token == address(0)) {
            if (msg.value != amount) revert WrongValue();
            return amount;
        }
        if (msg.value != 0) revert WrongValue();
        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        got = IERC20(token).balanceOf(address(this)) - before;
        if (got == 0) revert InvalidTerms();
    }

    function _payWithFee(uint256 id, address to, address token, uint256 amount, uint96 bps) private {
        uint256 fee = amount * bps / 10_000;
        if (fee > 0) _pay(feeVault, token, fee);
        _pay(to, token, amount - fee);
        emit Paid(id, to, amount - fee, fee);
    }

    function _pay(address to, address token, uint256 amount) private {
        if (amount == 0) return;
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
