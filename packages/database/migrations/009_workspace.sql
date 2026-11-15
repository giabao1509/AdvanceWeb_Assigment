CREATE TABLE workspace_runs (
 id text PRIMARY KEY REFERENCES lab_runs(run_id),
 request_id text UNIQUE NOT NULL,
 tab text NOT NULL CHECK(tab IN ('normal','demo')),
 case_id text NOT NULL,
 youtube_url text NOT NULL,
 execution_mode text NOT NULL,
 submission_state text NOT NULL DEFAULT 'PREPARING',
 error jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE workspace_lease (
 id int PRIMARY KEY CHECK(id=1),
 execution_id text NOT NULL REFERENCES lab_executions(id)
);
CREATE TABLE service_actions (
 id text PRIMARY KEY,
 service text NOT NULL,
 operation text NOT NULL,
 status text NOT NULL DEFAULT 'RUNNING',
 error text,
 result jsonb,
 run_id text REFERENCES workspace_runs(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz
);
