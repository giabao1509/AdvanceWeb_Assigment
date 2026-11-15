-- Shared by both workers and V0. Never store caption URLs or credentials.
CREATE TABLE youtube_access (
 id integer PRIMARY KEY CHECK(id=1),
 next_allowed_at timestamptz NOT NULL DEFAULT now(),
 cooldown_until timestamptz,
 rate_limit_count integer NOT NULL DEFAULT 0
);
INSERT INTO youtube_access(id) VALUES(1);
CREATE TABLE youtube_caption_cache (
 youtube_id text NOT NULL,
 requested_language text NOT NULL,
 metadata jsonb NOT NULL,
 transcript jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(youtube_id, requested_language)
);
