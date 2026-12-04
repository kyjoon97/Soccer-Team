CREATE TABLE mvp_votes (
  team_id TEXT NOT NULL REFERENCES teams(id),
  match_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  player_id TEXT NOT NULL,
  PRIMARY KEY(team_id, match_id, user_id)
);
