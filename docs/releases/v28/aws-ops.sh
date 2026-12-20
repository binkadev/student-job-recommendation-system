#!/usr/bin/env bash
set -euo pipefail
umask 077
action=${1:-preflight}
: "${LIVE_ROOT:?Absolute path of the verified live Compose project}"
: "${PROJECT:?Existing Compose project name}"
: "${ENV_FILE:?Existing operator-owned compose env file}"
: "${AWS_URL:?Verified public HTTPS base URL}"
[[ "$LIVE_ROOT" == /* && "$ENV_FILE" == /* && "$AWS_URL" == https://* ]]
[[ "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]]
cd "$LIVE_ROOT"
files=(-f docker-compose.yml -f docker-compose.prod.yml)
if [[ -n "${SITE_COMPOSE_FILE:-}" ]]; then files+=(-f "$SITE_COMPOSE_FILE"); fi
live=(docker compose --project-directory "$LIVE_ROOT" --env-file "$ENV_FILE" -p "$PROJECT" "${files[@]}")
db() {
  "${live[@]}" exec -T postgres sh -ec 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"
}
container() { "${live[@]}" ps -q "$1"; }
check_sha() { [[ "$1" =~ ^[a-f0-9]{40}$ ]]; }
assert_image_revision() {
  [[ $(docker image inspect "$1" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}') == "$MERGED_SHA" ]]
}

case "$action" in
  preflight)
    printf 'Host clock: '; date -Iseconds
    df -h "$LIVE_ROOT" "$(docker info -f '{{.DockerRootDir}}')"
    free -h
    nproc
    docker compose version
    git rev-parse HEAD
    git status --porcelain
    "${live[@]}" ps
    for service in postgres backend ai-service frontend; do
      id=$(container "$service")
      [[ -n "$id" ]]
      docker inspect "$id" --format '{{.Name}} {{.Config.Image}} {{.Image}} {{range .Mounts}}{{.Name}}:{{.Destination}} {{end}}'
      image=$(docker inspect "$id" --format '{{.Image}}')
      docker image inspect "$image" --format '{{.Id}} {{json .RepoDigests}} {{index .Config.Labels "org.opencontainers.image.revision"}}'
    done
    docker stats --no-stream $( "${live[@]}" ps -q )
    db -c "SELECT current_database(), current_setting('server_version'), current_setting('TimeZone'), localtimestamp, current_timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh' AS vn_time"
    db -c "SELECT version,description,checksum,success FROM flyway_schema_history WHERE version IN ('26','27','28') ORDER BY installed_rank"
    db -c "SELECT table_name,column_name,data_type,column_default FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('users','companies','jobs','applications','job_moderation_events') AND column_name IN ('created_at','applied_at','published_at') ORDER BY table_name,column_name"
    "${live[@]}" exec -T backend sh -c 'date -Iseconds; du -sk /app/data/cvs /app/data/company-verification; env | cut -d= -f1 | grep -E "^(APP_|SPRING_|JAVA_OPTS|TZ)" | sort'
    "${live[@]}" exec -T ai-service sh -c 'du -sk /app/models/tfidf /app/built_models; for f in /app/models/tfidf/tfidf_model.pkl /app/built_models/tfidf/tfidf_model.pkl; do if test -r "$f"; then sha256sum "$f"; fi; done'
    curl --proto '=https' -fsS --max-time 15 "$AWS_URL/api/public/statistics"
    ;;
  capture)
    : "${OPERATOR_APPROVED_CAPTURE:?Require operator confirmation and paused writers}"
    : "${AWS_RECOVERY_DIR:?New, absolute protected recovery directory on AWS}"
    [[ "$OPERATOR_APPROVED_CAPTURE" = "$PROJECT" && "$AWS_RECOVERY_DIR" = /* ]]
    mkdir -m 700 "$AWS_RECOVERY_DIR"
    for service in postgres backend ai-service frontend; do
      id=$(container "$service")
      [[ -n "$id" ]]
      docker inspect "$id" --format '{{.Name}} {{.Image}} {{.Config.Image}} {{range .Mounts}}{{.Name}}:{{.Destination}} {{end}}' >> "$AWS_RECOVERY_DIR/rollback-images-mounts.txt"
    done
    "${live[@]}" exec -T postgres sh -ec 'exec pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$AWS_RECOVERY_DIR/pg.dump"
    "${live[@]}" exec -T backend tar -C /app/data/cvs -czf - . > "$AWS_RECOVERY_DIR/cvs.tar.gz"
    "${live[@]}" exec -T backend tar -C /app/data/company-verification -czf - . > "$AWS_RECOVERY_DIR/company-verification.tar.gz"
    "${live[@]}" exec -T ai-service tar -C /app/models/tfidf -czf - . > "$AWS_RECOVERY_DIR/global-idf.tar.gz"
    (cd "$AWS_RECOVERY_DIR"; sha256sum pg.dump *.tar.gz rollback-images-mounts.txt > SHA256SUMS)
    ;;
  deploy)
    : "${MERGED_SHA:?Approved GitHub merge SHA}"
    : "${OPERATOR_APPROVED_RELEASE:?Must equal approved merge SHA}"
    : "${RESTORE_EVIDENCE:?Path to signed preflight and restore evidence}"
    : "${V28_IMAGE_OVERRIDE:?Verified Compose image pin override}"
    : "${V28_BACKEND_IMAGE:?Backend image pinned by digest}"
    : "${V28_AI_IMAGE:?AI runtime image pinned by digest}"
    : "${V28_MODEL_VOLUME:?New isolated, verified model volume}"
    : "${V28_INDEX_VERSION:?Expected staged release index version}"
    : "${V28_FRONTEND_IMAGE:?Frontend image pinned by digest or tagged with release SHA}"
    check_sha "$MERGED_SHA"
    [[ "$OPERATOR_APPROVED_RELEASE" = "$MERGED_SHA" && -s "$RESTORE_EVIDENCE" && -s "$V28_IMAGE_OVERRIDE" ]]
    [[ "$V28_BACKEND_IMAGE" =~ @sha256:[a-f0-9]{64}$ ]]
    [[ "$V28_AI_IMAGE" =~ @sha256:[a-f0-9]{64}$ ]]
    old_model_volume=$(docker inspect "$(container ai-service)" --format '{{range .Mounts}}{{if eq .Destination "/app/models/tfidf"}}{{.Name}}{{end}}{{end}}')
    [[ -n "$old_model_volume" && "$old_model_volume" != "$V28_MODEL_VOLUME" ]]
    docker volume inspect "$V28_MODEL_VOLUME" > /dev/null
    assert_image_revision "$V28_AI_IMAGE"
    assert_image_revision "$V28_BACKEND_IMAGE"
    assert_image_revision "$V28_FRONTEND_IMAGE"
    candidate=( "${live[@]}" -f "$V28_IMAGE_OVERRIDE" )
    backend_volume=$(docker inspect "$(container backend)" --format '{{range .Mounts}}{{if eq .Destination "/app/data/cvs"}}{{.Name}}{{end}}{{end}}')
    [[ -n "$backend_volume" ]]
    "${candidate[@]}" config --quiet
    configured=$("${candidate[@]}" config --format json | python3 -c 'import json,sys; services=json.load(sys.stdin)["services"]; print(services["backend"]["image"]); print(services["frontend"]["image"]); print(services["ai-service"]["image"])')
    [[ "$configured" = "$V28_BACKEND_IMAGE"$'
'"$V28_FRONTEND_IMAGE"$'
'"$V28_AI_IMAGE" ]]
    "${candidate[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 240 ai-service
    ai_id=$("${candidate[@]}" ps -q ai-service)
    [[ $(docker inspect "$ai_id" --format '{{range .Mounts}}{{if eq .Destination "/app/models/tfidf"}}{{.Name}}{{end}}{{end}}') = "$V28_MODEL_VOLUME" ]]
    "${candidate[@]}" exec -T ai-service python -c 'import json,sys,urllib.request; health=json.load(urllib.request.urlopen("http://127.0.0.1:8000/health",timeout=5)); assert health.get("indexVersion")==sys.argv[1], "unexpected staged index"; print(health["indexVersion"])' "$V28_INDEX_VERSION"
    "${candidate[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 240 backend
    [[ "$backend_volume" = $(docker inspect "$("${candidate[@]}" ps -q backend)" --format '{{range .Mounts}}{{if eq .Destination "/app/data/cvs"}}{{.Name}}{{end}}{{end}}') ]]
    "${candidate[@]}" up -d --no-deps --no-build --pull never --wait --wait-timeout 120 frontend
    [[ $(docker inspect "$("${candidate[@]}" ps -q backend)" --format '{{.Config.Image}}') = "$V28_BACKEND_IMAGE" ]]
    [[ $(docker inspect "$("${candidate[@]}" ps -q frontend)" --format '{{.Config.Image}}') = "$V28_FRONTEND_IMAGE" ]]
    db -c "SELECT version,success FROM flyway_schema_history WHERE version IN ('27','28') ORDER BY installed_rank"
    curl --proto '=https' -fsS --max-time 15 "$AWS_URL/api/public/statistics"
    ;;
  *) printf 'Use preflight, capture, or deploy.\n' >&2; exit 2;;
esac
