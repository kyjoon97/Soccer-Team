ALTER TABLE community_entries ADD COLUMN match_id TEXT;
--> statement-breakpoint
CREATE TABLE feedback_comments (
  team_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, entry_id, id),
  FOREIGN KEY (team_id, entry_id) REFERENCES community_entries(team_id, id)
);
--> statement-breakpoint
ALTER TABLE members ADD COLUMN phone TEXT;
--> statement-breakpoint
CREATE TABLE roster_profiles (
  team_id TEXT NOT NULL REFERENCES teams(id),
  player_id TEXT NOT NULL,
  role2 TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  phone TEXT NOT NULL,
  PRIMARY KEY (team_id, player_id)
);
