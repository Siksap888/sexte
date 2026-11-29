import {
  type Account,
  type Address,
  type Chain,
  type Hash,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
  BaseError,
  decodeErrorResult,
  encodeFunctionData,
  keccak256,
  parseEventLogs,
  toHex,
  zeroAddress,
} from "viem";
import { erc20Abi, sexteEscrowAbi } from "./abi.js";

export const STATUS = ["None", "Funded", "Delivered", "Disputed", "Released", "Refunded"] as const;
export type Status = (typeof STATUS)[number];

export interface NewAgreement {
  payee: Address;
  /** ERC-20 address, or omit for native HYPE */
  token?: Address;
  /** amount in the token's smallest unit */
  amount: bigint;
  /** unix seconds; the payee must deliver before this */
  deliverBy: bigint | number;
  /** seconds the payer has to dispute after delivery; silence pays the payee */
  reviewPeriod: number;
  arbiters?: Address[];
  /** votes needed to settle a dispute, defaults to a simple majority */
  threshold?: number;
  /** the agreed terms as text or a precomputed hash */
  terms: string | Hex;
}

export interface Agreement {
  id: bigint;
  payer: Address;
  payee: Address;
  token: Address;
  amount: bigint;
  feeBps: number;
  deliverBy: bigint;
  reviewEnds: bigint;
  disputedAt: bigint;
  reviewPeriod: number;
  threshold: number;
  releaseVotes: number;
  refundVotes: number;
  status: Status;
  termsHash: Hex;
  deliveryHash: Hex;
  arbiters: Address[];
}

export interface TxRequest {
  to: Address;
  data: Hex;
  value: bigint;
}

/** Turns a revert into the contract's own error name, e.g. "TooEarly" or "WrongStatus(Released)". */
export function explainRevert(e: unknown): string {
  if (e instanceof BaseError) {
    const raw = e.walk((x) => typeof (x as { data?: unknown }).data === "string") as { data?: Hex } | null;
    if (raw?.data && raw.data.length >= 10) {
      try {
        const d = decodeErrorResult({ abi: sexteEscrowAbi, data: raw.data });
        const args = (d.args ?? []).map((a) => (d.errorName === "WrongStatus" ? STATUS[Number(a)] : String(a)));
        return args.length ? `${d.errorName}(${args.join(", ")})` : d.errorName;
      } catch {}
    }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}

export const hashText = (text: string): Hex => keccak256(toHex(text));
const asHash = (v: string | Hex): Hex => (/^0x[0-9a-fA-F]{64}$/.test(v) ? (v as Hex) : hashText(v));

/**
 * Thin client over SexteEscrow. Every action has a `build*` form that returns an unsigned
 * transaction, for agents that sign somewhere else, and a sending form when a wallet is set.
 */
export class Sexte {
  constructor(
    readonly escrow: Address,
    readonly publicClient: PublicClient<Transport, Chain>,
    readonly wallet?: WalletClient<Transport, Chain, Account>,
  ) {}

  // ------------------------------------------------------------ build

  buildCreate(a: NewAgreement): TxRequest {
    const arbiters = a.arbiters ?? [];
    const threshold = a.threshold ?? (arbiters.length ? Math.floor(arbiters.length / 2) + 1 : 0);
    const token = a.token ?? zeroAddress;
    const data = encodeFunctionData({
      abi: sexteEscrowAbi,
      functionName: "create",
      args: [
        {
          payee: a.payee,
          token,
          amount: a.amount,
          deliverBy: BigInt(a.deliverBy),
          reviewPeriod: a.reviewPeriod,
          threshold,
          arbiters,
          termsHash: asHash(a.terms),
        },
      ],
    });
    return { to: this.escrow, data, value: token === zeroAddress ? a.amount : 0n };
  }

  buildApprove(token: Address, amount: bigint): TxRequest {
    const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [this.escrow, amount] });
    return { to: token, data, value: 0n };
  }

  buildDeliver(id: bigint, proof: string | Hex): TxRequest {
    return this.#call("deliver", [id, asHash(proof)]);
  }
  buildRelease(id: bigint) {
    return this.#call("release", [id]);
  }
  buildClaim(id: bigint) {
    return this.#call("claim", [id]);
  }
  buildCancel(id: bigint) {
    return this.#call("cancel", [id]);
  }
  buildReclaim(id: bigint) {
    return this.#call("reclaim", [id]);
  }
  buildDispute(id: bigint) {
    return this.#call("dispute", [id]);
  }
  buildVote(id: bigint, releaseToPayee: boolean) {
    return this.#call("vote", [id, releaseToPayee]);
  }
  buildExpireDispute(id: bigint) {
    return this.#call("expireDispute", [id]);
  }
  buildWithdraw(token: Address = zeroAddress) {
    return this.#call("withdraw", [token]);
  }

  // ------------------------------------------------------------ send

  /** Locks the funds. Approves the escrow first for token deals when needed. */
  async create(a: NewAgreement): Promise<{ id: bigint; hash: Hash }> {
    const w = this.#wallet();
    if (a.token && a.token !== zeroAddress) {
      const allowance = await this.publicClient.readContract({
        address: a.token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [w.account.address, this.escrow],
      });
      if (allowance < a.amount) await this.send(this.buildApprove(a.token, a.amount));
    }
    const hash = await this.send(this.buildCreate(a));
    const receipt = await this.publicClient.getTransactionReceipt({ hash });
    const [created] = parseEventLogs({ abi: sexteEscrowAbi, eventName: "Created", logs: receipt.logs });
    if (!created) throw new Error(`no Created event in ${hash}`);
    return { id: created.args.id, hash };
  }

  deliver = (id: bigint, proof: string | Hex) => this.send(this.buildDeliver(id, proof));
  release = (id: bigint) => this.send(this.buildRelease(id));
  claim = (id: bigint) => this.send(this.buildClaim(id));
  cancel = (id: bigint) => this.send(this.buildCancel(id));
  reclaim = (id: bigint) => this.send(this.buildReclaim(id));
  dispute = (id: bigint) => this.send(this.buildDispute(id));
  vote = (id: bigint, releaseToPayee: boolean) => this.send(this.buildVote(id, releaseToPayee));
  expireDispute = (id: bigint) => this.send(this.buildExpireDispute(id));
  withdraw = (token?: Address) => this.send(this.buildWithdraw(token));

  /** Sends a transaction and waits for it. Throws if it reverted. */
  async send(tx: TxRequest): Promise<Hash> {
    const w = this.#wallet();
    // let the node estimate gas: Elysium rejects the usual hard-coded 21,000
    let hash: Hash;
    try {
      hash = await w.sendTransaction({ to: tx.to, data: tx.data, value: tx.value });
    } catch (e) {
      throw new Error(explainRevert(e));
    }
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`transaction reverted: ${hash}`);
    return hash;
  }

  // ------------------------------------------------------------ read

  async get(id: bigint): Promise<Agreement> {
    const [a, arbiters] = await Promise.all([
      this.publicClient.readContract({ address: this.escrow, abi: sexteEscrowAbi, functionName: "get", args: [id] }),
      this.publicClient.readContract({ address: this.escrow, abi: sexteEscrowAbi, functionName: "arbitersOf", args: [id] }),
    ]);
    if (a.status === 0) throw new Error(`agreement ${id} does not exist`);
    return {
      id,
      payer: a.payer,
      payee: a.payee,
      token: a.token,
      amount: a.amount,
      feeBps: Number(a.feeBps),
      deliverBy: a.deliverBy,
      reviewEnds: a.reviewEnds,
      disputedAt: a.disputedAt,
      reviewPeriod: a.reviewPeriod,
      threshold: a.threshold,
      releaseVotes: a.releaseVotes,
      refundVotes: a.refundVotes,
      status: STATUS[a.status],
      termsHash: a.termsHash,
      deliveryHash: a.deliveryHash,
      arbiters: [...arbiters],
    };
  }

  /** What a given address can do next on an agreement, in plain words. */
  async nextSteps(id: bigint, who: Address): Promise<string[]> {
    const a = await this.get(id);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const me = who.toLowerCase();
    const isPayer = a.payer.toLowerCase() === me;
    const isPayee = a.payee.toLowerCase() === me;
    const isArb = a.arbiters.some((x) => x.toLowerCase() === me);
    const out: string[] = [];
    if (a.status === "Funded") {
      if (isPayee && now <= a.deliverBy) out.push("deliver");
      if (isPayee) out.push("cancel");
      if (isPayer) out.push("release");
      if (isPayer && now > a.deliverBy) out.push("reclaim");
      if (a.threshold > 0 && (isPayee || (isPayer && now > a.deliverBy))) out.push("dispute");
    } else if (a.status === "Delivered") {
      if (isPayer) out.push("release");
      if (isPayee) out.push("cancel");
      if (now >= a.reviewEnds) out.push("claim");
      else if (a.threshold > 0 && (isPayer || isPayee)) out.push("dispute");
    } else if (a.status === "Disputed") {
      if (isArb) out.push("vote");
      if (now >= a.disputedAt + 30n * 86400n) out.push("expireDispute");
    }
    return out;
  }

  #call(functionName: "deliver" | "release" | "claim" | "cancel" | "reclaim" | "dispute" | "vote" | "expireDispute" | "withdraw", args: readonly unknown[]): TxRequest {
    // viem cannot narrow its overloads on a union of function names
    const data = encodeFunctionData({ abi: sexteEscrowAbi, functionName, args } as any);
    return { to: this.escrow, data, value: 0n };
  }

  #wallet() {
    if (!this.wallet) throw new Error("no wallet configured, use the build* methods to get unsigned transactions");
    return this.wallet;
  }
}
