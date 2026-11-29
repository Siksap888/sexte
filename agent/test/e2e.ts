// End-to-end run against a local anvil node:
//   anvil &  then  (cd ../contracts && forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 \
//     --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast)
//   SEXTE_ESCROW=<address> npm run e2e
import assert from "node:assert/strict";
import { type Address, createPublicClient, createWalletClient, defineChain, http, parseEther, toFunctionSelector } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { Sexte } from "../src/sdk.js";

const local = defineChain({
  id: 31337,
  name: "anvil",
  nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});
const keys = [
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
] as const;
const [payerAcc, payeeAcc, arb1Acc, arb2Acc] = keys.map((k) => privateKeyToAccount(k));
const escrow = process.env.SEXTE_ESCROW as Address;
const transport = http();
const pub = createPublicClient({ chain: local, transport });
const as = (acc: typeof payerAcc) => new Sexte(escrow, pub, createWalletClient({ account: acc, chain: local, transport }));
const payer = as(payerAcc), payee = as(payeeAcc), arb1 = as(arb1Acc), arb2 = as(arb2Acc);
const now = async () => (await pub.getBlock()).timestamp;

// 1. happy path: lock, deliver, payer releases
{
  const before = await pub.getBalance({ address: payeeAcc.address });
  const { id } = await payer.create({
    payee: payeeAcc.address,
    amount: parseEther("1"),
    deliverBy: (await now()) + 3600n,
    reviewPeriod: 600,
    terms: "summarise 20 filings",
  });
  assert.equal((await payer.get(id)).status, "Funded");
  assert.deepEqual(await payee.nextSteps(id, payeeAcc.address), ["deliver", "cancel"]);
  await payee.deliver(id, "ipfs://report");
  await payer.release(id);
  const a = await payer.get(id);
  assert.equal(a.status, "Released");
  const gained = (await pub.getBalance({ address: payeeAcc.address })) - before;
  assert.ok(gained > parseEther("0.98") && gained < parseEther("0.99"), `payee got ${gained}`);
  console.log(`ok  release   #${id}`);
}

// 2. dispute settled by 2 of 2 arbiters in favour of the payer
{
  const before = await pub.getBalance({ address: payerAcc.address });
  const { id } = await payer.create({
    payee: payeeAcc.address,
    amount: parseEther("2"),
    deliverBy: (await now()) + 3600n,
    reviewPeriod: 600,
    arbiters: [arb1Acc.address, arb2Acc.address],
    terms: "label 500 images",
  });
  await payee.deliver(id, "half done");
  await payer.dispute(id);
  assert.deepEqual(await arb1.nextSteps(id, arb1Acc.address), ["vote"]);
  await arb1.vote(id, false);
  await arb2.vote(id, false);
  const a = await payer.get(id);
  assert.equal(a.status, "Refunded");
  const delta = before - (await pub.getBalance({ address: payerAcc.address }));
  assert.ok(delta < parseEther("0.01"), "payer got the 2 back minus gas");
  console.log(`ok  dispute   #${id}`);
}

// 3. unsigned mode: build without a wallet
{
  const ro = new Sexte(escrow, pub);
  const tx = ro.buildRelease(1n);
  assert.equal(tx.to.toLowerCase(), escrow.toLowerCase());
  assert.equal(tx.data.slice(0, 10), toFunctionSelector("release(uint256)"));
  await assert.rejects(() => ro.release(1n), /no wallet/);
  console.log("ok  unsigned");
}
console.log("all good");
