CREATE TRIGGER sync_player_profile AFTER UPDATE OF profile ON accounts
BEGIN
  SELECT RAISE(ABORT, 'roster_number_conflict')
  WHERE json_extract(NEW.profile, '$.num') IS NOT NULL AND EXISTS (
    SELECT 1 FROM members m JOIN teams t ON t.id = m.team_id
    JOIN json_each(t.data, '$.players') p
    WHERE m.user_id = NEW.user_id AND m.status = 'approved' AND m.player_id IS NOT NULL
      AND json_extract(p.value, '$.id') <> m.player_id
      AND json_extract(p.value, '$.num') = json_extract(NEW.profile, '$.num')
  );

  UPDATE teams SET data = json_set(data, '$.players', json((
    SELECT json_group_array(json(CASE WHEN json_extract(p.value, '$.id') = (
      SELECT m.player_id FROM members m WHERE m.team_id = teams.id AND m.user_id = NEW.user_id AND m.status = 'approved'
    ) THEN json_set(p.value, '$.name', NEW.name,
      '$.num', COALESCE(json_extract(NEW.profile, '$.num'), json_extract(p.value, '$.num')),
      '$.role', COALESCE(json_extract(NEW.profile, '$.role1'), json_extract(p.value, '$.role')),
      '$.role2', CASE WHEN json_extract(NEW.profile, '$.role2') =
        COALESCE(json_extract(NEW.profile, '$.role1'), json_extract(p.value, '$.role'))
        THEN NULL ELSE json_extract(NEW.profile, '$.role2') END)
    ELSE p.value END))
    FROM json_each(teams.data, '$.players') p
  ))), revision = revision + 1
  WHERE EXISTS (SELECT 1 FROM members m WHERE m.team_id = teams.id AND m.user_id = NEW.user_id
    AND m.status = 'approved' AND m.player_id IS NOT NULL);
END;
