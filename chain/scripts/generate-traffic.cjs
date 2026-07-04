/**
 * On-chain traffic generator
 * ---------------------------
 * Submits healthcare transactions to the deployed HealthcareLedger contract,
 * producing GENUINE on-chain TransactionSubmitted events for the detector to
 * consume. This plays the role hospital systems / devices would play in
 * production. Feature distributions match the trained model's five classes.
 *
 * Usage (after `npx hardhat node` and deploy):
 *   node scripts/generate-traffic.cjs            # defaults: 18% attacks, 1.5s
 *   ATTACK_RATE=0.35 INTERVAL_MS=800 node scripts/generate-traffic.cjs
 */
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

const ATTACK_RATE = parseFloat(process.env.ATTACK_RATE || "0.18");
const INTERVAL_MS = parseInt(process.env.INTERVAL_MS || "1500", 10);
const DEVICES = ["ehr-node-01", "ehr-node-02", "ehr-node-03", "pharmacy-07",
  "lab-gateway-2", "insurance-api", "radiology-11", "icu-monitor-4"];

const gauss = (m, s) => {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return m + s * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const pos = (x) => Math.max(0, x);
const clip01 = (x) => Math.max(0, Math.min(1, x));

function sample(cls) {
  switch (cls) {
    case 1: return { tel: pos(gauss(240,70)), acc: pos(gauss(32,12)), cpu: pos(gauss(52,14)),
      drift: clip01(gauss(0.6,0.15)), geo: pos(gauss(250,120)), ov: pos(gauss(0.12,0.06)),
      seq: clip01(gauss(0.7,0.12)), depth: pos(gauss(3,0.9)) };
    case 2: return { tel: pos(gauss(400,90)), acc: pos(gauss(52,14)), cpu: pos(gauss(68,12)),
      drift: clip01(gauss(0.4,0.14)), geo: pos(gauss(45,20)), ov: clip01(gauss(0.9,0.07)),
      seq: clip01(gauss(0.55,0.14)), depth: pos(gauss(4,1.0)) };
    case 3: return { tel: pos(gauss(220,70)), acc: pos(gauss(30,10)), cpu: pos(gauss(50,13)),
      drift: clip01(gauss(0.45,0.15)), geo: pos(gauss(28,15)), ov: pos(gauss(0.16,0.08)),
      seq: clip01(gauss(0.2,0.12)), depth: pos(gauss(3,0.9)) };
    case 4: return { tel: pos(gauss(720,160)), acc: pos(gauss(110,30)), cpu: pos(gauss(92,8)),
      drift: clip01(gauss(0.62,0.15)), geo: pos(gauss(280,140)), ov: clip01(gauss(0.65,0.15)),
      seq: clip01(gauss(0.32,0.14)), depth: pos(gauss(8.5,1.8)) };
    default: return { tel: pos(gauss(180,60)), acc: pos(gauss(22,8)), cpu: pos(gauss(40,12)),
      drift: pos(gauss(0.05,0.04)), geo: pos(gauss(10,8)), ov: pos(gauss(0.05,0.04)),
      seq: clip01(gauss(0.96,0.04)), depth: pos(gauss(2,0.7)) };
  }
}

// feature scaling to match HealthcareLedger (drift/overlap/seq scaled 1e3)
const S3 = (x) => Math.round(x * 1000);
const R = (x) => Math.round(x);

async function main() {
  const dep = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "deployment.json"), "utf8"));
  const [signer] = await hre.ethers.getSigners();
  const ledger = new hre.ethers.Contract(
    dep.contracts.HealthcareLedger.address,
    dep.contracts.HealthcareLedger.abi, signer);

  console.log(`Submitting on-chain transactions to HealthcareLedger @ ${dep.contracts.HealthcareLedger.address}`);
  console.log(`attackRate=${ATTACK_RATE} interval=${INTERVAL_MS}ms — Ctrl-C to stop.`);

  let n = 0;
  async function tick() {
    const isAttack = Math.random() < ATTACK_RATE;
    const cls = isAttack ? 1 + Math.floor(Math.random() * 4) : 0;
    const f = sample(cls);
    const device = DEVICES[Math.floor(Math.random() * DEVICES.length)];
    const deviceId = hre.ethers.encodeBytes32String(device.slice(0, 31));
    try {
      const tx = await ledger.submitTransaction(
        deviceId, R(f.tel), R(f.acc), R(f.cpu), S3(f.drift),
        R(f.geo), S3(f.ov), S3(f.seq), R(f.depth));
      await tx.wait();
      n++;
      const label = ["normal","tampering","collusion","injection","exploit"][cls];
      console.log(`  #${n} submitted  device=${device} class=${label}`);
    } catch (e) {
      console.error("  submit failed:", e.message);
    }
  }
  setInterval(tick, INTERVAL_MS);
  tick();
}

main().catch((e) => { console.error(e); process.exit(1); });
