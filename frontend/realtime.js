/* Real-time dashboard — connects to /stream WebSocket, renders live */
const $ = (s) => document.querySelector(s);
const CLASS_ORDER = ["normal", "tampering", "collusion", "injection", "exploit", "anomaly"];
let paused = false;
let ws = null;

function connect() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}/stream`);
  ws.onmessage = (e) => {
    const { type, payload } = JSON.parse(e.data);
    if (type === "tx") onTx(payload);
    else if (type === "stats" || type === "hello") onStats(payload);
  };
  ws.onclose = () => setTimeout(connect, 1500); // auto-reconnect
}

function animateNum(el, target, decimals = 0) {
  const start = parseFloat(el.dataset.v || "0");
  const t0 = performance.now();
  function step(now) {
    const p = Math.min(1, (now - t0) / 400);
    const v = start + (target - start) * (1 - Math.pow(1 - p, 3));
    el.textContent = decimals ? v.toFixed(decimals) : Math.round(v);
    if (p < 1) requestAnimationFrame(step);
    else el.dataset.v = target;
  }
  requestAnimationFrame(step);
}

function onStats(s) {
  animateNum($("#mProcessed"), s.processed);
  animateNum($("#mAnomalies"), s.anomalies);
  animateNum($("#mEnforced"), s.enforced);
  // accuracy/F1 only meaningful when the source provides ground-truth labels
  if (s.labeled) {
    $("#mAccuracy").textContent = s.processed ? (s.accuracy * 100).toFixed(1) + "%" : "—";
    $("#mF1").textContent = s.processed ? s.f1.toFixed(2) : "—";
  } else {
    $("#mAccuracy").textContent = "n/a";
    $("#mF1").textContent = "n/a";
    document.querySelectorAll("#mAccuracy,#mF1").forEach((el) =>
      el.nextElementSibling && (el.nextElementSibling.title = "No ground-truth labels for real on-chain events"));
  }

  // data-source + model source tag
  const tag = $("#modelTag");
  const src = s.dataSource === "chain" ? "on-chain · " : "";
  if (s.modelSource === "trained-model") { tag.textContent = src + "trained model"; tag.className = "model-tag trained"; }
  else { tag.textContent = src + "JS engine (fallback)"; tag.className = "model-tag fallback"; }

  // class mix bars
  const bars = $("#classBars");
  const entries = CLASS_ORDER.filter((c) => s.byClass[c]).map((c) => [c, s.byClass[c]]);
  const total = entries.reduce((a, [, v]) => a + v, 0) || 1;
  const colors = { normal: "var(--green)", tampering: "var(--violet)", collusion: "var(--violet)",
    injection: "var(--violet)", exploit: "var(--coral)", anomaly: "var(--violet)" };
  bars.innerHTML = entries.map(([c, v]) => `
    <div class="cbar">
      <div class="cbar-top"><span class="cn">${c}</span><span class="cc">${v} · ${((v/total)*100).toFixed(0)}%</span></div>
      <div class="cbar-track"><div class="cbar-fill" style="width:${(v/total)*100}%;background:${colors[c]||'var(--teal)'}"></div></div>
    </div>`).join("") || '<p class="muted empty">Waiting for data…</p>';

  if (s.ledger) $("#chainNote").textContent = `${s.ledger.totalDetections} logged · v${s.ledger.modelVersion}`;
}

const SEV = { normal:"sev-normal", moderate:"sev-moderate", elevated:"sev-elevated", high:"sev-high", critical:"sev-critical" };

function onTx(tx) {
  if (paused) return;
  const stream = $("#stream");
  const el = document.createElement("div");
  el.className = "tx" + (tx.isAnomaly ? " anom" : "");
  const scoreColor = tx.anomalyScore > 0.85 ? "var(--coral)" : tx.anomalyScore > 0.5 ? "var(--amber)" : "var(--green)";
  const pred = (tx.predictedClass || "n/a");
  const topFeat = tx.contributions && tx.contributions[0] ? tx.contributions[0].feature : "";
  const correct = tx.correct == null ? "" :
    `<span class="tx-correct">${tx.correct ? "✓" : "✗ (true: " + tx.trueLabel + ")"}</span>`;
  el.innerHTML = `
    <div class="tx-score" style="color:${scoreColor}">${tx.anomalyScore.toFixed(2)}</div>
    <div class="tx-mid">
      <div class="tx-top">
        <span class="tx-device">${tx.deviceId}</span>
        <span class="tx-pred p-${pred}">${pred}</span>
        ${correct}
      </div>
      <div class="tx-sub">#${tx.seq} · trust ${tx.reputation} · top: ${topFeat}</div>
    </div>
    <div class="tx-action a-${tx.enforcement.action}">${tx.enforcement.action}</div>`;
  stream.prepend(el);
  while (stream.children.length > 40) stream.removeChild(stream.lastChild);

  if (tx.onChain) addChainItem(tx);
}

function addChainItem(tx) {
  const list = $("#chainList");
  const empty = list.querySelector(".empty");
  if (empty) empty.remove();
  const el = document.createElement("div");
  el.className = "chain-item";
  el.innerHTML = `
    <div class="ci-top">
      <span class="ci-dev">#${tx.onChain.index} · ${tx.deviceId}</span>
      <span class="tx-action a-${tx.enforcement.action}">${tx.enforcement.action}</span>
    </div>
    <div class="ci-hash">S=${tx.anomalyScore.toFixed(3)} · ${tx.predictedClass} · ${tx.onChain.hash}</div>`;
  list.prepend(el);
  while (list.children.length > 25) list.removeChild(list.lastChild);
}

// controls
$("#startBtn").addEventListener("click", async () => {
  const status = await (await fetch("/api/rt/status")).json();
  if (status.running) {
    await fetch("/api/rt/stop", { method: "POST" });
    $("#startBtn").textContent = "Resume stream";
    $("#liveBadge").classList.add("paused");
    $("#liveBadge").innerHTML = '<span class="live-dot"></span> PAUSED';
  } else {
    await fetch("/api/rt/start", { method: "POST" });
    $("#startBtn").textContent = "Pause stream";
    $("#liveBadge").classList.remove("paused");
    $("#liveBadge").innerHTML = '<span class="live-dot"></span> LIVE';
  }
});

$("#attackRate").addEventListener("input", (e) => {
  $("#attackRateVal").textContent = Math.round(e.target.value * 100) + "%";
});
$("#attackRate").addEventListener("change", (e) => {
  fetch("/api/rt/rate", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attackRate: parseFloat(e.target.value) }) });
});
$("#speed").addEventListener("input", (e) => {
  $("#speedVal").textContent = (e.target.value / 1000).toFixed(1) + "s";
});
$("#speed").addEventListener("change", (e) => {
  fetch("/api/rt/rate", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ intervalMs: parseInt(e.target.value) }) });
});

connect();
