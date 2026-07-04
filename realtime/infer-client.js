/**
 * Inference client
 * ----------------
 * Talks to the Python DAB-AE model service (trained Keras network). If that
 * service is unavailable, it transparently falls back to the equation-faithful
 * JS engine so the real-time pipeline never stalls.
 */
import { scoreTransaction } from "../backend/dabae-engine.js";

const INFER_URL = process.env.INFER_URL || "http://127.0.0.1:5005/infer";
const HEALTH_URL = INFER_URL.replace("/infer", "/health");

let modelAvailable = false;

export async function checkModel() {
  try {
    const res = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(1500) });
    modelAvailable = res.ok;
  } catch {
    modelAvailable = false;
  }
  return modelAvailable;
}

export function isModelAvailable() { return modelAvailable; }

/**
 * Returns { anomalyScore, className, classProbs, contributions, source }
 * source is "trained-model" or "js-engine-fallback".
 */
export async function infer(features) {
  if (modelAvailable) {
    try {
      const res = await fetch(INFER_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ features }),
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const d = await res.json();
        return { ...d, source: "trained-model" };
      }
    } catch {
      modelAvailable = false; // trip the breaker; will re-check periodically
    }
  }
  // fallback: JS equation engine
  const r = scoreTransaction(features);
  return {
    anomalyScore: r.anomalyScore,
    className: r.anomalyScore > 0.5 ? "anomaly" : "normal",
    classProbs: null,
    contributions: r.contributions.map((c) => ({
      feature: c.key, deviation: c.deviation, value: c.value,
    })),
    source: "js-engine-fallback",
  };
}
