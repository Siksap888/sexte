// ===== Sexte art layer: cosmos, cursor, light, motion =====
(() => {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = matchMedia("(hover:hover) and (pointer:fine)").matches;
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const mouse = { x: innerWidth / 2, y: innerHeight / 2, nx: 0, ny: 0 };
  addEventListener("pointermove", (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.nx = e.clientX / innerWidth - 0.5; mouse.ny = e.clientY / innerHeight - 0.5; }, { passive: true });

  // ---------- split headings into words that rise out of a mask
  $$(".h2, .lanes-cap p").forEach((h) => {
    let i = 0;
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((t) => {
            if (!t) return;
            if (/^\s+$/.test(t)) return frag.appendChild(document.createTextNode(t));
            const w = document.createElement("span"); w.className = "w";
            const s = document.createElement("span"); s.textContent = t; s.style.setProperty("--i", i++);
            w.appendChild(s); frag.appendChild(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeName === "EM") {
          const w = document.createElement("span"); w.className = "w";
          const s = document.createElement("span"); s.style.setProperty("--i", i++);
          n.replaceWith(w); s.appendChild(n); w.appendChild(s);
        } else if (n.nodeType === 1 && n.nodeName !== "BR") walk(n);
      });
    };
    walk(h);
  });
  const cap = document.querySelector(".lanes-cap");
  if (cap) new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && cap.classList.add("in")), { threshold: 0.3 }).observe(cap);

  // ---------- scroll progress
  const prog = document.createElement("div"); prog.id = "prog"; document.body.appendChild(prog);

  // ---------- page curtain
  const cur = document.createElement("div"); cur.id = "curtain";
  cur.innerHTML = '<svg style="color:var(--acc)"><use href="#mark"/></svg>';
  document.body.appendChild(cur);
  let firstPage = true;
  addEventListener("sexte:page", () => {
    if (firstPage || reduce) { firstPage = false; return; }
    cur.classList.remove("go"); void cur.offsetWidth; cur.classList.add("go");
  });

  // ---------- section index (home only)
  const secs = [["top", "Intro"], ["how", "How it works"], ["blocks", "Blocks"], ["agents", "Agents"], ["network", "Network"], ["faq", "FAQ"]].filter(([id]) => document.getElementById(id));
  const idx = document.createElement("nav"); idx.className = "sec-idx"; idx.setAttribute("aria-label", "Sections");
  idx.innerHTML = secs.map(([id, t]) => `<a href="#${id}" data-sec="${id}"><span>${t}</span></a>`).join("");
  document.body.appendChild(idx);
  idx.addEventListener("click", (e) => { const a = e.target.closest("a"); if (!a) return; e.preventDefault(); document.getElementById(a.dataset.sec)?.scrollIntoView({ behavior: "smooth" }); });
  const onHome = () => document.getElementById("page-home")?.classList.contains("on");

  // ---------- cursor
  let dot, ring, rx = mouse.x, ry = mouse.y;
  if (fine && !reduce) {
    document.documentElement.classList.add("cur-on");
    dot = document.createElement("div"); dot.id = "cDot";
    ring = document.createElement("div"); ring.id = "cRing";
    document.body.append(dot, ring);
    document.addEventListener("pointerover", (e) => {
      const t = e.target;
      ring.classList.toggle("txt", !!t.closest("input,textarea,select"));
      ring.classList.toggle("big", !!t.closest("a,button,summary,[data-tilt],.wm-w"));
    });
    document.addEventListener("pointerdown", () => ring.animate([{ transform: ring.style.transform + " scale(.7)" }, { transform: ring.style.transform }], { duration: 350, easing: "cubic-bezier(.2,.7,.1,1)" }));
  }

  // ---------- spotlight + magnetic buttons
  document.addEventListener("pointermove", (e) => {
    const el = e.target.closest?.(".win,.step,.tool");
    if (el) { const r = el.getBoundingClientRect(); el.style.setProperty("--mx", e.clientX - r.left + "px"); el.style.setProperty("--my", e.clientY - r.top + "px"); }
    if (!fine || reduce) return;
    const b = e.target.closest?.(".btn,.icon-btn");
    if (b) { const r = b.getBoundingClientRect(); b.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.22}px,${(e.clientY - r.top - r.height / 2) * 0.3}px)`; b._mag = 1; }
  }, { passive: true });
  document.addEventListener("pointerout", (e) => { const b = e.target.closest?.(".btn,.icon-btn"); if (b && b._mag && !b.contains(e.relatedTarget)) { b.style.transform = ""; b._mag = 0; } });

  // ---------- cosmos canvas
  const cv = document.createElement("canvas"); cv.id = "cosmos"; document.body.prepend(cv);
  const g = cv.getContext("2d");
  let W, H, D, stars = [], dust = [];
  const resize = () => {
    D = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight;
    cv.width = W * D; cv.height = H * D; g.setTransform(D, 0, 0, D, 0, 0);
    const n = Math.round(W * H / 2600);
    stars = Array.from({ length: n }, () => ({ x: Math.random() * W, y: Math.random() * H * 3, z: Math.random() ** 2 * 0.9 + 0.1, t: Math.random() * 6.28, s: 0.5 + Math.random() * 2.5 }));
    dust = Array.from({ length: Math.round(n / 6) }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - 0.5) * 0.08, vy: -0.03 - Math.random() * 0.12, r: 0.6 + Math.random() * 1.6, a: Math.random() }));
  };
  resize(); addEventListener("resize", resize);
  const nebulae = [
    { x: 0.15, y: 0.3, r: 0.55, c: [40, 120, 150], a: 0.10, sp: 0.00011, ph: 0 },
    { x: 0.85, y: 0.65, r: 0.6, c: [60, 70, 150], a: 0.08, sp: 0.00008, ph: 2 },
    { x: 0.5, y: 1.0, r: 0.7, c: [30, 150, 160], a: 0.07, sp: 0.00013, ph: 4 },
  ];
  let shoot = null, nextShoot = performance.now() + 3500, lastY = scrollY, vel = 0, sy = scrollY;
  const tick = (now) => {
    requestAnimationFrame(tick);
    const y = scrollY; sy += (y - sy) * 0.12; vel += ((y - lastY) - vel) * 0.15; lastY = y;
    const max = document.documentElement.scrollHeight - innerHeight;
    prog.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
    document.querySelectorAll(".ticker").forEach((t) => t.style.setProperty("--skew", Math.max(-3, Math.min(3, vel * 0.08)) + "deg"));
    if (ring) { rx += (mouse.x - rx) * 0.16; ry += (mouse.y - ry) * 0.16; ring.style.transform = `translate(${rx}px,${ry}px)`; dot.style.transform = `translate(${mouse.x}px,${mouse.y}px)`; }
    idx.style.display = onHome() ? "" : "none";
    if (onHome()) { let on = secs[0][0]; for (const [id] of secs) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top < innerHeight * 0.45) on = id; } idx.querySelectorAll("a").forEach((a) => a.classList.toggle("on", a.dataset.sec === on)); }
    if (reduce || document.hidden) return;

    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = "lighter";
    for (const n of nebulae) {
      const cx = (n.x + Math.sin(now * n.sp + n.ph) * 0.08 - mouse.nx * 0.03) * W;
      const cy = (n.y + Math.cos(now * n.sp * 1.3 + n.ph) * 0.06) * H - (sy * 0.05) % H;
      const R = n.r * Math.max(W, H);
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, R);
      gr.addColorStop(0, `rgba(${n.c},${n.a})`); gr.addColorStop(0.5, `rgba(${n.c},${n.a * 0.35})`); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }
    for (const s of stars) {
      const px = s.x - mouse.nx * 30 * s.z;
      let py = (s.y - sy * s.z * 0.35 - mouse.ny * 18 * s.z) % (H * 3); if (py < 0) py += H * 3;
      if (py > H) continue;
      const tw = 0.55 + 0.45 * Math.sin(now * 0.0015 * s.s + s.t);
      const a = (0.25 + 0.75 * s.z) * tw;
      const r = 0.35 + s.z * 1.1;
      g.fillStyle = `rgba(${200 + 55 * s.z | 0},${225 + 30 * s.z | 0},255,${a})`;
      g.beginPath(); g.arc(px, py, r, 0, 6.283); g.fill();
      if (s.z > 0.82) { g.fillStyle = `rgba(159,220,240,${a * 0.12})`; g.beginPath(); g.arc(px, py, r * 5, 0, 6.283); g.fill(); }
    }
    for (const d of dust) {
      d.x += d.vx; d.y += d.vy - vel * 0.02; d.a += 0.004;
      if (d.y < -10) d.y = H + 10; if (d.y > H + 10) d.y = -10; if (d.x < -10) d.x = W + 10; if (d.x > W + 10) d.x = -10;
      const dx = d.x - mouse.x, dy = d.y - mouse.y, dd = dx * dx + dy * dy;
      if (dd < 14000) { d.x += dx / Math.sqrt(dd + 1) * 0.6; d.y += dy / Math.sqrt(dd + 1) * 0.6; }
      g.fillStyle = `rgba(190,235,250,${0.18 + 0.18 * Math.sin(d.a)})`;
      g.beginPath(); g.arc(d.x, d.y, d.r, 0, 6.283); g.fill();
    }
    if (!shoot && now > nextShoot) {
      const a = 0.35 + Math.random() * 0.4;
      shoot = { x: W * (0.3 + Math.random() * 0.7), y: -20, vx: -Math.cos(a) * 14, vy: Math.sin(a) * 14, life: 0 };
    }
    if (shoot) {
      shoot.x += shoot.vx; shoot.y += shoot.vy; shoot.life++;
      const tl = 16, gr = g.createLinearGradient(shoot.x, shoot.y, shoot.x - shoot.vx * tl, shoot.y - shoot.vy * tl);
      gr.addColorStop(0, "rgba(235,250,255,.9)"); gr.addColorStop(1, "rgba(159,220,240,0)");
      g.strokeStyle = gr; g.lineWidth = 1.4; g.beginPath(); g.moveTo(shoot.x, shoot.y); g.lineTo(shoot.x - shoot.vx * tl, shoot.y - shoot.vy * tl); g.stroke();
      if (shoot.life > 90 || shoot.y > H + 50) { shoot = null; nextShoot = now + 5000 + Math.random() * 7000; }
    }
    g.globalCompositeOperation = "source-over";
  };
  requestAnimationFrame(tick);
})();
