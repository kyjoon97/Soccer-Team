ALTER TABLE accounts ADD COLUMN profile TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint
UPDATE teams SET data = json_set(data, '$.players', json((
  SELECT json_group_array(json(
    CASE WHEN json_extract(p.value, '$.role2') IS NULL
      AND COALESCE(r.role2, m.preferred_role_2) IS NOT NULL
      AND COALESCE(r.role2, m.preferred_role_2) <> json_extract(p.value, '$.role')
      THEN json_set(p.value, '$.role2', COALESCE(r.role2, m.preferred_role_2))
      ELSE p.value END))
  FROM json_each(teams.data, '$.players') p
  LEFT JOIN roster_profiles r ON r.team_id = teams.id AND r.player_id = json_extract(p.value, '$.id')
  LEFT JOIN members m ON m.team_id = teams.id AND m.player_id = json_extract(p.value, '$.id')
))) , revision = revision + 1
WHERE EXISTS (SELECT 1 FROM roster_profiles r WHERE r.team_id = teams.id)
   OR EXISTS (SELECT 1 FROM members m WHERE m.team_id = teams.id AND m.player_id IS NOT NULL AND m.preferred_role_2 IS NOT NULL);
