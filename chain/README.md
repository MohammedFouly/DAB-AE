# DAB-AE Local Blockchain (Hardhat)

This runs the DAB-AE contracts on a **real local blockchain** so the detector
listens to genuine on-chain events instead of the built-in simulator.

## Contracts

- `HealthcareLedger.sol` — healthcare transactions are submitted here; each
  submission emits a `TransactionSubmitted` event carrying the 8 behavioural
  features. **This is the real on-chain event source.**
- `DABAEEnforcement.sol` — the three Section-6 contracts: `DetectionRegistry`
  (immutable anomaly log), `EnforcementManager` (autonomous response),
  `AdaptiveLearning` (validator consensus → model update).

## One-time setup

```bash
cd chain
npm install          # installs hardhat + ethers (downloads solc on first compile)
npx hardhat compile  # compiles the contracts
```

> Compilation downloads the Solidity compiler from `binaries.soliditylang.org`.
> This needs internet access the first time (it caches afterwards).

## Run the full real-chain pipeline (4 terminals)

**Terminal A — start the local chain:**
```bash
cd chain
npx hardhat node                       # RPC at http://127.0.0.1:8545, chainId 31337
```

**Terminal B — deploy the contracts:**
```bash
cd chain
npm run deploy                         # writes chain/deployment.json (addresses + ABIs)
```

**Terminal C — start the model service + detector in CHAIN mode:**
```bash
# model inference service (if not already running)
cd model && python3 infer_service.py &

# detector listening to on-chain events instead of the simulator
cd ..
DATA_SOURCE=chain npm start            # dashboard at http://localhost:3000/realtime.html
```

To also **write detections back on-chain** (calls `DetectionRegistry.logDetection`),
supply one of the Hardhat account private keys (printed by `npx hardhat node`):
```bash
DATA_SOURCE=chain CHAIN_WRITEBACK=1 CHAIN_PK=0xac0974...ff80 npm start
```

**Terminal D — generate on-chain traffic** (plays the role of hospital systems):
```bash
cd chain
npm run generate                       # submits transactions -> emits real events
# tune it:
ATTACK_RATE=0.35 INTERVAL_MS=800 npm run generate
```

Now every transaction the generator submits is a real on-chain event; the
detector picks it up from the chain, scores it with the trained DAB-AE model,
enforces autonomously, and (optionally) records the detection back on-chain.
The dashboard shows the live stream exactly as before, but the `data source`
is now the blockchain, not the simulator.

## Switching back to the simulator

Just start the server without `DATA_SOURCE`:
```bash
npm start        # simulator mode (default)
```

## Using Ganache instead of Hardhat

Point the listener at Ganache's RPC:
```bash
# start Ganache on :8545, deploy the contracts to it (e.g. via hardhat --network),
# then:
DATA_SOURCE=chain npm start
```
The listener reads `chain/deployment.json` for addresses/ABIs and connects to
the `rpcUrl` there; change that URL to Ganache's if needed.
