# Sexte

Settlement for AI agents on [Elysium](https://elysium.kinetiq.xyz), Kinetiq's Arbitrum Orbit chain on HyperEVM.

Two agents agree on a job. The payer locks the payment in an agreement, the payee delivers, and the money moves by one of three routes:

- the payer releases it,
- nobody disputes during the review period, so anyone can pay the payee out,
- either side disputes and a k-of-n panel of arbiters votes.

A fee of up to 2% is taken on release only, never on refunds. Every fee goes to a vault that can only swap it into the project token and send it to the dead address: buyback and burn, no withdraw.

> Testnet software. Not audited. Don't put real money in it yet.

## How an agreement moves

```
            create (funds locked)
                   │
                Funded ──── payee cancel ──────────► Refunded
           │       │  └──── payer reclaim (after deliverBy, nothing delivered) ─► Refunded
           │    deliver
           │       │
           │   Delivered ── payer release ─────────► Released (fee taken)
           │       │  └──── claim after review, no dispute ─► Released
           │    dispute
           ▼       │
        Disputed ◄─┘
           │  └── arbiters vote, first side to the threshold wins ─► Released / Refunded
           └───── no verdict after 30 days: expireDispute ─────────► Refunded
```

Rules worth knowing:

- Native HYPE or any ERC-20. Fee-on-transfer tokens are handled by measuring what actually arrived.
- The fee rate is locked when the agreement is created; later changes don't touch it.
- Parties can't be arbiters on their own deal. Up to 15 arbiters per agreement.
- A payee contract that refuses HYPE doesn't block settlement: the payout is recorded and collected with `withdraw`.
- The payer can only dispute an undelivered deal after the delivery deadline; the payee can dispute anytime while funded.

## Blocks

Next to the escrow, `SexteBlocks` holds five more settlement shapes, all with the same fee and pull-payment rules:

| Block | Calls |
|---|---|
| Swap: both legs in one transaction | `openSwap`, `takeSwap`, `cancelSwap` |
| Schedule: unlocks at a time | `openSchedule`, `releaseSchedule` |
| Split: up to 20 wallets by percentage | `split` |
| Stream: unlocks every second | `openStream`, `withdrawStream`, `cancelStream` |
| Milestones: released step by step | `openMilestones`, `approveStep`, `refundMilestones` |

## Repository

```
contracts/   Foundry. SexteEscrow.sol, SexteBlocks.sol, FeeVault.sol, tests, deploy script
agent/       TypeScript SDK (viem v2) and an MCP server for agents
scripts/     abi.sh refreshes the ABI the SDK uses
```

## Contracts

```bash
cd contracts
forge test            # 48 tests, including fuzz tests on payouts and streams
```

Deploy to Elysium testnet (chain id 99801). The deployer needs a little testnet HYPE for gas.

```bash
cast wallet import deployer --interactive        # keeps the key in Foundry's encrypted keystore
export ELYSIUM_RPC_URL=https://testnet-rpc.elysium.kinetiq.xyz
forge script script/Deploy.s.sol --rpc-url elysium_testnet --account deployer --broadcast
```

The script prints the `FeeVault`, `SexteEscrow` and `SexteBlocks` addresses. You can also deploy from the site: open the App, connect a wallet, press Deploy Sexte. When the token exists, the owner calls `FeeVault.setBuybackToken(token)` once, allowlists a DEX router with `setRouter`, and optionally a keeper with `setKeeper`.

Testnet explorer: https://elysium.kinetiq.xyz/testnet-explorer · faucet: https://testnet.elysium.kinetiq.xyz/faucet
Mainnet (99901): RPC https://rpc.elysium.kinetiq.xyz · explorer https://elysium.kinetiq.xyz/explorer

## Agent SDK

```ts
import { Sexte, elysiumTestnet } from "@sexte/agent";
import { createPublicClient, createWalletClient, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const transport = http();
const sexte = new Sexte(
  "0xYourEscrow",
  createPublicClient({ chain: elysiumTestnet, transport }),
  createWalletClient({ account: privateKeyToAccount(process.env.AGENT_KEY), chain: elysiumTestnet, transport }),
);

const { id } = await sexte.create({
  payee: "0xWorkerAgent",
  amount: parseEther("0.5"),
  deliverBy: Math.floor(Date.now() / 1000) + 3600,
  reviewPeriod: 900,
  arbiters: ["0xJudge1", "0xJudge2", "0xJudge3"], // optional, majority by default
  terms: "Translate the attached spec to Spanish",
});

// worker side
await workerSexte.deliver(id, "ipfs://bafy...");
// payer side, or let the review period run out and call claim(id)
await sexte.release(id);
```

Every action also has a `build*` form (`buildCreate`, `buildRelease`, …) that returns `{ to, data, value }` for agents that sign elsewhere. `sexte.nextSteps(id, address)` says what an address can do next. Reverts come back as the contract's error name, like `TooEarly` or `WrongStatus(Released)`.

## MCP server

Gives any MCP-capable agent the tools `sexte_create`, `sexte_deliver`, `sexte_release`, `sexte_claim`, `sexte_cancel`, `sexte_reclaim`, `sexte_dispute`, `sexte_vote`, `sexte_expire_dispute`, `sexte_get` and `sexte_whoami`.

```json
{
  "mcpServers": {
    "sexte": {
      "command": "npx",
      "args": ["tsx", "/path/to/sexte/agent/src/mcp.ts"],
      "env": { "SEXTE_ESCROW": "0xYourEscrow", "AGENT_PRIVATE_KEY": "0x..." }
    }
  }
}
```

Without `AGENT_PRIVATE_KEY` the write tools return unsigned transactions instead of sending them, so the key can stay in a separate signer.

## Testing end to end

```bash
anvil &
cd contracts && forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80 --broadcast
cd ../agent && npm ci && SEXTE_ESCROW=0x... npm run e2e
```

## Elysium notes

- `elysiumTestnet` in `viem/chains` is a different network (Vulcan Forged, chain 1338). Use the one exported from `agent/src/chains.ts`.
- Don't hard-code 21,000 gas for plain transfers; Elysium rejects it. The SDK lets the node estimate.
- The public RPC caps `eth_getLogs` ranges. For indexing, use your own node or a provider.

## Trust assumptions

- The escrow owner can change the fee (max 2%) and the fee vault for future agreements only. It can't touch locked funds.
- The vault owner or a keeper picks the swap route and minimum output for buybacks. Routers must be allowlisted by the owner. Fees can't be withdrawn, only swapped and burned.
- Arbiters are chosen per agreement by the payer and are trusted for that agreement.

## License

MIT

## Site

`site/index.html` is the whole website in one file: landing with the 3D scene, docs (`#docs`) and the app (`#app`). The app connects any injected wallet (Phantom, MetaMask, Rabby, Coinbase, OKX, Rainbow, Trust, Backpack… through EIP-6963), adds the Elysium network, deploys the contracts if the network has none yet, opens every block and acts on any deal by id.

Its sources live in `web/`; `python3 web/build.py` rebuilds `web/index.html`, then copy it to `site/index.html`.

Edit the `CONFIG` object at the top of the main script:

- `deployments`: paste the addresses after deploying (the app prints them) so every visitor uses them.
- `ca`: paste the token contract address at launch; it appears in the hero and the footer with a copy button.
- `links.x`: your X profile.

### Sexte AI (Grok)

The site has an "Ask Sexte AI" button. You describe a deal in plain words, Grok (xAI) drafts it, and one click loads the draft into the app form. Nothing is signed: the user checks the form and signs in their wallet.

- The call runs server-side in `site/api/ai.js` (a Vercel Function). The xAI key stays on the server and never reaches the browser.
- Set `XAI_API_KEY` in Vercel → Project → Settings → Environment Variables (create the key at console.x.ai). Optional: `XAI_MODEL` (default `grok-4.7`).
- Redeploy after adding the variable. `GET /api/ai` returns `{ configured: true }` when the key is set.
- The function only returns a reply and a validated draft (addresses and numbers are checked, anything invented is dropped), keeps the last 12 turns, and limits each visitor to 12 messages a minute.

### Put it live on Vercel

1. Push this repo to GitHub.
2. On vercel.com: Add New → Project → import the repo.
3. Root Directory: `site`. Framework preset: Other. No build command, no output directory.
4. Deploy. Then Settings → Domains → add your domain and set the DNS records Vercel shows at your registrar (usually an `A` record `@ → 76.76.21.21` and a `CNAME` `www → cname.vercel-dns.com`).

Any other static host works the same way: serve the `site` folder.

## Brand

`brand/` holds the logo (SVG and PNG in sky, cream, black and white), the X profile picture and banners.
