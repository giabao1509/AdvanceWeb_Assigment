-- Deployment explicitly resets old history before applying the two-mode contract.
ALTER TABLE jobs DROP CONSTRAINT jobs_execution_mode_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_execution_mode_check CHECK(execution_mode IN ('SYNC','QUEUE'));
ALTER TABLE jobs DROP CONSTRAINT jobs_status_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_status_check CHECK(status IN ('QUEUED','DONE','FAILED','DEAD_LETTERED'));
ALTER TABLE jobs ADD COLUMN terminal_reason text;
ALTER TABLE jobs ADD COLUMN handoff jsonb;
ALTER TABLE jobs ADD COLUMN retry_token text;
ALTER TABLE jobs ADD COLUMN retry_at timestamptz;
ALTER TABLE replay_events ADD COLUMN before_state jsonb;
ALTER TABLE replay_events ADD COLUMN after_state jsonb;
CREATE TABLE broker_events (
 id bigserial PRIMARY KEY, message_id text NOT NULL, job_id text,
 worker_id text NOT NULL, decision text NOT NULL, error_code text,
 error_type text, attempt_count int NOT NULL DEFAULT 0,
 detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX broker_events_message ON broker_events(message_id, id);
CREATE TABLE lab_deadlock_rows (id text PRIMARY KEY, value integer NOT NULL DEFAULT 0);
DROP TABLE mock_calls;
DROP TABLE mock_faults;
