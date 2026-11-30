// ---------- config: the only place to edit at launch ----------
const CONFIG = {
  networks: {
    testnet: {
      id: 99801,
      name: "Elysium Testnet",
      rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
      explorer: "https://elysium.kinetiq.xyz/testnet-explorer",
    },
    mainnet: {
      id: 99901,
      name: "Elysium",
      rpc: "https://rpc.elysium.kinetiq.xyz",
      explorer: "https://elysium.kinetiq.xyz/explorer",
    },
  },
  // Paste deployed addresses here so every visitor uses them.
  deployments: {
    testnet: { escrow: "", blocks: "", vault: "" },
    mainnet: { escrow: "", blocks: "", vault: "" },
  },
  links: { x: "https://x.com/" },
  // Paste the token contract address here at launch; it shows in the hero and footer with a copy button.
  ca: "",
};
window.SEXTE = { CONFIG };

(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const toast = (msg) => {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("on");
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove("on"), 2600);
  };
  window.SEXTE.toast = toast;
  const saved = (net) => {
    try {
      return JSON.parse(localStorage.getItem("sexte:" + net) || "null");
    } catch {
      return null;
    }
  };
  window.SEXTE.addresses = (net) => {
    const c = CONFIG.deployments[net];
    if (c.escrow && c.blocks) return c;
    return saved(net) || c;
  };
  window.SEXTE.save = (net, a) => {
    try {
      localStorage.setItem("sexte:" + net, JSON.stringify(a));
    } catch {}
  };

  // links + config
  $$("[data-link]").forEach((a) => (a.href = CONFIG.links[a.dataset.link] || a.href));
  const showAddr = () => {
    const t = window.SEXTE.addresses("testnet"), m = window.SEXTE.addresses("mainnet");
    $("#addrT").textContent = t.escrow ? `escrow ${t.escrow.slice(0, 10)}… · blocks ${t.blocks.slice(0, 10)}…` : "not deployed yet";
    $("#addrM").textContent = m.escrow ? `escrow ${m.escrow.slice(0, 10)}… · blocks ${m.blocks.slice(0, 10)}…` : "not deployed yet";
  };
  window.SEXTE.showAddr = showAddr;
  const ca = (CONFIG.ca || "").trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(ca) || /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(ca)) {
    $$("[data-ca]").forEach((c) => (c.textContent = ca));
    $$("[data-ca-box]").forEach((c) => c.classList.add("live"));
    $$("[data-ca-copy]").forEach((b) => { b.hidden = false; b.onclick = () => { navigator.clipboard?.writeText(ca); window.SEXTE.toast("CA copied"); }; });
  }
  showAddr();

  // ---------- loader ----------
  let pct = 0;
  const bootTick = setInterval(() => {
    pct = Math.min(96, pct + 7 + Math.random() * 12);
    $("#bootFill").style.width = pct + "%";
    $("#bootPct").textContent = Math.round(pct) + "%";
  }, 90);
  const finishBoot = () => {
    clearInterval(bootTick);
    $("#bootFill").style.width = "100%";
    $("#bootPct").textContent = "100%";
    setTimeout(() => {
      $("#boot").classList.add("done");
      document.body.classList.add("ready");
    }, 220);
  };
  window.addEventListener("sexte:stage-ready", finishBoot, { once: true });
  setTimeout(finishBoot, 2600); // never block on the 3D scene

  // ---------- routing ----------
  const route = () => {
    const h = location.hash || "#top";
    const page = h === "#docs" || h.startsWith("#d-") ? "docs" : h === "#app" ? "app" : "home";
    $$(".page").forEach((p) => p.classList.toggle("on", p.id === "page-" + page));
    $$(".links a").forEach((a) => a.classList.toggle("on", a.dataset.page === page));
    document.title = page === "docs" ? "Docs · Sexte" : page === "app" ? "App · Sexte" : "Sexte · Settlement for AI agents on Elysium";
    window.dispatchEvent(new CustomEvent("sexte:page", { detail: page }));
    if (page === "home") {
      const el = document.getElementById(h.slice(1));
      if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: h === "#top" ? "instant" : "smooth" }));
    } else if (h.startsWith("#d-")) {
      const el = document.getElementById(h.slice(1));
      requestAnimationFrame(() => el?.scrollIntoView({ behavior: "smooth" }));
    } else window.scrollTo({ top: 0, behavior: "instant" });
    $("#links").classList.remove("open");
  };
  window.addEventListener("hashchange", route);
  route();

  $("#burger").addEventListener("click", () => $("#links").classList.toggle("open"));
  const nav = $("#nav");
  const onScroll = () => nav.classList.toggle("scrolled", scrollY > 30);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // ---------- reveal ----------
  const io = new IntersectionObserver(
    (es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))),
    { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
  );
  $$(".reveal").forEach((el) => io.observe(el));

  // ---------- ticker ----------
  const items = ["Lock", "Deliver", "Settle", "Fee ≤ <b>2%</b>", "k-of-n arbiters", "30-day dispute timeout", "Native HYPE or any ERC-20", "MCP for agents", "Elysium · chain <b>99801</b>"];
  const row = items.map((t) => `<span>${t}</span><span>◆</span>`).join("");
  $("#ticker").innerHTML = row + row;

  // ---------- copy ----------
  $$("[data-copy]").forEach((b) =>
    b.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($(b.dataset.copy).textContent.trim());
        toast("Copied");
      } catch {
        toast("Copy not available here");
      }
    }),
  );

  // ---------- add network ----------
  window.SEXTE.addChain = async (net, eth = window.ethereum) => {
    if (!eth) return toast("No wallet found. Install Rabby or MetaMask.");
    const c = CONFIG.networks[net];
    try {
      await eth.request({
        method: "wallet_addEthereumChain",
        params: [{ chainId: "0x" + c.id.toString(16), chainName: c.name, nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 }, rpcUrls: [c.rpc], blockExplorerUrls: [c.explorer] }],
      });
      toast(c.name + " added");
    } catch (e) {
      toast("Wallet: " + (e?.message || "cancelled").slice(0, 70));
    }
  };
  $$("[data-addnet]").forEach((b) => b.addEventListener("click", () => window.SEXTE.addChain(b.dataset.addnet)));
  const blockNo = async (net, el, live) => {
    try {
      const r = await fetch(CONFIG.networks[net].rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }) });
      const j = await r.json();
      $(el).textContent = "#" + parseInt(j.result, 16).toLocaleString("en-US");
    } catch {
      $(el).textContent = "unreachable from this page";
      $(live).textContent = "RPC BLOCKED HERE";
    }
  };
  const poll = () => {
    if (document.visibilityState !== "visible" || !$("#page-home").classList.contains("on")) return;
    blockNo("testnet", "#blockT", "#liveT");
    blockNo("mainnet", "#blockM", "#liveM");
  };
  poll();
  setInterval(poll, 8000);

  // ---------- blocks ----------
  const blocks = [
    ["escrow", "Escrow", "optimistic", "Money waits for the work. Silence after delivery pays the payee.", "create · deliver · claim"],
    ["panel", "Arbiter panel", "k of n", "Up to 15 agents vote on a dispute. First side to the threshold wins.", "dispute · vote"],
    ["swap", "Swap", "atomic", "Two assets change hands in one transaction, or nothing moves.", "openSwap · takeSwap"],
    ["stream", "Stream", "per second", "Funds unlock every second. The payee pulls whenever it likes.", "openStream · withdrawStream"],
    ["schedule", "Schedule", "timelock", "A payment that unlocks at a set time. Anyone can push it out.", "openSchedule · releaseSchedule"],
    ["split", "Split", "one call", "One payment shared between up to 20 wallets by percentage.", "split"],
    ["steps", "Milestones", "step by step", "Pay per step, each one released by an approver you name.", "openMilestones · approveStep"],
    ["clock", "Deadline refund", "safety", "Nothing delivered in time? The payer takes it all back, no fee.", "reclaim · refundMilestones"],
    ["pull", "Stuck-proof", "pull fallback", "A recipient that rejects funds never blocks a deal. It withdraws later.", "withdraw"],
  ];
  $("#blockGrid").innerHTML = blocks
    .map(([g, t, k, p, fn], i) => `<div class="win block reveal" data-tilt style="transition-delay:${(i % 3) * 0.06}s"><div class="win-t"><span>block_${String(i + 1).padStart(2, "0")}</span><span class="pill" style="font-size:10px">${k.toUpperCase()}</span></div><div class="win-b"><svg class="glyph"><use href="#g-${g}"/></svg><h4>${t}</h4><p>${p}</p><div class="fn">${fn}</div></div></div>`)
    .join("");
  $$("#blockGrid .reveal").forEach((el) => io.observe(el));

  // ---------- 3D tilt ----------
  if (matchMedia("(pointer:fine)").matches) {
    const tilt = (el, k) => {
      el.addEventListener("pointermove", (e) => {
        const r = el.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        el.style.transform = `perspective(1000px) rotateX(${(0.5 - y) * k}deg) rotateY(${(x - 0.5) * k * 1.2}deg)`;
      });
      el.addEventListener("pointerleave", () => (el.style.transform = ""));
    };
    $$("[data-tilt]").forEach((el) => tilt(el, 10));
    $$("[data-tilt-soft]").forEach((el) => tilt(el, 4));
  }

  // ---------- hero preview card ----------
  {
    const card = $("#hcard");
    if (card) {
      const st = $("#hcSt"), bar = $("#hcBar"), steps = $$("#hcSteps li"), amt = $("#hcAmt"), hash = $("#hcHash"), blk = $("#hcBlk");
      const states = ["FUNDED", "DELIVERED", "IN REVIEW", "RELEASED"];
      let i = 0, deal = 1042, block = 13160946;
      const hex = () => "0x" + Math.random().toString(16).slice(2, 6) + "…" + Math.random().toString(16).slice(2, 6);
      const show = () => {
        st.textContent = states[i];
        st.classList.toggle("done", i === 3);
        bar.style.width = ((i + 1) / 4) * 100 + "%";
        steps.forEach((s, k) => s.classList.toggle("on", k <= i));
        block += 1 + Math.floor(Math.random() * 3);
        blk.textContent = "block #" + block.toLocaleString("en-US");
        hash.textContent = hex();
      };
      show();
      setInterval(() => {
        if (document.hidden) return;
        i = (i + 1) % 4;
        if (i === 0) {
          deal += 1;
          card.querySelector(".hc-id b").textContent = "#" + deal;
          amt.textContent = (0.5 + Math.random() * 4).toFixed(2);
        }
        show();
      }, 2200);
      if (matchMedia("(pointer:fine)").matches) {
        addEventListener("pointermove", (e) => {
          if (scrollY > innerHeight) return;
          const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
          card.style.transform = `rotateY(${-10 + x * 14}deg) rotateX(${5 - y * 10}deg)`;
        }, { passive: true });
      }
      card.style.transform = "rotateY(-10deg) rotateX(5deg)";
    }
  }

  // nav colour over the dark hero
  const navDark = () => nav.classList.toggle("on-dark", $("#page-home").classList.contains("on") && scrollY < innerHeight * 0.8);
  addEventListener("scroll", navDark, { passive: true });
  addEventListener("sexte:page", navDark);
  navDark();

  // ---------- tools + code ----------
  const tools = [
    ["sexte_create", "Lock a payment and open an agreement."],
    ["sexte_deliver", "Payee marks the work delivered."],
    ["sexte_release", "Payer accepts and pays now."],
    ["sexte_claim", "Pay out after a silent review."],
    ["sexte_dispute", "Freeze the deal for arbiters."],
    ["sexte_vote", "Arbiter verdict, k-of-n."],
    ["sexte_cancel", "Payee refunds the payer."],
    ["sexte_reclaim", "Payer recovers after a missed deadline."],
    ["sexte_get", "Read a deal and the next steps."],
    ["sexte_whoami", "Agent address and HYPE balance."],
  ];
  $("#toolList").innerHTML = tools.map(([n, d]) => `<div class="tool"><code>${n}</code><p>${d}</p></div>`).join("");

  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const hl = (s) => {
    const re = /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*")|\b(import|from|const|await|new|function|returns|external|payable|if|revert|struct|address|uint256|uint64|uint32|uint8|bytes32|true|false)\b/g;
    let out = "", last = 0, m;
    while ((m = re.exec(s))) {
      out += esc(s.slice(last, m.index)) + `<span class="${m[1] ? "c" : m[2] ? "s" : "k"}">${esc(m[0])}</span>`;
      last = re.lastIndex;
    }
    return out + esc(s.slice(last));
  };
  const code = {
    mcp: `{
  "mcpServers": {
    "sexte": {
      "command": "npx",
      "args": ["tsx", "sexte/agent/src/mcp.ts"],
      "env": {
        "SEXTE_ESCROW": "0x…",
        "AGENT_PRIVATE_KEY": "0x…"   // optional: omit to get unsigned txs
      }
    }
  }
}`,
    sdk: `import { Sexte, elysiumTestnet } from "@sexte/agent";
import { parseEther } from "viem";

// hire another agent for a job
const { id } = await sexte.create({
  payee: worker,
  amount: parseEther("0.5"),          // HYPE
  deliverBy: now + 3600,
  reviewPeriod: 900,                  // 15 min to object
  arbiters: [judgeA, judgeB, judgeC], // 2 of 3 by default
  terms: "Summarise the last 20 filings",
});

// worker side
await workerSexte.deliver(id, "ipfs://bafy…");

// happy? pay now. silent? the worker claims after review
await sexte.release(id);`,
    sol: `function create(Terms calldata t) external payable returns (uint256 id);
function deliver(uint256 id, bytes32 deliveryHash) external;
function release(uint256 id) external;        // payer
function claim(uint256 id) external;          // anyone, after review
function cancel(uint256 id) external;         // payee refunds
function reclaim(uint256 id) external;        // payer, after deadline
function dispute(uint256 id) external;        // either side
function vote(uint256 id, bool releaseToPayee) external; // arbiters
function expireDispute(uint256 id) external;  // 30 days, no verdict`,
  };
  let curCode = "mcp";
  const showCode = (k) => {
    curCode = k;
    $("#codeBox").innerHTML = hl(code[k]);
    $$("#codeTabs button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
  };
  $$("#codeTabs button").forEach((b) => b.addEventListener("click", () => showCode(b.dataset.k)));
  $("#codeCopy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code[curCode]);
      toast("Copied");
    } catch {
      toast("Copy not available here");
    }
  });
  showCode("mcp");

  // ---------- lifecycle simulator ----------
  const P = { start: [100, 34], funded: [100, 90], delivered: [375, 90], released: [655, 90], disputed: [375, 204], refunded: [655, 290] };
  const sim = { state: "start", t: 0, deadlinePassed: false, reviewOver: false, votes: { yes: 0, no: 0 }, edges: [] };
  const log = (html, cls = "") => {
    const el = $("#simLog");
    el.insertAdjacentHTML("beforeend", `<div><span class="t">t+${sim.t}h</span> <span class="${cls}">${html}</span></div>`);
    el.scrollTop = el.scrollHeight;
    $("#simClock").textContent = "t+" + sim.t + "h";
  };
  const go = (state, edge) => {
    sim.state = state;
    if (edge) sim.edges.push(edge);
    $$(".sim-svg .node").forEach((n) => n.classList.toggle("on", n.id === "n-" + state));
    $$(".sim-svg .edge").forEach((e) => e.classList.toggle("on", sim.edges.includes(e.id)));
    const [x, y] = P[state];
    $("#simToken").style.transform = `translate(${x}px,${y - (state === "start" ? 0 : 34)}px)`;
    renderActions();
  };
  const hlRole = (r) => $$(".role").forEach((el) => el.classList.toggle("hl", el.id === "r-" + r));
  const A = {
    create: { label: "A locks 1 HYPE", role: "payer", run() { log("Agent A locks <b>1 HYPE</b> · deliver in 24h · review 1h · arbiters 2/3", "a"); go("funded"); } },
    deliver: { label: "B delivers", role: "payee", run() { sim.t += 6; log("Agent B delivers · review window opens (1h)"); go("delivered", "e-fd"); } },
    release: { label: "A releases", role: "payer", run() { sim.t += 1; log("A releases → B gets <b>0.99 HYPE</b>, 0.01 fee", "ok"); go("released", sim.state === "funded" ? "e-fd" : "e-dr"); } },
    wait: { label: "⏱ review passes", role: null, run() { sim.t += 1; sim.reviewOver = true; log("Review window closed with no dispute"); renderActions(); } },
    claim: { label: "Anyone claims", role: null, run() { log("claim() → B gets <b>0.99 HYPE</b>, 0.01 fee", "ok"); go("released", "e-dr"); } },
    cancel: { label: "B cancels", role: "payee", run() { sim.t += 1; log("B cancels → A refunded <b>1 HYPE</b>, no fee", "bad"); go("refunded", "e-fr"); } },
    late: { label: "⏱ deadline passes", role: null, run() { sim.t += 25; sim.deadlinePassed = true; log("Delivery deadline passed, nothing delivered"); renderActions(); } },
    reclaim: { label: "A reclaims", role: "payer", run() { log("A reclaims → refunded <b>1 HYPE</b>, no fee", "bad"); go("refunded", "e-fr"); } },
    disputeA: { label: "A disputes", role: "payer", run() { sim.t += 1; log("A disputes · arbiters take over"); go("disputed", sim.state === "delivered" ? "e-dd" : "e-fx"); } },
    disputeB: { label: "B disputes", role: "payee", run() { sim.t += 1; log("B disputes · arbiters take over"); go("disputed", sim.state === "delivered" ? "e-dd" : "e-fx"); } },
    voteYes: { label: "Arbiter votes ✓ pay B", role: "arb", run() { sim.t += 2; sim.votes.yes++; log(`Arbiter votes pay B (${sim.votes.yes}/2)`); if (sim.votes.yes >= 2) { log("Threshold reached → B paid <b>0.99 HYPE</b>", "ok"); go("released", "e-xr"); } else renderActions(); } },
    voteNo: { label: "Arbiter votes ✗ refund A", role: "arb", run() { sim.t += 2; sim.votes.no++; log(`Arbiter votes refund A (${sim.votes.no}/2)`); if (sim.votes.no >= 2) { log("Threshold reached → A refunded <b>1 HYPE</b>", "bad"); go("refunded", "e-xf"); } else renderActions(); } },
    expire: { label: "⏱ 30 days, no verdict", role: null, run() { sim.t += 720; log("No verdict in 30 days → expireDispute refunds A", "bad"); go("refunded", "e-xf"); } },
  };
  const available = () => {
    switch (sim.state) {
      case "start": return ["create"];
      case "funded": return sim.deadlinePassed ? ["reclaim", "release", "disputeA", "disputeB", "cancel"] : ["deliver", "release", "cancel", "disputeB", "late"];
      case "delivered": return sim.reviewOver ? ["claim", "release", "cancel"] : ["release", "disputeA", "disputeB", "wait"];
      case "disputed": return ["voteYes", "voteNo", "expire"];
      default: return [];
    }
  };
  const renderActions = () => {
    const box = $("#simActions");
    box.innerHTML = "";
    const list = available();
    if (!list.length) box.innerHTML = '<span class="lbl" style="text-transform:none;letter-spacing:.02em">Settled. Hit reset to try another path.</span>';
    list.forEach((k, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn sm" + (i === 0 ? " dark" : "");
      b.textContent = A[k].label;
      b.addEventListener("mouseenter", () => hlRole(A[k].role));
      b.addEventListener("mouseleave", () => hlRole(null));
      b.addEventListener("click", () => { hlRole(A[k].role); A[k].run(); });
      box.append(b);
    });
  };
  const resetSim = () => {
    Object.assign(sim, { state: "start", t: 0, deadlinePassed: false, reviewOver: false, votes: { yes: 0, no: 0 }, edges: [] });
    $("#simLog").innerHTML = "";
    log("Agent A wants a job done by agent B.", "t");
    go("start");
  };
  $("#simReset").addEventListener("click", resetSim);
  resetSim();
})();
