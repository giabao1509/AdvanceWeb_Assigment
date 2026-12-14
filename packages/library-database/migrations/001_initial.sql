CREATE TABLE inbox (
 source text NOT NULL, event_id text NOT NULL, raw_body bytea NOT NULL, body_hash text NOT NULL,
 payload jsonb NOT NULL, status text NOT NULL DEFAULT 'RECEIVED' CHECK(status IN ('RECEIVED','PROCESSED')),
 received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz,
 signature_verified_at timestamptz NOT NULL DEFAULT now(), request_timestamp text NOT NULL,
 delivery_attempt text, duplicate_count integer NOT NULL DEFAULT 0, applied boolean,
 PRIMARY KEY(source,event_id)
);
CREATE TABLE video_summaries (
 video_id text PRIMARY KEY, job_id text NOT NULL, version integer NOT NULL CHECK(version>0),
 summary text NOT NULL, title text NOT NULL DEFAULT '', video_url text, language text NOT NULL,
 thumbnail_url text, applied_count integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE runtime_controls (name text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE runtime_markers (
 id text PRIMARY KEY, name text NOT NULL, detail jsonb NOT NULL,
 reached_at timestamptz NOT NULL DEFAULT now(), released boolean NOT NULL DEFAULT false
);
CREATE TABLE runtime_health (service text PRIMARY KEY, pid integer NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
