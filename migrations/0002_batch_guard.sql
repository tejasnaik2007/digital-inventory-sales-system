-- Abort a DB.batch() when a conditional stock update matches no row.
-- Inserting ok = 0 violates the check and rolls the whole batch back.
CREATE TABLE batch_guard (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  ok INTEGER NOT NULL CHECK (ok = 1)
);
