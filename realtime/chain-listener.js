/**
 * ChainListener — real on-chain event source
 * ------------------------------------------
 * Drop-in replacement for NetworkSimulator. Instead of generating transactions
 * on a JS timer, it subscribes to genuine `TransactionSubmitted` events emitted
 * by the deployed HealthcareLedger contract, and (optionally) writes confirmed
 * detections back on-chain by calling DetectionRegistry.logDetection.
 *
 * It exposes the SAME interface the rt-server expects:
 *   new ChainListener(onTx, opts)  ->  .start()  .stop()
 * so the server code doesn't change — only which source it instantiates.
 *
 * Requires: `ethers` (v6) and chain/deployment.json produced by deploy.cjs.
 */
import { ethers } from "ethers";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const CLASS = ["normal", "tampering", "collusion", "injection", "exploit"];

export class ChainListener {
  /**
   * @param {(tx)=>void} onTx  fired for each on-chain transaction event
   * @param {object} opts { deploymentPath, rpcUrl, writeBack, thresholdBps }
   */
  constructor(onTx, opts = {}) {
    this.onTx = onTx;
    this.opts = opts;
    this.running = false;
    this.count = 0;

    const depPath = opts.deploymentPath ||
      path.join(__dirname, "..", "chain", "deployment.json");
    if (!fs.existsSync(depPath)) {
      throw new Error(`deployment.json not found at ${depPath}. ` +
        `Deploy the contracts first (see chain/README).`);
    }
    this.dep = JSON.parse(fs.readFileSync(depPath, "utf8"));

    // HTTP provider with polling is the most portable across Hardhat/Ganache
    const rpc = opts.rpcUrl || this.dep.rpcUrl || "http://127.0.0.1:8545";
    this.provider = new ethers.JsonRpcProvider(rpc);
    this.provider.pollingInterval = opts.pollingInterval || 800;

    this.ledger = new ethers.Contract(
      this.dep.contracts.HealthcareLedger.address,
      this.dep.contracts.HealthcareLedger.abi,
      this.provider
    );

    // optional: a signer to write detections back on-chain
    this.writeBack = !!opts.writeBack;
    if (this.writeBack) {
      const pk = opts.privateKey || process.env.CHAIN_PK;
      if (!pk) throw new Error("writeBack requires opts.privateKey or CHAIN_PK");
      this.signer = new ethers.Wallet(pk, this.provider);
      this.registry = new ethers.Contract(
        this.dep.contracts.DetectionRegistry.address,
        this.dep.contracts.DetectionRegistry.abi,
        this.signer
      );
    }
  }

  /** Convert an on-chain event's scaled args to the model's feature object. */
  _decode(args) {
    return {
      telemetryVolume: Number(args.telemetryVolume),
      accessFrequency: Number(args.accessFrequency),
      cpuUtilization: Number(args.cpuUtilization),
      txMetadataDrift: Number(args.txMetadataDrift) / 1000,
      geoDistance: Number(args.geoDistance),
      issuerValidatorOverlap: Number(args.issuerValidatorOverlap) / 1000,
      sequenceConsistency: Number(args.sequenceConsistency) / 1000,
      contractCallDepth: Number(args.contractCallDepth),
    };
  }

  async start() {
    if (this.running) return;
    this.running = true;

    this.ledger.on("TransactionSubmitted", (...evtArgs) => {
      const ev = evtArgs[evtArgs.length - 1];       // ethers passes the Event last
      const a = ev.args;
      let device = "unknown";
      try { device = ethers.decodeBytes32String(a.deviceId); } catch {}
      const tx = {
        id: String(a.txId),
        seq: ++this.count,
        deviceId: device,
        timestamp: new Date(Number(a.timestamp) * 1000).toISOString(),
        features: this._decode(a),
        onChainTxId: Number(a.txId),
        source: "on-chain",
      };
      this.onTx(tx);
    });

    const net = await this.provider.getNetwork();
    console.log(`ChainListener connected (chainId ${net.chainId}) — listening for TransactionSubmitted.`);
  }

  /** Write a confirmed detection back to DetectionRegistry on-chain. */
  async writeDetection({ deviceId, anomalyScoreBps, evidenceHashHex }) {
    if (!this.writeBack) return null;
    const did = ethers.encodeBytes32String(String(deviceId).slice(0, 31));
    const ehash = evidenceHashHex && evidenceHashHex.startsWith("0x")
      ? evidenceHashHex
      : ethers.id(String(evidenceHashHex || deviceId)); // keccak fallback
    try {
      const tx = await this.registry.logDetection(anomalyScoreBps, ehash, did);
      const rcpt = await tx.wait();
      return { txHash: rcpt.hash, block: rcpt.blockNumber };
    } catch (e) {
      // below-threshold reverts are expected for scores under theta(t)
      return { error: e.shortMessage || e.message };
    }
  }

  stop() {
    this.running = false;
    this.ledger.removeAllListeners("TransactionSubmitted");
  }

  // no-op setter so the rt-server control API stays compatible
  setRate() { /* rate is controlled by the on-chain generator, not here */ }
}
