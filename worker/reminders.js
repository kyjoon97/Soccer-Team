const siteOrigin = 'https://touchline-board.kangharam97.chatgpt.site';
const defaultRankingWeights = { attendance: 1.5, goal: 1.25, assist: 1, goalkeeper: 1, defense: 0.75 };
const hourMs = 3600000;
const dayMs = 24 * hourMs;
const koreaOffset = 9 * hourMs;

function parseTeamSettings(data) {
  const { weekly, unvoted, ranking } = data;
  valid(record(weekly) && record(unvoted) && record(ranking));
  const range = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  valid(typeof weekly.enabled === 'boolean' && typeof unvoted.enabled === 'boolean' &&
    range(weekly.day, 0, 6) && typeof weekly.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(weekly.time) &&
    range(weekly.hours, 1, 167) && range(unvoted.days, 0, 30) && range(unvoted.hours, 0, 23) &&
    (!unvoted.enabled || unvoted.days + unvoted.hours > 0));
  const weights = Object.fromEntries(Object.keys(defaultRankingWeights).map(key => [key, ranking[key]]));
  valid(Object.values(weights).every(value => Number.isFinite(value) && value >= 0 && value <= 1000));
  return { weekly: { enabled: weekly.enabled, day: weekly.day, time: weekly.time, hours: weekly.hours },
    unvoted: { enabled: unvoted.enabled, days: unvoted.days, hours: unvoted.hours }, ranking: weights };
}

function nextWeeklyMatch(now, weekly) {
  const local = new Date(now + koreaOffset);
  const [hour, minute] = weekly.time.split(':').map(Number);
  const days = (weekly.day - local.getUTCDay() + 7) % 7;
  const target = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, hour, minute) - koreaOffset;
  return target > now ? target : target + 7 * dayMs;
}

function matchStartTime(date) {
  return Date.parse(/T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(date) ? date + '+09:00' : date);
}

function reminderMatches(data, now) {
  const settings = data.settings;
  if (!settings) return [];
  const due = [];
  if (settings.weekly?.enabled) {
    const start = nextWeeklyMatch(now, settings.weekly);
    if (now >= start - settings.weekly.hours * hourMs) {
      due.push({ key: 'weekly:' + start, title: '터치라인 · 정기 매치 알림',
        body: data.name + ' 정기 매치가 곧 시작됩니다.' });
    }
  }
  if (settings.unvoted?.enabled) {
    const lead = (settings.unvoted.days * 24 + settings.unvoted.hours) * hourMs;
    for (const match of data.matches) {
      if (match.finished || match.cancelled || !match.date) continue;
      const start = matchStartTime(match.date);
      if (start > now && now >= start - lead) {
        due.push({ key: 'unvoted:' + match.id, matchId: match.id,
          title: '터치라인 · 참석 투표 알림', body: match.name + '의 참석 여부를 알려 주세요.' });
      }
    }
  }
  return due;
}

async function checkReminders(db, origin, teams, now = Date.now()) {
  const insert = db.prepare('INSERT OR IGNORE INTO reminder_log (team_id, reminder_key, sent_at) VALUES (?, ?, ?)');
  for (const teamRow of teams) {
    for (const task of reminderMatches(JSON.parse(teamRow.data), now)) {
      const args = [teamRow.owner, teamRow.id];
      let audience = "SELECT ? AS user_id UNION SELECT user_id FROM members WHERE team_id = ? AND status = 'approved'";
      if (task.matchId) {
        audience = 'SELECT user_id FROM (' + audience + ') EXCEPT SELECT user_id FROM votes WHERE team_id = ? AND match_id = ?';
        args.push(teamRow.id, task.matchId);
      }
      const result = await insert.bind(teamRow.id, task.key, now).run();
      if (!result.meta.changes) continue;
      const link = new URL('/', origin);
      link.searchParams.set('team', teamRow.id);
      if (task.matchId) link.searchParams.set('match', task.matchId);
      try {
        await notify(db, origin, audience, args, { title: task.title, body: task.body, url: link.pathname + link.search });
      } catch (error) {
        await db.prepare('DELETE FROM reminder_log WHERE team_id = ? AND reminder_key = ? AND sent_at = ?')
          .bind(teamRow.id, task.key, now).run();
        console.error('Reminder delivery failed', error.message);
      }
    }
  }
}
