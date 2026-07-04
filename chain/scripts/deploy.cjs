/**
 * Deploys the DAB-AE contract suite to the local Hardhat chain and writes
 * addresses + ABIs to chain/deployment.json for the listener and generator.
 *
 *   HealthcareLedger     - on-chain transaction source (emits events)
 *   DetectionRegistry    - immutable anomaly log
 *   EnforcementManager   - autonomous response, bound to the registry
 *   AdaptiveLearning     - validator consensus -> model update
 */
const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const [deployer, ...rest] = await hre.ethers.getSigners();
  console.log("Deployer:", deployer.address);

  // 1. HealthcareLedger (transaction source)
  const Ledger = await hre.ethers.getContractFactory("HealthcareLedger");
  const ledger = await Ledger.deploy();
  await ledger.waitForDeployment();

  // 2. DetectionRegistry
  const Registry = await hre.ethers.getContractFactory("DetectionRegistry");
  const registry = await Registry.deploy();
  await registry.waitForDeployment();

  // 3. EnforcementManager (needs registry address)
  const Enf = await hre.ethers.getContractFactory("EnforcementManager");
  const enforcement = await Enf.deploy(await registry.getAddress());
  await enforcement.waitForDeployment();

  // 4. AdaptiveLearning (needs a validator set — use the first 6 signers)
  const validators = rest.slice(0, 6).map((s) => s.address);
  const Adaptive = await hre.ethers.getContractFactory("AdaptiveLearning");
  const adaptive = await Adaptive.deploy(validators.length ? validators : [deployer.address]);
  await adaptive.waitForDeployment();

  const artifactsDir = path.join(__dirname, "..", "artifacts", "contracts");
  function abiOf(contract, file) {
    const j = JSON.parse(fs.readFileSync(
      path.join(artifactsDir, file, `${contract}.json`), "utf8"));
    return j.abi;
  }

  const deployment = {
    network: "localhost",
    rpcUrl: "http://127.0.0.1:8545",
    wsUrl: "ws://127.0.0.1:8545",
    chainId: 31337,
    deployer: deployer.address,
    contracts: {
      HealthcareLedger: {
        address: await ledger.getAddress(),
        abi: abiOf("HealthcareLedger", "HealthcareLedger.sol"),
      },
      DetectionRegistry: {
        address: await registry.getAddress(),
        abi: abiOf("DetectionRegistry", "DABAEEnforcement.sol"),
      },
      EnforcementManager: {
        address: await enforcement.getAddress(),
        abi: abiOf("EnforcementManager", "DABAEEnforcement.sol"),
      },
      AdaptiveLearning: {
        address: await adaptive.getAddress(),
        abi: abiOf("AdaptiveLearning", "DABAEEnforcement.sol"),
      },
    },
    validators,
  };

  const out = path.join(__dirname, "..", "deployment.json");
  fs.writeFileSync(out, JSON.stringify(deployment, null, 2));
  console.log("\nDeployed:");
  for (const [name, c] of Object.entries(deployment.contracts)) {
    console.log(`  ${name.padEnd(20)} ${c.address}`);
  }
  console.log(`\nWrote ${out}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
