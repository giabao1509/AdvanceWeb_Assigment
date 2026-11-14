ALTER TABLE videos ADD COLUMN IF NOT EXISTS has_transcript boolean NOT NULL DEFAULT true;
