/**
 * Blockchain-healthcare network simulator
 * ---------------------------------------
 * Continuously emits transactions as if observed on a live healthcare ledger.
 * The stream is dominated by normal clinical traffic, with attacks injected at
 * a configurable rate. This is the "data source" seam: swap this module for a
 * real chain listener (e.g. ethers.js contract events) without touching the
 * rest of the pipeline.
 *
 * Each generated transaction carries realistic feature values; the DAB-AE model
 * decides — with no ground-truth label — whether it is anomalous. The simulator
 * keeps the hidden true label only so the dashboard can show live precision.
 */
import { randomUUID } from "crypto";

const DEVICES = [
  "ehr-node-01", "ehr-node-02", "ehr-node-03", "pharmacy-07",
  "lab-gateway-2", "insurance-api", "radiology-11", "icu-monitor-4",
];

const CLASS = ["normal", "tampering", "collusion", "injection", "exploit"];

// Gaussian helper
function gauss(mean, sd) {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const pos = (x) => Math.max(0, x);
const clip01 = (x) => Math.max(0, Math.min(1, x));

function sampleFeatures(cls) {
  switch (cls) {
    case 1: // tampering
      return { telemetryVolume: pos(gauss(240, 70)), accessFrequency: pos(gauss(32, 12)),
        cpuUtilization: pos(gauss(52, 14)), txMetadataDrift: clip01(gauss(0.6, 0.15)),
        geoDistance: pos(gauss(250, 120)), issuerValidatorOverlap: pos(gauss(0.12, 0.06)),
        sequenceConsistency: clip01(gauss(0.7, 0.12)), contractCallDepth: pos(gauss(3, 0.9)) };
    case 2: // collusion
      return { telemetryVolume: pos(gauss(400, 90)), accessFrequency: pos(gauss(52, 14)),
        cpuUtilization: pos(gauss(68, 12)), txMetadataDrift: clip01(gauss(0.4, 0.14)),
        geoDistance: pos(gauss(45, 20)), issuerValidatorOverlap: clip01(gauss(0.9, 0.07)),
        sequenceConsistency: clip01(gauss(0.55, 0.14)), contractCallDepth: pos(gauss(4, 1.0)) };
    case 3: // injection
      return { telemetryVolume: pos(gauss(220, 70)), accessFrequency: pos(gauss(30, 10)),
        cpuUtilization: pos(gauss(50, 13)), txMetadataDrift: clip01(gauss(0.45, 0.15)),
        geoDistance: pos(gauss(28, 15)), issuerValidatorOverlap: pos(gauss(0.16, 0.08)),
        sequenceConsistency: clip01(gauss(0.2, 0.12)), contractCallDepth: pos(gauss(3, 0.9)) };
    case 4: // exploit
      return { telemetryVolume: pos(gauss(720, 160)), accessFrequency: pos(gauss(110, 30)),
        cpuUtilization: pos(gauss(92, 8)), txMetadataDrift: clip01(gauss(0.62, 0.15)),
        geoDistance: pos(gauss(280, 140)), issuerValidatorOverlap: clip01(gauss(0.65, 0.15)),
        sequenceConsistency: clip01(gauss(0.32, 0.14)), contractCallDepth: pos(gauss(8.5, 1.8)) };
    default: // normal
      return { telemetryVolume: pos(gauss(180, 60)), accessFrequency: pos(gauss(22, 8)),
        cpuUtilization: pos(gauss(40, 12)), txMetadataDrift: pos(gauss(0.05, 0.04)),
        geoDistance: pos(gauss(10, 8)), issuerValidatorOverlap: pos(gauss(0.05, 0.04)),
        sequenceConsistency: clip01(gauss(0.96, 0.04)), contractCallDepth: pos(gauss(2, 0.7)) };
  }
}

export class NetworkSimulator {
  /** @param {(tx)=>void} onTx  callback fired for every generated transaction */
  constructor(onTx, opts = {}) {
    this.onTx = onTx;
    this.attackRate = opts.attackRate ?? 0.18;   // ~18% of traffic is anomalous
    this.intervalMs = opts.intervalMs ?? 1500;    // one tx every 1.5s
    this.timer = null;
    this.running = false;
    this.count = 0;
  }

  round(f) {
    const r = {};
    for (const k in f) r[k] = Math.round(f[k] * 1000) / 1000;
    return r;
  }

  tick() {
    const isAttack = Math.random() < this.attackRate;
    const cls = isAttack ? 1 + Math.floor(Math.random() * 4) : 0;
    const tx = {
      id: randomUUID().slice(0, 8),
      seq: ++this.count,
      deviceId: DEVICES[Math.floor(Math.random() * DEVICES.length)],
      timestamp: new Date().toISOString(),
      features: this.round(sampleFeatures(cls)),
      _trueClass: cls,           // hidden ground truth (for live accuracy only)
      _trueLabel: CLASS[cls],
    };
    this.onTx(tx);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  setRate({ attackRate, intervalMs }) {
    if (attackRate != null) this.attackRate = Math.max(0, Math.min(1, attackRate));
    if (intervalMs != null) {
      this.intervalMs = Math.max(300, intervalMs);
      if (this.running) { this.stop(); this.start(); }
    }
  }
}
