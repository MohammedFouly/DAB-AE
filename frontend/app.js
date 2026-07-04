/* ============================================================
   DAB-AE frontend logic
   ============================================================ */
const API = "";  // same origin
let META = null;
let activeScenario = "normal";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/* ---------- hero wave animation (the signature element) ---------- */
function heroWave() {
  const c = $("#heroWave");
  if (!c) return;
  const ctx = c.getContext("2d");
  let t = 0, raf;
  let energy = 0.25;              // tied loosely to detection state
  window.__setFieldEnergy = (e) => { energy = Math.max(0.1, Math.min(1, e)); };

  function resize() {
    const r = c.getBoundingClientRect();
    c.width = r.width * devicePixelRatio;
    c.height = r.height * devicePixelRatio;
  }
  resize();
  window.addEventListener("resize", resize);

  function draw() {
    const w = c.width, h = c.height;
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;

    // ambient grid of probability nodes
    const cols = 9, rows = 9;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const x = (i + 0.5) * (w / cols);
        const y = (j + 0.5) * (h / rows);
        const d = Math.hypot(x - cx, y - cy) / Math.hypot(cx, cy);
        const a = 0.5 + 0.5 * Math.sin(t * 0.03 + d * 6 - i * 0.4 + j * 0.3);
        const r = (1.2 + a * 2.4 * energy) * devicePixelRatio;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(13,107,99,${0.08 + a * 0.16})`;
        ctx.fill();
      }
    }

    // superposed wave functions
    const waves = [
      { amp: 0.16, freq: 2.0, sp: 0.04, col: "13,107,99", o: 0.55 },
      { amp: 0.11, freq: 3.3, sp: 0.06, col: "91,75,214", o: 0.45 },
      { amp: 0.07, freq: 5.1, sp: 0.09, col: "201,135,15", o: 0.30 },
    ];
    waves.forEach((wv) => {
      ctx.beginPath();
      for (let x = 0; x <= w; x += 2) {
        const nx = x / w;
        const env = Math.exp(-Math.pow((nx - 0.5) * 2.4, 2));
        const y = cy + Math.sin(nx * Math.PI * wv.freq * 2 + t * wv.sp) *
          h * wv.amp * env * (0.6 + energy);
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${wv.col},${wv.o})`;
      ctx.lineWidth = 2 * devicePixelRatio;
      ctx.stroke();
    });

    // central probability core
    const pr = (18 + Math.sin(t * 0.05) * 6) * devicePixelRatio * (0.7 + energy);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, pr * 2.4);
    g.addColorStop(0, "rgba(13,107,99,.30)");
    g.addColorStop(1, "rgba(13,107,99,0)");
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, pr * 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "rgba(13,107,99,.85)";
    ctx.beginPath(); ctx.arc(cx, cy, pr * 0.4, 0, Math.PI * 2); ctx.fill();

    t += 1;
    raf = requestAnimationFrame(draw);
  }
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) draw();
  else { /* static frame */ t = 40; draw(); cancelAnimationFrame(raf); }
}

/* ---------- build the input sliders + scenario buttons ---------- */
function buildControls() {
  const sliders = $("#sliders");
  sliders.innerHTML = META.features.map((f) => {
    const max = f.normalMax * (f.invert ? 1 : 4);
    const step = max > 10 ? 1 : 0.01;
    return `<div class="slider-item" data-key="${f.key}">
      <div class="slider-top"><span class="s-label">${f.label}</span>
        <span class="s-val"><b>0</b> ${f.unit}</span></div>
      <input type="range" min="0" max="${max}" step="${step}" value="0" data-key="${f.key}">
    </div>`;
  }).join("");

  $$("#sliders input").forEach((inp) => {
    inp.addEventListener("input", () => {
      inp.closest(".slider-item").querySelector(".s-val b").textContent = inp.value;
    });
  });

  const row = $("#scenarioRow");
  row.innerHTML = Object.entries(META.scenarios).map(([k, s]) =>
    `<button class="scenario-btn" data-scenario="${k}" title="${s.desc}">${s.name}</button>`
  ).join("");
  $$(".scenario-btn").forEach((b) =>
    b.addEventListener("click", () => loadScenario(b.dataset.scenario)));
}

function loadScenario(key) {
  activeScenario = key;
  const sc = META.scenarios[key];
  $$(".scenario-btn").forEach((b) => b.classList.toggle("active", b.dataset.scenario === key));
  for (const [k, v] of Object.entries(sc.values)) {
    const inp = $(`#sliders input[data-key="${k}"]`);
    if (inp) { inp.value = v; inp.closest(".slider-item").querySelector(".s-val b").textContent = v; }
  }
  // trusted endpoints for normal, lower trust for attacks
  const rep = key === "normal" ? 0.85 : 0.3;
  $("#reputation").value = rep;
  $("#reputationVal").textContent = rep.toFixed(2);
}

/* ---------- run analysis ---------- */
async function analyze() {
  const features = {};
  $$("#sliders input").forEach((i) => features[i.dataset.key] = parseFloat(i.value));
  const body = {
    features,
    deviceId: $("#deviceId").value || "device-unknown",
    reputation: parseFloat($("#reputation").value),
  };
  const btn = $("#analyzeBtn");
  btn.disabled = true; btn.textContent = "Analyzing…";
  try {
    const res = await fetch(`${API}/api/analyze`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    renderResult(data);
    if (window.__setFieldEnergy) window.__setFieldEnergy(data.anomalyScore);
    loadLedger();
  } catch (e) {
    alert("Could not reach the detection engine. Is the server running?");
  } finally {
    btn.disabled = false; btn.textContent = "Analyze transaction";
  }
}

const SEV_CLASS = { normal:"sev-normal", moderate:"sev-moderate", elevated:"sev-elevated",
  high:"sev-high", critical:"sev-critical" };
const SEV_STROKE = { normal:"var(--green)", moderate:"var(--amber)", elevated:"var(--amber)",
  high:"var(--coral)", critical:"var(--coral)" };

function renderResult(d) {
  $("#resultEmpty").hidden = true;
  $("#resultBody").hidden = false;

  // gauge
  const fill = $("#gaugeFill");
  const circ = 2 * Math.PI * 52;
  fill.style.strokeDashoffset = circ * (1 - d.anomalyScore);
  fill.style.stroke = SEV_STROKE[d.enforcement.severity];
  animateNum($("#scoreNum"), d.anomalyScore);

  // verdict
  const tag = $("#verdictTag");
  tag.textContent = d.enforcement.severity;
  tag.className = "verdict-tag " + SEV_CLASS[d.enforcement.severity];
  $("#verdictAction").textContent = d.enforcement.action;
  $("#verdictRationale").textContent = d.enforcement.rationale;
  $("#chainState").textContent = d.logged ? "logged on-chain" : "below θ(t) · not logged";
  $("#chainState").className = "chip " + (d.logged ? "" : "");
  $("#evidenceHash").textContent = "E: " + d.evidenceHashPreview;

  // contributions (top 5)
  $("#contribs").innerHTML = d.contributions.slice(0, 5).map((c) =>
    `<div class="contrib">
      <span class="contrib-label">${c.label}</span>
      <span class="contrib-val">${c.value} ${c.unit} · att ${(c.temporalWeight).toFixed(2)}/${(c.spatialWeight).toFixed(2)}</span>
      <span class="contrib-bar"><i style="transform:scaleX(${c.deviation})"></i></span>
    </div>`).join("");
  requestAnimationFrame(() => $$("#contribs .contrib-bar i").forEach((el, i) => {
    el.style.transform = `scaleX(${d.contributions[i].deviation})`;
  }));

  drawEntanglement(d.entanglementMatrix, d.featureLabels);
}

function animateNum(el, target) {
  let cur = 0; const start = performance.now(); const dur = 700;
  function step(now) {
    const p = Math.min(1, (now - start) / dur);
    el.textContent = (target * (1 - Math.pow(1 - p, 3))).toFixed(2);
    if (p < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ---------- entanglement heatmap ---------- */
function drawEntanglement(matrix, labels) {
  const c = $("#entCanvas");
  const ctx = c.getContext("2d");
  const r = c.getBoundingClientRect();
  c.width = r.width * devicePixelRatio; c.height = r.height * devicePixelRatio;
  const n = matrix.length;
  const pad = 4 * devicePixelRatio;
  const cw = (c.width - pad * 2) / n, ch = (c.height - pad * 2) / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = matrix[i][j];
    // teal -> violet ramp by strength
    const teal = [13,107,99], vio = [91,75,214];
    const mix = teal.map((t, k) => Math.round(t + (vio[k]-t) * v));
    ctx.fillStyle = `rgba(${mix[0]},${mix[1]},${mix[2]},${0.15 + v*0.85})`;
    ctx.fillRect(pad + j*cw, pad + i*ch, cw-1, ch-1);
  }
}

/* ---------- ledger ---------- */
async function loadLedger() {
  try {
    const res = await fetch(`${API}/api/ledger`);
    const { recent, stats } = await res.json();
    renderLedgerStats(stats);
    renderLedgerRows(recent);
  } catch (e) { /* silent */ }
}

function renderLedgerStats(s) {
  $("#ledgerStats").innerHTML = `
    <div class="lstat"><span class="lnum">${s.totalDetections}</span><span class="llabel">detections logged</span></div>
    <div class="lstat"><span class="lnum">${s.totalBlocks}</span><span class="llabel">blocks in chain</span></div>
    <div class="lstat"><span class="lnum">v${s.modelVersion}</span><span class="llabel">model version</span></div>
    <div class="lstat"><span class="lnum">${s.federatedUpdates}</span><span class="llabel">consensus updates</span></div>`;
}

function renderLedgerRows(rows) {
  const body = $("#ledgerBody");
  const detections = rows.filter((r) => r.action !== "Genesis");
  if (!detections.length) {
    body.innerHTML = `<tr><td colspan="6" class="muted">No detections logged yet — run an analysis above.</td></tr>`;
    return;
  }
  body.innerHTML = detections.map((b) => `
    <tr>
      <td class="mono">${b.index}</td>
      <td class="mono">${b.deviceId}</td>
      <td class="mono">${b.anomalyScore.toFixed(3)}</td>
      <td><span class="action-pill ${SEV_CLASS[b.severity]||""}">${b.action}</span></td>
      <td class="mono">${b.evidenceHash}</td>
      <td class="mono">${b.hash}</td>
    </tr>`).join("");
}

async function verifyChain() {
  const res = await fetch(`${API}/api/ledger/verify`);
  const v = await res.json();
  const el = $("#verifyResult");
  if (v.valid) { el.textContent = `✓ chain intact · ${v.length} blocks verified`; el.style.color = "var(--green)"; }
  else { el.textContent = `✗ tamper detected at block ${v.brokenAt}`; el.style.color = "var(--coral)"; }
}

/* ---------- benchmarks ---------- */
function renderBenchmarks() {
  $("#benchGrid").innerHTML = META.benchmarks.map((b) => `
    <div class="bcard">
      <h4>${b.dataset}</h4>
      <span class="acc">${b.accuracy}<span>%</span></span>
      <span class="acc-l">accuracy</span>
      <div class="bmetrics">
        <div class="bmetric"><span>Precision</span><span>${b.precision}%</span></div>
        <div class="bmetric"><span>Recall</span><span>${b.recall}%</span></div>
        <div class="bmetric"><span>F1-score</span><span>${b.f1}%</span></div>
        <div class="bmetric"><span>FPR</span><span>${b.fpr}%</span></div>
        <div class="bmetric"><span>ROC-AUC</span><span>${b.auc}</span></div>
      </div>
    </div>`).join("");
}

/* ---------- contact form ---------- */
function wireContact() {
  $("#contactForm").addEventListener("submit", (e) => {
    e.preventDefault();
    $("#formNote").hidden = false;
    e.target.reset();
    setTimeout(() => { $("#formNote").hidden = true; }, 5000);
  });
  $("#reputation").addEventListener("input", (e) =>
    $("#reputationVal").textContent = parseFloat(e.target.value).toFixed(2));
}

/* ---------- boot ---------- */
async function init() {
  heroWave();
  wireContact();
  $("#analyzeBtn").addEventListener("click", analyze);
  $("#verifyBtn").addEventListener("click", verifyChain);
  try {
    META = await (await fetch(`${API}/api/meta`)).json();
    buildControls();
    renderBenchmarks();
    loadScenario("normal");
    loadLedger();
  } catch (e) {
    console.error("Failed to load metadata", e);
  }
}
document.addEventListener("DOMContentLoaded", init);
