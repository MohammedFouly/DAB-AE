/**
 * Lightweight blockchain ledger that mirrors the on-chain behaviour of the
 * three smart contracts described in Section 6 of the paper:
 *   - DetectionRegistry  : append-only log of detections (Eq.17)
 *   - EnforcementManager : records the autonomous action taken
 *   - AdaptiveLearning   : validator consensus -> federated update trigger
 *
 * Each detection becomes a cryptographically chained block (SHA-256), giving a
 * tamper-evident, fully auditable trail suitable for HIPAA/GDPR compliance.
 */
import crypto from "crypto";

const sha256 = (data) =>
  crypto.createHash("sha256").update(typeof data === "string" ? data : JSON.stringify(data)).digest("hex");

class Block {
  constructor(index, prevHash, payload) {
    this.index = index;
    this.timestamp = new Date().toISOString();
    this.prevHash = prevHash;
    this.payload = payload;                       // detection + enforcement record
    this.evidenceHash = sha256(payload.evidence); // HashE, SHA-256 of evidence package
    this.hash = sha256({
      index: this.index,
      timestamp: this.timestamp,
      prevHash: this.prevHash,
      evidenceHash: this.evidenceHash,
      payload: { ...payload, evidence: undefined },
    });
  }
}

class Ledger {
  constructor() {
    const genesis = new Block(0, "0".repeat(64), {
      deviceId: "GENESIS",
      anomalyScore: 0,
      action: "Genesis",
      evidence: { note: "DAB-AE healthcare ledger initialised" },
    });
    this.chain = [genesis];
    this.validators = ["validator-A", "validator-B", "validator-C", "validator-D", "validator-E", "validator-F"];
    this.modelVersion = 1;
    this.federatedUpdates = 0;
  }

  get latest() { return this.chain[this.chain.length - 1]; }

  /** DetectionRegistry.logDetection(S, HashE, DeviceID, t)  (Eq.17) */
  logDetection(record) {
    const block = new Block(this.chain.length, this.latest.hash, record);
    this.chain.push(block);

    // AdaptiveLearning: simulate validator consensus on whether the anomaly is real.
    const votes = this.validators.map((v) => ({
      validator: v,
      agree: Math.random() < (0.55 + record.anomalyScore * 0.4), // higher score -> more agreement
    }));
    const agreeCount = votes.filter((v) => v.agree).length;
    const consensus = agreeCount / this.validators.length;
    const consensusReached = consensus >= 0.66;
    if (consensusReached) {
      this.federatedUpdates += 1;
      // every few consensus events, bump the model version (federated learning)
      if (this.federatedUpdates % 3 === 0) this.modelVersion += 1;
    }

    return {
      block: this.publicBlock(block),
      consensus: Number(consensus.toFixed(2)),
      consensusReached,
      votes,
      modelVersion: this.modelVersion,
    };
  }

  publicBlock(b) {
    return {
      index: b.index,
      timestamp: b.timestamp,
      prevHash: b.prevHash.slice(0, 16) + "…",
      hash: b.hash.slice(0, 16) + "…",
      fullHash: b.hash,
      evidenceHash: b.evidenceHash.slice(0, 16) + "…",
      deviceId: b.payload.deviceId,
      anomalyScore: b.payload.anomalyScore,
      action: b.payload.action,
      severity: b.payload.severity,
    };
  }

  /** Verify the integrity of the whole chain (tamper detection). */
  verify() {
    for (let i = 1; i < this.chain.length; i++) {
      const cur = this.chain[i];
      const prev = this.chain[i - 1];
      if (cur.prevHash !== prev.hash) return { valid: false, brokenAt: i };
      const recomputed = sha256({
        index: cur.index,
        timestamp: cur.timestamp,
        prevHash: cur.prevHash,
        evidenceHash: cur.evidenceHash,
        payload: { ...cur.payload, evidence: undefined },
      });
      if (recomputed !== cur.hash) return { valid: false, brokenAt: i };
    }
    return { valid: true, length: this.chain.length };
  }

  recent(n = 25) {
    return this.chain.slice(-n).reverse().map((b) => this.publicBlock(b));
  }

  stats() {
    const detections = this.chain.slice(1);
    const byAction = {};
    for (const b of detections) {
      const a = b.payload.action || "Unknown";
      byAction[a] = (byAction[a] || 0) + 1;
    }
    return {
      totalBlocks: this.chain.length,
      totalDetections: detections.length,
      byAction,
      modelVersion: this.modelVersion,
      federatedUpdates: this.federatedUpdates,
      integrity: this.verify(),
    };
  }
}

export const ledger = new Ledger();
export { sha256 };
