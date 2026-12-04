CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  legacy_id TEXT NOT NULL,
  invite TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 1,
  data TEXT NOT NULL,
  UNIQUE(owner, legacy_id)
);
--> statement-breakpoint
CREATE TABLE members (
  team_id TEXT NOT NULL REFERENCES teams(id),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected')),
  player_id TEXT,
  PRIMARY KEY(team_id, user_id),
  UNIQUE(team_id, player_id)
);
--> statement-breakpoint
CREATE INDEX members_by_user ON members(user_id, status);
--> statement-breakpoint
CREATE TABLE votes (
  team_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  choice TEXT NOT NULL CHECK(choice IN ('yes','maybe','no')),
  PRIMARY KEY(team_id, match_id, user_id),
  FOREIGN KEY(team_id, user_id) REFERENCES members(team_id, user_id)
);
--> statement-breakpoint
CREATE TABLE subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  subscription TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX subscriptions_by_user ON subscriptions(user_id);
--> statement-breakpoint
CREATE TABLE push_keys (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  jwk TEXT NOT NULL
);
