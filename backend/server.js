/**
 * DAB-AE Healthcare System — API server
 * Serves the static frontend and exposes the detection + ledger endpoints.
 */
import express from "express";
import cors from "cors";
import { fileURLToPath } from "url";
import path from "path";
import { scoreTransaction, decideEnforcement, FEATURES, DYNAMIC_THRESHOLD } from "./dabae-engine.js";
import { ledger, sha256 } from "./ledger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "frontend")));

// Benchmark accuracy figures reported in the paper (Tables 4,6,8,10 / 11-14).
const BENCHMARKS = [
  { dataset: "UNSW-NB15",   accuracy: 99.67, precision: 96.19, recall: 97.15, f1: 96.66, fpr: 0.21, auc: 0.985 },
  { dataset: "Edge-IIoTset", accuracy: 98.26, precision: 98.79, recall: 99.34, f1: 99.06, fpr: 16.10, auc: 0.916 },
  { dataset: "NSL-KDD",     accuracy: 98.34, precision: 98.45, recall: 97.36, f1: 97.90, fpr: 1.01, auc: 0.982 },
  { dataset: "TON_IoT",     accuracy: 99.72, precision: 99.84, recall: 99.81, f1: 99.82, fpr: 0.72, auc: 0.995 },
];

// Scenario presets covering the abnormal behaviours named in the paper.
const SCENARIOS = {
  normal: {
    name: "Normal clinical traffic",
    desc: "A routine record access by an authenticated clinician.",
    values: { telemetryVolume: 180, accessFrequency: 22, cpuUtilization: 40, txMetadataDrift: 0.05, geoDistance: 8, issuerValidatorOverlap: 0.05, sequenceConsistency: 0.98, contractCallDepth: 2 },
  },
  tampering: {
    name: "Record & identity tampering",
    desc: "Falsified medical records with spoofed geo-metadata to mislead tracking.",
    values: { telemetryVolume: 240, accessFrequency: 30, cpuUtilization: 52, txMetadataDrift: 0.55, geoDistance: 180, issuerValidatorOverlap: 0.1, sequenceConsistency: 0.7, contractCallDepth: 3 },
  },
  collusion: {
    name: "Systematic collusion attack",
    desc: "Suspicious issuer/validator collaboration passing illegal transactions.",
    values: { telemetryVolume: 410, accessFrequency: 55, cpuUtilization: 70, txMetadataDrift: 0.4, geoDistance: 40, issuerValidatorOverlap: 0.92, sequenceConsistency: 0.5, contractCallDepth: 4 },
  },
  injection: {
    name: "Sequential data injection",
    desc: "Chronologically inconsistent records — dispensing logged before diagnosis.",
    values: { telemetryVolume: 220, accessFrequency: 28, cpuUtilization: 48, txMetadataDrift: 0.45, geoDistance: 25, issuerValidatorOverlap: 0.15, sequenceConsistency: 0.25, contractCallDepth: 3 },
  },
  exploit: {
    name: "Smart-contract exploitation",
    desc: "Unexpected contract function calls extracting insurance data / diverting funds.",
    values: { telemetryVolume: 780, accessFrequency: 120, cpuUtilization: 95, txMetadataDrift: 0.65, geoDistance: 300, issuerValidatorOverlap: 0.7, sequenceConsistency: 0.3, contractCallDepth: 9 },
  },
};

app.get("/api/meta", (req, res) => {
  res.json({ features: FEATURES, benchmarks: BENCHMARKS, scenarios: SCENARIOS, threshold: DYNAMIC_THRESHOLD });
});

app.get("/api/ledger", (req, res) => {
  res.json({ recent: ledger.recent(30), stats: ledger.stats() });
});

app.get("/api/ledger/verify", (req, res) => {
  res.json(ledger.verify());
});

/**
 * Main analysis endpoint. Runs the DAB-AE forward pass, applies the
 * EnforcementManager policy, and — if the score crosses θ(t) — writes a
 * tamper-evident block to the DetectionRegistry.
 */
app.post("/api/analyze", (req, res) => {
  const input = req.body?.features || {};
  const deviceId = (req.body?.deviceId || "device-unknown").toString().slice(0, 40);
  const reputation = Math.max(0, Math.min(1, Number(req.body?.reputation ?? 0.4)));

  const result = scoreTransaction(input);
  const S = result.anomalyScore;

  // Detect repeated anomalies for this device inside a short ΔT window.
  const repeated = ledger.chain.slice(-6).some(
    (b) => b.payload.deviceId === deviceId && b.payload.anomalyScore > 0.85
  );

  const enforcement = decideEnforcement(S, reputation, repeated);

  let onChain = null;
  const logged = S >= DYNAMIC_THRESHOLD; // DetectionRegistry only logs over threshold
  if (logged) {
    const evidence = { features: input, contributions: result.contributions, deviceId, reputation };
    onChain = ledger.logDetection({
      deviceId,
      anomalyScore: S,
      severity: enforcement.severity,
      action: enforcement.action,
      evidence,
    });
  }

  res.json({
    deviceId,
    reputation,
    threshold: DYNAMIC_THRESHOLD,
    ...result,
    enforcement,
    repeated,
    logged,
    onChain,
    evidenceHashPreview: sha256({ features: input, deviceId }).slice(0, 24) + "…",
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`DAB-AE system running at http://localhost:${PORT}`));
