-- First-party analytics and topic requests. No IP address, user agent, cookie or other identifier is stored.
-- ts is UTC ISO, cut to the minute (2026-12-11T09:41Z).
CREATE TABLE events (
  id           INTEGER PRIMARY KEY,
  ts           TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('search', 'open', 'filter')),
  q            TEXT,
  results      INTEGER,
  zero         INTEGER,
  passage_id   TEXT,
  filter_type  TEXT,
  filter_value TEXT,
  page         TEXT
);
CREATE INDEX idx_events_kind_ts ON events (kind, ts);
CREATE INDEX idx_events_q ON events (q);

CREATE TABLE requests (
  id     INTEGER PRIMARY KEY,
  ts     TEXT NOT NULL,
  text   TEXT NOT NULL,
  source TEXT CHECK (source IN ('box', 'zero-result')),
  status TEXT NOT NULL DEFAULT 'new'
);
