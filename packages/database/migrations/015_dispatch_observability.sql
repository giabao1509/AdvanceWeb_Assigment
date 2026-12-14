ALTER TABLE job_dispatch_outbox ADD COLUMN payload jsonb;
ALTER TABLE job_dispatch_outbox ADD COLUMN last_attempt_at timestamptz;
ALTER TABLE job_dispatch_outbox ADD COLUMN last_error_at timestamptz;
