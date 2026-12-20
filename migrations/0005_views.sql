-- Page views: a new events.kind, 'view' (one row per page load: the page path plus the coarse geography every event gets;
-- nothing else, no referrer, user agent, identifier or cookie).
-- SQLite cannot alter a CHECK constraint, and events.kind has CHECK (kind IN ('search', 'open', 'filter')) from 0001_init.sql,
-- so the table is rebuilt: create events_new with the same columns (0001 plus the geography columns added by 0002_geo.sql) and
-- the CHECK widened, copy every row with its id, drop the old table, rename, and recreate both indexes (dropping the table drops them).
-- No BEGIN/COMMIT here: D1 runs each migration atomically.
CREATE TABLE events_new (
  id           INTEGER PRIMARY KEY,
  ts           TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('search', 'open', 'filter', 'view')),
  q            TEXT,
  results      INTEGER,
  zero         INTEGER,
  passage_id   TEXT,
  filter_type  TEXT,
  filter_value TEXT,
  page         TEXT,
  country      TEXT,
  region       TEXT,
  city         TEXT
);
INSERT INTO events_new (id, ts, kind, q, results, zero, passage_id, filter_type, filter_value, page, country, region, city)
  SELECT id, ts, kind, q, results, zero, passage_id, filter_type, filter_value, page, country, region, city FROM events;
DROP TABLE events;
ALTER TABLE events_new RENAME TO events;
CREATE INDEX idx_events_kind_ts ON events (kind, ts);
CREATE INDEX idx_events_q ON events (q);
