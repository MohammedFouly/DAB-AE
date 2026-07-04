/**
 * DAB-AE real-time streaming server
 * ---------------------------------
 * Closed detection loop, no manual input:
 *   NetworkSimulator -> DAB-AE model inference -> EnforcementManager -> Ledger
 *                    -> WebSocket broadcast -> live dashboard
 *
 * Serves the real-time dashboard and a control API (start/stop/rate). The
 * simulator is the swappable data source; replace it with a real chain listener
 * to run against an actual blockchain-healthcare network.
 */
import express from "express";
import cors from "cors";
import { WebSocketServer } from "ws";
import http from "http";
import { fileURLToPath } from "url";
import path from "path";

import { NetworkSimulator } from "./simulator.js";
import { infer, checkModel, isModelAvailable } from "./infer-client.js";
import { decideEnforcement, DYNAMIC_THRESHOLD } from "../backend/dabae-engine.js";
import { ledger } from "../backend/ledger.js";

// Data source: "simulator" (default) or "chain" (real on-chain events).
const DATA_SOURCE = (process.env.DATA_SOURCE || "simulator").toLowerCase();
const WRITE_BACK = process.env.CHAIN_WRITEBACK === "1";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "frontend")));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/stream" });

// live stats
const stats = {
  processed: 0, anomalies: 0, enforced: 0,
  tp: 0, fp: 0, tn: 0, fn: 0,          // vs simulator's hidden labels
  byAction: {}, byClass: {},
  modelSource: "js-engine-fallback",
};

function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload, t: Date.now() });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
}

// reputation memory per device (simple decaying trust)
const reputation = new Map();
function getReputation(id) { return reputation.has(id) ? reputation.get(id) : 0.7; }
function bumpReputation(id, anomalous) {
  const cur = getReputation(id);
  const next = anomalous ? Math.max(0.05, cur - 0.15) : Math.min(0.98, cur + 0.02);
  reputation.set(id, next);
}

/** Core pipeline: called for every simulated transaction. */
async function handleTx(tx) {
  const result = await infer(tx.features);
  const S = result.anomalyScore;
  stats.modelSource = result.source;

  const rep = getReputation(tx.deviceId);
  const repeated = ledger.chain.slice(-6).some(
    (b) => b.payload.deviceId === tx.deviceId && b.payload.anomalyScore > 0.85
  );
  const enforcement = decideEnforcement(S, rep, repeated);

  const isAnom = S >= DYNAMIC_THRESHOLD;
  bumpReputation(tx.deviceId, isAnom);

  // ledger write for anomalies (in-memory audit ledger, always on)
  let onChain = null;
  if (isAnom) {
    onChain = ledger.logDetection({
      deviceId: tx.deviceId, anomalyScore: S,
      severity: enforcement.severity, action: enforcement.action,
      evidence: { features: tx.features, txId: tx.id, predicted: result.className },
    });
    stats.anomalies++;
    if (enforcement.action !== "Allow" && enforcement.action !== "LogOnly") stats.enforced++;

    // optional: write the detection back to the REAL chain's DetectionRegistry
    if (source && source.writeBack) {
      source.writeDetection({
        deviceId: tx.deviceId,
        anomalyScoreBps: Math.round(S * 10000),
        evidenceHashHex: onChain.block.evidenceHash,
      }).then((r) => {
        if (r && r.txHash) broadcast("chainwrite", { deviceId: tx.deviceId, txHash: r.txHash, block: r.block });
      }).catch(() => {});
    }
  }

  // live accuracy vs ground truth — only when the source provides labels
  // (the simulator does; real on-chain events do not).
  const hasLabel = tx._trueClass !== undefined;
  const trueAnom = hasLabel ? tx._trueClass > 0 : null;
  if (hasLabel) {
    if (isAnom && trueAnom) stats.tp++;
    else if (isAnom && !trueAnom) stats.fp++;
    else if (!isAnom && !trueAnom) stats.tn++;
    else stats.fn++;
  }

  stats.processed++;
  stats.byAction[enforcement.action] = (stats.byAction[enforcement.action] || 0) + 1;
  const cn = result.className || "n/a";
  stats.byClass[cn] = (stats.byClass[cn] || 0) + 1;

  const event = {
    id: tx.id, seq: tx.seq, deviceId: tx.deviceId, timestamp: tx.timestamp,
    features: tx.features, anomalyScore: S, predictedClass: result.className,
    classProbs: result.classProbs, contributions: result.contributions?.slice(0, 4),
    enforcement, isAnomaly: isAnom, reputation: Number(rep.toFixed(2)),
    trueLabel: tx._trueLabel ?? null, correct: hasLabel ? (isAnom === trueAnom) : null,
    onChain: onChain ? onChain.block : null,
    consensus: onChain ? onChain.consensus : null,
    modelVersion: ledger.modelVersion, source: result.source,
  };

  broadcast("tx", event);
  broadcast("stats", liveStats());
}

function liveStats() {
  const { tp, fp, tn, fn } = stats;
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const accuracy = stats.processed ? (tp + tn) / stats.processed : 0;
  const labeled = tp + fp + tn + fn > 0;
  return {
    processed: stats.processed, anomalies: stats.anomalies, enforced: stats.enforced,
    precision: +precision.toFixed(3), recall: +recall.toFixed(3),
    f1: +f1.toFixed(3), accuracy: +accuracy.toFixed(3), labeled,
    byAction: stats.byAction, byClass: stats.byClass,
    ledger: ledger.stats(), modelSource: stats.modelSource,
    threshold: DYNAMIC_THRESHOLD, dataSource: DATA_SOURCE,
  };
}

// ---- data source selection -------------------------------------------------
// `source` exposes: .start() .stop() .setRate() and (chain only) .writeBack/.writeDetection
let source;
let sourceReady = Promise.resolve();

if (DATA_SOURCE === "chain") {
  // real on-chain events via ethers; imported lazily so simulator mode needs no ethers
  sourceReady = (async () => {
    try {
      const { ChainListener } = await import("./chain-listener.js");
      source = new ChainListener((tx) => { handleTx(tx); }, {
        writeBack: WRITE_BACK,
        privateKey: process.env.CHAIN_PK,
      });
    } catch (e) {
      console.error("\n[chain] Could not initialise ChainListener:", e.message);
      console.error("[chain] Start the local chain and deploy first:");
      console.error("        cd chain && npm install && npx hardhat node   (terminal A)");
      console.error("        cd chain && npm run deploy                     (terminal B)");
      console.error("[chain] The dashboard will still load; the stream stays idle until a chain is available.\n");
      source = null;
    }
  })();
} else {
  source = new NetworkSimulator((tx) => { handleTx(tx); }, {
    attackRate: 0.18, intervalMs: 1500,
  });
}

// ---- control API -----------------------------------------------------------
app.get("/api/rt/status", (req, res) => {
  res.json({
    running: source?.running ?? false,
    attackRate: source?.attackRate ?? null,
    intervalMs: source?.intervalMs ?? null,
    dataSource: DATA_SOURCE, writeBack: WRITE_BACK,
    modelAvailable: isModelAvailable(),
    stats: liveStats(),
  });
});
app.post("/api/rt/start", (req, res) => { source?.start(); res.json({ running: true }); });
app.post("/api/rt/stop", (req, res) => { source?.stop(); res.json({ running: false }); });
app.post("/api/rt/rate", (req, res) => {
  source?.setRate?.({ attackRate: req.body?.attackRate, intervalMs: req.body?.intervalMs });
  res.json({ attackRate: source?.attackRate ?? null, intervalMs: source?.intervalMs ?? null });
});
app.get("/api/rt/ledger", (req, res) => {
  res.json({ recent: ledger.recent(40), stats: ledger.stats() });
});

wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "hello", payload: liveStats(), t: Date.now() }));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, async () => {
  console.log(`DAB-AE real-time system on http://localhost:${PORT}`);
  // Give the model service a few attempts to come up before streaming, so the
  // first transactions are scored by the trained network, not the fallback.
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    ok = await checkModel();
    if (!ok) await new Promise((r) => setTimeout(r, 1500));
  }
  console.log(`Trained model service: ${ok ? "CONNECTED" : "unavailable (using JS fallback)"}`);
  // periodically re-check so it can recover if it restarts
  setInterval(checkModel, 10000);

  try {
    await sourceReady;              // for chain mode, finishes importing/connecting
    if (!source) {
      console.log("Data source unavailable — dashboard is up, waiting for a chain.");
    } else {
      await source.start();
      if (DATA_SOURCE === "chain") {
        console.log(`Data source: REAL CHAIN — listening for on-chain events` +
          (WRITE_BACK ? " (writing detections back on-chain)" : ""));
      } else {
        console.log("Data source: SIMULATOR — streaming synthetic transactions.");
      }
    }
  } catch (e) {
    console.error("Failed to start data source:", e.message);
    if (DATA_SOURCE === "chain") {
      console.error("Is the Hardhat node running and contracts deployed? " +
        "See chain/README.md. Falling back to no stream.");
    }
  }
});
