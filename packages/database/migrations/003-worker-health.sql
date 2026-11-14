ALTER TABLE worker_heartbeats ADD COLUMN IF NOT EXISTS broker_connected boolean NOT NULL DEFAULT false;
