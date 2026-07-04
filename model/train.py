"""
Train the DAB-AE model and export weights for real-time inference.
Outputs:
  model/dabae.keras        - full trained Keras model
  model/metrics.json       - test-set accuracy / per-class report / confusion
  model/norm.json          - normalisation constants for the inference service
"""
import json, os
import numpy as np
import tensorflow as tf
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report, confusion_matrix

from dataset import make_dataset, normalize, FEATURE_NAMES, CLASS_NAMES, FEATURE_MAX
from dabae_model import build_dabae

HERE = os.path.dirname(os.path.abspath(__file__))

def main():
    tf.random.set_seed(7); np.random.seed(7)
    X, y = make_dataset(n_per_class=6000, seed=42)
    Xn = normalize(X)
    Xtr, Xte, ytr, yte = train_test_split(Xn, y, test_size=0.2, stratify=y, random_state=7)

    # class weights (normal is over-represented on purpose -> downweight it)
    counts = np.bincount(ytr)
    total = counts.sum()
    class_weight = {i: total / (len(counts) * c) for i, c in enumerate(counts)}

    model = build_dabae()
    model.compile(
        optimizer=tf.keras.optimizers.Adam(1e-3),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
    )
    cbs = [
        tf.keras.callbacks.EarlyStopping(patience=6, restore_best_weights=True, monitor="val_accuracy"),
        tf.keras.callbacks.ReduceLROnPlateau(patience=3, factor=0.5, monitor="val_loss"),
    ]
    hist = model.fit(
        Xtr, ytr, validation_split=0.15, epochs=60, batch_size=256,
        class_weight=class_weight, callbacks=cbs, verbose=2,
    )

    # evaluate
    proba = model.predict(Xte, verbose=0)
    ypred = proba.argmax(1)
    acc = float((ypred == yte).mean())
    report = classification_report(yte, ypred, target_names=CLASS_NAMES, output_dict=True, zero_division=0)
    cm = confusion_matrix(yte, ypred).tolist()

    # binary anomaly view: normal (0) vs any attack (>0)
    anom_true = (yte > 0).astype(int)
    anom_score = 1.0 - proba[:, 0]
    anom_pred = (anom_score > 0.5).astype(int)
    tp = int(((anom_pred == 1) & (anom_true == 1)).sum())
    tn = int(((anom_pred == 0) & (anom_true == 0)).sum())
    fp = int(((anom_pred == 1) & (anom_true == 0)).sum())
    fn = int(((anom_pred == 0) & (anom_true == 1)).sum())
    precision = tp / (tp + fp) if (tp + fp) else 0
    recall = tp / (tp + fn) if (tp + fn) else 0
    f1 = 2 * precision * recall / (precision + recall) if (precision + recall) else 0
    fpr = fp / (fp + tn) if (fp + tn) else 0

    metrics = {
        "test_accuracy": round(acc, 4),
        "binary_anomaly": {
            "precision": round(precision, 4), "recall": round(recall, 4),
            "f1": round(f1, 4), "fpr": round(fpr, 4),
            "tp": tp, "tn": tn, "fp": fp, "fn": fn,
        },
        "per_class": {k: {kk: round(vv, 4) for kk, vv in v.items()}
                      for k, v in report.items() if isinstance(v, dict)},
        "confusion_matrix": cm,
        "class_names": CLASS_NAMES,
        "epochs_trained": len(hist.history["loss"]),
    }

    model.save(os.path.join(HERE, "dabae.keras"))
    with open(os.path.join(HERE, "metrics.json"), "w") as f:
        json.dump(metrics, f, indent=2)
    with open(os.path.join(HERE, "norm.json"), "w") as f:
        json.dump({"feature_names": FEATURE_NAMES, "feature_max": FEATURE_MAX.tolist(),
                   "invert_index": 6, "class_names": CLASS_NAMES}, f, indent=2)

    print("\n=== DAB-AE training complete ===")
    print("test accuracy:", metrics["test_accuracy"])
    print("binary anomaly:", metrics["binary_anomaly"])
    print("saved: dabae.keras, metrics.json, norm.json")

if __name__ == "__main__":
    main()
