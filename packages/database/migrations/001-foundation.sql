CREATE TABLE IF NOT EXISTS videos (
 id text PRIMARY KEY, source text NOT NULL CHECK(source IN ('fixture','youtube')), external_video_id text NOT NULL,
 canonical_url text, title text, channel text, duration_sec double precision, thumbnail_url text, has_audio boolean,
 latest_version integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(source,external_video_id)
);
CREATE TABLE IF NOT EXISTS jobs (
 id text PRIMARY KEY, message_id text UNIQUE, video_id text NOT NULL REFERENCES videos(id), version integer NOT NULL,
 execution_mode text NOT NULL CHECK(execution_mode IN ('V0','V1','V2','V3')),
 provider_mode text NOT NULL CHECK(provider_mode IN ('real','mock')),
 status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','DONE','DEAD_LETTERED')),
 stage text NOT NULL DEFAULT 'QUEUED', options jsonb NOT NULL, correlation_id text NOT NULL,
 lease_owner text, lease_until timestamptz, replay_generation integer NOT NULL DEFAULT 0,
 test_run_id text, test_config jsonb NOT NULL DEFAULT '{}', last_error jsonb,
 published_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(video_id,version)
);
CREATE TABLE IF NOT EXISTS summaries (
 id text PRIMARY KEY, job_id text NOT NULL UNIQUE REFERENCES jobs(id), video_id text NOT NULL REFERENCES videos(id),
 version integer NOT NULL, content text NOT NULL, language text NOT NULL, provider text NOT NULL, model text NOT NULL,
 transcript_source text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS processing_attempts (
 id bigserial PRIMARY KEY, job_id text NOT NULL REFERENCES jobs(id), message_id text, attempt_no integer NOT NULL,
 replay_generation integer NOT NULL, worker_id text NOT NULL, redelivered boolean NOT NULL DEFAULT false,
 started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, result text, error_type text, error_code text,
 UNIQUE(job_id,attempt_no), UNIQUE(message_id,attempt_no)
);
CREATE TABLE IF NOT EXISTS transcripts (
 id bigserial PRIMARY KEY, video_id text NOT NULL REFERENCES videos(id), job_id text NOT NULL UNIQUE REFERENCES jobs(id),
 language text NOT NULL, source_type text NOT NULL, text text NOT NULL, segments jsonb NOT NULL,
 content_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS transcript_cache ON transcripts(video_id,language,created_at DESC);
CREATE TABLE IF NOT EXISTS llm_invocations (
 id bigserial PRIMARY KEY, job_id text NOT NULL REFERENCES jobs(id), attempt_id bigint REFERENCES processing_attempts(id),
 provider text NOT NULL, model text NOT NULL, request_started_at timestamptz NOT NULL DEFAULT now(),
 request_finished_at timestamptz, outcome text, input_tokens integer, output_tokens integer,
 estimated_cost numeric, provider_request_id text
);
CREATE TABLE IF NOT EXISTS replay_events (
 id bigserial PRIMARY KEY, message_id text NOT NULL, job_id text NOT NULL REFERENCES jobs(id), generation integer NOT NULL,
 triggered_at timestamptz NOT NULL DEFAULT now(), reason text NOT NULL, outcome text NOT NULL
);
CREATE TABLE IF NOT EXISTS process_events (
 id bigserial PRIMARY KEY, job_id text REFERENCES jobs(id), worker_id text NOT NULL, event text NOT NULL,
 detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS worker_heartbeats (
 worker_id text PRIMARY KEY, pid integer NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS mock_faults (run_id text PRIMARY KEY, policy jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS mock_calls (
 id bigserial PRIMARY KEY, job_id text NOT NULL, run_id text NOT NULL, call_no integer NOT NULL,
 status integer NOT NULL, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
);
CREATE OR REPLACE FUNCTION immutable_job_modes() RETURNS trigger AS $$
BEGIN
 IF NEW.execution_mode IS DISTINCT FROM OLD.execution_mode OR NEW.provider_mode IS DISTINCT FROM OLD.provider_mode THEN
  RAISE EXCEPTION 'job modes are immutable';
 END IF;
 RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS job_modes_immutable ON jobs;
CREATE TRIGGER job_modes_immutable BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION immutable_job_modes();
