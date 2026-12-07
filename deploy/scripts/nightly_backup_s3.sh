#!/usr/bin/env bash
# Nightly PostgreSQL dump + private upload volume backup to Amazon S3.
# Required env: BACKUP_S3_BUCKET (e.g. sjrs-prod-backups-ap-southeast-1)
# Suggested cron (03:00 UTC):
#   0 3 * * * BACKUP_S3_BUCKET=my-bucket /opt/sjrs/deploy/scripts/nightly_backup_s3.sh >> /var/log/sjrs-backup.log 2>&1

set -euo pipefail

: "${BACKUP_S3_BUCKET:?BACKUP_S3_BUCKET environment variable must be set}"

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
COMPOSE_CMD=(docker compose -f "${APP_DIR}/docker-compose.yml" -f "${APP_DIR}/docker-compose.prod.yml")
TIMESTAMP="$(date -u +"%Y%m%dT%H%M%SZ")"
STAGING_DIR="$(mktemp -d /tmp/sjrs-backup-XXXXXX)"

cleanup() {
    rm -rf "${STAGING_DIR}"
}
trap cleanup EXIT

cd "${APP_DIR}"

# Load POSTGRES_DB / POSTGRES_USER from .env if present
if [[ -f "${APP_DIR}/.env" ]]; then
    set -a
    # shellcheck disable=SC1091
    source "${APP_DIR}/.env"
    set +a
fi

PG_DB="${POSTGRES_DB:-student_job_recommendation}"
PG_USER="${POSTGRES_USER:-postgres}"

echo "[${TIMESTAMP}] Dumping PostgreSQL database '${PG_DB}'..."
DUMP_FILE="${STAGING_DIR}/sjrs-pg-${TIMESTAMP}.dump"
"${COMPOSE_CMD[@]}" exec -T postgres pg_dump -U "${PG_USER}" -d "${PG_DB}" -Fc > "${DUMP_FILE}"

echo "[${TIMESTAMP}] Uploading PostgreSQL dump to s3://${BACKUP_S3_BUCKET}/pg-dumps/..."
aws s3 cp "${DUMP_FILE}" "s3://${BACKUP_S3_BUCKET}/pg-dumps/sjrs-pg-${TIMESTAMP}.dump" --sse AES256

echo "[${TIMESTAMP}] Archiving CV and company verification document volumes..."
CV_TAR="${STAGING_DIR}/cv-uploads-${TIMESTAMP}.tar.gz"
VERIF_TAR="${STAGING_DIR}/company-verification-${TIMESTAMP}.tar.gz"
"${COMPOSE_CMD[@]}" exec -T backend tar -czf - -C /app/data/cvs . > "${CV_TAR}"
"${COMPOSE_CMD[@]}" exec -T backend tar -czf - -C /app/data/company-verification . > "${VERIF_TAR}"

aws s3 cp "${CV_TAR}" "s3://${BACKUP_S3_BUCKET}/uploads/cv-uploads-${TIMESTAMP}.tar.gz" --sse AES256
aws s3 cp "${VERIF_TAR}" "s3://${BACKUP_S3_BUCKET}/uploads/company-verification-${TIMESTAMP}.tar.gz" --sse AES256

echo "[${TIMESTAMP}] Backup completed successfully."
