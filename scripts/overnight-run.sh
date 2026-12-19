#!/usr/bin/env bash
# Genuine unattended overnight vigil: Omega crew batches of 2 mutants,
# paced 25 minutes apart (disclosed pacing, like a cron vigil), resuming
# from the checkpoint each batch. Do not touch it while it runs;
# answering prompts counts as touching for the Night Shift run log.
# Prereqs: FortyTwo proxy on 127.0.0.1:8791, /tmp wrappers present,
# FORTYTWO_API_KEY + NYXFALL_TIRION_CMD in env (see docs/evidence.md).
set -u
cd "$(dirname "$0")/.."
RUN_ID="${1:-night-2026-12-19}"
BATCHES="${BATCHES:-14}"
PACE_SECONDS="${PACE_SECONDS:-1500}"
npm run build
for i in $(seq 1 "$BATCHES"); do
  echo "[$(date -Is)] batch $i/$BATCHES run $RUN_ID"
  # First batch starts fresh; later batches resume from checkpoint.
  RESUME=""
  if [ -f "runs/$RUN_ID/checkpoint.json" ]; then RESUME="--resume"; fi
  python3 /tmp/nyxfall-env.py node dist/cli/vigil.js crew \
    --max-mutants 2 --tirion-cap 20 --run-id "$RUN_ID" $RESUME || true
  if [ "$i" -lt "$BATCHES" ]; then sleep "$PACE_SECONDS"; fi
done
echo "[$(date -Is)] overnight vigil finished: runs/$RUN_ID/report.md"
