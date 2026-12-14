-- Preserve genuine provider output before the completion transaction so F1 can
-- recover without paying for the same generation again after its marker.
CREATE TABLE summary_preparations (
 job_id text PRIMARY KEY REFERENCES jobs(id),
 content text NOT NULL, provider text NOT NULL, model text NOT NULL,
 source text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
