ALTER TABLE jobs ADD COLUMN archived_at timestamptz;
CREATE TABLE lab_executions (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK(kind IN ('TEST','CLEANUP')),
  status text NOT NULL CHECK(status IN ('RUNNING','PASS','FAIL','INTERRUPTED')),
  case_ids jsonb NOT NULL DEFAULT '[]',
  current_case text,
  results jsonb NOT NULL DEFAULT '[]',
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE UNIQUE INDEX one_active_lab_execution ON lab_executions ((true)) WHERE status='RUNNING';
CREATE TABLE lab_display_state (id int PRIMARY KEY CHECK(id=1), cleared_at timestamptz NOT NULL);
