"""
DAB-AE inference microservice
------------------------------
Loads the trained Keras model and exposes a single scoring endpoint the Node
backend calls for every streamed transaction. Kept intentionally small and
stateless so it can be scaled horizontally.

  POST /infer   { "features": {telemetryVolume:.., ...} }  or  {"batch":[{...},...]}
  ->            { anomalyScore, predictedClass, className, classProbs, contributions }

Run:  python3 infer_service.py   (defaults to port 5005)
"""
import json, os
import numpy as np
from flask import Flask, request, jsonify
import tensorflow as tf
from dabae_model import QuantumCognitiveLayer, DualAttention  # registers custom layers

HERE = os.path.dirname(os.path.abspath(__file__))
model = tf.keras.models.load_model(os.path.join(HERE, "dabae.keras"), compile=False)
with open(os.path.join(HERE, "norm.json")) as f:
    NORM = json.load(f)

FNAMES = NORM["feature_names"]
FMAX = np.array(NORM["feature_max"], dtype=np.float32)
INV = NORM["invert_index"]
CLASSES = NORM["class_names"]

app = Flask(__name__)

def to_vector(feat: dict) -> np.ndarray:
    return np.array([float(feat.get(n, 0.0)) for n in FNAMES], dtype=np.float32)

def normalize(X: np.ndarray) -> np.ndarray:
    Xn = X / FMAX
    Xn[:, INV] = 1.0 - np.clip(X[:, INV] / FMAX[INV], 0, 1)
    return np.clip(Xn, 0, 4).astype(np.float32)

def contributions(raw_vec: np.ndarray):
    """Per-feature deviation from the normal envelope, for UI explainability."""
    dev = raw_vec / FMAX
    dev[INV] = 1.0 - np.clip(raw_vec[INV] / FMAX[INV], 0, 1)
    dev = np.clip(dev, 0, 1)
    order = np.argsort(-dev)
    return [{"feature": FNAMES[i], "deviation": round(float(dev[i]), 3),
             "value": round(float(raw_vec[i]), 3)} for i in order]

@app.post("/infer")
def infer():
    data = request.get_json(force=True)
    batch = data.get("batch") or [data.get("features", {})]
    raw = np.stack([to_vector(f) for f in batch])
    Xn = normalize(raw.copy())
    proba = model.predict(Xn, verbose=0)
    out = []
    for i, p in enumerate(proba):
        cls = int(p.argmax())
        out.append({
            "anomalyScore": round(float(1.0 - p[0]), 4),   # 1 - P(normal)
            "predictedClass": cls,
            "className": CLASSES[cls],
            "classProbs": {CLASSES[j]: round(float(p[j]), 4) for j in range(len(CLASSES))},
            "contributions": contributions(raw[i]),
        })
    return jsonify(out if "batch" in data else out[0])

@app.get("/health")
def health():
    return jsonify({"status": "ok", "classes": CLASSES, "features": FNAMES})

if __name__ == "__main__":
    port = int(os.environ.get("INFER_PORT", 5005))
    print(f"DAB-AE inference service on :{port}")
    app.run(host="127.0.0.1", port=port, threaded=True)
