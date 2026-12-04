CREATE TABLE attendance_comments (
  team_id TEXT NOT NULL REFERENCES teams(id),
  match_id TEXT NOT NULL,
  id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, match_id, id)
);
