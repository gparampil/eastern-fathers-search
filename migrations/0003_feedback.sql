-- Helpfulness votes and problem reports on passages. No IP address, user agent, cookie or other identifier is stored.
-- ts is UTC ISO, cut to the hour (2026-12-11T09:00Z).
-- There are deliberately NO geography columns here (unlike events and requests): students may be minors, and a
-- vote or a free-text report together with a place could single one out. Do not add country, region or city.
CREATE TABLE feedback (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  q          TEXT NOT NULL,
  passage_id TEXT NOT NULL,
  vote       INTEGER NOT NULL CHECK (vote IN (1, -1))
);
CREATE INDEX idx_feedback_q_passage ON feedback (q, passage_id);
CREATE INDEX idx_feedback_ts ON feedback (ts);

CREATE TABLE reports (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  passage_id TEXT NOT NULL,
  reason     TEXT NOT NULL CHECK (reason IN ('garbled', 'citation', 'off-topic', 'other')),
  note       TEXT,
  q          TEXT,
  topic      TEXT,
  status     TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'done', 'declined'))
);
CREATE INDEX idx_reports_status_ts ON reports (status, ts);
