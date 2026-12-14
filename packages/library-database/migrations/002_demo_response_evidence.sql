-- Persist the injected response-loss milestone independently of browser polling.
ALTER TABLE inbox ADD COLUMN response_closed_at timestamptz;
