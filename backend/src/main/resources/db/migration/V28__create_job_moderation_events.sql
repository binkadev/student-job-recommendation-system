CREATE TABLE job_moderation_events (
    id BIGSERIAL PRIMARY KEY,
    job_id BIGINT NOT NULL REFERENCES jobs(id),
    from_status VARCHAR(30),
    to_status VARCHAR(30) NOT NULL,
    actor_type VARCHAR(10) NOT NULL CHECK (actor_type IN ('COMPANY', 'ADMIN', 'SYSTEM')),
    actor_user_id BIGINT REFERENCES users(id),
    reason_code VARCHAR(60) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_job_moderation_actor CHECK ((actor_type = 'SYSTEM') = (actor_user_id IS NULL)),
    CONSTRAINT ck_job_moderation_changes_status CHECK (from_status IS NULL OR from_status <> to_status)
);

CREATE INDEX idx_job_moderation_events_job_id ON job_moderation_events (job_id, id DESC);
