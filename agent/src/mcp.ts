#!/usr/bin/env node
// MCP server that lets an AI agent open and settle Sexte agreements on Elysium.
//
// SEXTE_ESCROW        escrow address (required)
// ELYSIUM_RPC_URL    optional, defaults to the public testnet RPC
// AGENT_PRIVATE_KEY  optional. Set it and the tools send transactions from that key.
//                    Leave it out and every write tool returns an unsigned transaction instead.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { type Address, type Hex, createPublicClient, createWalletClient, formatUnits, getAddress, http, isAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { z } from "zod";
import { elysiumTestnet } from "./chains.js";
import { Sexte, type TxRequest, explainRevert } from "./sdk.js";

const escrowEnv = process.env.SEXTE_ESCROW;
if (!escrowEnv || !isAddress(escrowEnv)) {
  console.error("SEXTE_ESCROW must be set to the escrow address");
  process.exit(1);
}
const rpc = process.env.ELYSIUM_RPC_URL ?? elysiumTestnet.rpcUrls.default.http[0];
const transport = http(rpc);
const publicClient = createPublicClient({ chain: elysiumTestnet, transport });
const key = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
const account = key ? privateKeyToAccount(key) : undefined;
const wallet = account ? createWalletClient({ account, chain: elysiumTestnet, transport }) : undefined;
const sexte = new Sexte(getAddress(escrowEnv), publicClient, wallet);
const explorer = elysiumTestnet.blockExplorers?.default.url ?? "";

const server = new McpServer({ name: "sexte", version: "0.1.0" });

const address = z.string().refine((v) => isAddress(v), "not an address").transform((v) => getAddress(v) as Address);
const id = z.union([z.string(), z.number()]).transform((v) => BigInt(v)).describe("agreement id");

const json = (v: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2) }],
});
const fail = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: explainRevert(e).split("\n")[0] }],
});

/** Sends when a key is configured, otherwise hands the unsigned transaction back to the caller. */
async function run(tx: TxRequest) {
  if (!wallet) return json({ mode: "unsigned", chainId: elysiumTestnet.id, tx });
  const hash = await sexte.send(tx);
  return json({ mode: "sent", hash, explorer: `${explorer}/tx/${hash}` });
}

const write = (name: string, description: string, build: (a: { id: bigint }) => TxRequest) =>
  server.tool(name, description, { id }, async (a) => {
    try {
      return await run(build(a));
    } catch (e) {
      return fail(e);
    }
  });

server.tool(
  "sexte_create",
  "Open an agreement and lock the payment in escrow. The payee is paid when the payer releases, " +
    "or automatically once the review period ends without a dispute after delivery.",
  {
    payee: address.describe("who gets paid"),
    amount: z.string().describe("amount in the smallest unit (wei for HYPE)"),
    token: address.optional().describe("ERC-20 to pay in; omit for native HYPE"),
    deliverWithinSeconds: z.number().int().positive().describe("time the payee has to deliver"),
    reviewSeconds: z.number().int().nonnegative().default(3600).describe("time to dispute after delivery"),
    terms: z.string().describe("the agreed terms, stored on chain as a hash"),
    arbiters: z.array(address).max(15).optional().describe("agents or people who settle disputes"),
    threshold: z.number().int().positive().optional().describe("votes needed, default majority"),
  },
  async (a) => {
    try {
      const terms = {
        payee: a.payee,
        token: a.token,
        amount: BigInt(a.amount),
        deliverBy: BigInt(Math.floor(Date.now() / 1000) + a.deliverWithinSeconds),
        reviewPeriod: a.reviewSeconds,
        arbiters: a.arbiters,
        threshold: a.threshold,
        terms: a.terms,
      };
      if (!wallet) {
        const steps: TxRequest[] = [];
        if (a.token) steps.push(sexte.buildApprove(a.token, terms.amount));
        steps.push(sexte.buildCreate(terms));
        return json({ mode: "unsigned", chainId: elysiumTestnet.id, steps });
      }
      const r = await sexte.create(terms);
      return json({ mode: "sent", id: r.id, hash: r.hash, explorer: `${explorer}/tx/${r.hash}` });
    } catch (e) {
      return fail(e);
    }
  },
);

server.tool(
  "sexte_deliver",
  "Payee: mark the work as delivered. Starts the review period.",
  { id, proof: z.string().describe("link, hash or summary of the delivered work; stored as a hash") },
  async (a) => {
    try {
      return await run(sexte.buildDeliver(a.id, a.proof));
    } catch (e) {
      return fail(e);
    }
  },
);

write("sexte_release", "Payer: accept and pay the payee now.", (a) => sexte.buildRelease(a.id));
write("sexte_claim", "Anyone: pay the payee once the review period ended with no dispute.", (a) => sexte.buildClaim(a.id));
write("sexte_cancel", "Payee: give the full payment back to the payer.", (a) => sexte.buildCancel(a.id));
write("sexte_reclaim", "Payer: take the payment back when nothing was delivered in time.", (a) => sexte.buildReclaim(a.id));
write("sexte_dispute", "Payer or payee: freeze the agreement and let the arbiters decide.", (a) => sexte.buildDispute(a.id));
write(
  "sexte_expire_dispute",
  "Anyone: refund the payer when arbiters gave no verdict within 30 days.",
  (a) => sexte.buildExpireDispute(a.id),
);

server.tool(
  "sexte_vote",
  "Arbiter: vote on a disputed agreement. The first side to reach the threshold wins.",
  { id, releaseToPayee: z.boolean().describe("true pays the payee, false refunds the payer") },
  async (a) => {
    try {
      return await run(sexte.buildVote(a.id, a.releaseToPayee));
    } catch (e) {
      return fail(e);
    }
  },
);

server.tool(
  "sexte_get",
  "Read an agreement and what the caller can do next.",
  { id, as: address.optional().describe("address to compute next steps for; defaults to this agent") },
  async (a) => {
    try {
      const ag = await sexte.get(a.id);
      const who = a.as ?? account?.address;
      const decimals = ag.token === "0x0000000000000000000000000000000000000000" ? 18 : undefined;
      return json({
        ...ag,
        amountFormatted: decimals ? `${formatUnits(ag.amount, decimals)} HYPE` : undefined,
        nextSteps: who ? await sexte.nextSteps(a.id, who) : undefined,
      });
    } catch (e) {
      return fail(e);
    }
  },
);

server.tool("sexte_whoami", "The agent's address and HYPE balance, if a key is configured.", {}, async () => {
  if (!account) return json({ mode: "unsigned", note: "no AGENT_PRIVATE_KEY set; tools return unsigned transactions" });
  const balance = await publicClient.getBalance({ address: account.address });
  return json({ address: account.address, balance: `${formatUnits(balance, 18)} HYPE`, chainId: elysiumTestnet.id });
});

await server.connect(new StdioServerTransport());
