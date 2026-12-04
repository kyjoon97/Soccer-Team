'use strict';

const defaultRanking = { attendance: 1.5, goal: 1.25, assist: 1, goalkeeper: 1, defense: 0.75 };
const rankingFields = [
  ['attendance', '참석', '라인업에 출전한 경기 1회당'],
  ['goal', '골', '골 1개당'],
  ['assist', '어시스트', '어시스트 1개당'],
  ['goalkeeper', '클린시트(GK, CB, WB)', 'GK·CB·LB·RB(측면 수비)가 출전한 무실점 경기 1회당'],
  ['defense', '클린시트(DM, CM)', 'DM·CM 선수가 출전한 무실점 경기 1회당'],
];

function teamSettingsPage() {
  const settings = team().settings || {};
  const weekly = settings.weekly || { enabled: false, day: 6, time: '18:00', hours: 2 };
  const unvoted = settings.unvoted || { enabled: false, days: 1, hours: 0 };
  const ranking = settings.ranking || defaultRanking;
  const number = (name, value, attrs = '') => input(name, value, 'type="number" min="0" required ' + attrs);
  const toggle = (name, label, enabled) => '<label class="settings-toggle"><input type="checkbox" name="' +
    name + '"' + (enabled ? ' checked' : '') + '> ' + label + '</label>';
  return '<div class="community"><button class="home-link" type="button" data-view="staff">← 운영진 메뉴</button>' +
    '<h1>팀 설정</h1><form id="team-settings-form">' +
    '<section class="card"><h2>정기 매치 알림</h2><p class="muted">매주 정해진 경기 시간을 기준으로, 푸시 알림을 켠 팀원에게 알려요. 한국 시간 기준이에요.</p>' +
    '<div class="settings-fields">' + toggle('weeklyEnabled', '정기 매치 알림 켜기', weekly.enabled) +
    '<div class="settings-grid">' + field('매주 요일', '<select name="day">' +
    ['일', '월', '화', '수', '목', '금', '토'].map((day, index) => option(index, day + '요일', weekly.day)).join('') + '</select>') +
    field('경기 시작 시간', input('time', weekly.time, 'type="time" required')) +
    field('경기 시작 몇 시간 전', input('weeklyHours', weekly.hours, 'type="number" min="1" max="167" required')) +
    '</div></div></section>' +
    '<section class="card"><h2>미투표자 알림</h2><p class="muted">등록된 경기에서 참석 여부를 아직 선택하지 않은 팀원에게 경기당 한 번 보내요. 일수와 시간을 더한 만큼 미리 알려요.</p>' +
    '<div class="settings-fields">' + toggle('unvotedEnabled', '미투표자 알림 켜기', unvoted.enabled) + '<div class="settings-grid">' +
    field('경기 시작 며칠 전', number('unvotedDays', unvoted.days, 'max="30"')) +
    field('추가 몇 시간 전', number('unvotedHours', unvoted.hours, 'max="23"')) + '</div></div></section>' +
    '<section class="card"><h2>랭킹 점수 비중</h2><p class="muted">배점 변경 후 종료하는 친선 경기부터 새 점수를 적용해요.</p>' +
    '<div class="settings-grid">' + rankingFields.map(([key, label, help]) =>
      field(label, number(key, ranking[key], 'max="1000" step="any" inputmode="decimal"') + '<small>' + help + '</small>')
    ).join('') + '</div></section>' +
    '<section class="card ranking-preview"><h2>랭킹 미리보기 TOP 10</h2><p class="muted">현재 입력한 배점을 지난 경기에도 적용해 본 예시예요.</p>' +
    '<div id="score-preview">' + scorePreview(ranking) + '</div></section>' +
    '<p class="form-error" role="alert"></p><button class="primary team-settings-save">저장</button></form></div>';
}

function scorePreview(ranking) {
  const rows = seasonTotals(team(), ranking).slice(0, 10);
  return rows.length ? '<ol class="settings-preview-list">' + rows.map(item =>
    '<li><span>' + esc(item.p.name) + '<small>출전 ' + item.games + ' · 골 ' + item.goals +
    ' · 도움 ' + item.assists + ' · 무실점 ' + item.clean + '</small></span><strong>' +
    item.score + '점</strong></li>'
  ).join('') + '</ol>' : '<p class="muted">종료된 친선 경기 기록이 쌓이면 순위가 표시돼요.</p>';
}

const readRanking = data => Object.fromEntries(rankingFields.map(([key]) => [key, Number(data.get(key))]));

main.addEventListener('input', event => {
  const form = event.target.form;
  if (form?.id !== 'team-settings-form') return;
  form.dataset.dirty = 'true';
  if (!rankingFields.some(([key]) => key === event.target.name)) return;
  if (event.target.validity.valid) form.querySelector('#score-preview').innerHTML = scorePreview(readRanking(new FormData(form)));
});

main.addEventListener('submit', async event => {
  if (event.target.id !== 'team-settings-form') return;
  event.preventDefault();
  if (!canEdit() || busy) return;
  const form = event.target;
  const current = team();
  const error = form.querySelector('.form-error');
  const submit = form.querySelector('button[type="submit"], .team-settings-save');
  const data = new FormData(form);
  const settings = {
    weekly: { enabled: data.has('weeklyEnabled'), day: Number(data.get('day')), time: data.get('time'), hours: Number(data.get('weeklyHours')) },
    unvoted: { enabled: data.has('unvotedEnabled'), days: Number(data.get('unvotedDays')), hours: Number(data.get('unvotedHours')) },
    ranking: readRanking(data),
  };
  error.textContent = '';
  if (settings.unvoted.enabled && !settings.unvoted.days && !settings.unvoted.hours) {
    error.textContent = '미투표자 알림은 최소 1시간 전으로 설정해 주세요.';
    return;
  }
  busy = true;
  submit.disabled = true;
  try {
    const saved = await api('teams/' + current.id + '/team-settings', settings);
    current.settings = saved.settings;
    current.revision = saved.revision;
    delete form.dataset.dirty;
    message('팀 설정을 저장했습니다.');
  } catch (problem) {
    error.textContent = problem.message;
  } finally {
    busy = false;
    submit.disabled = false;
  }
});
