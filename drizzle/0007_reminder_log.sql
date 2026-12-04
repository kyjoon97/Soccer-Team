CREATE TABLE reminder_log (
  team_id TEXT NOT NULL REFERENCES teams(id),
  reminder_key TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, reminder_key)
);
