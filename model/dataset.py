"""
DAB-AE dataset generator
-------------------------
Produces a labeled dataset whose per-class statistical structure reproduces the
abnormal behaviours characterised in the paper:

  0  normal      - routine authenticated clinical traffic
  1  tampering   - falsified records + spoofed geo-metadata
  2  collusion   - suspicious issuer/validator collaboration
  3  injection   - chronologically inconsistent record sequences
  4  exploit      - unexpected smart-contract calls / fund diversion

The 8 features match the live system's feature schema. Each class is drawn from
its own multivariate distribution with realistic overlap, so the network has to
LEARN separating boundaries rather than reading a trivial threshold.

This is reconstructed data with the same *shape* as the paper's threat model;
it is NOT the public UNSW-NB15 / TON_IoT benchmarks. Trained weights therefore
demonstrate the architecture working end-to-end, not the paper's exact scores.
"""
import numpy as np

FEATURE_NAMES = [
    "telemetryVolume", "accessFrequency", "cpuUtilization", "txMetadataDrift",
    "geoDistance", "issuerValidatorOverlap", "sequenceConsistency", "contractCallDepth",
]
CLASS_NAMES = ["normal", "tampering", "collusion", "injection", "exploit"]

# Realistic operating ranges used for normalisation (shared with the JS engine).
FEATURE_MAX = np.array([500, 60, 75, 0.3, 50, 0.2, 1.0, 4.0], dtype=np.float32)

def _clip_nonneg(x):
    return np.clip(x, 0.0, None)

def sample_class(cls: int, n: int, rng: np.random.Generator) -> np.ndarray:
    """Draw n raw feature vectors for a given class."""
    if cls == 0:  # normal
        tel = rng.normal(180, 60, n)
        acc = rng.normal(22, 8, n)
        cpu = rng.normal(40, 12, n)
        drift = np.abs(rng.normal(0.05, 0.04, n))
        geo = np.abs(rng.normal(10, 8, n))
        overlap = np.abs(rng.normal(0.05, 0.04, n))
        seq = np.clip(rng.normal(0.96, 0.04, n), 0, 1)
        depth = np.abs(rng.normal(2, 0.7, n))
    elif cls == 1:  # tampering: high metadata drift + large geo jump
        tel = rng.normal(240, 70, n)
        acc = rng.normal(32, 12, n)
        cpu = rng.normal(52, 14, n)
        drift = np.clip(rng.normal(0.6, 0.15, n), 0, 1)
        geo = np.abs(rng.normal(250, 120, n))
        overlap = np.abs(rng.normal(0.12, 0.06, n))
        seq = np.clip(rng.normal(0.7, 0.12, n), 0, 1)
        depth = np.abs(rng.normal(3, 0.9, n))
    elif cls == 2:  # collusion: very high issuer/validator overlap
        tel = rng.normal(400, 90, n)
        acc = rng.normal(52, 14, n)
        cpu = rng.normal(68, 12, n)
        drift = np.clip(rng.normal(0.4, 0.14, n), 0, 1)
        geo = np.abs(rng.normal(45, 20, n))
        overlap = np.clip(rng.normal(0.9, 0.07, n), 0, 1)
        seq = np.clip(rng.normal(0.55, 0.14, n), 0, 1)
        depth = np.abs(rng.normal(4, 1.0, n))
    elif cls == 3:  # injection: broken temporal sequence consistency
        tel = rng.normal(220, 70, n)
        acc = rng.normal(30, 10, n)
        cpu = rng.normal(50, 13, n)
        drift = np.clip(rng.normal(0.45, 0.15, n), 0, 1)
        geo = np.abs(rng.normal(28, 15, n))
        overlap = np.abs(rng.normal(0.16, 0.08, n))
        seq = np.clip(rng.normal(0.2, 0.12, n), 0, 1)
        depth = np.abs(rng.normal(3, 0.9, n))
    else:          # exploit: deep contract calls + resource spikes
        tel = rng.normal(720, 160, n)
        acc = rng.normal(110, 30, n)
        cpu = rng.normal(92, 8, n)
        drift = np.clip(rng.normal(0.62, 0.15, n), 0, 1)
        geo = np.abs(rng.normal(280, 140, n))
        overlap = np.clip(rng.normal(0.65, 0.15, n), 0, 1)
        seq = np.clip(rng.normal(0.32, 0.14, n), 0, 1)
        depth = np.abs(rng.normal(8.5, 1.8, n))

    X = np.stack([tel, acc, cpu, drift, geo, overlap, seq, depth], axis=1)
    return _clip_nonneg(X).astype(np.float32)

def make_dataset(n_per_class=6000, seed=42):
    rng = np.random.default_rng(seed)
    Xs, ys = [], []
    # normal is the majority class in real traffic -> weight it heavier
    counts = [n_per_class * 3, n_per_class, n_per_class, n_per_class, n_per_class]
    for cls, cnt in enumerate(counts):
        Xs.append(sample_class(cls, cnt, rng))
        ys.append(np.full(cnt, cls, dtype=np.int64))
    X = np.concatenate(Xs, 0)
    y = np.concatenate(ys, 0)
    # shuffle
    idx = rng.permutation(len(X))
    return X[idx], y[idx]

def normalize(X):
    """Scale raw features to ~[0,1] envelope; sequenceConsistency is inverted
    (low consistency = more anomalous) to match the engine's deviation logic."""
    Xn = X / FEATURE_MAX
    Xn[:, 6] = 1.0 - np.clip(X[:, 6] / FEATURE_MAX[6], 0, 1)  # invert seq consistency
    return np.clip(Xn, 0, 4).astype(np.float32)

if __name__ == "__main__":
    X, y = make_dataset()
    print("dataset:", X.shape, "labels:", np.bincount(y))
    Xn = normalize(X)
    print("normalized range:", Xn.min(), Xn.max())
