-- V27: Production hardening indexes, per-student active recommendation lock,
-- jobs.skills_hash for exact in-memory sparse job index parity, and removal
-- of unused idx_jobs_fts_en_active GIN write overhead.

ALTER TABLE jobs
    ADD COLUMN skills_hash VARCHAR(64);

DROP INDEX IF EXISTS idx_jobs_fts_en_active;

CREATE INDEX idx_jobs_active_company_deadline_id
    ON jobs (company_id, deadline, id)
    WHERE status = 'ACTIVE';

CREATE INDEX idx_applications_cv_file_id
    ON applications (cv_file_id)
    WHERE cv_file_id IS NOT NULL;

CREATE INDEX idx_recommendation_runs_cv_file_id
    ON recommendation_runs (cv_file_id)
    WHERE cv_file_id IS NOT NULL;

CREATE INDEX idx_candidate_ranking_results_cv_file_id
    ON candidate_ranking_results (cv_file_id);

CREATE INDEX idx_candidate_ranking_results_application_id
    ON candidate_ranking_results (application_id);

CREATE INDEX idx_notifications_user_created_id
    ON notifications (user_id, created_at DESC, id DESC);

CREATE INDEX idx_recommendation_results_run_rank
    ON recommendation_results (run_id, rank_position ASC);

CREATE UNIQUE INDEX uk_recommendation_runs_student_processing
    ON recommendation_runs (student_id)
    WHERE status = 'PROCESSING';
