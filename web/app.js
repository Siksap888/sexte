const { CONFIG, toast } = window.SEXTE;
const C = __CONTRACTS__;
const ZERO = "0x0000000000000000000000000000000000000000";
const ESC_STATUS = ["None", "Funded", "Delivered", "Disputed", "Released", "Refunded"];
const BLK_KIND = ["None", "Swap", "Schedule", "Stream", "Milestones"];
const BLK_STATUS = ["None", "Open", "Done", "Cancelled"];
const $ = (s) => document.querySelector(s);
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || "");
const short = (a) => a.slice(0, 6) + "…" + a.slice(-4);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let v = null;
const viem = async () => (v ||= await import("https://cdn.jsdelivr.net/npm/viem@2.21.55/+esm"));

const S = { net: "testnet", eth: null, account: null, chainId: null, wallet: null, pubs: {}, tab: "escrow" };
const net = () => CONFIG.networks[S.net];
const addrs = () => window.SEXTE.addresses(S.net);
const ready = () => isAddr(addrs().escrow) && isAddr(addrs().blocks);
const chainDef = () => ({
  id: net().id,
  name: net().name,
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: [net().rpc] } },
  blockExplorers: { default: { name: "Explorer", url: net().explorer } },
});
const pub = async () => {
  const x = await viem();
  return (S.pubs[S.net] ||= x.createPublicClient({ chain: chainDef(), transport: x.http(net().rpc) }));
};
const txLink = (h) => `<a href="${net().explorer}/tx/${h}" target="_blank" rel="noopener">view tx ↗</a>`;
const addrLink = (a) => `<a href="${net().explorer}/address/${a}" target="_blank" rel="noopener">${short(a)}</a>`;

// ------------------------------------------------------------ wallet
// EIP-6963 multi-wallet discovery: every injected wallet (Phantom, MetaMask,
// Rabby, Coinbase, OKX, Rainbow, Trust, Backpack…) announces itself.
const providers = [];
let restored = false;
addEventListener("eip6963:announceProvider", (e) => {
  const d = e.detail;
  if (d?.info?.uuid && d.provider && !providers.some((p) => p.info.uuid === d.info.uuid)) { providers.push(d); renderWallets(); tryRestore(); }
});
dispatchEvent(new Event("eip6963:requestProvider"));
const KNOWN = [
  { rdns: "app.phantom", name: "Phantom", url: "https://phantom.com/download", d: "phantom.com", c: "#ab9ff2", deep: (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(u)}` },
  { rdns: "io.metamask", name: "MetaMask", url: "https://metamask.io/download/", d: "metamask.io", c: "#f6851b", deep: (u) => `https://metamask.app.link/dapp/${u.replace(/^https?:\/\//, "")}` },
  { rdns: "io.rabby", name: "Rabby", url: "https://rabby.io/", d: "rabby.io", c: "#7084ff" },
  { rdns: "com.coinbase.wallet", name: "Coinbase Wallet", url: "https://www.coinbase.com/wallet/downloads", d: "wallet.coinbase.com", c: "#0052ff", deep: (u) => `https://go.cb-w.com/dapp?cb_url=${encodeURIComponent(u)}` },
  { rdns: "com.okex.wallet", name: "OKX Wallet", url: "https://www.okx.com/web3", d: "okx.com", c: "#e8e8e8" },
  { rdns: "me.rainbow", name: "Rainbow", url: "https://rainbow.me/download", d: "rainbow.me", c: "#ff8a3d" },
  { rdns: "com.trustwallet.app", name: "Trust Wallet", url: "https://trustwallet.com/download", d: "trustwallet.com", c: "#3375bb", deep: (u) => `https://link.trustwallet.com/open_url?coin_id=60&url=${encodeURIComponent(u)}` },
  { rdns: "app.backpack", name: "Backpack", url: "https://backpack.app/download", d: "backpack.app", c: "#e33e3f" },
];
const LS = "sexte.wallet";
const isMobile = () => matchMedia("(pointer:coarse)").matches && !providers.length && !window.ethereum;
const provider = () => S.eth || providers[0]?.provider || window.ethereum;

function modal() {
  let m = document.getElementById("wModal");
  if (m) return m;
  m = document.createElement("div");
  m.id = "wModal";
  m.innerHTML = `<div class="wm-back" data-close></div>
  <div class="wm-card" role="dialog" aria-modal="true" aria-label="Connect a wallet">
    <div class="wm-h"><span>Connect a wallet</span><button class="wm-x" data-close aria-label="Close">✕</button></div>
    <div class="wm-acct" hidden></div>
    <div class="wm-sub">Detected</div><div class="wm-list" id="wmFound"></div>
    <div class="wm-sub">More wallets</div><div class="wm-list" id="wmMore"></div>
    <p class="wm-foot">Sexte never sees your keys. Your wallet signs every transaction. Elysium ${esc(net().name.includes("Main") ? "mainnet" : "testnet")} is added for you on the first transaction.</p>
  </div>`;
  document.body.appendChild(m);
  m.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) return closeModal();
    const b = e.target.closest("[data-uuid]");
    if (b) return pick(providers.find((p) => p.info.uuid === b.dataset.uuid));
    if (e.target.closest("[data-legacy]")) return pick({ info: { name: "Browser wallet", rdns: "legacy", uuid: "legacy" }, provider: window.ethereum });
    if (e.target.closest("[data-disc]")) return disconnect();
  });
  addEventListener("keydown", (e) => e.key === "Escape" && closeModal());
  return m;
}
const mono = (name, c) => `<i style="--c:${c || "var(--acc)"}">${esc(name[0])}</i>`;
const ico = (src, name, c) => (src ? `<span class="wm-ic" data-n="${esc(name[0])}" data-c="${c || ""}"><img src="${esc(src)}" alt=""></span>` : mono(name, c));
// a logo that fails to load falls back to the monogram
addEventListener("error", (e) => {
  const box = e.target?.parentNode;
  if (e.target?.tagName === "IMG" && box?.classList?.contains("wm-ic")) box.outerHTML = mono(box.dataset.n, box.dataset.c);
}, true);
const favicon = (d) => `https://www.google.com/s2/favicons?domain=${d}&sz=128`;
function renderWallets() {
  const m = document.getElementById("wModal");
  if (!m) return;
  const found = providers.map((p) => `<button class="wm-w" data-uuid="${esc(p.info.uuid)}">${ico(p.info.icon, p.info.name)}<span>${esc(p.info.name)}</span><em>${S.eth === p.provider && S.account ? "connected" : "detected"}</em></button>`);
  if (!providers.length && window.ethereum) found.push(`<button class="wm-w" data-legacy>${ico(null, "Browser wallet")}<span>Browser wallet</span><em>detected</em></button>`);
  m.querySelector("#wmFound").innerHTML = found.join("") || `<div class="wm-none">No wallet extension found in this browser.</div>`;
  const have = new Set(providers.map((p) => p.info.rdns));
  const here = location.href;
  m.querySelector("#wmMore").innerHTML = KNOWN.filter((k) => !have.has(k.rdns)).map((k) => {
    const href = isMobile() && k.deep ? k.deep(here) : k.url;
    return `<a class="wm-w" href="${esc(href)}" target="_blank" rel="noopener">${ico(k.d ? favicon(k.d) : null, k.name, k.c)}<span>${esc(k.name)}</span><em>${isMobile() && k.deep ? "open app" : "install"} ↗</em></a>`;
  }).join("");
  const acct = m.querySelector(".wm-acct");
  acct.hidden = !S.account;
  if (S.account) acct.innerHTML = `<div><b>${esc(S.walletName || "Wallet")}</b><span>${short(S.account)}</span></div><div style="display:flex;gap:6px"><button class="btn sm" data-copy="${S.account}">Copy</button><button class="btn sm" data-disc>Disconnect</button></div>`;
}
function openModal() { const m = modal(); renderWallets(); dispatchEvent(new Event("eip6963:requestProvider")); requestAnimationFrame(() => m.classList.add("on")); }
function closeModal() { document.getElementById("wModal")?.classList.remove("on"); }

function status() {
  document.querySelectorAll("[data-wallet]").forEach((b) => {
    b.classList.toggle("is-on", !!S.account);
    b.textContent = S.account ? short(S.account) : b.id === "appConnect" ? "Connect wallet" : "Connect";
  });
  const want = net().id;
  $("#appStatus").innerHTML = !S.account
    ? `Wallet not connected · ${esc(net().name)}`
    : S.chainId === want
      ? `<span style="color:var(--ok)">●</span> ${esc(net().name)} · ${esc(S.walletName || "")} ${short(S.account)}`
      : `<span style="color:var(--bad)">●</span> ${esc(S.walletName || "Wallet")} on another network · it will switch to ${esc(net().name)} on your first transaction`;
  $("#deployPanel").hidden = ready();
  document.querySelectorAll("[data-needs-deploy]").forEach((b) => (b.disabled = !ready()));
  renderWallets();
}

function bind(eth) {
  if (S._bound === eth) return;
  S._bound = eth;
  eth.on?.("accountsChanged", async (l) => { const x = await viem(); S.account = l[0] ? x.getAddress(l[0]) : null; if (!S.account) localStorage.removeItem(LS); status(); });
  eth.on?.("chainChanged", (c) => { S.chainId = parseInt(c, 16); status(); });
}

async function pick(d, silent) {
  if (!d?.provider) return;
  try {
    const x = await viem();
    const eth = d.provider;
    const list = await eth.request({ method: silent ? "eth_accounts" : "eth_requestAccounts" });
    if (!list?.[0]) return;
    S.eth = eth; S.walletName = d.info.name;
    S.account = x.getAddress(list[0]);
    S.chainId = parseInt(await eth.request({ method: "eth_chainId" }), 16);
    try { localStorage.setItem(LS, d.info.rdns || d.info.name); } catch {}
    bind(eth);
    status();
    if (!silent) { closeModal(); toast(`${d.info.name} connected · ${short(S.account)}`); }
  } catch (e) {
    if (!silent) toast(d.info.name + ": " + (e?.shortMessage || e?.message || "cancelled").slice(0, 80));
  }
}
function tryRestore() {
  if (restored || S.account) return;
  let want; try { want = localStorage.getItem(LS); } catch {}
  if (!want) return;
  const d = providers.find((p) => p.info.rdns === want || p.info.name === want);
  if (d) { restored = true; pick(d, true); }
}
setTimeout(() => { if (!restored && !S.account && window.ethereum) { let w; try { w = localStorage.getItem(LS); } catch {} if (w === "legacy") pick({ info: { name: "Browser wallet", rdns: "legacy" }, provider: window.ethereum }, true); } }, 600);
async function disconnect() {
  try { await S.eth?.request?.({ method: "wallet_revokePermissions", params: [{ eth_accounts: {} }] }); } catch {}
  S.account = null; S.eth = null; S.wallet = null; S.walletName = null;
  try { localStorage.removeItem(LS); } catch {}
  status(); closeModal(); toast("Wallet disconnected");
}
async function connect() {
  if (providers.length === 1 && !S.account) return pick(providers[0]);
  openModal();
  return new Promise((r) => { const t = setInterval(() => { if (S.account || !document.getElementById("wModal")?.classList.contains("on")) { clearInterval(t); r(); } }, 200); });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-wallet]");
  if (b) { e.preventDefault(); openModal(); }
  const c = e.target.closest("#wModal [data-copy]");
  if (c) { navigator.clipboard?.writeText(c.dataset.copy); toast("Address copied"); }
});

async function ensure() {
  if (!S.account) await connect();
  if (!S.account) throw new Error("connect a wallet first");
  const x = await viem();
  if (S.chainId !== net().id) {
    try {
      await S.eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + net().id.toString(16) }] });
    } catch (e) {
      if (e?.code === 4902 || /unrecognized|not added|unknown chain/i.test(e?.message || "")) await window.SEXTE.addChain(S.net, S.eth);
      else throw e;
    }
    S.chainId = parseInt(await S.eth.request({ method: "eth_chainId" }), 16);
    status();
    if (S.chainId !== net().id) throw new Error("switch your wallet to " + net().name);
  }
  S.wallet = x.createWalletClient({ account: S.account, chain: chainDef(), transport: x.custom(S.eth) });
  return x;
}

function explain(e) {
  try {
    const raw = e?.walk?.((y) => typeof y?.data === "string")?.data;
    if (raw && v) {
      for (const abi of [C.SexteEscrow.abi, C.SexteBlocks.abi]) {
        try {
          const d = v.decodeErrorResult({ abi, data: raw });
          return d.errorName + (d.args?.length ? `(${d.args.join(", ")})` : "");
        } catch {}
      }
    }
  } catch {}
  return (e?.shortMessage || e?.message || String(e)).split("\n")[0];
}

async function run(out, label, fn) {
  out.innerHTML = `${esc(label)}: confirm in your wallet…`;
  const hash = await fn();
  out.innerHTML = `${esc(label)} sent · ${txLink(hash)}`;
  const r = await (await pub()).waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(label + " reverted");
  return { hash, r };
}

// ------------------------------------------------------------ deploy from the browser
async function deploy() {
  const out = $("#deployOut");
  try {
    const x = await ensure();
    const owner = S.account;
    const fee = 100n;
    const p = await pub();
    const step = async (name, abi, bytecode, args) => {
      const { hash, r } = await run(out, "Deploying " + name, () => S.wallet.deployContract({ abi, bytecode, args }));
      if (!r.contractAddress) throw new Error(name + " has no address in " + hash);
      return r.contractAddress;
    };
    const vault = await step("FeeVault", C.FeeVault.abi, C.FeeVault.bytecode, [owner]);
    const escrow = await step("SexteEscrow", C.SexteEscrow.abi, C.SexteEscrow.bytecode, [owner, vault, fee]);
    const blocks = await step("SexteBlocks", C.SexteBlocks.abi, C.SexteBlocks.bytecode, [owner, vault, fee]);
    const code = await p.getCode({ address: blocks });
    if (!code || code === "0x") throw new Error("deployment not visible yet, reload in a minute");
    const a = { vault, escrow, blocks };
    window.SEXTE.save(S.net, a);
    window.SEXTE.showAddr();
    out.innerHTML = `<span class="ok">Deployed on ${esc(net().name)}.</span><br>vault ${addrLink(vault)} · escrow ${addrLink(escrow)} · blocks ${addrLink(blocks)}<br>Paste into CONFIG.deployments.${S.net}: { escrow: "${escrow}", blocks: "${blocks}", vault: "${vault}" }`;
    toast("Sexte is live on " + net().name);
    status();
    void x;
  } catch (e) {
    out.innerHTML = `<span class="bad">Failed:</span> ${esc(explain(e))}`;
  }
}

function useAddresses() {
  const escrow = prompt("SexteEscrow address");
  if (!escrow) return;
  const blocks = prompt("SexteBlocks address");
  if (!isAddr(escrow) || !isAddr(blocks)) return toast("Those aren't addresses");
  window.SEXTE.save(S.net, { escrow, blocks, vault: "" });
  window.SEXTE.showAddr();
  status();
}

// ------------------------------------------------------------ forms
const F = (id, label, attrs = "") => `<div class="f"><label for="${id}">${label}</label><input id="${id}" ${attrs}/></div>`;
const TERMS = `<div class="f"><label for="xTerms">Terms (stored as a hash)</label><textarea id="xTerms" placeholder="What both sides agreed to"></textarea></div>`;
const TOKEN = F("xToken", "Token", 'placeholder="HYPE (empty) or 0x… ERC-20"');
const TABS = {
  escrow: {
    title: "Escrow",
    desc: "Lock a payment for a job. Released by you, by silence after delivery, or by arbiters.",
    html: `${F("xPayee", "Payee", 'placeholder="0x…"')}<div class="r2">${F("xAmount", "Amount", 'inputmode="decimal" placeholder="0.5"')}${TOKEN}</div>
      <div class="r2">${F("xDeliver", "Deliver within (hours)", 'type="number" min="0.01" step="0.01" value="24"')}${F("xReview", "Review window (hours)", 'type="number" min="0" step="0.01" value="1"')}</div>
      ${F("xArbs", "Arbiters (optional, comma separated)", 'placeholder="0x…, 0x…, 0x…"')}${TERMS}`,
    btn: "Lock & open",
  },
  swap: {
    title: "Swap",
    desc: "Lock what you give, name what you want. The taker's leg and yours settle in one transaction.",
    html: `<div class="r2">${F("xAmount", "You give", 'inputmode="decimal" placeholder="1"')}${TOKEN}</div>
      <div class="r2">${F("xWant", "You want", 'inputmode="decimal" placeholder="100"')}${F("xWantToken", "Want token", 'placeholder="HYPE (empty) or 0x…"')}</div>
      <div class="r2">${F("xTaker", "Only this taker (optional)", 'placeholder="0x… or empty for anyone"')}${F("xExpiry", "Expires in (hours)", 'type="number" min="0.1" step="0.1" value="24"')}</div>${TERMS}`,
    btn: "Open swap",
  },
  schedule: {
    title: "Schedule",
    desc: "A payment that unlocks at a set time. Anyone can push it to the payee after that.",
    html: `${F("xPayee", "Payee", 'placeholder="0x…"')}<div class="r2">${F("xAmount", "Amount", 'inputmode="decimal" placeholder="1"')}${TOKEN}</div>
      ${F("xUnlock", "Unlocks at", 'type="datetime-local"')}${TERMS}`,
    btn: "Lock & schedule",
  },
  split: {
    title: "Split",
    desc: "Pay up to 20 wallets in one call. Percentages must add up to 100.",
    html: `<div class="r2">${F("xAmount", "Total", 'inputmode="decimal" placeholder="1"')}${TOKEN}</div>
      <div class="f"><label for="xSplit">Recipients (one per line: address, percent)</label><textarea id="xSplit" placeholder="0xabc…, 50&#10;0xdef…, 30&#10;0x123…, 20" style="min-height:110px"></textarea></div>${TERMS}`,
    btn: "Pay split",
  },
  stream: {
    title: "Stream",
    desc: "Funds unlock every second between start and end. The payee withdraws whenever.",
    html: `${F("xPayee", "Payee", 'placeholder="0x…"')}<div class="r2">${F("xAmount", "Amount", 'inputmode="decimal" placeholder="10"')}${TOKEN}</div>
      <div class="r2">${F("xStartIn", "Starts in (hours)", 'type="number" min="0" step="0.01" value="0"')}${F("xDur", "Lasts (hours)", 'type="number" min="0.01" step="0.01" value="168"')}</div>
      <div class="f"><label for="xCancel">Can you stop it?</label><select id="xCancel"><option value="1">Yes, I can cancel and get the rest back</option><option value="0">No, it runs to the end</option></select></div>${TERMS}`,
    btn: "Start stream",
  },
  milestones: {
    title: "Milestones",
    desc: "Lock the full budget, release it step by step. The approver (you by default) unlocks each step.",
    html: `${F("xPayee", "Payee", 'placeholder="0x…"')}<div class="r2">${F("xSteps", "Step amounts (comma separated)", 'placeholder="0.2, 0.3, 0.5"')}${TOKEN}</div>
      <div class="r2">${F("xApprover", "Approver (optional)", 'placeholder="0x… or empty for you"')}${F("xDeadline", "Deadline (days)", 'type="number" min="0.1" step="0.1" value="30"')}</div>${TERMS}`,
    btn: "Lock milestones",
  },
};

function renderTabs() {
  $("#appTabs").innerHTML = Object.entries(TABS)
    .map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === S.tab ? "on" : ""}">${t.title}</button>`)
    .join("");
  document.querySelectorAll("#appTabs button").forEach((b) => b.addEventListener("click", () => { S.tab = b.dataset.tab; renderTabs(); renderForm(); }));
}
function renderForm() {
  const t = TABS[S.tab];
  $("#formCard").innerHTML = `<h3>${t.title}</h3><p class="desc">${t.desc}</p><form id="xForm" autocomplete="off">${t.html}<button class="btn sky" type="submit" data-needs-deploy>${t.btn}</button><div class="out" id="xOut"></div></form>`;
  $("#xForm").addEventListener("submit", (e) => { e.preventDefault(); submit(); });
  status();
}

const val = (id) => ($("#" + id)?.value || "").trim();
const now = () => Math.floor(Date.now() / 1000);
async function tokenInfo(x, token) {
  if (!token) return { addr: ZERO, dec: 18 };
  if (!isAddr(token)) throw new Error("token is not an address");
  const dec = Number(await (await pub()).readContract({ address: token, abi: x.erc20Abi, functionName: "decimals" }));
  return { addr: x.getAddress(token), dec };
}
async function approveIfNeeded(x, out, token, spender, amount) {
  if (token === ZERO) return;
  const p = await pub();
  const al = await p.readContract({ address: token, abi: x.erc20Abi, functionName: "allowance", args: [S.account, spender] });
  if (al < amount) await run(out, "Approve", () => S.wallet.writeContract({ address: token, abi: x.erc20Abi, functionName: "approve", args: [spender, amount] }));
}
const parse = (x, s, dec, name) => {
  const n = x.parseUnits(String(s).replace(",", "."), dec);
  if (n <= 0n) throw new Error(name + " must be above 0");
  return n;
};
const need = (a, name) => {
  if (!isAddr(a)) throw new Error(name + " is not an address");
  return a;
};

async function submit() {
  const out = $("#xOut");
  if (!ready()) return (out.textContent = "Deploy Sexte on this network first (panel above).");
  try {
    const x = await ensure();
    const A = addrs();
    const terms = x.keccak256(x.toHex(val("xTerms") || "-"));
    const tk = await tokenInfo(x, val("xToken"));
    const valueIf = (n) => (tk.addr === ZERO ? n : 0n);
    let res, idFrom;
    if (S.tab === "escrow") {
      const amount = parse(x, val("xAmount"), tk.dec, "amount");
      const arbiters = val("xArbs").split(",").map((s) => s.trim()).filter(Boolean).map((a) => x.getAddress(need(a, "arbiter")));
      const t = {
        payee: x.getAddress(need(val("xPayee"), "payee")), token: tk.addr, amount,
        deliverBy: BigInt(now() + Math.round(Number(val("xDeliver")) * 3600)),
        reviewPeriod: Math.round(Number(val("xReview")) * 3600),
        threshold: arbiters.length ? Math.floor(arbiters.length / 2) + 1 : 0, arbiters, termsHash: terms,
      };
      await approveIfNeeded(x, out, tk.addr, A.escrow, amount);
      res = await run(out, "Escrow", () => S.wallet.writeContract({ address: A.escrow, abi: C.SexteEscrow.abi, functionName: "create", args: [t], value: valueIf(amount) }));
      idFrom = ["escrow", "Created"];
    } else if (S.tab === "swap") {
      const amount = parse(x, val("xAmount"), tk.dec, "amount");
      const want = await tokenInfo(x, val("xWantToken"));
      const wantAmount = parse(x, val("xWant"), want.dec, "want");
      const taker = val("xTaker") ? x.getAddress(need(val("xTaker"), "taker")) : ZERO;
      await approveIfNeeded(x, out, tk.addr, A.blocks, amount);
      res = await run(out, "Swap", () => S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "openSwap", args: [tk.addr, amount, want.addr, wantAmount, taker, BigInt(now() + Math.round(Number(val("xExpiry")) * 3600)), terms], value: valueIf(amount) }));
      idFrom = ["blocks", "Opened"];
    } else if (S.tab === "schedule") {
      const amount = parse(x, val("xAmount"), tk.dec, "amount");
      const at = Math.floor(new Date(val("xUnlock")).getTime() / 1000);
      if (!at || at <= now()) throw new Error("pick an unlock time in the future");
      await approveIfNeeded(x, out, tk.addr, A.blocks, amount);
      res = await run(out, "Schedule", () => S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "openSchedule", args: [x.getAddress(need(val("xPayee"), "payee")), tk.addr, amount, BigInt(at), terms], value: valueIf(amount) }));
      idFrom = ["blocks", "Opened"];
    } else if (S.tab === "split") {
      const amount = parse(x, val("xAmount"), tk.dec, "amount");
      const rows = val("xSplit").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => l.split(/[,;\s]+/));
      const to = rows.map((r) => x.getAddress(need(r[0], "recipient")));
      const shares = rows.map((r) => Math.round(Number(r[1]) * 100));
      if (shares.reduce((a, b) => a + b, 0) !== 10000) throw new Error("percentages must add up to 100");
      await approveIfNeeded(x, out, tk.addr, A.blocks, amount);
      res = await run(out, "Split", () => S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "split", args: [tk.addr, amount, to, shares, terms], value: valueIf(amount) }));
      out.innerHTML = `<span class="ok">Paid ${to.length} wallets.</span> ${txLink(res.hash)}`;
      return toast("Split paid");
    } else if (S.tab === "stream") {
      const amount = parse(x, val("xAmount"), tk.dec, "amount");
      const start = now() + Math.round(Number(val("xStartIn")) * 3600) + 30;
      const end = start + Math.round(Number(val("xDur")) * 3600);
      await approveIfNeeded(x, out, tk.addr, A.blocks, amount);
      res = await run(out, "Stream", () => S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "openStream", args: [x.getAddress(need(val("xPayee"), "payee")), tk.addr, amount, BigInt(start), BigInt(end), val("xCancel") === "1", terms], value: valueIf(amount) }));
      idFrom = ["blocks", "Opened"];
    } else if (S.tab === "milestones") {
      const steps = val("xSteps").split(",").map((s) => s.trim()).filter(Boolean).map((s) => parse(x, s, tk.dec, "step"));
      if (!steps.length) throw new Error("add at least one step amount");
      const total = steps.reduce((a, b) => a + b, 0n);
      const approver = val("xApprover") ? x.getAddress(need(val("xApprover"), "approver")) : ZERO;
      await approveIfNeeded(x, out, tk.addr, A.blocks, total);
      res = await run(out, "Milestones", () => S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "openMilestones", args: [x.getAddress(need(val("xPayee"), "payee")), tk.addr, steps, approver, BigInt(now() + Math.round(Number(val("xDeadline")) * 86400)), terms], value: valueIf(total) }));
      idFrom = ["blocks", "Opened"];
    }
    const [which, ev] = idFrom;
    const abi = which === "escrow" ? C.SexteEscrow.abi : C.SexteBlocks.abi;
    const [log] = x.parseEventLogs({ abi, eventName: ev, logs: res.r.logs });
    const id = log?.args?.id;
    out.innerHTML = `<span class="ok">Done.</span> ${which === "escrow" ? "Escrow" : "Deal"} <b>#${id}</b> is open · ${txLink(res.hash)}`;
    toast(`#${id} opened`);
    $("#lkKind").value = which;
    $("#lkId").value = String(id);
    load();
  } catch (e) {
    out.innerHTML = `<span class="bad">Failed:</span> ${esc(explain(e))}`;
  }
}

// ------------------------------------------------------------ lookup + actions
const fmtTime = (t) => (t && t > 0n ? new Date(Number(t) * 1000).toLocaleString() : "—");
async function amountStr(x, token, amount) {
  if (token === ZERO) return x.formatEther(amount) + " HYPE";
  try {
    const p = await pub();
    const [d, s] = await Promise.all([p.readContract({ address: token, abi: x.erc20Abi, functionName: "decimals" }), p.readContract({ address: token, abi: x.erc20Abi, functionName: "symbol" })]);
    return x.formatUnits(amount, d) + " " + s;
  } catch {
    return amount.toString() + " units";
  }
}

async function load(note = "") {
  const out = $("#lkOut"), info = $("#lkInfo"), acts = $("#lkActs");
  info.replaceChildren(); acts.replaceChildren(); $("#lkProof").hidden = true;
  if (!ready()) return (out.textContent = "Deploy Sexte on this network first.");
  const id = val("lkId");
  if (!id) return;
  try {
    const x = await viem();
    const p = await pub();
    const A = addrs();
    const me = (S.account || "").toLowerCase();
    const rows = [], buttons = [];
    const ts = BigInt(now());
    if ($("#lkKind").value === "escrow") {
      const [a, arbs] = await Promise.all([
        p.readContract({ address: A.escrow, abi: C.SexteEscrow.abi, functionName: "get", args: [BigInt(id)] }),
        p.readContract({ address: A.escrow, abi: C.SexteEscrow.abi, functionName: "arbitersOf", args: [BigInt(id)] }),
      ]);
      if (a.status === 0) throw new Error("escrow #" + id + " does not exist");
      const st = ESC_STATUS[a.status];
      rows.push(["Status", st], ["Payer", a.payer], ["Payee", a.payee], ["Amount", await amountStr(x, a.token, a.amount)], ["Deliver by", fmtTime(a.deliverBy)], ["Review ends", fmtTime(a.reviewEnds)], ["Arbiters", arbs.length ? `${a.threshold} of ${arbs.length}` : "none"], ["Votes", `${a.releaseVotes} pay · ${a.refundVotes} refund`], ["Fee", Number(a.feeBps) / 100 + "%"]);
      const payer = a.payer.toLowerCase() === me, payee = a.payee.toLowerCase() === me, arb = arbs.some((y) => y.toLowerCase() === me);
      const E = (fn, label, args = [BigInt(id)]) => buttons.push([label, () => S.wallet.writeContract({ address: A.escrow, abi: C.SexteEscrow.abi, functionName: fn, args: typeof args === "function" ? args() : args })]);
      if (st === "Funded") {
        if (payee && ts <= a.deliverBy) { $("#lkProof").hidden = false; E("deliver", "Deliver", () => [BigInt(id), x.keccak256(x.toHex(val("lkProofIn") || "delivered"))]); }
        if (payer) E("release", "Release payment");
        if (payee) E("cancel", "Cancel & refund");
        if (payer && ts > a.deliverBy) E("reclaim", "Reclaim");
        if (a.threshold > 0 && (payee || (payer && ts > a.deliverBy))) E("dispute", "Dispute");
      } else if (st === "Delivered") {
        if (payer) E("release", "Release payment");
        if (payee) E("cancel", "Cancel & refund");
        if (ts >= a.reviewEnds) E("claim", "Claim for payee");
        else if (a.threshold > 0 && (payer || payee)) E("dispute", "Dispute");
      } else if (st === "Disputed") {
        if (arb) { E("vote", "Vote: pay payee", [BigInt(id), true]); E("vote", "Vote: refund payer", [BigInt(id), false]); }
        if (ts >= a.disputedAt + 2592000n) E("expireDispute", "Expire dispute");
      }
    } else {
      const [d, steps, streamed] = await Promise.all([
        p.readContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "get", args: [BigInt(id)] }),
        p.readContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "stepsOf", args: [BigInt(id)] }),
        p.readContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "streamed", args: [BigInt(id)] }),
      ]);
      if (d.kind === 0) throw new Error("deal #" + id + " does not exist");
      const kind = BLK_KIND[d.kind], st = BLK_STATUS[d.status];
      rows.push(["Block", kind], ["Status", st], ["Payer", d.payer], [kind === "Swap" ? "Taker" : "Payee", d.payee === ZERO ? "anyone" : d.payee], ["Locked", await amountStr(x, d.token, d.amount)]);
      const payer = d.payer.toLowerCase() === me, payee = d.payee.toLowerCase() === me;
      const B = (fn, label, value = 0n) => buttons.push([label, () => S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: fn, args: [BigInt(id)], value })]);
      if (kind === "Swap") {
        rows.push(["Wants", await amountStr(x, d.wantToken, d.wantAmount)], ["Expires", fmtTime(d.end)]);
        if (st === "Open") {
          if (!payer && (d.payee === ZERO || payee) && ts <= d.end) buttons.push(["Take swap", async () => {
            await approveIfNeeded(x, out, d.wantToken, A.blocks, d.wantAmount);
            return S.wallet.writeContract({ address: A.blocks, abi: C.SexteBlocks.abi, functionName: "takeSwap", args: [BigInt(id)], value: d.wantToken === ZERO ? d.wantAmount : 0n });
          }]);
          if (payer) B("cancelSwap", "Cancel swap");
        }
      } else if (kind === "Schedule") {
        rows.push(["Unlocks", fmtTime(d.start)]);
        if (st === "Open" && ts >= d.start) B("releaseSchedule", "Release to payee");
      } else if (kind === "Stream") {
        rows.push(["Start", fmtTime(d.start)], ["End", fmtTime(d.end)], ["Unlocked", await amountStr(x, d.token, streamed)], ["Withdrawn", await amountStr(x, d.token, d.paid)], ["Cancelable", d.cancelable ? "yes" : "no"]);
        if (st === "Open" && streamed > d.paid) B("withdrawStream", "Withdraw to payee");
        if (st === "Open" && payer && d.cancelable) B("cancelStream", "Cancel stream");
      } else if (kind === "Milestones") {
        rows.push(["Steps", `${d.step} of ${steps.length} released`], ["Approver", d.approver], ["Deadline", fmtTime(d.end)]);
        if (st === "Open" && (payer || d.approver.toLowerCase() === me)) B("approveStep", "Release next step");
        if (st === "Open" && (payee || (payer && ts > d.end))) B("refundMilestones", "Refund the rest");
      }
    }
    info.replaceChildren(...rows.flatMap(([k, val2]) => { const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = val2; return [dt, dd]; }));
    const msg = !S.account ? "Connect your wallet to act on this deal." : buttons.length ? "" : "Nothing for this wallet to do right now.";
    out.innerHTML = note ? note + (msg ? "<br>" + esc(msg) : "") : esc(msg);
    buttons.forEach(([label, fn], i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn sm" + (i === 0 ? " sky" : "");
      b.textContent = label;
      b.onclick = async () => {
        try { await ensure(); const { hash } = await run(out, label, fn); toast(label + " confirmed"); load(`<span class="ok">${esc(label)} confirmed.</span> ${txLink(hash)}`); }
        catch (e) { out.innerHTML = `<span class="bad">Failed:</span> ${esc(explain(e))}`; }
      };
      acts.append(b);
    });
  } catch (e) {
    out.innerHTML = `<span class="bad">Failed:</span> ${esc(explain(e))}`;
  }
}

// ------------------------------------------------------------ wire up
document.querySelectorAll("#netSeg button").forEach((b) =>
  b.addEventListener("click", () => {
    S.net = b.dataset.net;
    document.querySelectorAll("#netSeg button").forEach((y) => y.classList.toggle("on", y === b));
    status();
  }),
);
$("#appAdd").addEventListener("click", () => window.SEXTE.addChain(S.net, provider()));
$("#deployBtn").addEventListener("click", deploy);
$("#useAddrBtn").addEventListener("click", useAddresses);
$("#lkBtn").addEventListener("click", load);
$("#lkId").addEventListener("keydown", (e) => e.key === "Enter" && load());
renderTabs();
renderForm();
status();

// ------------------------------------------------------------ Sexte AI (Grok via /api/ai)
const AI = { msgs: [], busy: false };
const BLOCK_NAME = { escrow: "Escrow", swap: "Swap", schedule: "Schedule", split: "Split", stream: "Stream", milestones: "Milestones" };
function fillDraft(d) {
  if (!d || !TABS[d.block]) return;
  location.hash = "#app";
  S.tab = d.block; renderTabs(); renderForm();
  const f = d.fields || {}, set = (id, v) => { const el = $("#" + id); if (el && v !== undefined && v !== null && v !== "") el.value = v; };
  set("xPayee", f.payee); set("xAmount", f.amount); set("xToken", f.token); set("xTerms", f.terms);
  set("xDeliver", f.deliverHours); set("xReview", f.reviewHours); set("xArbs", (f.arbiters || []).join(", "));
  set("xWant", f.want); set("xWantToken", f.wantToken); set("xTaker", f.taker); set("xExpiry", f.expiryHours);
  if (f.unlockAt) { const t = new Date(f.unlockAt); set("xUnlock", new Date(t.getTime() - t.getTimezoneOffset() * 60000).toISOString().slice(0, 16)); }
  set("xSplit", (f.recipients || []).map((r) => `${r.address}, ${r.percent}`).join("\n"));
  set("xStartIn", f.startInHours); set("xDur", f.durationHours); if (typeof f.cancelable === "boolean") set("xCancel", f.cancelable ? "1" : "0");
  set("xSteps", (f.steps || []).join(", ")); set("xApprover", f.approver); set("xDeadline", f.deadlineDays);
  setTimeout(() => $("#formCard")?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
  toast("Draft loaded. Check every field, then sign in your wallet.");
}
function aiUI() {
  const b = document.createElement("button");
  b.id = "aiFab"; b.type = "button"; b.innerHTML = `<span class="ai-dot"></span>Ask Sexte AI`;
  const p = document.createElement("div");
  p.id = "aiPanel"; p.hidden = true;
  p.innerHTML = `<div class="ai-h"><span>Sexte AI <em>· Grok</em></span><button type="button" class="ai-x" aria-label="Close">✕</button></div>
    <div class="ai-log" id="aiLog"><div class="ai-m bot">Describe a deal in plain words and I'll prepare it in the app. Example: <i>"Pay 0x… 2 HYPE when they deliver the logo within 3 days, refund me if they don't."</i><br><small>I never sign anything. You check the form and sign in your wallet.</small></div></div>
    <form class="ai-f" id="aiForm"><textarea id="aiIn" rows="2" maxlength="1200" placeholder="Pay 0x… 1 HYPE when…"></textarea><button class="btn sky sm" type="submit">Send</button></form>`;
  document.body.append(b, p);
  const open = (on) => { p.hidden = !on; b.classList.toggle("on", on); if (on) $("#aiIn").focus(); };
  b.addEventListener("click", () => open(p.hidden));
  p.querySelector(".ai-x").addEventListener("click", () => open(false));
  $("#aiIn").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#aiForm").requestSubmit(); } });
  $("#aiForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = $("#aiIn").value.trim();
    if (!text || AI.busy) return;
    $("#aiIn").value = "";
    AI.msgs.push({ role: "user", content: text });
    add("me", esc(text));
    const wait = add("bot ai-wait", "<span></span><span></span><span></span>");
    AI.busy = true;
    try {
      const r = await fetch("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: AI.msgs }) });
      const j = await r.json().catch(() => ({}));
      wait.remove();
      if (!r.ok || j.error) {
        add("bot err", esc(j.error || (r.status === 404 ? "Sexte AI runs once the site is on Vercel with XAI_API_KEY set." : "Something went wrong, try again.")));
        AI.msgs.pop();
      } else {
        AI.msgs.push({ role: "assistant", content: JSON.stringify({ reply: j.reply, draft: j.draft }) });
        const m = add("bot", esc(j.reply || "").replace(/\n/g, "<br>"));
        if (j.draft) {
          const rows = Object.entries(j.draft.fields).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(Array.isArray(v) ? v.map((x) => (typeof x === "object" ? `${x.address.slice(0, 8)}… ${x.percent}%` : x)).join(", ") : String(v))}</b></div>`).join("");
          const card = document.createElement("div");
          card.className = "ai-draft";
          card.innerHTML = `<div class="ai-dt">${BLOCK_NAME[j.draft.block]} draft</div>${rows || "<div><span>fields</span><b>none yet</b></div>"}<button type="button" class="btn sm">Load into the app →</button>`;
          card.querySelector("button").addEventListener("click", () => { fillDraft(j.draft); if (innerWidth < 760) open(false); });
          m.appendChild(card);
        }
      }
    } catch {
      wait.remove(); AI.msgs.pop();
      add("bot err", "Sexte AI runs once the site is on Vercel with XAI_API_KEY set.");
    }
    AI.busy = false;
  });
  function add(cls, html) {
    const d = document.createElement("div"); d.className = "ai-m " + cls; d.innerHTML = html;
    $("#aiLog").appendChild(d); $("#aiLog").scrollTop = 1e9; return d;
  }
}
aiUI();
window.SEXTE.fillDraft = fillDraft;
