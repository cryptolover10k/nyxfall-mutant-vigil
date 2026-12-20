#!/usr/bin/env bash
# One bounded vigil step, designed for cron: hunt ONE mutant, checkpoint every
# step (scheduled -> test-written -> verified -> decided), then exit.
# A machine restart loses at most the step in flight; the next cron tick
# resumes from the checkpoint and never re-calls Tirion for a written test.
# Schedule example (14 steps, 30 min apart = 7h unattended span):
#   */30 * * * * cd /path/to/nyxfall-mutant-vigil && ./scripts/overnight-step.sh night-2026-12-20 >> runs/night-2026-12-20.log 2>&1
# Prereqs: FortyTwo proxy on 127.0.0.1:8791, FORTYTWO_API_KEY +
# NYXFALL_TIRION_CMD in env (see docs/evidence.md). No prompts are answered.
set -u
cd "$(dirname "$0")/.."
RUN_ID="${1:-night-2026-12-20}"
mkdir -p runs
echo "[$(date -Is)] vigil step run $RUN_ID"
npm run build --silent || exit 1
RESUME=""
if [ -f "runs/$RUN_ID/checkpoint.json" ]; then RESUME="--resume"; fi
python3 /tmp/nyxfall-env.py node dist/cli/vigil.js crew \
  --max-mutants 1 --tirion-cap 20 --run-id "$RUN_ID" $RESUME
echo "[$(date -Is)] vigil step done run $RUN_ID"
