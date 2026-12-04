const contentTypes = {
  'index.html': 'text/html', 'style.css': 'text/css', 'app.js': 'text/javascript',
  'club.js': 'text/javascript', 'team-settings.js': 'text/javascript', 'community.js': 'text/javascript', 'branding.js': 'text/javascript', 'sw.js': 'text/javascript', 'manifest.webmanifest': 'application/manifest+json',
  'icon.svg': 'image/svg+xml', 'roster-bulk.js': 'text/javascript',
};
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (value, status = 200) => Response.json(value, { status, headers });
class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new RequestError(status, message); };
const valid = condition => { if (!condition) fail(400, '데이터 형식을 확인해 주세요.'); };
const string = (value, max) => typeof value === 'string' && value.length <= max;
const id = value => string(value, 80) && /^[a-zA-Z0-9_-]+$/.test(value);
const nullableId = value => value === null || id(value);
const list = (value, max) => Array.isArray(value) && value.length <= max;
const choices = ['yes', 'maybe', 'no'];
const staffAccess = "EXISTS (SELECT 1 FROM members WHERE team_id = ? AND user_id = ? AND status = 'approved' AND is_staff = 1)";
const roles = ['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
const formations = ['4-3-3','4-4-2','4-2-3-1','3-5-2','3-2-1','2-2'];
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const unique = items => new Set(items.map(item => item.id)).size === items.length;

function validBirthDate(value) {
  if (!string(value, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false;
  const date = new Date(value);
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value && value <= today;
}

function validPhone(value) {
  if (!string(value, 30) || !/^\+?[0-9() -]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, '').length;
  return digits >= 8 && digits <= 15;
}

function validTeamLogo(logo) {
  if (logo == null) return true;
  if (typeof logo !== 'string' || logo.length > 92000 ||
    !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(logo)) return false;
  try {
    const header = atob(logo.slice(22, 54));
    return header.slice(12, 24) === 'IHDR' + String.fromCharCode(0, 0, 0, 128, 0, 0, 0, 128);
  } catch { return false; }
}

function validVenue(venue) {
  return venue == null || (record(venue) && string(venue.address, 240) && venue.address.trim() &&
    Number.isFinite(venue.lat) && venue.lat >= -90 && venue.lat <= 90 &&
    Number.isFinite(venue.lon) && venue.lon >= -180 && venue.lon <= 180);
}

async function kakaoVenues(query, apiKey) {
  const search = async kind => {
    const target = new URL('https://dapi.kakao.com/v2/local/search/' + kind + '.json');
    target.search = new URLSearchParams({ query, size: '8' });
    const response = await fetch(target, {
      headers: { Authorization: 'KakaoAK ' + apiKey },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw new Error('Kakao search failed');
    const { documents } = await response.json();
    return documents.flatMap(doc => {
      const venue = {
        name: typeof doc.place_name === 'string' ? doc.place_name.slice(0, 100) : '',
        address: (doc.road_address_name || doc.address_name || '').slice(0, 240),
        lat: doc.y ? Number(doc.y) : NaN,
        lon: doc.x ? Number(doc.x) : NaN,
      };
      return validVenue(venue) ? [venue] : [];
    });
  };
  const kinds = /(?:로|길|동|리|가)\s+\d/.test(query) ? ['address', 'keyword'] : ['keyword', 'address'];
  const results = await Promise.allSettled(kinds.map(search));
  if (results.every(result => result.status === 'rejected')) throw new Error('Kakao search unavailable');
  const matches = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  if (!matches.length && results.some(result => result.status === 'rejected')) throw new Error('Kakao search incomplete');
  const seen = new Set();
  return matches.filter(venue => {
    const key = venue.lat.toFixed(5) + ',' + venue.lon.toFixed(5);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 6);
}

function teamData(t, teamId, priorMatches = new Map(), rankingWeights = null) {
  valid(record(t) && id(t.id) && string(t.name, 80) && t.name.trim() && validTeamLogo(t.logo) && list(t.players, 500) &&
    list(t.matches, 1500) && nullableId(t.match));
  for (const p of t.players) {
    valid(record(p) && id(p.id) && string(p.name, 80) && Number.isInteger(p.num) && p.num >= 0 &&
      p.num <= 999 && roles.includes(p.role) &&
      (p.role2 == null || (roles.includes(p.role2) && p.role2 !== p.role)) && (p.guest === undefined || id(p.guest)));
  }
  const deadline = Date.now() + 86_400_000;
  for (const m of t.matches) {
    valid(record(m) && id(m.id) && string(m.name, 100) && string(m.place, 120) &&
      (m.opponent === undefined || string(m.opponent, 60)) &&
      validVenue(m.venue) && string(m.date, 32) && (!m.date || Number.isFinite(Date.parse(m.date))) && formations.includes(m.shape) &&
      typeof m.finished === 'boolean' &&
      (m.cancelled === undefined || typeof m.cancelled === 'boolean') && !(m.finished && m.cancelled) &&
      typeof m.internal === 'boolean' && nullableId(m.mvp) &&
      record(m.attendance) && Object.entries(m.attendance).every(([key, value]) => id(key) && ['', ...choices].includes(value)) &&
      list(m.against, 4) && m.against.length === 4 && m.against.every(n => Number.isSafeInteger(n) && n >= 0) &&
      list(m.goals, 1000));
    for (const lineups of [m.lineups, m.away]) {
      valid(list(lineups, 4) && lineups.length === 4 && lineups.every(line => list(line, 11) && line.every(nullableId)));
    }
    for (const g of m.goals) {
      valid(record(g) && id(g.id) && id(g.scorer) && (g.assist === '' || id(g.assist)) &&
        Number.isInteger(g.q) && g.q >= 0 && g.q < 4 && ['A', 'B', undefined].includes(g.side));
    }
    const prior = priorMatches.get(m.id);
    m.rankingWeights = prior?.rankingWeights ??
      (prior?.finished ? defaultRankingWeights : m.finished ? rankingWeights ?? defaultRankingWeights : null);
    m.mvpUntil = m.finished && prior ? (prior.finished ? prior.mvpUntil ?? null : deadline) : null;
  }
  valid(unique(t.players) && unique(t.matches) && (t.match === null || t.matches.some(m => m.id === t.match)));
  const data = JSON.stringify({ ...t, id: teamId });
  if (bytes(data).length > 900_000) fail(413, '이 팀의 데이터가 너무 큽니다.');
  return data;
}

async function readBody(request, maxBytes = 1_000_000) {
  const reader = request.body?.getReader();
  if (!reader) fail(400, '요청 데이터가 없습니다.');
  const decoder = new TextDecoder();
  let size = 0, raw = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel();
      fail(413, '요청 데이터가 너무 큽니다.');
    }
    raw += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(raw + decoder.decode());
    valid(record(body));
    return body;
  } catch { fail(400, '데이터 형식을 확인해 주세요.'); }
}

function platformIdentity(request) {
  const user = request.headers.get('oai-authenticated-user-id');
  if (!user) return null;
  let name = request.headers.get('oai-authenticated-user-full-name');
  if (name && request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(name); } catch { name = null; }
  }
  return { id: user, name: (name || request.headers.get('oai-authenticated-user-email')?.split('@')[0] || '팀원').slice(0, 80) };
}

function verifyWriteOrigin(request, url) {
  if (request.headers.get('origin') !== url.origin ||
    !/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    fail(403, '요청 출처를 확인해 주세요.');
  }
}

async function api(request, db, ctx, url, env) {
  if (url.pathname.startsWith('/api/auth/')) return accountApi(request, db, ctx, url);
  const user = await localIdentity(request, db);
  if (request.method === 'GET' && url.pathname === '/api/session') return json({ user });
  if (request.method === 'GET' && url.pathname === '/api/bootstrap' && !user) return json({ user });
  if (!user) fail(401, '터치라인 계정으로 로그인해 주세요.');
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  const alert = (audience, params, title, body, teamId, matchId) => {
    const link = new URL('/', url);
    link.searchParams.set('team', teamId);
    if (matchId) link.searchParams.set('match', matchId);
    ctx.waitUntil(notify(db, url.origin, audience, params, { title, body, url: link.pathname + link.search })
      .catch(error => console.error('Push job failed', error.message)));
  };
  const write = request.method === 'POST';
  if (write) verifyWriteOrigin(request, url);
  const path = url.pathname;
  if (!write && request.method !== 'GET') fail(405, '지원하지 않는 요청입니다.');

  if (path === '/api/venue-search' && write) {
    const { address, teamId } = await readBody(request, 3000);
    valid(string(address, 240) && address.trim().length >= 3 && id(teamId));
    const team = await sql(`SELECT id FROM teams WHERE id = ? AND (owner = ? OR ${staffAccess})`,
      teamId, user.id, teamId, user.id).first();
    if (!team) fail(403, '운영진만 구장 주소를 검색할 수 있습니다.');
    const query = address.trim().replace(/\s+/g, ' ');
    if (env.KAKAO_REST_API_KEY?.trim()) {
      try {
        return json({ venues: await kakaoVenues(query, env.KAKAO_REST_API_KEY.trim()), provider: 'kakao' });
      } catch {
        fail(503, '카카오맵 검색에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
    }
    const spaced = query.replace(/([^\s])(?=축구장|풋살장|운동장|체육공원|스포츠센터|스타디움)/g, '$1 ');
    const nearby = spaced.replace(/\s+(?:축구장|풋살장|운동장|체육공원|스포츠센터|스타디움)$/, '');
    const lookup = async term => {
      const target = new URL('https://photon.komoot.io/api/');
      target.search = new URLSearchParams({ q: term, limit: '8', bbox: '124,32,132,39' });
      const response = await fetch(target, { signal: AbortSignal.timeout(4500) });
      if (!response.ok) throw new Error('Address lookup failed');
      const { features } = await response.json();
      return features.flatMap(feature => {
        if (feature.geometry?.type !== 'Point') return [];
        const [lon, lat] = feature.geometry.coordinates;
        const location = feature.properties || {};
        if (location.countrycode && location.countrycode.toUpperCase() !== 'KR') return [];
        const name = typeof location.name === 'string' ? location.name.trim().slice(0, 100) : '';
        const address = [...new Set([location.state, location.city, location.district, location.street,
          location.housenumber].filter(value => typeof value === 'string' && value.trim() && value !== name))]
          .join(' ').slice(0, 240) || name;
        const venue = { name, address, lat, lon };
        return validVenue(venue) ? [venue] : [];
      });
    };
    try {
      let venues = await lookup(query);
      if (!venues.length && spaced !== query) venues = await lookup(spaced);
      if (!venues.length && nearby !== spaced && nearby.length >= 2) {
        venues = (await lookup(nearby)).map(venue => ({ ...venue, nearby: true }));
      }
      const unique = new Map();
      for (const venue of venues) {
        const key = venue.lat.toFixed(4) + ',' + venue.lon.toFixed(4) + '/' + venue.name;
        if (!unique.has(key)) unique.set(key, venue);
      }
      return json({ venues: [...unique.values()].slice(0, 6), provider: 'osm' });
    } catch {
      fail(503, '구장 검색에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  }

  if (path === '/api/profile') {
    const data = write ? await readBody(request, 4000) : null;
    const teamId = write ? data.teamId : url.searchParams.get('team');
    if (teamId != null) valid(id(teamId));
    const account = await sql('SELECT name, profile FROM accounts WHERE user_id = ?', user.id).first();
    const member = await sql(`SELECT team_id AS teamId, preferred_number AS num, preferred_role_1 AS role1,
      preferred_role_2 AS role2, birth_date AS birthDate, phone FROM members
      WHERE user_id = ? AND status IN ('approved', 'pending') AND (? IS NULL OR team_id = ?)
      ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, team_id LIMIT 1`, user.id, teamId ?? null, teamId ?? null).first();
    if (!write) {
      const saved = JSON.parse(account.profile);
      const linked = teamId ? await sql(`SELECT p.value FROM members m JOIN teams t ON t.id = m.team_id
        JOIN json_each(t.data, '$.players') p ON json_extract(p.value, '$.id') = m.player_id
        WHERE m.team_id = ? AND m.user_id = ? AND m.status = 'approved'`, teamId, user.id).first() : null;
      const player = linked ? JSON.parse(linked.value) : null;
      const defaults = { num: player?.num, role1: player?.role, role2: player?.role2 };
      const fields = ['num', 'role1', 'role2', 'birthDate', 'phone'];
      return json({ name: account.name, ...Object.fromEntries(fields.map(key =>
        [key, Object.hasOwn(saved, key) ? saved[key] : defaults[key] ?? member?.[key] ?? null])) });
    }
    const { name, num, role1, role2, birthDate, phone } = data;
    if (!(string(name, 28) && name.trim() && (num === null || (Number.isInteger(num) && num >= 0 && num <= 999)) &&
      (role1 === null || roles.includes(role1)) && (role2 === null || (role1 !== null && roles.includes(role2) && role2 !== role1)) &&
      (birthDate === null || validBirthDate(birthDate)) && (phone === null || validPhone(phone)))) {
      fail(400, '이름, 등번호, 서로 다른 선호 포지션, 생년월일과 전화번호를 확인해 주세요.');
    }
    const profile = { num, role1, role2, birthDate, phone };
    const updates = [
      sql('UPDATE accounts SET name = ?, profile = ? WHERE user_id = ?', name.trim(), JSON.stringify(profile), user.id),
      sql('UPDATE members SET name = ? WHERE user_id = ?', name.trim(), user.id),
    ];
    updates.push(sql(`UPDATE members SET preferred_number = ?, preferred_role_1 = ?, preferred_role_2 = ?, birth_date = ?, phone = ?
      WHERE user_id = ? AND status IN ('approved', 'pending')`, num, role1, role2, birthDate, phone, user.id));
    try { await db.batch(updates); }
    catch (error) {
      if (error.message.includes('roster_number_conflict')) fail(409, '연결된 팀에서 이미 사용 중인 등번호입니다.');
      throw error;
    }
    return json({ name: name.trim(), ...profile });
  }

  if ((path === '/api/teams' || path === '/api/bootstrap') && !write) {
    const [teams, membership] = await db.batch([
      sql(`SELECT t.id, t.data, t.revision, t.owner, t.owner = ? AS creator, m.is_staff, m.player_id
        FROM teams t LEFT JOIN members m ON t.id = m.team_id AND m.user_id = ?
        WHERE t.owner = ? OR m.status = 'approved' ORDER BY t.id`, user.id, user.id, user.id),
      sql(`SELECT t.id, m.status FROM members m JOIN teams t ON t.id = m.team_id
        WHERE m.user_id = ? AND m.status <> 'approved'`, user.id),
    ]);
    if (teams.results.some(t => JSON.parse(t.data).settings)) {
      ctx.waitUntil(checkReminders(db, url.origin, teams.results).catch(error => console.error('Reminder check failed', error.message)));
    }
    return json({ appVersion, ...(path === '/api/bootstrap' ? { user } : {}), teams: teams.results.map(t => ({
      ...JSON.parse(t.data), revision: t.revision, admin: Boolean(t.creator || t.is_staff),
      role: t.creator ? 'owner' : t.is_staff ? 'staff' : 'member', playerId: t.player_id,
    })), requests: membership.results });
  }
  if (path === '/api/teams' && write) {
    const { team } = await readBody(request);
    const teamId = crypto.randomUUID();
    if (record(team)) delete team.settings;
    const data = teamData(team, teamId);
    await sql(`INSERT INTO teams (id, owner, legacy_id, invite, data) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(owner, legacy_id) DO NOTHING`, teamId, user.id, team.id, crypto.randomUUID(), data).run();
    const row = await sql('SELECT id FROM teams WHERE owner = ? AND legacy_id = ?', user.id, team.id).first();
    return json(row);
  }
  if (path === '/api/join') {
    const data = write ? await readBody(request) : { code: url.searchParams.get('code') };
    valid(id(data.code));
    const target = await sql(`SELECT t.id, t.owner, json_extract(t.data, '$.name') AS name, m.status
      FROM teams t LEFT JOIN members m ON m.team_id = t.id AND m.user_id = ? WHERE t.invite = ?`,
      user.id, data.code).first();
    if (!target) fail(404, '팀 초대 링크를 확인해 주세요.');
    const status = target.owner === user.id ? 'approved' : target.status;
    if (!write || status) return json({ id: target.id, name: target.name, status });
    const { role1, role2, num, birthDate, phone } = data;
    if (!(roles.includes(role1) && roles.includes(role2) && role1 !== role2 &&
      Number.isInteger(num) && num >= 0 && num <= 999 && validBirthDate(birthDate) && validPhone(phone))) {
      fail(400, '서로 다른 선호 포지션, 등번호, 생년월일과 전화번호를 확인해 주세요.');
    }
    const result = await sql(`INSERT INTO members
      (team_id, user_id, name, status, preferred_role_1, preferred_role_2, preferred_number, birth_date, phone)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?)
      ON CONFLICT(team_id, user_id) DO NOTHING`, target.id, user.id, user.name, role1, role2, num, birthDate, phone.trim()).run();
    const member = await sql('SELECT status FROM members WHERE team_id = ? AND user_id = ?', target.id, user.id).first();
    if (result.meta.changes) alert(
      "SELECT ? UNION SELECT user_id FROM members WHERE team_id = ? AND status = 'approved' AND is_staff = 1",
      [target.owner, target.id], '터치라인 · 가입 신청', '새 팀원 가입 신청이 있습니다.', target.id);
    return json({ id: target.id, status: member.status });
  }
  if (path === '/api/push' && !write) return json({ publicKey: (await pushKeys(db)).publicKey });
  if (path === '/api/push' && write) {
    const { subscription, endpoint } = await readBody(request);
    if (endpoint) {
      await sql('DELETE FROM subscriptions WHERE endpoint = ? AND user_id = ?', endpoint, user.id).run();
      return json({ ok: true });
    }
    const target = pushEndpoint(subscription?.endpoint);
    valid(target && record(subscription.keys) && /^[A-Za-z0-9_-]{87}$/.test(subscription.keys.p256dh) &&
      /^[A-Za-z0-9_-]{22}$/.test(subscription.keys.auth));
    const clean = { endpoint: target.href, keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth } };
    await sql(`INSERT INTO subscriptions VALUES (?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, subscription = excluded.subscription`,
      target.href, user.id, JSON.stringify(clean)).run();
    return json({ ok: true });
  }

  const route = /^\/api\/teams\/([a-zA-Z0-9_-]+)(?:\/(members|role|votes|vote|attendance-comments|attendance-guest|test-push|mvp|roster-player|player-profile|roster-bulk|community|branding|team-settings))?$/.exec(path);
  if (!route) fail(404, '요청을 찾을 수 없습니다.');
  const [, teamId, action] = route;
  const row = await sql(`SELECT t.*, m.status, m.is_staff, m.player_id FROM teams t
    LEFT JOIN members m ON t.id = m.team_id AND m.user_id = ? WHERE t.id = ?`, user.id, teamId).first();
  const owner = row?.owner === user.id;
  const approved = row?.status === 'approved';
  const admin = owner || (approved && row.is_staff === 1);
  if (!owner && !approved) fail(404, '접근할 수 없는 팀입니다.');
  const existing = JSON.parse(row.data);

  if (action === 'community') {
    if (!write) {
      const columns = 'id, kind, author_name AS author, title, body, event_date AS eventDate, place, created_at AS createdAt, match_id AS matchId, closed, author_id = ? AS mine';
      const queries = ['feedback', 'training', 'post', 'poll'].map(kind => sql(
        `SELECT ${columns} FROM community_entries WHERE team_id = ? AND kind = ?
          ORDER BY created_at DESC, id DESC`, user.id, teamId, kind));
      const [feedback, training, posts, polls, tally, comments] = await db.batch([
        ...queries,
        sql(`SELECT v.entry_id AS entryId, v.choice, COUNT(*) AS count, MAX(v.user_id = ?) AS mine
          FROM community_votes v
          WHERE v.team_id = ? GROUP BY v.entry_id, v.choice`, user.id, teamId),
        sql(`SELECT entry_id AS entryId, id, author_name AS author, body, created_at AS createdAt
          FROM feedback_comments WHERE team_id = ? ORDER BY created_at, id`, teamId),
      ]);
      return json({ feedback: feedback.results, training: training.results, posts: posts.results,
        polls: polls.results, tally: tally.results, comments: comments.results });
    }

    const data = await readBody(request, 24000);
    if (data.action === 'create') {
      const { kind, title, body, eventDate = '', place = '', matchId = null } = data;
      valid(['feedback', 'training', 'post', 'poll'].includes(kind) && string(title, 80) && title.trim() &&
        string(body, 3000) && (kind === 'poll' || body.trim()) &&
        string(eventDate, 32) && (!eventDate || Number.isFinite(Date.parse(eventDate))) && string(place, 100));
      if (['feedback', 'training'].includes(kind) && !admin) fail(403, '팀 개설자와 운영진만 작성할 수 있습니다.');
      if (matchId !== null && (kind !== 'feedback' || !id(matchId) || !existing.matches.some(m => m.id === matchId))) {
        fail(400, '연결할 경기를 찾을 수 없습니다.');
      }
      await sql(`INSERT INTO community_entries
        (team_id, id, kind, author_id, author_name, title, body, event_date, place, created_at, match_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, teamId, crypto.randomUUID(), kind, user.id, user.name,
        title.trim(), body.trim(), eventDate, place.trim(), Date.now(), matchId).run();
      return json({ ok: true });
    }
    if (data.action === 'comment') {
      const { entryId, body } = data;
      valid(id(entryId) && string(body, 1000) && body.trim());
      const result = await sql(`INSERT INTO feedback_comments (team_id, entry_id, id, author_name, body, created_at)
        SELECT team_id, id, ?, ?, ?, ? FROM community_entries WHERE team_id = ? AND id = ? AND kind = 'feedback'`,
        crypto.randomUUID(), user.name, body.trim(), Date.now(), teamId, entryId).run();
      if (!result.meta.changes) fail(404, '피드백을 찾을 수 없습니다.');
      return json({ ok: true });
    }
    if (data.action === 'vote') {
      valid(id(data.entryId) && choices.includes(data.choice));
      const result = await sql(`INSERT INTO community_votes (team_id, entry_id, user_id, choice)
        SELECT team_id, id, ?, ? FROM community_entries
        WHERE team_id = ? AND id = ? AND kind = 'poll' AND closed = 0
        ON CONFLICT(team_id, entry_id, user_id) DO UPDATE SET choice = excluded.choice`,
        user.id, data.choice, teamId, data.entryId).run();
      if (!result.meta.changes) fail(409, '투표가 마감되었거나 찾을 수 없습니다.');
      return json({ ok: true });
    }
    if (data.action === 'close') {
      valid(id(data.entryId));
      const result = await sql(`UPDATE community_entries SET closed = 1
        WHERE team_id = ? AND id = ? AND kind = 'poll' AND closed = 0 AND (author_id = ? OR ? = 1)`,
        teamId, data.entryId, user.id, admin ? 1 : 0).run();
      if (!result.meta.changes) fail(409, '작성자 또는 운영진만 진행 중인 투표를 마감할 수 있습니다.');
      return json({ ok: true });
    }
    fail(400, '요청을 확인해 주세요.');
  }

  if (action === 'votes' && !write) {
    const [{ results }, { results: linked }] = await db.batch([
      sql(`SELECT v.match_id AS matchId, m.player_id AS playerId, m.name, v.user_id AS userId, v.user_id = ? AS mine, v.choice
        FROM votes v JOIN members m ON v.team_id = m.team_id AND v.user_id = m.user_id
        WHERE v.team_id = ? AND m.status = 'approved' ORDER BY v.match_id, v.user_id`, user.id, teamId),
      sql("SELECT player_id FROM members WHERE team_id = ? AND status = 'approved'", teamId),
    ]);
    return json({ votes: admin ? results : results.map(({ userId, ...vote }) => vote), linked: linked.map(item => item.player_id).filter(Boolean) });
  }
  if (action === 'attendance-comments') {
    const data = write ? await readBody(request, 5000) : { matchId: url.searchParams.get('match') };
    const { matchId, body } = data;
    valid(id(matchId));
    const match = existing.matches.find(item => item.id === matchId);
    if (!match) fail(404, '경기를 찾을 수 없습니다.');
    if (!write) {
      const { results } = await sql(`SELECT id, author_name AS author, body, created_at AS createdAt
        FROM attendance_comments WHERE team_id = ? AND match_id = ? ORDER BY created_at, id`, teamId, matchId).all();
      return json({ comments: results });
    }
    valid(string(body, 500) && body.trim());
    await sql(`INSERT INTO attendance_comments (team_id, match_id, id, author_name, body, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`, teamId, matchId, crypto.randomUUID(), user.name, body.trim(), Date.now()).run();
    return json({ ok: true });
  }
  if (action === 'attendance-guest' && write) {
    const { matchId, name, role1, role2 } = await readBody(request, 4000);
    valid(id(matchId) && string(name, 28) && name.trim() &&
      roles.includes(role1) && roles.includes(role2) && role1 !== role2);
    const match = existing.matches.find(item => item.id === matchId);
    if (!match || match.finished || match.cancelled) fail(409, '종료되거나 취소된 경기는 용병을 추가할 수 없습니다.');
    if (existing.players.length >= 500) fail(409, '선수 등록 한도에 도달했습니다.');
    const numbers = new Set(existing.players.map(item => item.num));
    let num = 1;
    while (numbers.has(num)) num++;
    const playerId = crypto.randomUUID();
    existing.players.push({ id: playerId, name: name.trim(), num, role: role1, role2, guest: matchId });
    match.attendance[playerId] = 'yes';
    const encoded = JSON.stringify(existing);
    if (bytes(encoded).length > 900000) fail(413, '이 팀의 데이터가 너무 큽니다.');
    const saved = await sql(`UPDATE teams SET data = ?, revision = revision + 1
      WHERE id = ? AND revision = ? AND (owner = ? OR
        EXISTS (SELECT 1 FROM members WHERE team_id = ? AND user_id = ? AND status = 'approved'))`,
      encoded, teamId, row.revision, user.id, teamId, user.id).run();
    if (!saved.meta.changes) fail(409, '팀 정보가 변경되었습니다. 새로고침 후 다시 시도해 주세요.');
    return json({ ok: true });
  }
  if (action === 'vote' && write) {
    const { matchId, choice, memberId } = await readBody(request);
    valid(id(matchId) && choices.includes(choice));
    const managing = memberId !== undefined;
    if (managing && !admin) fail(403, '운영진만 다른 팀원의 참석 상태를 변경할 수 있습니다.');
    if (managing) valid(string(memberId, 256) && memberId && choice === 'yes');
    const match = existing.matches.find(item => item.id === matchId);
    if (!match || match.cancelled) fail(409, '경기가 없거나 취소되었습니다.');
    const closed = match.finished || Date.now() >= matchStartTime(match.date) - hourMs;
    if (!managing && closed) fail(409, '참석 투표가 마감되었습니다.');
    const voter = managing ? memberId : user.id;
    const ballot = sql(`INSERT INTO votes (team_id, match_id, user_id, choice)
      SELECT t.id, ?, m.user_id, ? FROM teams t JOIN members m ON t.id = m.team_id
      WHERE t.id = ? AND m.user_id = ? AND m.status = 'approved' AND t.revision = ?
      AND EXISTS (SELECT 1 FROM json_each(t.data, '$.matches') WHERE json_extract(value, '$.id') = ?
        AND (? = 1 OR json_extract(value, '$.finished') = 0) AND COALESCE(json_extract(value, '$.cancelled'), 0) = 0)
      ON CONFLICT(team_id, match_id, user_id) DO UPDATE SET choice = excluded.choice`,
      matchId, choice, teamId, voter, row.revision, matchId, Number(managing));
    const queries = [];
    if (voter === row.owner) {
      queries.push(sql(`INSERT INTO members (team_id, user_id, name, status)
        SELECT t.id, t.owner, a.name, 'approved' FROM teams t JOIN accounts a ON a.user_id = t.owner WHERE t.id = ? AND t.owner = ?
        AND EXISTS (SELECT 1 FROM json_each(t.data, '$.matches') WHERE json_extract(value, '$.id') = ?
          AND (? = 1 OR json_extract(value, '$.finished') = 0) AND COALESCE(json_extract(value, '$.cancelled'), 0) = 0)
        ON CONFLICT(team_id, user_id) DO NOTHING`, teamId, voter, matchId, Number(managing)));
    }
    queries.push(ballot, sql(`SELECT name, player_id AS playerId FROM members
      WHERE team_id = ? AND user_id = ? AND status = 'approved'`, teamId, voter));
    const [result, { results: [member] }] = (await db.batch(queries)).slice(-2);
    if (!result.meta.changes) fail(409, '투표가 마감되었거나 경기가 없습니다.');
    return json({ ok: true, vote: {
      matchId, choice, ...member, mine: voter === user.id, ...(admin ? { userId: voter } : {}),
    } });
  }
  if (action === 'test-push' && write) {
    const sub = await sql('SELECT 1 FROM subscriptions WHERE user_id = ?', user.id).first();
    if (!sub) fail(409, '먼저 알림을 켜 주세요.');
    alert('SELECT ?', [user.id], '터치라인 · 테스트 알림', '푸시 알림이 설정되었습니다.', teamId);
    return json({ ok: true });
  }
  if (action === 'player-profile' && !write) {
    const playerId = url.searchParams.get('player');
    valid(id(playerId));
    const player = existing.players.find(item => item.id === playerId && !item.guest);
    if (!player) fail(404, '선수를 찾을 수 없습니다.');
    const member = await sql(`SELECT a.profile, m.birth_date AS birthDate, m.phone,
      m.preferred_role_1 AS role1, m.preferred_role_2 AS role2
      FROM members m LEFT JOIN accounts a ON a.user_id = m.user_id
      WHERE m.team_id = ? AND m.player_id = ? AND m.status = 'approved'`, teamId, playerId).first();
    const saved = JSON.parse(member?.profile || '{}');
    const value = (key, fallback) => Object.hasOwn(saved, key) ? saved[key] : member?.[key] ?? fallback ?? null;
    return json({ name: player.name, num: player.num, role1: value('role1', player.role),
      role2: value('role2', player.role2), birthDate: value('birthDate'), phone: value('phone') });
  }
  if (action === 'roster-player' && write) {
    if (!admin) fail(403, '팀 개설자와 운영진만 선수를 등록할 수 있습니다.');
    const { userId, name, num, role, role2, existingPlayerId } = await readBody(request);
    valid(string(userId, 256) && userId);
    const ensureOwner = sql(`INSERT INTO members (team_id, user_id, name, status)
      SELECT t.id, t.owner, a.name, 'approved' FROM teams t JOIN accounts a ON a.user_id = t.owner
      WHERE t.id = ? AND t.owner = ? ON CONFLICT(team_id, user_id) DO NOTHING`, teamId, userId);
    if (existingPlayerId !== undefined) {
      valid(id(existingPlayerId));
      const [, linked] = await db.batch([ensureOwner, sql(`UPDATE members SET player_id = ?
        WHERE team_id = ? AND user_id = ? AND status = 'approved' AND player_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM members WHERE team_id = ? AND player_id = ?)
        AND EXISTS (SELECT 1 FROM teams t, json_each(t.data, '$.players') p
          WHERE t.id = ? AND json_extract(p.value, '$.id') = ? AND json_extract(p.value, '$.guest') IS NULL)`,
        existingPlayerId, teamId, userId, teamId, existingPlayerId, teamId, existingPlayerId)]);
      if (!linked.meta.changes) fail(409, '승인된 팀원과 연결 가능한 선수를 확인해 주세요.');
      return json({ ok: true });
    }
    valid(string(name, 28) && name.trim() && Number.isInteger(num) && num >= 0 && num <= 999 && roles.includes(role) && roles.includes(role2) && role2 !== role);
    const playerId = crypto.randomUUID();
    const profile = JSON.stringify({ id: playerId, name: name.trim(), num, role, role2 });
    const [, saved] = await db.batch([
      ensureOwner,
      sql(`UPDATE teams SET data = json_insert(data, '$.players[#]', json(?)), revision = revision + 1
        WHERE id = ? AND json_array_length(data, '$.players') < 500
        AND length(CAST(data AS BLOB)) + length(CAST(? AS BLOB)) + 1 <= 900000
        AND NOT EXISTS (SELECT 1 FROM json_each(data, '$.players') WHERE json_extract(value, '$.num') = ?)
        AND EXISTS (SELECT 1 FROM members WHERE team_id = ? AND user_id = ?
          AND status = 'approved' AND player_id IS NULL)`, profile, teamId, profile, num, teamId, userId),
      sql(`UPDATE members SET player_id = ? WHERE team_id = ? AND user_id = ?
        AND status = 'approved' AND player_id IS NULL
        AND EXISTS (SELECT 1 FROM teams t, json_each(t.data, '$.players') p
          WHERE t.id = ? AND json_extract(p.value, '$.id') = ?)`, playerId, teamId, userId, teamId, playerId),
    ]);
    if (!saved.meta.changes) fail(409, '승인 여부, 기존 선수 연결, 등번호 중복을 확인해 주세요.');
    return json({ ok: true });
  }

  if (action === 'mvp') {
    const { matchId, playerId } = write ? await readBody(request) : { matchId: url.searchParams.get('match') };
    valid(id(matchId) && (!write || id(playerId)));
    const match = existing.matches.find(m => m.id === matchId);
    if (!match) fail(404, '경기를 찾을 수 없습니다.');
    if (write) {
      const now = Date.now();
      const result = await sql(`INSERT INTO mvp_votes (team_id, match_id, user_id, player_id)
        SELECT t.id, ?, ?, ? FROM teams t, json_each(t.data, '$.matches') m
        WHERE t.id = ? AND (t.owner = ? OR EXISTS (
          SELECT 1 FROM members WHERE team_id = t.id AND user_id = ? AND status = 'approved'
        ))
        AND json_extract(m.value, '$.id') = ? AND json_extract(m.value, '$.finished') = 1
        AND json_extract(m.value, '$.mvpUntil') > ?
        AND EXISTS (SELECT 1 FROM json_each(t.data, '$.players') p WHERE json_extract(p.value, '$.id') = ?)
        AND EXISTS (SELECT 1 FROM json_tree(m.value) slot WHERE slot.type = 'text' AND slot.atom = ?
          AND (slot.fullkey LIKE '$.lineups[%' OR (slot.fullkey LIKE '$.away[%' AND json_extract(m.value, '$.internal') = 1)))
        ON CONFLICT(team_id, match_id, user_id) DO UPDATE SET player_id = excluded.player_id`,
        matchId, user.id, playerId, teamId, user.id, user.id, matchId, now, playerId, playerId).run();
      if (!result.meta.changes) fail(409, '투표가 마감되었거나 출전 명단이 변경되었습니다.');
    }
    const { results } = await sql(`SELECT v.player_id AS playerId, COUNT(*) AS count,
        MAX(v.user_id = ?) AS mine FROM mvp_votes v
      WHERE v.team_id = ? AND v.match_id = ? AND (v.user_id = ? OR EXISTS (
        SELECT 1 FROM members WHERE team_id = v.team_id AND user_id = v.user_id AND status = 'approved'
      )) GROUP BY v.player_id`, user.id, teamId, matchId, row.owner).all();
    return json({ matchId, results });
  }

  if (action === 'role' && write) {
    if (!owner) fail(403, '팀 개설자만 운영진 권한을 설정할 수 있습니다.');
    const { userId, role } = await readBody(request);
    valid(string(userId, 256) && userId !== row.owner && ['staff', 'member'].includes(role));
    const result = await sql(`UPDATE members SET is_staff = ?
      WHERE team_id = ? AND user_id = ? AND status = 'approved'
      AND EXISTS (SELECT 1 FROM teams WHERE id = ? AND owner = ?)`,
      role === 'staff' ? 1 : 0, teamId, userId, teamId, user.id).run();
    if (!result.meta.changes) fail(409, '가입이 승인된 팀원의 권한을 설정할 수 있습니다.');
    return json({ ok: true });
  }
  if (!admin) fail(403, '팀 개설자와 운영진만 관리할 수 있습니다.');
  if (action === 'roster-bulk' && !write) {
    const { results } = await sql(`SELECT player_id AS playerId, role2, birth_date AS birthDate, phone
      FROM roster_profiles WHERE team_id = ?`, teamId).all();
    return json({ profiles: results });
  }
  if (action === 'roster-bulk' && write) {
    const { rows } = await readBody(request, 150000);
    valid(list(rows, 500) && rows.length > 0);
    const numbers = new Set(existing.players.map(player => player.num));
    if (existing.players.length + rows.length > 500) fail(400, '선수는 최대 500명까지 등록할 수 있습니다.');
    const profiles = [];
    for (const [index, item] of rows.entries()) {
      valid(record(item));
      const { name, num, role1, role2, birthDate, phone } = item;
      const label = Number.isSafeInteger(item.row) && item.row > 0 ? item.row : index + 2;
      if (!(string(name, 28) && name.trim() && Number.isInteger(num) && num >= 0 && num <= 999 &&
        roles.includes(role1) && roles.includes(role2) && role1 !== role2 && validBirthDate(birthDate) && validPhone(phone))) {
        fail(400, `엑셀 ${label}행의 이름, 등번호, 포지션, 생년월일 또는 전화번호를 확인해 주세요.`);
      }
      if (numbers.has(num)) fail(409, `엑셀 ${label}행의 등번호 ${num}번이 중복됩니다.`);
      numbers.add(num);
      const playerId = crypto.randomUUID();
      existing.players.push({ id: playerId, name: name.trim(), num, role: role1, role2 });
      profiles.push({ playerId, role2, birthDate, phone: phone.trim() });
    }
    const updatedData = JSON.stringify(existing);
    if (bytes(updatedData).length > 900000) fail(413, '이 팀의 데이터가 너무 큽니다.');
    const [saved] = await db.batch([
      sql(`UPDATE teams SET data = ?, revision = revision + 1
        WHERE id = ? AND revision = ? AND (owner = ? OR ${staffAccess})`,
        updatedData, teamId, row.revision, user.id, teamId, user.id),
      sql(`INSERT INTO roster_profiles (team_id, player_id, role2, birth_date, phone)
        SELECT t.id, json_extract(p.value, '$.playerId'), json_extract(p.value, '$.role2'),
          json_extract(p.value, '$.birthDate'), json_extract(p.value, '$.phone')
        FROM teams t, json_each(?) p WHERE t.id = ?
        AND EXISTS (SELECT 1 FROM json_each(t.data, '$.players') registered
          WHERE json_extract(registered.value, '$.id') = json_extract(p.value, '$.playerId'))`,
        JSON.stringify(profiles), teamId),
    ]);
    if (!saved.meta.changes) fail(409, '다른 기기에서 팀을 변경했습니다. 최신 명단을 확인하고 다시 시도해 주세요.');
    return json({ count: profiles.length });
  }
  if (action === 'team-settings' && write) {
    const settings = parseTeamSettings(await readBody(request, 12000));
    const result = await sql(`UPDATE teams SET data = json_set(data, '$.settings', json(?)), revision = revision + 1
      WHERE id = ? AND revision = ? AND (owner = ? OR ${staffAccess})
      AND length(CAST(json_set(data, '$.settings', json(?)) AS BLOB)) <= 900000`,
      JSON.stringify(settings), teamId, row.revision, user.id, teamId, user.id, JSON.stringify(settings)).run();
    if (!result.meta.changes) fail(409, '팀 정보가 먼저 변경되었습니다. 최신 내용을 확인해 주세요.');
    return json({ settings, revision: row.revision + 1 });
  }
  if (action === 'branding' && write) {
    const { name, logo } = await readBody(request, 100000);
    valid(string(name, 80) && name.trim() && validTeamLogo(logo));
    const result = await sql(`UPDATE teams SET
      data = json_set(data, '$.name', ?, '$.logo',
        CASE WHEN ? = 1 THEN ? ELSE json_extract(data, '$.logo') END), revision = revision + 1
      WHERE id = ? AND (owner = ? OR ${staffAccess})
      AND length(CAST(json_set(data, '$.name', ?, '$.logo',
        CASE WHEN ? = 1 THEN ? ELSE json_extract(data, '$.logo') END) AS BLOB)) <= 900000
      RETURNING revision, json_extract(data, '$.logo') AS logo`,
      name.trim(), Number(logo !== undefined), logo ?? null, teamId, user.id, teamId, user.id,
      name.trim(), Number(logo !== undefined), logo ?? null).first();
    if (!result) fail(409, '팀 정보를 저장하지 못했습니다. 권한과 로고 크기를 확인해 주세요.');
    return json({ name: name.trim(), ...result });
  }
  if (!action && write) {
    const { team, revision } = await readBody(request);
    valid(Number.isSafeInteger(revision));
    const previous = new Map(existing.matches.map(match => [match.id, match]));
    valid(record(team));
    delete team.settings;
    if (existing.settings) team.settings = existing.settings;
    const data = teamData(team, teamId, previous, existing.settings?.ranking);
    const priorPlayers = new Map(existing.players.map(p => [p.id, p]));
    for (const player of team.players) {
      const prior = priorPlayers.get(player.id);
      if (prior && !prior.guest && ['name', 'num', 'role', 'role2', 'guest'].some(key => (prior[key] ?? null) !== (player[key] ?? null))) {
        fail(403, '선수 정보는 본인 프로필에서 수정할 수 있습니다.');
      }
    }
    const playerIds = new Set(existing.players.map(p => p.id));
    if (team.players.some(p => !p.guest && !playerIds.has(p.id))) fail(400, '승인된 팀원 목록에서 선수를 등록해 주세요.');
    const result = await sql(`UPDATE teams SET data = ?, revision = revision + 1
      WHERE id = ? AND revision = ? AND (owner = ? OR ${staffAccess})`,
      data, teamId, revision, user.id, teamId, user.id).run();
    if (!result.meta.changes) fail(409, '다른 기기에서 먼저 변경했습니다. 최신 내용을 확인한 뒤 다시 시도해 주세요.');
    for (const match of team.matches) {
      const prior = previous.get(match.id);
      if (match.cancelled || (prior && prior.date === match.date && prior.place === match.place && prior.name === match.name)) continue;
      alert("SELECT user_id FROM members WHERE team_id = ? AND status = 'approved'", [teamId],
        prior ? '터치라인 · 경기 일정 변경' : '터치라인 · 새 경기', match.name, teamId, match.id);
    }
    return json({ revision: revision + 1, matches: team.matches.map(({ id, mvpUntil, rankingWeights }) => ({ id, mvpUntil, rankingWeights })) });
  }
  if (action === 'members' && !write) {
    const { results } = await sql(`SELECT user_id AS userId, name, status, is_staff AS isStaff, player_id AS playerId,
      preferred_role_1 AS role1, preferred_role_2 AS role2, preferred_number AS preferredNumber, birth_date AS birthDate, phone
      FROM members WHERE team_id = ? ORDER BY name`, teamId).all();
    if (!results.some(member => member.userId === row.owner)) {
      const account = await sql('SELECT name FROM accounts WHERE user_id = ?', row.owner).first();
      if (account) results.push({ userId: row.owner, name: account.name, status: 'approved', playerId: null });
    }
    return json({ invite: row.invite, ownerId: row.owner, members: results });
  }
  if (action === 'members' && write) {
    const { userId, status, playerId } = await readBody(request);
    valid(string(userId, 256) && ['approved', 'rejected'].includes(status));
    if (status === 'approved' && playerId != null) {
      valid(id(playerId) && existing.players.some(player => player.id === playerId && !player.guest));
    }
    const result = await sql(`UPDATE members SET status = ?, player_id = ? WHERE team_id = ? AND user_id = ?
      AND status = 'pending' AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM members WHERE team_id = ? AND player_id = ?))
      AND (EXISTS (SELECT 1 FROM teams WHERE id = ? AND owner = ?) OR ${staffAccess})`,
      status, status === 'approved' ? playerId ?? null : null, teamId, userId,
      status === 'approved' ? playerId ?? null : null, teamId, playerId ?? null, teamId, user.id, teamId, user.id).run();
    if (!result.meta.changes) fail(409, '이미 처리된 신청이거나 다른 계정과 연결된 선수입니다.');
    if (status === 'approved') alert('SELECT ?', [userId], '터치라인 · 가입 승인', existing.name + ' 팀 가입이 승인되었습니다.', teamId);
    return json({ ok: true });
  }
  fail(404, '요청을 찾을 수 없습니다.');
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const { results } = await env.DB.prepare("SELECT id, owner, data FROM teams WHERE json_type(data, '$.settings') = 'object'").all();
      await checkReminders(env.DB, siteOrigin, results, event.scheduledTime);
    })());
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await api(request, env.DB, ctx, url, env);
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!Object.hasOwn(assets, file)) return new Response('페이지를 찾을 수 없습니다.', { status: 404, headers });
      if (file === 'roster-template.xlsx') return new Response(
        request.method === 'HEAD' ? null : Uint8Array.from(atob(assets[file]), char => char.charCodeAt(0)), { headers: {
          ...headers, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="touchline-roster.xlsx"',
        } });
      return new Response(request.method === 'HEAD' ? null : assets[file], { headers: {
        ...headers, 'Content-Type': contentTypes[file] + '; charset=utf-8',
        'Cache-Control': assetVersions[file] && url.searchParams.get('v') === assetVersions[file]
          ? 'public, max-age=31536000, immutable' : headers['Cache-Control'],
        'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://api.open-meteo.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; object-src 'none'; base-uri 'self'; form-action 'self'",
      } });
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      console.error('Touchline request failed', error.message);
      return json({ error: '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
    }
  },
};
