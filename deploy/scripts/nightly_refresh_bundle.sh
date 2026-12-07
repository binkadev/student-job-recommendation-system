#!/usr/bin/env bash
# Nightly Global-IDF TF-IDF + CSR Sparse Job Index bundle refresh.
# Suggested cron (02:00 UTC):
#   0 2 * * * /opt/sjrs/deploy/scripts/nightly_refresh_bundle.sh >> /var/log/sjrs-bundle-refresh.log 2>&1

set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
COMPOSE_CMD=(docker compose -f "${APP_DIR}/docker-compose.yml" -f "${APP_DIR}/docker-compose.prod.yml")
RESTART_AI="${RESTART_AI:-false}"

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Starting nightly backfill + TF-IDF + CSR Job Index bundle refresh..."

cd "${APP_DIR}"

# 1. Backfill any un-snapshotted or missing-skills_hash ACTIVE jobs (fast keyset cursor, no-op if fresh)
"${COMPOSE_CMD[@]}" --profile trainer run --rm \
    --entrypoint python ai-trainer \
    -m offline.backfill_job_nlp --workers 2 --batch-size 200

# 2. Incrementally update df_state.sqlite (Zero-NLP fast path), hydrate tfidf_model.pkl,
#    build float64 CSR job_index.npz, and atomically swap /app/models/tfidf/current.json.
"${COMPOSE_CMD[@]}" --profile trainer run --rm ai-trainer --drop-bootstrap

# 3. RuntimeBundleHolder automatically swaps the immutable bundle per worker on (st_ino, st_mtime_ns).
#    Set RESTART_AI=true if you prefer a hard container restart instead of zero-downtime swap.
if [[ "${RESTART_AI}" == "true" ]]; then
    echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Restarting ai-service..."
    "${COMPOSE_CMD[@]}" restart ai-service
fi

# 4. Probe ai-service /health inside the private container network to confirm new indexVersion is live
sleep 6
"${COMPOSE_CMD[@]}" exec -T ai-service python -c \
    "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=5).read().decode())"

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Nightly bundle refresh completed successfully."
