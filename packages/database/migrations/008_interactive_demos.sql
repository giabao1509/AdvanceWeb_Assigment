ALTER TABLE lab_executions DROP CONSTRAINT lab_executions_kind_check;
ALTER TABLE lab_executions ADD CONSTRAINT lab_executions_kind_check CHECK(kind IN ('TEST','CLEANUP','DEMO'));
CREATE TABLE demo_sessions (
 id text PRIMARY KEY REFERENCES lab_executions(id),
 run_id text UNIQUE NOT NULL REFERENCES lab_runs(run_id),
 case_id text NOT NULL CHECK(case_id IN ('B0','F1','F5','F6','F8')),
 status text NOT NULL CHECK(status IN ('RUNNING','WAITING_OPERATOR','PASS','FAIL','STOPPED','INTERRUPTED')),
 step int NOT NULL DEFAULT 0,
 data jsonb NOT NULL DEFAULT '{}',
 observations jsonb NOT NULL DEFAULT '[]',
 message text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
