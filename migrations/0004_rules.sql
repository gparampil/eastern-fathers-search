-- Editorial rules made by the admin (hide a passage, pin a passage, add a search synonym). They contain no visitor data:
-- a search-scoped rule holds the normalised wording of a search, nothing about who made it. They are NOT deleted by retention
-- (src/lib.js cleanup() never touches this table); an undone rule stays here as active = 0.
-- feedback.chunk and feedback.score let a vote point at a chunk ("c<n>") and the match score it had; reports.chunk likewise.
-- Old rows have NULL in these columns. Still no identifier and no geography.
ALTER TABLE feedback ADD COLUMN chunk TEXT;
ALTER TABLE feedback ADD COLUMN score REAL;
ALTER TABLE reports ADD COLUMN chunk TEXT;

CREATE TABLE rules (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('hide', 'pin', 'synonym')),
  scope      TEXT NOT NULL CHECK (scope IN ('everywhere', 'search', 'topic')),
  q          TEXT,
  topic      TEXT,
  chunk      TEXT,
  passage_id TEXT,
  term       TEXT,
  expansion  TEXT,
  v          TEXT,
  note       TEXT,
  active     INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_rules_active ON rules (active);
