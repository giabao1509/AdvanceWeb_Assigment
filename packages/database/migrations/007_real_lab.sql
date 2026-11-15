CREATE TABLE lab_runs (
  run_id text PRIMARY KEY,
  execution_id text REFERENCES lab_executions(id),
  policy jsonb NOT NULL DEFAULT '{}',
  max_real_calls int NOT NULL DEFAULT 30 CHECK(max_real_calls BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE lab_executions ADD COLUMN youtube_url text;
ALTER TABLE lab_executions ADD COLUMN max_real_calls int NOT NULL DEFAULT 40;
ALTER TABLE llm_invocations ADD COLUMN http_status int;
CREATE INDEX lab_runs_execution ON lab_runs(execution_id);
CREATE FUNCTION reject_new_mock_jobs() RETURNS trigger AS $$
BEGIN
  IF NEW.provider_mode <> 'real' THEN
    RAISE EXCEPTION 'New jobs must use a real provider';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER real_provider_only BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION reject_new_mock_jobs();
