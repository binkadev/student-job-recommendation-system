#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${AWS_RECOVERY_DIR:?Private capture directory}"
: "${PROOF_INSTANCE:?New isolated proof name, e.g. sjrs-v28-restore-20261222}"
: "${RESTORE_POSTGRES_IMAGE:?Use the captured deployment PostgreSQL image digest}"
[[ "$PROOF_INSTANCE" =~ ^sjrs-v28-restore-[a-z0-9-]+$ ]]
[[ "$RESTORE_POSTGRES_IMAGE" =~ @sha256:[a-f0-9]{64}$ ]]
cd "$AWS_RECOVERY_DIR"
sha256sum -c SHA256SUMS
if docker container inspect "$PROOF_INSTANCE" >/dev/null 2>&1 || docker volume inspect "${PROOF_INSTANCE}-pg" >/dev/null 2>&1; then
  echo 'Proof name already exists. Select a new name.' >&2; exit 1
fi
docker run -d --name "$PROOF_INSTANCE" --network none   --label org.jobrecommend.purpose=restore-proof -v "${PROOF_INSTANCE}-pg:/var/lib/postgresql/data"   -e POSTGRES_DB=restore_proof -e POSTGRES_HOST_AUTH_METHOD=trust "$RESTORE_POSTGRES_IMAGE"
for attempt in $(seq 1 40); do
  if docker exec "$PROOF_INSTANCE" pg_isready -h 127.0.0.1 -U postgres -d restore_proof; then break; fi
  sleep 2
done
docker exec "$PROOF_INSTANCE" pg_isready -h 127.0.0.1 -U postgres -d restore_proof
docker exec -i "$PROOF_INSTANCE" pg_restore -U postgres -d restore_proof --no-owner --no-privileges --exit-on-error --single-transaction < pg.dump
docker exec "$PROOF_INSTANCE" psql -X -v ON_ERROR_STOP=1 -U postgres -d restore_proof -c   "SELECT version,success FROM flyway_schema_history ORDER BY installed_rank; SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM cv_files) cvs,(SELECT count(*) FROM jobs) jobs,(SELECT count(*) FROM applications) applications;"
for f in cvs.tar.gz company-verification.tar.gz global-idf.tar.gz; do
  tar -tzf "$f" >/dev/null
done
echo 'Logical database restored and all file archives readable. Validate a CV and a ranking through app on a separate staging stack before signing.'
