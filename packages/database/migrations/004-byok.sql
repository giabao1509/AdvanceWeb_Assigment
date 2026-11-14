ALTER TABLE jobs ADD COLUMN IF NOT EXISTS llm_config jsonb NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS job_credentials (
 job_id text PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
 ciphertext text NOT NULL, iv text NOT NULL, tag text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE OR REPLACE FUNCTION immutable_job_modes() RETURNS trigger AS $$
BEGIN
 IF NEW.execution_mode IS DISTINCT FROM OLD.execution_mode OR NEW.provider_mode IS DISTINCT FROM OLD.provider_mode OR NEW.llm_config IS DISTINCT FROM OLD.llm_config THEN
  RAISE EXCEPTION 'job modes and LLM config are immutable';
 END IF;
 RETURN NEW;
END; $$ LANGUAGE plpgsql;
