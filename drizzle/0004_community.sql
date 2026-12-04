CREATE TABLE community_entries (
  team_id TEXT NOT NULL REFERENCES teams(id),
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('feedback', 'training', 'post', 'poll')),
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  event_date TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0 CHECK (closed IN (0, 1)),
  PRIMARY KEY (team_id, id)
);
--> statement-breakpoint
CREATE INDEX community_by_kind ON community_entries(team_id, kind, created_at DESC, id DESC);
--> statement-breakpoint
CREATE TABLE community_votes (
  team_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  choice TEXT NOT NULL CHECK (choice IN ('yes', 'maybe', 'no')),
  PRIMARY KEY (team_id, entry_id, user_id),
  FOREIGN KEY (team_id, entry_id) REFERENCES community_entries(team_id, id)
);
