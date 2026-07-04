
A full-stack system that runs the **DAB-AE** model
(*Detect Abnormal Behaviors with Autonomous Enforcement*) from the paper:

> *DAB-AE: An Innovative Model to Detect Abnormal Behaviors utilizing
> Quantum-inspired Cognitive Processing and Autonomous Enforcement through
> Smart Contracts in Blockchain based Healthcare System*
> — M. A. Fouly, T. H. A. Soliman, A. I. Taloba (Assiut University, Egypt)

The system detects abnormal behaviours **in real time**: a blockchain-healthcare
network streams transactions continuously, each is scored the instant it appears
by a **trained DAB-AE neural network**, and anomalies are enforced and anchored
on-chain **autonomously — with no manual input**.

---
## Quick start

```bash
cd dabae-system
./start.sh
```

`start.sh` installs dependencies, trains the model if needed (~1 min, one time),
starts the Python inference service, then the Node real-time server. Then open:

- **http://localhost:3000/realtime.html** — live dashboard
- **http://localhost:3000/** — manual console

To run the pieces manually:

```bash
# 1. train the model (one time) -> model/dabae.keras
cd model && pip install -r requirements.txt && python3 train.py

# 2. start the inference service (terminal 1)
cd model && python3 infer_service.py           # port 5005

# 3. start the real-time server (terminal 2)
npm install && npm start                        # port 3000
```


### The trained model

`model/` contains a **real, trained** TensorFlow/Keras implementation of the
DAB-AE architecture:

- `dabae_model.py` — the network: a `QuantumCognitiveLayer` (learned amplitude &
  phase per feature -> complex-style embedding + entanglement energy), a
  `DualAttention` layer (temporal + spatial heads fused by a learned gate alpha),
  a fusion dense block, and a softmax over {normal, tampering, collusion,
  injection, exploit}. The anomaly score is `S = 1 - P(normal)`.
- `dataset.py` — generates a labeled dataset reproducing the statistical
  structure of the paper's five behaviour classes.
- `train.py` — trains with Adam + early stopping, saves `dabae.keras`,
  `metrics.json`, `norm.json`.
- `infer_service.py` — Flask service exposing `POST /infer`.

### Swapping in a real blockchain

`simulator.js` is one data source; `chain-listener.js` is the other. To run
against a **real local blockchain** (Hardhat or Ganache), start the chain,
deploy the contracts, then launch the detector in chain mode:

```bash
# terminal A — local chain
cd chain && npm install && npx hardhat node

# terminal B — deploy the 4 contracts, writes chain/deployment.json
cd chain && npm run deploy

# terminal C — model service + detector listening to on-chain events
cd model && python3 infer_service.py &
cd .. && DATA_SOURCE=chain npm start        # dashboard: /realtime.html

# terminal D — submit real on-chain transactions (hospital-system role)
cd chain && npm run generate
```

Now the detector reacts to genuine `TransactionSubmitted` events emitted by the
`HealthcareLedger` contract — not a JS timer. Optionally set
`CHAIN_WRITEBACK=1 CHAIN_PK=0x...` to have confirmed detections written back
on-chain via `DetectionRegistry.logDetection`. Full details in `chain/README.md`.

The only thing that changes between modes is which data source the server
instantiates (`DATA_SOURCE=simulator|chain`); the inference, enforcement,
ledger, and dashboard code are identical.

## Real-time API

| Endpoint | Purpose |
|---|---|
| `WS /stream` | live transaction + stats events |
| `GET  /api/rt/status` | running state, rates, live metrics |
| `POST /api/rt/start` \| `/stop` | control the stream |
| `POST /api/rt/rate` | adjust attack rate / speed |
| `GET  /api/rt/ledger` | on-chain detections |
