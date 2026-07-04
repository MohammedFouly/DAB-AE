#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# DAB-AE real-time system launcher
# Starts the Python model inference service, then the Node real-time server.
# ---------------------------------------------------------------------------
set -e
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

echo "[1/3] Installing Node dependencies..."
npm install --silent

echo "[2/3] Setting up Python model service..."
if [ ! -f model/dabae.keras ]; then
  echo "      No trained model found — training now (one-time, ~1 min)..."
  pip install -r model/requirements.txt --quiet --break-system-packages 2>/dev/null || pip install -r model/requirements.txt --quiet
  ( cd model && python3 train.py )
else
  echo "      Trained model found: model/dabae.keras"
fi

echo "[3/3] Launching services..."
# start inference service in background
( cd model && INFER_PORT=5005 python3 infer_service.py ) &
INFER_PID=$!
echo "      Inference service PID $INFER_PID (port 5005)"

# give it a moment, then start the RT server (foreground)
sleep 4
echo ""
echo "  ==> Open http://localhost:3000/realtime.html for the LIVE dashboard"
echo "  ==> Open http://localhost:3000/           for the manual console"
echo ""
trap "kill $INFER_PID 2>/dev/null" EXIT
node realtime/rt-server.js
