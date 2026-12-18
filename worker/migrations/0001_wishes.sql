-- Wishes for the couple, shown on the public wall at /aqilah.
-- To hide one:  UPDATE wishes SET hidden = 1 WHERE id = <id>;
CREATE TABLE wishes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  message    TEXT    NOT NULL,
  code       TEXT,                       -- guest code from a personal link (?g=), if any
  lang       TEXT    NOT NULL DEFAULT 'ms',
  created_at INTEGER NOT NULL,           -- unix ms
  hidden     INTEGER NOT NULL DEFAULT 0, -- 1 = removed from the wall
  ip_hash    TEXT                        -- salted hash, only for the posting rate limit
);
CREATE INDEX wishes_wall ON wishes (hidden, id DESC);
CREATE INDEX wishes_ip ON wishes (ip_hash, created_at);
