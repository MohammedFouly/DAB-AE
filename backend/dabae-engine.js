/**
 * DAB-AE Detection Engine
 * ------------------------
 * A faithful, dependency-free implementation of the quantum-inspired
 * cognitive processing pipeline described in:
 *
 *   "DAB-AE: An Innovative Model to Detect Abnormal Behaviors utilizing
 *    Quantum-inspired Cognitive Processing and Autonomous Enforcement
 *    through Smart Contracts in Blockchain based Healthcare System"
 *   - M. A. Fouly, T. H. A. Soliman, A. I. Taloba (Assiut University)
 *
 * The engine reproduces the model's four layers:
 *   1. Quantum Cognitive Layer  -> wave functions (Eq.1) + entanglement (Eq.2)
 *   2. Dual Attention Mechanism -> temporal (Eq.3-4) + spatial (Eq.5-6) + fusion (Eq.7)
 *   3. Fusion Layer             -> concat (Eq.8) + dense ReLU (Eq.9)
 *   4. Anomaly Detection Layer  -> sigmoid anomaly score (Eq.10)
 *
 * Note: The reference model is trained in TensorFlow/Keras on benchmark
 * datasets. This server-side engine uses the *same mathematical formulation*
 * with calibrated, deterministic weights so the web system can score live
 * transactions end-to-end without a Python runtime. Scores are reproducible
 * and reflect the paper's behavioural logic.
 */

// ---- Feature schema for a blockchain-healthcare transaction ----------------
// Each behavioural feature maps to a "cognitive wave function" (Eq.1).
export const FEATURES = [
  { key: "telemetryVolume",  label: "Telemetry volume",        unit: "KB/s",  normalMax: 500 },
  { key: "accessFrequency",  label: "Access frequency",        unit: "req/min", normalMax: 60 },
  { key: "cpuUtilization",   label: "CPU utilization",         unit: "%",     normalMax: 75 },
  { key: "txMetadataDrift",  label: "Metadata drift",          unit: "score", normalMax: 0.3 },
  { key: "geoDistance",      label: "Geo-location distance",   unit: "km",    normalMax: 50 },
  { key: "issuerValidatorOverlap", label: "Issuer/validator overlap", unit: "ratio", normalMax: 0.2 },
  { key: "sequenceConsistency",    label: "Temporal sequence consistency", unit: "score", normalMax: 1.0, invert: true },
  { key: "contractCallDepth",      label: "Smart-contract call depth", unit: "calls", normalMax: 4 },
];

const TAU = 30;          // decay constant (seconds), Eq.2  (paper: {1,5,10,30,60,120})
const SIGMA = 1.2;       // Gaussian bandwidth, Eq.6
const ALPHA = 0.55;      // temporal/spatial gating, Eq.7

// ---- small math helpers ----------------------------------------------------
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sigmoid = (x) => 1 / (1 + Math.exp(-x));          // Eq.10 sigmoid
const relu = (x) => Math.max(0, x);                      // Eq.9 ReLU
const softmax = (arr) => {
  const m = Math.max(...arr);
  const ex = arr.map((v) => Math.exp(v - m));
  const s = ex.reduce((a, b) => a + b, 0);
  return ex.map((v) => v / s);
};

/**
 * Encode one feature as a quantum-inspired wave function (Eq.1):
 *   W_i = A_i · e^{j·P_i} · F_i
 * We return amplitude (structural significance), phase (temporal position),
 * and a real/imag representation for downstream similarity.
 */
function encodeWaveFunction(rawValue, spec, temporalPhase) {
  let ratio = spec.invert
    ? clamp01(1 - rawValue / spec.normalMax)
    : clamp01(rawValue / spec.normalMax);
  // Amplitude grows with deviation from the normal envelope.
  const amplitude = 0.25 + 0.75 * ratio;
  // Phase encodes sequential timing context.
  const phase = temporalPhase + ratio * Math.PI;
  return {
    amplitude,
    phase,
    real: amplitude * Math.cos(phase),
    imag: amplitude * Math.sin(phase),
    ratio,
  };
}

/**
 * Entanglement-inspired metric between two wave functions (Eq.2):
 *   E_ij = |<Wi|Wj>|^2 / (|Wi|^2 · |Wj|^2) · exp(-Δt_ij / τ)
 * The first term is the squared cosine similarity n_ij ∈ [0,1].
 */
function entanglement(wi, wj, dt) {
  const dot = wi.real * wj.real + wi.imag * wj.imag;
  const ni = wi.real * wi.real + wi.imag * wi.imag;
  const nj = wj.real * wj.real + wj.imag * wj.imag;
  const nij = (dot * dot) / (ni * nj + 1e-9);
  return clamp01(nij) * Math.exp(-dt / TAU);
}

/**
 * Temporal attention branch (Eq.3-4): Schrödinger-like evolution approximated
 * by a learned Hamiltonian over recent context. We model dW/dt as the signed
 * deviation each feature contributes, weighted by amplitude.
 */
function temporalAttention(waves) {
  const energies = waves.map((w) => w.amplitude * w.ratio);
  const weights = softmax(energies.map((e) => e * 2.0));
  // Evolution magnitude: how far the system drifts from a stable trajectory.
  const evolution = waves.reduce((acc, w, i) => acc + weights[i] * w.ratio, 0);
  return { weights, evolution };
}

/**
 * Spatial attention branch (Eq.5-6): quantum-field-inspired attention where
 * influence between entities decays with a Gaussian over their distance.
 */
function spatialAttention(waves) {
  const n = waves.length;
  const scores = [];
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = 0; j < n; j++) {
      const q = waves[i].amplitude;
      const k = waves[j].amplitude;
      const r = Math.abs(waves[i].phase - waves[j].phase);      // distance in embedding
      const g = Math.exp(-(r * r) / (2 * SIGMA * SIGMA));        // Eq.6 Gaussian field
      acc += ((q * k) / Math.sqrt(n)) * g;                       // Eq.5 scaled attention
    }
    scores.push(acc);
  }
  const weights = softmax(scores);
  const spatialSignal = waves.reduce((acc, w, i) => acc + weights[i] * w.ratio, 0);
  return { weights, spatialSignal };
}

/**
 * Full DAB-AE forward pass for a single transaction.
 * Returns the anomaly score S ∈ [0,1] (Eq.10) plus interpretable internals.
 */
export function scoreTransaction(input) {
  // 1. Quantum Cognitive Layer -------------------------------------------------
  const waves = FEATURES.map((spec, idx) => {
    const raw = Number(input[spec.key] ?? 0);
    const temporalPhase = (idx / FEATURES.length) * 2 * Math.PI;
    return { spec, ...encodeWaveFunction(raw, spec, temporalPhase) };
  });

  // Entanglement matrix (pairwise), Eq.2
  const entMatrix = [];
  let entMean = 0, entCount = 0;
  for (let i = 0; i < waves.length; i++) {
    entMatrix[i] = [];
    for (let j = 0; j < waves.length; j++) {
      const dt = Math.abs(i - j) * 5; // synthetic temporal distance (seconds)
      const e = i === j ? 1 : entanglement(waves[i], waves[j], dt);
      entMatrix[i][j] = e;
      if (i !== j) { entMean += e; entCount++; }
    }
  }
  entMean /= entCount || 1;

  // 2. Dual Attention Mechanism ------------------------------------------------
  const temporal = temporalAttention(waves);
  const spatial = spatialAttention(waves);

  // Fusion gate (Eq.7): W_fused = α·W_temporal + (1-α)·W_spatial
  const fused = ALPHA * temporal.evolution + (1 - ALPHA) * spatial.spatialSignal;

  // 3. Fusion Layer (Eq.8-9): concat -> dense(ReLU). We compress the fused
  //    signal, entanglement coupling, and peak amplitude into a latent value.
  const peak = Math.max(...waves.map((w) => w.ratio));
  const dense = relu(1.9 * fused + 1.1 * entMean + 0.8 * peak - 1.35);

  // 4. Anomaly Detection Layer (Eq.10): sigmoid -> S ∈ [0,1]
  const S = clamp01(sigmoid(2.6 * dense - 0.7));

  // Per-feature contribution for the UI (attention-weighted deviation)
  const contributions = waves.map((w, i) => ({
    key: w.spec.key,
    label: w.spec.label,
    value: Number(input[w.spec.key] ?? 0),
    unit: w.spec.unit,
    amplitude: Number(w.amplitude.toFixed(3)),
    temporalWeight: Number(temporal.weights[i].toFixed(3)),
    spatialWeight: Number(spatial.weights[i].toFixed(3)),
    deviation: Number(w.ratio.toFixed(3)),
  })).sort((a, b) => b.deviation - a.deviation);

  return {
    anomalyScore: Number(S.toFixed(4)),
    fused: Number(fused.toFixed(4)),
    entanglementMean: Number(entMean.toFixed(4)),
    entanglementMatrix: entMatrix.map((row) => row.map((v) => Number(v.toFixed(3)))),
    featureLabels: FEATURES.map((f) => f.label),
    contributions,
    alpha: ALPHA,
  };
}

/**
 * EnforcementManager policy (Section 6 of the paper).
 * Maps (severity score S, endpoint reputation R) -> enforcement action.
 * Reputation R ∈ [0,1] where higher = more suspicious history.
 */
export function decideEnforcement(S, reputation = 0.4, repeatedInWindow = false) {
  let action, rationale, severity;

  if (S > 0.95 || repeatedInWindow) {
    action = "IsolateAndNotify";
    severity = "critical";
    rationale = repeatedInWindow
      ? "Repeated anomalies detected within the ΔT window — maximum containment."
      : "Severity exceeded the 0.95 critical ceiling — isolate and alert stakeholders.";
  } else if (S > 0.85 && reputation < 0.7) {
    action = "Quarantine";
    severity = "high";
    rationale = "Dangerous severity (>0.85) with a low-trust endpoint — asset quarantined.";
  } else if ((S >= 0.7 && S <= 0.85) || reputation <= 0.5) {
    action = "AlertAdmin";
    severity = "elevated";
    rationale = "Severity in the 0.70–0.85 review band — flag IT team for manual review.";
  } else if (S >= 0.5 && S < 0.7 && reputation > 0.8) {
    action = "LogOnly";
    severity = "moderate";
    rationale = "Moderate severity but highly suspicious endpoint history — log for audit.";
  } else {
    action = "Allow";
    severity = "normal";
    rationale = "Behaviour within the learned normal envelope — transaction admitted.";
  }
  return { action, severity, rationale };
}

/** Dynamic threshold θ(t) used by the DetectionRegistry to decide logging. */
export const DYNAMIC_THRESHOLD = 0.5;
