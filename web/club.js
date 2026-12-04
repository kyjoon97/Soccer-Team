'use strict';

let session = null, busy = false, initialized = false;
let clubError = '', pushEnabled = false, joined = [], teamMembers = null;
let mvpBallot = null, attendanceComments = null, memberVotes = new Map();
let linkedPlayers = new Set(), currentVotes = new Map(), unlinkedVotes = [], myVotes = new Map();
const params = new URLSearchParams(location.search);
const appVersion = document.querySelector('meta[name="touchline-version"]')?.content;
let appUpdateAvailable = false;
let inviteCode = params.get('join');
let inviteTeamName = '';
let legacyLink = false;
let staffPanel = null;
const mutations = new Set(['match-new','match-edit','match-cancel','guest','auto','queue',
  'slot','goal','goal-delete','against','finish']);
const canEdit = () => Boolean(session && team()?.admin);
const roleLabels = { owner: '팀 개설자', staff: '운영진', member: '팀원' };
const isShared = () => Number.isInteger(team()?.revision);
const voteKey = (match, player) => match + '/' + player;
const attendance = (m, player) => currentVotes.get(voteKey(m.id, player)) ?? m.attendance[player];
const myAttendance = m => myVotes.get(m.id) ?? (team()?.playerId ? attendance(m, team().playerId) : null);
const showError = error => message(error.message);
const labels = { yes: '참석', maybe: '미정', no: '불참' };
let migrated = {};
try { migrated = JSON.parse(localStorage.getItem('touchline.migrated') || '{}') || {}; } catch {}
let selection = {};
try { selection = JSON.parse(localStorage.getItem('touchline.selection') || '{}') || {}; } catch {}

async function api(path, data, signal) {
  const response = await fetch('/api/' + path, {
    cache: 'no-store', signal,
    ...(data === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '요청을 처리하지 못했습니다.');
  return result;
}

function rememberSelection() {
  if (!isShared()) return;
  selection.current = state.team;
  selection[state.team] = team().match;
  try { localStorage.setItem('touchline.selection', JSON.stringify(selection)); } catch {}
}

async function loadDetails(selectedTeam, currentMatch, force, signal) {
  if (!Number.isInteger(selectedTeam?.revision)) return [{ votes: [], linked: [] }, null, null, null, null ];
  const path = 'teams/' + selectedTeam.id + '/';
  const matchQuery = '?match=' + encodeURIComponent(currentMatch?.id || '');
  const get = route => api(path + route, undefined, signal);
  return Promise.all([
    get('votes'),
    selectedTeam.admin && (force || view === 'detail' || view === 'roster' || view === 'staff') ? get('members') : null,
    view === 'detail' && currentMatch?.finished ? get('mvp' + matchQuery).catch(() => null) : null,
    isCommunityView() ? fetchCommunity(selectedTeam.id, signal) : null,
    view === 'detail' && currentMatch ? get('attendance-comments' + matchQuery)
      .catch(error => ({ error: error.message })) : null,
  ]);
}

function applyDetails(selectedTeam, currentMatch, [votes, members, ballot, feed, comments]) {
  attendanceComments = comments && { ...comments, teamId: selectedTeam.id, matchId: currentMatch.id };
  memberVotes = new Map(votes.votes.filter(v => v.userId).map(v => [voteKey(v.matchId, v.userId), v.choice]));
  linkedPlayers = new Set(votes.linked);
  currentVotes = new Map(votes.votes.filter(v => v.playerId).map(v => [voteKey(v.matchId, v.playerId), v.choice]));
  unlinkedVotes = votes.votes.filter(v => !v.playerId);
  myVotes = new Map(votes.votes.filter(v => v.mine).map(v => [v.matchId, v.choice]));
  teamMembers = members;
  if (feed) communityFeed = feed;
  mvpBallot = ballot;
}

async function details(force = false) {
  const selectedTeam = team();
  const currentMatch = match();
  const screen = snapshotScreen();
  const data = await loadDetails(selectedTeam, currentMatch, force);
  if (team() === selectedTeam && sameScreen(screen, snapshotScreen())) {
    applyDetails(selectedTeam, currentMatch, data);
  }
}

const isEditingAttendance = () => document.activeElement?.matches('[data-member], #attendance-comment, #attendance-add');
const refreshContent = () => JSON.stringify([state, joined, [...currentVotes], unlinkedVotes,
  [...myVotes], [...linkedPlayers], teamMembers, mvpBallot, attendanceComments, [...memberVotes], communityFeed, clubError]);

async function refresh(focus = null, { data, signal, openMatch, manual = false } = {}) {
  if (!session) return;
  const account = session;
  const screen = snapshotScreen();
  const previous = state.team;
  const canApply = () => session === account && !signal?.aborted &&
    (!signal || (canRefresh() && sameScreen(screen, snapshotScreen())));
  data ??= await api('teams', undefined, signal);
  if (!canApply()) return;
  if (appVersion && data.appVersion && appVersion !== data.appVersion) {
    if (manual) {
      location.reload();
      return;
    }
    if (!appUpdateAvailable) {
      appUpdateAvailable = true;
      renderClubbar();
      message('새 버전이 있어요. 상단 새로고침 버튼을 눌러 적용하세요.');
    }
  }
  const teams = data.teams.map(t => ({
    ...t, match: t.matches.some(m => m.id === selection[t.id]) ? selection[t.id] : t.match,
  }));
  const selectedTeam = teams.find(t => t.id === (focus || previous)) ||
    teams.find(t => t.id === selection.current) || teams[0];
  const deepLink = selectedTeam?.matches.some(m => m.id === openMatch);
  if (deepLink) { selectedTeam.match = openMatch; view = 'detail'; }
  const selectedMatch = selectedTeam?.matches.find(m => m.id === selectedTeam.match);
  const result = await loadDetails(selectedTeam, selectedMatch, false, signal);
  if (!canApply()) return;
  const previousContent = refreshContent();
  state.teams = teams;
  state.team = selectedTeam?.id;
  const approved = !previous && selectedTeam && joined.some(request => request.id === selectedTeam.id && request.status === 'pending');
  joined = data.requests;
  if (approved && !inviteCode && view === 'settings') {
    view = 'home';
    message('가입이 승인됐어요.');
  }
  if (state.team !== previous) { q = 0; side = 'A'; selected = null; staffPanel = null; }
  applyDetails(selectedTeam, selectedMatch, result);
  if (deepLink) rememberSelection();
  clubError = '';
  if (focus || previousContent !== refreshContent()) render();
  return true;
}

function selectTeam(id) {
  if (busy) { render(); return; }
  state.team=id;
  mvpBallot = null;
  attendanceComments = null;
  memberVotes = new Map();
  communityFeed = null;
  staffPanel = null;
  q=0; side='A'; selected=null;
  currentVotes = new Map(); unlinkedVotes = []; myVotes = new Map(); linkedPlayers = new Set(); teamMembers = null;
  rememberSelection();
  render();
  if (view === 'roster-bulk') {
    void details().then(() => {
      if (state.team !== id || view !== 'roster-bulk') return;
      render();
      loadRosterProfiles();
    }).catch(showError);
  } else {
    poll(true);
  }
}

function plainTeam(t) {
  const { admin, playerId, revision, role, ...data } = t;
  return data;
}

async function run(operation) {
  if (!session || busy) return;
  cancelPoll();
  busy = true;
  try { await operation(); }
  catch (error) { showError(error); }
  finally { busy = false; render(); }
}

function commit(msg) {
  const current = team();
  if (!current?.admin || busy) return;
  const payload = plainTeam(current);
  void run(async () => {
    try {
      const saved = await api('teams/' + current.id, { team: payload, revision: current.revision });
      current.revision = saved.revision;
      for (const item of saved.matches || []) {
        const savedMatch = current.matches.find(m => m.id === item.id);
        if (savedMatch) {
          savedMatch.mvpUntil = item.mvpUntil;
          savedMatch.rankingWeights = item.rankingWeights;
        }
      }
      rememberSelection();
      if (msg) message(msg);
    } catch (error) {
      try { await refresh(current.id); }
      catch {
        // Keep further mutations blocked until the next successful refresh.
        current.admin = false;
        clubError = '저장에 실패했습니다. 연결이 복구되면 최신 데이터를 불러옵니다.';
      }
      throw error;
    }
  });
}

async function createTeam(data) {
  await run(async () => {
    const created = await api('teams', { team: data });
    view = 'home';
    await refresh(created.id);
    rememberSelection();
    message('팀을 만들었습니다.');
  });
}

function renderClubbar() {
  const bar = document.querySelector('#clubbar');
  const refreshLabel = appUpdateAvailable ? '새 버전 적용' : '새로고침';
  const content = !initialized ? '' : session
    ? '<span class="club-account-name" title="' + esc(session.name) + '">' + esc(session.name) + '</span>' +
      '<button type="button" class="account-settings app-refresh" data-action="refresh-app" aria-label="' + refreshLabel +
      '" title="' + refreshLabel + '"' + (appUpdateAvailable ? ' data-update' : '') +
      '><span aria-hidden="true">↻</span></button>' +
      '<button type="button" class="account-settings" data-view="settings" aria-label="설정" title="설정"' +
      (view === 'settings' || !team() ? ' aria-current="page"' : '') +
      '><span aria-hidden="true">⚙</span></button>'
    : button('로그인', 'account-login') + button('회원가입', 'account-signup', 'primary');
  if (bar.innerHTML !== content) bar.innerHTML = content;
}

function attendanceDeadline(m) {
  const kickoff = Date.parse(/T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(m.date) ? m.date + '+09:00' : m.date);
  return kickoff - 3600000;
}

const attendanceClosed = m => Boolean(m.finished || m.cancelled || Date.now() >= attendanceDeadline(m));

function matchAttendanceMembers(m) {
  if (!canEdit() || m.cancelled || !teamMembers) return '';
  const members = teamMembers.members.filter(member => member.status === 'approved');
  const choice = member => memberVotes.get(voteKey(m.id, member.userId)) ||
    (member.playerId ? attendance(m, member.playerId) : '');
  const available = members.filter(member => choice(member) !== 'yes');
  if (!available.length) return '';
  return '<form id="attendance-add-form" class="attendance-inline">' +
    '<select id="attendance-add" name="member" aria-label="참석으로 추가할 팀원" required>' +
    option('', '참석으로 추가할 팀원 선택', '') + available.map(member => option(member.userId, member.name)).join('') +
    '</select><button class="primary">참석 추가</button></form>';
}

function matchAttendanceDiscussion(m) {
  const data = attendanceComments?.teamId === team().id && attendanceComments.matchId === m.id ? attendanceComments : null;
  const comments = data?.comments || [];
  const draft = document.querySelector('#attendance-comment');
  const draftValue = draft?.dataset.match === m.id && draft.dataset.team === team().id ? draft.value : '';
  return '<section class="attendance-discussion"><h3>댓글</h3>' +
    (data?.error ? '<p role="alert">' + esc(data.error) + '</p>' : !data ? '<p class="muted">댓글을 불러오는 중…</p>' :
      !comments.length ? '<p class="muted">아직 댓글이 없어요.</p>' :
      comments.map(comment => '<div class="feedback-comment"><strong>' + esc(comment.author) + '</strong> <small>' +
        esc(dateLabel(new Date(comment.createdAt))) + '</small><p>' + esc(comment.body) + '</p></div>').join('')) +
    '<form id="attendance-comment-form" class="attendance-inline"><input id="attendance-comment" name="body" maxlength="500" required ' +
    'aria-label="참석 댓글" placeholder="참석 관련해서 남길 말이 있나요?" data-match="' + esc(m.id) + '" data-team="' + esc(team().id) + '" value="' + esc(draftValue) + '"><button class="primary">등록</button></form></section>';
}

function votePanel(m, full = false) {
  const t = team();
  if (!session || !isShared()) return '';
  const myChoice = myAttendance(m);
  const closed = attendanceClosed(m);
  const groups = { yes: [], maybe: [], no: [] };
  const position = role => role === 'GK' ? '골키퍼' : ['CB', 'LB', 'RB', 'WB'].includes(role) ? '수비' :
    ['DM', 'CM', 'AM', 'LM', 'RM'].includes(role) ? '미드필더' : role ? '공격' : '포지션 미등록';
  for (const p of t.players.filter(p => !p.guest || p.guest === m.id)) {
    groups[attendance(m, p.id)]?.push({ name: p.name, position: position(p.role) });
  }
  for (const vote of unlinkedVotes.filter(v => v.matchId === m.id)) {
    groups[vote.choice].push({ name: vote.name, position: '포지션 미등록' });
  }
  const options = Object.entries(labels).map(([value, label]) =>
    '<button type="button" class="vote-choice" data-action="vote" data-value="' + value +
    '" aria-pressed="' + (myChoice === value) + '"' + (closed ? ' disabled' : '') +
    '>' + label + (full ? ' <strong>' + groups[value].length + '</strong>' : '') + '</button>').join('');
  const status = m.cancelled ? '<p class="muted">취소된 경기입니다.</p>' :
    closed ? '<p class="muted">참석 투표가 마감되었습니다.</p>' :
    Number.isFinite(attendanceDeadline(m)) ? '<p class="muted">투표 마감 · ' +
      esc(new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        .format(attendanceDeadline(m))) + ' (한국 시간)</p>' : '';
  const summaries = full ? '<div class="attendance-summary">' + Object.entries(labels).map(([value, label]) => {
    const byPosition = new Map();
    for (const item of groups[value]) {
      if (!byPosition.has(item.position)) byPosition.set(item.position, []);
      byPosition.get(item.position).push(item);
    }
    const names = value === 'yes' ? [...byPosition].map(([role, entries]) =>
      '<span><b>' + role + ' ' + entries.length + '</b> ' + entries.map(item => esc(item.name)).join(', ') + '</span>').join('') :
      groups[value].map(item => esc(item.name)).join(', ');
    return '<div class="attendance-group attendance-' + value + '"><strong>' + label + ' ' + groups[value].length +
      '</strong>' + (names ? '<div class="attendance-names">' + names + '</div>' : '') + '</div>';
  }).join('') + '</div>' : '';
  return '<section data-attendance-closed="' + closed + '" class="card club-card' + (full ? ' attendance-card' : '') + '"><div class="head"><h2>' +
    (full ? '참석 투표' : '내 참석 투표') + '</h2></div><div class="vote-options">' + options + '</div>' + status + summaries +
    (full ? matchAttendanceMembers(m) + matchAttendanceDiscussion(m) +
      (!m.finished && !m.cancelled ? button('+ 용병 추가', 'attendance-guest', 'attendance-guest') : '') : '') + '</section>';
}

function applySavedVote(vote) {
  if (vote.mine) myVotes.set(vote.matchId, vote.choice);
  if (vote.userId) memberVotes.set(voteKey(vote.matchId, vote.userId), vote.choice);
  if (vote.playerId) currentVotes.set(voteKey(vote.matchId, vote.playerId), vote.choice);
  unlinkedVotes = unlinkedVotes.filter(item => item.matchId !== vote.matchId ||
    !(vote.userId ? item.userId === vote.userId : item.mine && vote.mine));
  if (!vote.playerId) unlinkedVotes.push(vote);
}

function addAttendee(memberId) {
  const current = match();
  if (!canEdit() || !current || current.cancelled) return;
  if (!teamMembers?.members.some(member => member.userId === memberId && member.status === 'approved')) return;
  void run(async () => {
    const { vote } = await api('teams/' + team().id + '/vote', { matchId: current.id, memberId, choice: 'yes' });
    applySavedVote(vote);
    message('참석 상태를 저장했습니다.');
  });
}

main.addEventListener('submit', event => {
  const form = event.target;
  if (!['attendance-add-form', 'attendance-comment-form'].includes(form.id)) return;
  event.preventDefault();
  if (busy || view !== 'detail' || !match()) return;
  const data = new FormData(form);
  if (form.id === 'attendance-add-form') {
    addAttendee(data.get('member'));
    return;
  }
  const body = data.get('body').trim();
  if (!body) { message('댓글을 입력해 주세요.'); return; }
  void run(async () => {
    await api('teams/' + team().id + '/attendance-comments', { matchId: match().id, body });
    form.reset();
    await details();
    message('댓글을 등록했습니다.');
  });
});

function mvpPanel(m) {
  const heading = '<section class="card club-card"><div class="head"><h2>MVP 투표</h2>';
  if (m.cancelled) return heading + '</div><p class="muted">취소된 경기의 MVP 투표는 진행되지 않습니다.</p></section>';
  if (!m.finished) return heading + '</div><p class="muted">운영진이 경기를 종료하면 MVP 투표가 열립니다.</p></section>';
  const deadline = m.mvpUntil;
  const active = deadline > Date.now();
  const ids = new Set(m.lineups.concat(m.internal ? m.away : []).flat());
  const candidates = team().players.filter(p => ids.has(p.id));
  const ballot = mvpBallot?.matchId === m.id ? mvpBallot : null;
  const counts = new Map(ballot?.results.map(row => [row.playerId, row]) || []);
  const status = active ? dateLabel(new Date(deadline)) + ' 마감' : '투표 마감';
  const topCount = Math.max(0, ...candidates.map(p => counts.get(p.id)?.count || 0));
  const leaders = !active && topCount ? candidates.filter(p => counts.get(p.id)?.count === topCount) : [];
  const resultLabel = leaders.length ? '<p><strong>' + (leaders.length === 1 ? '최다 득표' : '공동 최다 득표') +
    '</strong> · ' + leaders.map(p => esc(p.name)).join(', ') + '</p>' : '';
  const list = candidates.map(p => {
    const result = counts.get(p.id);
    return '<div class="row"><span class="name"><strong>' + esc(p.name) + '</strong>' +
      (result?.mine ? ' <span class="pill">내 투표</span>' : '') + '</span><span>' + (ballot ? (result?.count || 0) + '표' : '—') + '</span>' +
      (active && ballot ? button(result?.mine ? '선택됨' : '투표', 'mvp-vote', result?.mine ? 'active' : '', p.id) : '') + '</div>';
  }).join('');
  return heading + '<span class="pill">' + esc(status) + '</span></div>' +
    (active ? '<p class="muted">출전 선수 중 한 명을 선택하세요. 마감 전에는 변경할 수 있습니다.</p>' : resultLabel) +
    (!candidates.length ? '<p class="muted">스쿼드에 등록된 출전 선수가 없습니다.</p>' :
      !ballot ? '<p class="muted">투표 결과를 불러오는 중입니다.</p>' : '') + list + '</section>';
}

function management() {
  if (!canEdit()) return '';
  if (!teamMembers) return '<section class="card club-card"><h2>팀원 초대 및 가입 승인</h2>' +
    (clubError ? '<p role="alert">' + esc(clubError) + '</p>' + button('다시 불러오기', 'load-members')
      : '<p role="status">가입 신청을 불러오는 중입니다.</p>') + '</section>';
  const link = new URL('/', location.origin);
  link.searchParams.set('join', teamMembers.invite);
  const used = new Set(teamMembers.members.map(member => member.playerId));
  const available = team().players.filter(player => !player.guest && !used.has(player.id));
  return '<section class="card club-card"><div class="head"><h2>팀원 초대 및 가입 승인</h2>' +
    button('초대 링크 복사', 'copy-invite', 'primary') + '</div>' +
    '<input id="invite-link" aria-label="팀 초대 링크" readonly value="' + esc(link.href) + '">' +
    '<p class="muted">신청 내용을 확인하고 승인하세요. 승인된 팀원은 선수단에서 등록할 수 있습니다.</p>' +
    teamMembers.members.map(m => '<div class="row"><strong class="name">' + esc(m.name) + '</strong>' + memberProfile(m) +
      (m.status === 'pending' ? '<select aria-label="' + esc(m.name) + ' 선수 선택" data-member="' + esc(m.userId) + '">' +
        option('', '선수 연결 없이 승인', '') + rosterOptions(available, '') + '</select>' +
        button('승인', 'approve', 'primary', m.userId) + button('거절', 'reject', '', m.userId)
        : m.status === 'approved'
          ? '<span>' + (m.userId === teamMembers.ownerId ? '팀 개설자' : m.isStaff ? '운영진' : '팀원') + ' · ' + esc(player(m.playerId)?.name || '선수 미등록') + '</span>' +
            (team().role === 'owner' && m.userId !== teamMembers.ownerId ? button(m.isStaff ? '팀원으로 변경' : '운영진으로 지정',
              m.isStaff ? 'revoke-staff' : 'grant-staff', '', m.userId) : '')
          : '<span>거절</span>') + '</div>').join('') +
    (teamMembers.members.length ? '' : '<p class="muted">아직 가입 신청이 없습니다.</p>') + '</section>';
}

function settingsPage() {
  let html = clubError ? '<p role="alert">' + esc(clubError) + '</p>' : '';
  if (!initialized) return html + '<section class="card club-card"><h2>터치라인에 연결 중</h2></section>';
  if (!session) return html + '<section class="card club-card"><h2>' + (inviteCode ? '팀 초대' : '설정') + '</h2>' +
    '<p>' + (inviteCode ? '로그인하거나 회원가입한 뒤 가입 신청서를 작성하세요.' :
      '팀을 만들거나 이 브라우저의 데이터를 옮기려면 로그인하세요.') + '</p>' +
    '<div class="actions">' + button('로그인', 'account-login') + button('회원가입', 'account-signup', 'primary') + '</div></section>';
  html += '<div class="head settings-heading"><h1>설정</h1></div>';
  if (inviteCode) html += '<section class="card club-card"><h2>' + esc(inviteTeamName || '팀 초대') + '</h2>' +
    '<p>선호 포지션 1·2순위, 희망 등번호, 생년월일, 전화번호를 입력하면 운영진에게 가입 요청을 보냅니다.</p>' +
    button('가입 신청서 작성', 'join', 'primary') + '</section>';
  if (joined.length) html += '<section class="card club-card"><h2>내 가입 신청</h2>' + joined.map(r =>
    '<p>' + (r.status === 'pending' ? '관리자 승인 대기 중' : '가입 신청이 거절되었습니다.') + '</p>').join('') + '</section>';
  if (!isShared()) html += '<section class="card club-card"><h2>내 팀</h2><p>팀을 만들거나 받은 초대 링크를 열어 팀에 가입하세요.</p></section>';
  if (legacy?.teams.length) {
    html += '<section class="card club-card"><div class="head"><h2>이 브라우저의 기존 데이터 옮기기</h2>' +
      button('이 브라우저 기록 지우기', 'clear-browser-records') + '</div>' +
      '<p>팀과 선수, 경기 일정, 참석 명단, 라인업, 기록을 복사합니다. 이 브라우저의 원본도 그대로 보관됩니다.</p>' +
      legacy.teams.map(t => '<div class="row"><span class="name">' + esc(t.name) + ' · 경기 ' + (t.matches?.length ?? 0) + '건</span>' +
        (migrated[session.id]?.[t.id] ? '<span>이전 완료</span>' : button('이 팀 옮기기', 'import', 'primary', t.id)) + '</div>').join('') + '</section>';
  }
  if (isShared()) html += '<section class="card club-card"><h2>' + esc(team().name) + '</h2>' +
    '<p>내 역할 · ' + esc(roleLabels[team().role]) + '</p>' + '</section>';
  if (canEdit()) html += '<section class="card club-card"><div class="head"><h2>운영진</h2>' +
    '<button type="button" data-view="staff">운영진 탭 열기</button></div></section>';
  html += '<section class="card club-card"><div class="head"><h2>새 팀</h2>' +
    button('팀 만들기', 'team', 'primary') + '</div></section>';
  return html + pushSettings() +
    '<section class="card club-card"><div class="head"><h2>계정</h2>' +
    '</div><div class="actions">' + button('개인정보 수정', 'account-profile', 'primary') +
    button('로그아웃', 'account-logout', 'logout-button') + '</div></section>';
}

function pushSettings() {
  return '<section class="card club-card"><div class="head"><h2>이 기기의 푸시 알림</h2>' +
    button(pushEnabled ? '알림 끄기' : '알림 켜기', 'push-toggle', 'primary') +
    (pushEnabled && isShared() ? button('테스트 알림', 'push-test') : '') + '</div>' +
    '<p class="muted">새 경기, 경기 일정 변경, 가입 신청과 승인 알림을 받습니다. iPhone은 Safari에서 홈 화면에 추가한 뒤 홈 화면의 터치라인을 열어 설정하세요.</p></section>';
}

function staffPage() {
  const pending = teamMembers?.members.filter(member => member.status === 'pending').length || 0;
  const cards = [
    ['team-settings', '⚙️', '팀 설정', '매치 알림과 랭킹 배점'],
    ['branding', '🎨', '팀 이름·로고 설정', '홈에 표시할 팀 정보'],
    ['members', '💌', pending ? '가입 승인 (' + pending + ')' : '가입 승인', '초대 링크 및 권한'],
    ['roster', '👥', '선수 명단', '선수 등록 및 수정'],
    ['roster-bulk', '📥', '선수 일괄 등록', '엑셀로 선수 명단 추가'],
    ['records', '📋', '경기 기록', '득점·실점 및 MVP'],
  ];
  const content = cards.map(([key, icon, title, description]) => {
    const inline = key === 'members';
    const target = inline
      ? 'data-action="staff-panel" data-value="' + key + '" aria-expanded="' + (staffPanel === key) + '" aria-controls="staff-' + key + '"'
      : 'data-view="' + key + '"';
    return '<button type="button" class="staff-card" ' + target + '>' +
      '<span class="staff-icon" aria-hidden="true">' + icon + '</span>' +
      '<span><strong>' + title + '</strong><small>' + description + '</small></span></button>';
  }).join('');
  return '<section aria-labelledby="staff-title"><div class="head staff-heading"><div>' +
    '<h1 id="staff-title">운영진</h1><p class="muted">' + esc(team().name) + '</p></div>' +
    '<span class="pill">' + roleLabels[team().role] + '</span></div>' +
    '<div class="staff-grid">' + content + '</div>' +
    '<div id="staff-members"' + (staffPanel === 'members' ? '>' + management() : ' hidden>') + '</div></section>';
}

async function changeRole(userId, role) {
  if (team()?.role !== 'owner') return;
  await run(async () => {
    await api('teams/' + team().id + '/role', { userId, role });
    await details(true);
    message(role === 'staff' ? '운영진 권한을 부여했습니다.' : '팀원으로 변경했습니다.');
  });
}

async function review(status, userId) {
  if (!canEdit()) return;
  const playerId = [...document.querySelectorAll('[data-member]')].find(el => el.dataset.member === userId)?.value;
  await run(async () => {
    await api('teams/' + team().id + '/members', { status, userId, playerId: playerId || null });
    await details(true);
    message(status === 'approved' ? '가입을 승인했습니다.' : '가입 신청을 거절했습니다.');
  });
}

async function pushRegistration() {
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('이 브라우저에서는 푸시 알림을 사용할 수 없습니다. iPhone은 홈 화면에 추가한 앱에서 열어 주세요.');
  }
  await navigator.serviceWorker.register('/sw.js');
  return navigator.serviceWorker.ready;
}

function editAccount(mode) {
  const signup = mode !== 'login';
  const linking = mode === 'link';
  const next = new URL(location.href);
  next.searchParams.set('connect', '1');
  const legacySignIn = '/signin-with-chatgpt?return_to=' + encodeURIComponent(next.pathname + next.search);
  const title = linking ? '기존 팀과 연결할 아이디 만들기' : signup ? '회원가입' : '로그인';
  const controls = '<div class="actions"><button class="primary">' + title + '</button>' +
    button('취소', 'cancel') + '</div>';
  form.className = '';
  form.innerHTML = '<h2>' + title + '</h2>' +
    (linking ? '<p>이 아이디로 로그인하면 기존 팀과 가입 상태를 그대로 이용할 수 있습니다.</p>' : '') +
    (signup ? field('이름', input('name', '', 'required maxlength="28" autocomplete="nickname"')) : '') +
    field('아이디', input('username', '', 'required minlength="4" maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false"')) +
    (signup ? '<small>영문·숫자·밑줄 4~24자</small>' : '') +
    field('비밀번호', input('password', '', 'type="password" required maxlength="128" autocomplete="' +
      (signup ? 'new-password" minlength="12"' : 'current-password"'))) +
    (signup ? '<small>12자 이상</small>' + field('비밀번호 확인', input('confirm', '', 'type="password" required maxlength="128" autocomplete="new-password"')) : '') +
    '<p class="form-error" role="alert"></p>' + controls +
    (linking ? '' : '<div class="actions">' +
      button(signup ? '이미 계정이 있어요' : '새 계정 만들기', signup ? 'account-login' : 'account-signup') +
      '<a href="' + esc(legacySignIn) + '" target="_top">기존 ChatGPT 팀 계정 연결</a></div>');
  form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(form);
    const errorBox = form.querySelector('.form-error');
    if (signup && data.get('password') !== data.get('confirm')) {
      errorBox.textContent = '비밀번호가 일치하지 않습니다.';
      return;
    }
    busy = true;
    form.querySelector('button').disabled = true;
    errorBox.textContent = '';
    try {
      const result = await api('auth/' + (signup ? 'signup' : 'login'), {
        username: data.get('username'), password: data.get('password'), name: data.get('name'), linkLegacy: linking,
      });
      session = result.user;
      legacyLink = false;
      dialog.close();
      form.replaceChildren();
      if (params.has('connect')) {
        params.delete('connect');
        history.replaceState(null, '', location.pathname + (params.size ? '?' + params : ''));
      }
      view = inviteCode || legacy?.teams.length ? 'settings' : 'home';
      if (inviteCode) await prepareInvite();
      else {
        await refresh(params.get('team'));
        message(linking ? '기존 팀 계정을 연결했습니다.' : signup ? '계정을 만들었습니다.' : '로그인했습니다.');
      }
    } catch (error) {
      if (dialog.open) errorBox.textContent = error.message;
      else { clubError = error.message; view = 'settings'; }
    } finally {
      busy = false;
      if (dialog.open && form.querySelector('button')) form.querySelector('button').disabled = false;
      render();
    }
  };
  if (!dialog.open) dialog.showModal();
}

async function finishInvite(data) {
  inviteCode = null;
  inviteTeamName = '';
  params.delete('join');
  history.replaceState(null, '', location.pathname + (params.size ? '?' + params : ''));
  await refresh(data.id);
  message(data.status === 'pending' ? '가입을 신청했습니다. 운영진 승인을 기다려 주세요.' :
    data.status === 'approved' ? '팀에 연결되었습니다.' : '이미 거절된 가입 신청입니다.');
}

async function prepareInvite() {
  const data = await api('join?code=' + encodeURIComponent(inviteCode));
  if (data.status) await finishInvite(data);
  else {
    inviteTeamName = data.name;
    await refresh();
  }
}

function memberProfile(member) {
  const fields = [
    member.role1 && '1순위 ' + member.role1,
    member.role2 && '2순위 ' + member.role2,
    member.preferredNumber != null && '희망 등번호 ' + member.preferredNumber,
    member.birthDate && '생년월일 ' + member.birthDate,
    member.phone && '전화번호 ' + member.phone,
  ].filter(Boolean);
  return fields.length ? '<small class="member-profile">' + esc(fields.join(' · ')) + '</small>' : '';
}

function approvedRosterActions() {
  if (!canEdit()) return '';
  const heading = '<section class="card club-card"><div class="head"><h2>등록할 승인 팀원</h2></div>';
  if (!teamMembers) return heading + button('팀원 불러오기', 'load-members') + '</section>';
  const candidates = teamMembers.members.filter(member => member.status === 'approved' && !member.playerId);
  const hasUnlinked = team().players.some(p => !p.guest && !linkedPlayers.has(p.id));
  return heading + (candidates.length ? candidates.map(member =>
    '<div class="row"><strong class="name">' + esc(member.name) + '</strong>' + memberProfile(member) +
    button('선수 등록', 'register-player', 'primary', member.userId) +
    (hasUnlinked ? button('기존 선수 연결', 'link-player', '', member.userId) : '') + '</div>').join('') :
    '<p class="muted">선수 등록을 기다리는 승인 팀원이 없습니다.</p>') + '</section>';
}

function rosterCandidate(id) {
  if (!canEdit() || busy) return;
  return teamMembers?.members.find(member => member.userId === id && member.status === 'approved' && !member.playerId);
}

function saveRosterPlayer(userId, profile) {
  void run(async () => {
    const id = team().id;
    await api('teams/' + id + '/roster-player', { userId, ...profile });
    await refresh(id);
    message(profile.existingPlayerId ? '기존 선수를 연결했습니다.' : '선수단에 등록했습니다.');
  });
  return false;
}

async function editAccountProfile() {
  if (!session || busy || dialog.open) return;
  const selectedTeam = team();
  const teamId = selectedTeam?.id ?? null;
  await run(async () => {
    const profile = await api('profile' + (teamId ? '?team=' + encodeURIComponent(teamId) : ''));
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    edit('개인정보 수정',
      '<p class="profile-edit-note"><span class="site-emoji" aria-hidden="true">🌷</span> 수정한 정보는 연결된 선수단에 반영돼요. 같은 팀의 승인된 팀원이 생년월일과 전화번호를 볼 수 있어요.</p>' +
      '<div class="profile-edit-fields">' +
      field('이름', input('name', profile.name, 'required maxlength="28" autocomplete="name"')) +
      field('희망 등번호', input('num', profile.num, 'type="number" min="0" max="999"')) +
      positionField('role1', '선호 포지션 1', profile.role1) +
      positionField('role2', '선호 포지션 2', profile.role2) +
      field('생년월일', input('birthDate', profile.birthDate, 'type="date" min="0001-01-01" max="' + today + '"')) +
      field('전화번호', input('phone', profile.phone, 'type="tel" autocomplete="tel" maxlength="30"')) + '</div>',
      () => false, 'profile-edit');
    form.onsubmit = async event => {
      event.preventDefault();
      if (busy) return;
      const data = new FormData(form);
      const text = key => data.get(key).trim() || null;
      const error = form.querySelector('.form-error');
      const submit = form.querySelector('.primary');
      const role1 = text('role1'), role2 = text('role2');
      error.textContent = '';
      if (role2 && (!role1 || role1 === role2)) {
        error.textContent = '서로 다른 선호 포지션을 선택해 주세요.';
        return;
      }
      busy = true;
      submit.disabled = true;
      try {
        const saved = await api('profile', { teamId, name: text('name'), num: text('num') === null ? null : Number(text('num')),
          role1, role2, birthDate: text('birthDate'), phone: text('phone') });
        session.name = saved.name;
        dialog.close();
        try { await refresh(state.team); }
        catch { render(); }
        message('개인정보를 저장했습니다.');
      } catch (problem) {
        error.textContent = problem.message;
      } finally {
        busy = false;
        submit.disabled = false;
      }
    };
  });
}

async function showPlayerProfile(playerId) {
  if (!session || !isShared() || dialog.open) return;
  const teamId = team().id;
  try {
    const profile = await api('teams/' + teamId + '/player-profile?player=' + encodeURIComponent(playerId));
    if (team()?.id !== teamId || view !== 'roster' || dialog.open) return;
    const phone = profile.phone || '';
    const phoneLink = phone.replace(/[^0-9+]/g, '');
    const display = value => esc(value === '' || value == null ? '미등록' : value);
    const contact = /^\+?[0-9]{8,15}$/.test(phoneLink) ?
      '<div class="profile-contact"><a href="tel:' + phoneLink + '" aria-label="전화 걸기" title="전화 걸기"><span class="contact-phone-icon" aria-hidden="true">☎︎</span></a>' +
      '<a href="sms:' + phoneLink + '" aria-label="문자 보내기" title="문자 보내기"><span class="contact-message-icon" aria-hidden="true"></span></a></div>' : '';
    form.className = '';
    form.innerHTML = '<div class="player-profile-heading"><span class="profile-number" aria-label="등번호 ' +
      display(profile.num) + '">' + display(profile.num) + '</span><h2>' + esc(profile.name) + '</h2></div>' +
      '<dl class="player-profile-details"><dt>선호 포지션 1</dt><dd><span class="pill">' + display(profile.role1) + '</span></dd>' +
      '<dt>선호 포지션 2</dt><dd><span class="pill">' + display(profile.role2) + '</span></dd>' +
      '<dt>생년월일</dt><dd>' + display(profile.birthDate) + '</dd>' +
      '<dt>전화번호</dt><dd class="profile-phone">' + display(phone) + contact + '</dd></dl>' +
      button('닫기', 'cancel', 'primary profile-close');
    form.onsubmit = event => event.preventDefault();
    dialog.showModal();
  } catch (error) { showError(error); }
}

const clubActions = {
  'refresh-app': () => void poll(true, true),
  'player-profile': id => void showPlayerProfile(id),
  'account-profile': () => void editAccountProfile(),
  'account-login': () => { if (!busy && !session) editAccount('login'); },
  'account-signup': () => { if (!busy && !session) editAccount('signup'); },
  'account-logout': () => run(async () => {
    if (pushEnabled) {
      const registration = await navigator.serviceWorker.getRegistration();
      const sub = await registration?.pushManager?.getSubscription();
      if (sub) {
        await api('push', { endpoint: sub.endpoint });
        try { await sub.unsubscribe(); } catch {}
      }
      try { localStorage.removeItem('touchline.push-user'); } catch {}
    }
    await api('auth/logout', {});
    location.reload();
  }),

  'staff-panel': panel => {
    if (!canEdit() || busy || panel !== 'members') return;
    navigate(() => { staffPanel = staffPanel === panel ? null : panel; });
    document.querySelector('[data-action="staff-panel"][data-value="' + panel + '"]')?.focus();
    if (staffPanel === 'members') poll(true);
  },
  'load-members': () => run(() => details(true)),
  'copy-invite': async () => {
    const input = document.querySelector('#invite-link');
    try { await navigator.clipboard.writeText(input.value); message('초대 링크를 복사했습니다.'); }
    catch { input.select(); message('선택한 초대 링크를 복사해 주세요.'); }
  },
  'grant-staff': id => changeRole(id, 'staff'),
  'revoke-staff': id => changeRole(id, 'member'),
  approve: id => review('approved', id),
  reject: id => review('rejected', id),
  join: () => {
    if (!session || !inviteCode || busy) return;
    const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    const position = name => '<select name="' + name + '" required>' + option('', '포지션 선택', '') +
      roles.map(role => option(role, role)).join('') + '</select>';
    edit('가입 신청서', '<p class="muted">신청 내용은 팀 개설자와 운영진만 볼 수 있습니다.</p>' +
      field('선호 포지션 1순위', position('role1')) + field('선호 포지션 2순위', position('role2')) +
      field('희망 등번호', input('num', '', 'type="number" min="0" max="999" required')) +
      field('생년월일', input('birthDate', '', 'type="date" min="0001-01-01" max="' + today + '" required')) +
      field('전화번호', input('phone', '', 'type="tel" autocomplete="tel" maxlength="30" placeholder="010-1234-5678" required')), data => {
        if (data.role1 === data.role2) return '서로 다른 포지션을 선택해 주세요.';
        void run(async () => {
          const result = await api('join', { ...data, code: inviteCode, num: Number(data.num) });
          await finishInvite(result);
        });
        return false;
      });
    form.querySelector('button.primary').textContent = '가입 신청 보내기';
  },
  'clear-browser-records': () => {
    if (!session || !legacy?.teams.length || busy) return;
    edit('이 브라우저 기록 지우기',
      '<p>이 브라우저에만 저장된 기존 팀과 경기 기록을 삭제합니다. 지운 기록은 복구할 수 없으며, 이미 계정으로 옮긴 기록은 계속 볼 수 있습니다.</p>',
      () => {
        try { localStorage.removeItem('touchline.v1'); }
        catch { return '브라우저에 저장된 기록을 지우지 못했습니다.'; }
        legacy = null;
        render();
        message('이 브라우저의 이전 기록을 지웠습니다.');
        return false;
      });
    form.querySelector('button.primary').textContent = '기록 지우기';
  },
  import: id => run(async () => {
    const data = legacy?.teams.find(t => t.id === id);
    if (!data) return;
    const created = await api('teams', { team: data });
    migrated[session.id] = { ...migrated[session.id], [id]: created.id };
    try { localStorage.setItem('touchline.migrated', JSON.stringify(migrated)); } catch {}
    await refresh(created.id);
    rememberSelection();
    message('기존 팀과 경기 데이터를 옮겼습니다.');
  }),
  'register-player': id => {
    const member = rosterCandidate(id);
    if (member) editPlayer({ name: member.name, num: member.preferredNumber, role: member.role1, role2: member.role2 }, false, id);
  },
  'link-player': id => {
    if (!rosterCandidate(id)) return;
    const players = team().players.filter(p => !p.guest && !linkedPlayers.has(p.id));
    edit('기존 선수 연결', field('선수', '<select name="player" required>' +
      option('', '선수 선택', '') + rosterOptions(players) + '</select>'),
      data => saveRosterPlayer(id, { existingPlayerId: data.player }));
  },
  'mvp-vote': playerId => run(async () => {
    const m = match();
    if (view !== 'detail' || !m?.finished) return;
    mvpBallot = await api('teams/' + team().id + '/mvp', { matchId: m.id, playerId });
    message('MVP 투표를 저장했습니다.');
  }),
  'attendance-guest': () => {
    const current = match();
    const currentTeam = team();
    if (!session || !current || current.finished || current.cancelled || busy) return;
    edit('용병 추가',
      field('이름', input('name', '', 'required maxlength="28"')) +
      positionField('role1', '선호 포지션 1', '', true) +
      positionField('role2', '선호 포지션 2', '', true),
      data => {
        if (!data.name) return '이름을 입력해 주세요.';
        if (data.role1 === data.role2) return '서로 다른 포지션을 선택해 주세요.';
        void run(async () => {
          await api('teams/' + currentTeam.id + '/attendance-guest', { matchId: current.id, ...data });
          await refresh(currentTeam.id);
          message('용병을 참석 명단에 추가했습니다.');
        });
        return false;
      });
  },
  vote: choice => run(async () => {
    const m = match();
    if (!m) return;
    if (attendanceClosed(m)) { message('참석 투표가 마감되었습니다.'); return; }
    const previousChoice = myVotes.get(m.id);
    myVotes.set(m.id, choice);
    render();
    try {
      const { vote } = await api('teams/' + team().id + '/vote', { matchId: m.id, choice });
      applySavedVote(vote);
    } catch (error) {
      if (previousChoice === undefined) myVotes.delete(m.id);
      else myVotes.set(m.id, previousChoice);
      throw error;
    }
    message(labels[choice] + '으로 응답했습니다.');
  }),
  'push-toggle': () => run(async () => {
    if (!pushEnabled && 'Notification' in window && Notification.permission !== 'granted') {
      if (await Notification.requestPermission() !== 'granted') throw new Error('브라우저 설정에서 알림을 허용해 주세요.');
    }
    const registration = await pushRegistration();
    let sub = await registration.pushManager.getSubscription();
    if (pushEnabled && sub) {
      await api('push', { endpoint: sub.endpoint });
      await sub.unsubscribe();
      pushEnabled = false;
      try { localStorage.removeItem('touchline.push-user'); } catch {}
      message('이 기기의 알림을 껐습니다.');
      return;
    }
    const { publicKey } = await api('push');
    sub ||= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    await api('push', { subscription: sub.toJSON() });
    pushEnabled = true;
    try { localStorage.setItem('touchline.push-user', session.id); } catch {}
    message('이 기기의 알림을 켰습니다.');
  }),
  'push-test': () => run(async () => {
    await api('teams/' + team().id + '/test-push', {});
    message('테스트 알림을 요청했습니다.');
  }),
};

let pollRequest = null;

function cancelPoll() {
  pollRequest?.abort();
  pollRequest = null;
}

function canRefresh() {
  return session && initialized && !busy && !document.hidden && !dialog.open && !squadDrag &&
    !isEditingAttendance() &&
    !document.querySelector('#team-settings-form:focus-within, #team-settings-form[data-dirty], #branding-form:focus-within, #branding-form[data-dirty]') &&
    !document.querySelector('#roster-upload input[type="file"]')?.files.length &&
    ![...document.querySelectorAll('[data-member]')].some(select => select.value);
}

async function poll(force = false, manual = false) {
  if (!canRefresh()) {
    if (manual) message('편집이나 저장을 마치고 새로고침해 주세요.');
    return;
  }
  if (view === 'roster-bulk' && !manual) return;
  if (pollRequest && force !== true) return;
  cancelPoll();
  const current = match();
  const card = main.querySelector('[data-attendance-closed]');
  if (current && card && card.dataset.attendanceClosed !== String(attendanceClosed(current))) render();
  const request = new AbortController();
  pollRequest = request;
  if (manual) message('최신 정보를 불러오는 중…');
  try {
    const updated = await refresh(null, { signal: request.signal, manual });
    if (updated && manual) {
      if (view === 'roster-bulk') loadRosterProfiles();
      message('최신 정보를 불러왔어요.');
    }
  } catch (error) {
    if (request.signal.aborted) return;
    if (force === true) showError(error);
    clubError = error.message;
    if (canRefresh() && view === 'staff' && staffPanel === 'members') render();
  } finally {
    if (pollRequest === request) pollRequest = null;
  }
}

function cancelPollOnInput(event) {
  if (event.type === 'pointerdown' || event.type === 'click' || event.type === 'keydown') {
    if (!event.target.closest('button, a, input, select, textarea, summary')) return;
  }
  cancelPoll();
}

async function readPushStatus(account) {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscribed = Boolean(await registration?.pushManager?.getSubscription()) &&
    localStorage.getItem('touchline.push-user') === account.id;
  if (session !== account || busy || pushEnabled === subscribed) return;
  pushEnabled = subscribed;
  if (view === 'settings' && !dialog.open) render();
}

async function start() {
  render();
  try {
    const data = await api('bootstrap');
    session = data.user;
    if (inviteCode || legacy?.teams.length) view = 'settings';
    if (!session && params.has('connect')) {
      const status = await api('auth/legacy');
      legacyLink = status.available;
      if (!legacyLink) {
        clubError = '이 ChatGPT 계정에 연결할 기존 팀이 없습니다. 새 계정을 만들어 시작할 수 있습니다.';
        view = 'settings';
      }
    }
    if (session) {
      if (inviteCode) await prepareInvite();
      else await refresh(params.get('team'), { data, openMatch: params.get('match') });
      void readPushStatus(session).catch(() => {});
    }
  } catch (error) { clubError = error.message; view = 'settings'; }
  finally { initialized = true; render(); }
  if (legacyLink) editAccount('link');
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://fonts.googleapis.com/css2?family=Gowun+Dodum&display=swap';
  document.head.append(font);
  setInterval(poll, 5000);
  for (const event of ['pointerdown', 'keydown', 'click', 'change', 'submit']) {
    document.addEventListener(event, cancelPollOnInput, true);
  }
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('focus', poll);
  window.addEventListener('pageshow', poll);
  window.addEventListener('online', poll);
}
void start();
