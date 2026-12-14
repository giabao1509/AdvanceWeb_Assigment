CREATE TABLE job_dispatch_outbox (
 job_id text PRIMARY KEY REFERENCES jobs(id), message_id text UNIQUE NOT NULL,
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SENT')),
 created_at timestamptz NOT NULL DEFAULT now(), sent_at timestamptz,
 attempts integer NOT NULL DEFAULT 0, last_error text
);
CREATE TABLE outbox_events (
 event_id text PRIMARY KEY, job_id text NOT NULL UNIQUE REFERENCES jobs(id),
 raw_body bytea NOT NULL, body_hash text NOT NULL,
 status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','DELIVERED','DEAD')),
 replay_round integer NOT NULL DEFAULT 1, next_attempt_at timestamptz DEFAULT now(),
 created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz
);
CREATE INDEX outbox_due ON outbox_events(next_attempt_at) WHERE status='PENDING';
CREATE TABLE webhook_delivery_attempts (
 attempt_id text PRIMARY KEY, event_id text NOT NULL REFERENCES outbox_events(event_id),
 round integer NOT NULL, attempt_no integer NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 http_status integer, outcome text NOT NULL DEFAULT 'STARTED'
 CHECK(outcome IN ('STARTED','ACKNOWLEDGED','RETRYABLE','REJECTED','UNKNOWN')),
 error_code text, request_timestamp text, UNIQUE(event_id,round,attempt_no)
);
CREATE UNIQUE INDEX one_unfinished_delivery ON webhook_delivery_attempts(event_id) WHERE outcome='STARTED';
CREATE TABLE webhook_replays (
 id bigserial PRIMARY KEY, event_id text NOT NULL REFERENCES outbox_events(event_id),
 round integer NOT NULL, reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE summary_requests (
 request_id uuid PRIMARY KEY, body_hash text NOT NULL, job_id text UNIQUE NOT NULL REFERENCES jobs(id)
);
CREATE TABLE runtime_controls (name text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE runtime_markers (
 id text PRIMARY KEY, name text NOT NULL, detail jsonb NOT NULL,
 reached_at timestamptz NOT NULL DEFAULT now(), released boolean NOT NULL DEFAULT false
);
CREATE TABLE runtime_health (service text PRIMARY KEY, pid integer NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE block09_runs (
 id text PRIMARY KEY, case_id text NOT NULL, source text NOT NULL,
 status text NOT NULL DEFAULT 'RUNNING', detail jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE FUNCTION immutable_event_body() RETURNS trigger AS $$
BEGIN
 IF NEW.event_id IS DISTINCT FROM OLD.event_id OR NEW.job_id IS DISTINCT FROM OLD.job_id
 OR NEW.raw_body IS DISTINCT FROM OLD.raw_body OR NEW.body_hash IS DISTINCT FROM OLD.body_hash
 OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'Event payload is immutable'; END IF;
 RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER outbox_immutable BEFORE UPDATE ON outbox_events FOR EACH ROW EXECUTE FUNCTION immutable_event_body();
CREATE FUNCTION broker_jobs_only() RETURNS trigger AS $$
BEGIN
 IF NEW.execution_mode <> 'QUEUE' THEN RAISE EXCEPTION 'New jobs require QUEUE'; END IF;
 RETURN NEW;
END; $$ LANGUAGE plpgsql;
CREATE TRIGGER new_jobs_broker_only BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION broker_jobs_only();
