'use strict';
const presets = {'4-3-3':[['LW','ST','RW'],['CM','DM','CM'],['LB','CB','CB','RB']], '4-4-2':[['ST','ST'],['LM','CM','CM','RM'],['LB','CB','CB','RB']], '4-2-3-1':[['ST'],['LW','AM','RW'],['DM','DM'],['LB','CB','CB','RB']], '3-5-2':[['ST','ST'],['LM','CM','DM','CM','RM'],['CB','CB','CB']], '3-2-1':[['ST'],['CM','CM'],['LB','CB','RB']], '2-2':[['ST','ST'],['CB','CB']]};
const roles = ['GK','CB','LB','RB','DM','CM','AM','LM','RM','LW','RW','ST'];
const uid = () => globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
const blankMatch = (name, date, place) => ({id:uid(),name,date,place,shape:'4-3-3',attendance:{},lineups:Array.from({length:4},()=>[]),goals:[],against:[0,0,0,0],finished:false,mvp:null,internal:false,away:Array.from({length:4},()=>[])});
let legacy = null;
try {
  const stored = JSON.parse(localStorage.getItem('touchline.v1'));
  if (Array.isArray(stored?.teams)) legacy = stored;
} catch {}
let state = { team: null, teams: [] };
let view='home', q=0, side='A', table=false, selected=null, toastTimer;
const main=document.querySelector('#main'), dialog=document.querySelector('#dialog'), form=document.querySelector('#form'), teamSelect=document.querySelector('#teams');
const team=()=>state.teams.find(t=>t.id===state.team);
const match=()=>team()?.matches.find(m=>m.id===team().match);
const player=id=>team().players.find(p=>p.id===id);
const eligible=()=>team().players.filter(p=>attendance(match(),p.id)==='yes');
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const button=(label,action,cls='',value='')=>'<button type="button" class="'+cls+'" data-action="'+action+'" data-value="'+esc(value)+'">'+label+'</button>';
const option=(value,label,current)=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+esc(label)+'</option>';
const rosterOptions=(items,current)=>items.map(p=>option(p.id,p.num+' · '+p.name,current)).join('');
const field=(label,content)=>'<label>'+label+content+'</label>';
const dateLabel=date=>date?new Intl.DateTimeFormat('ko-KR',{month:'long',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(date)):'날짜 미정';
const currentLine=()=> (side==='A'?match().lineups:match().away)[q];
const otherLine=()=> (side==='A'?match().away:match().lineups)[q];
const positionRows=shape=>[...presets[shape],['GK']];
function generate(m, people){
  const counts = Object.fromEntries(people.map(p=>[p.id,0]));
  const positions=positionRows(m.shape).flat();
  m.lineups=[];m.away=[];
  for(let round=0;round<4;round++){
    const used=new Set();
    const sides=m.internal ? [m.lineups,m.away] : [m.lineups];
    for(const lines of sides){
      const slots=Array(positions.length).fill(null);
      const indexes=positions.map((_,i)=>i).reverse();
      for(const index of indexes){
        const role=positions[index];
        const group=r=>r==='GK'?'GK':r.endsWith('B')?'DF':r.endsWith('M')?'MF':'FW';
        const rank=p=>p.role===role?0:group(p.role)===group(role)?1:2;
        const best=people.filter(p=>!used.has(p.id)&&counts[p.id]<3).sort((a,b)=>counts[a.id]-counts[b.id]||rank(a)-rank(b))[0];
        if(best){slots[index]=best.id;counts[best.id]++;used.add(best.id);}
      }
      lines.push(slots);
    }
    if(!m.internal)m.away.push([]);
  }
}
function message(text){
  const node=document.querySelector('#toast');node.textContent=text;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>node.textContent='',3000);
}
const cancelledMatchView = () => ['detail', 'board', 'records'].includes(view) && match()?.cancelled;

const matchTitle = m => m.internal ? '내전 A팀 vs B팀' : m.opponent || '상대팀 미입력';

function hero(m){
  return '<div class="hero"><div><small>'+esc(team().name)+' · 매치데이</small><h1>'+esc(matchTitle(m))+'</h1><div class="meta">'+esc(dateLabel(m.date))+' · '+esc(m.place||'구장 미정')+'</div></div><div class="actions"><span class="pill">'+(m.cancelled?'취소됨':m.finished?'경기 종료':m.internal?'내전 A / B':'친선 경기')+'</span>'+button('경기 설정','match-edit')+'</div></div>';
}
function empty(label,action){return '<section class="card empty-state"><p>'+label+'</p>'+button('경기 등록',action,'primary')+'</section>';}
function pitch(){
  const rows=positionRows(match().shape);
  let idx=0;
  return '<div class="pitch" aria-label="축구 경기장"><div class="markings" aria-hidden="true"><div class="half"></div><div class="circle"></div><div class="box topbox"></div><div class="box bottom"></div></div>'+rows.map((row,r)=>row.map((role,c)=>{
    const index=idx++, p=player(currentLine()[index]);
    const x=row.length===1?50:12+c*76/(row.length-1), y=15+r*70/(rows.length-1);
    return '<button class="slot '+(p?'':'empty')+(selected?.slot===index?' selected':'')+'" style="left:'+x+'%;top:'+y+'%" data-action="slot" data-value="'+index+'" aria-label="'+esc(role+' '+(p?p.name:'빈자리'))+'"><span>'+(p?p.num:'+')+'</span>'+esc(p?p.name:role)+'</button>';
  }).join('')).join('')+'</div>';
}
function appearanceTable(){
  return '<div class="scroll"><table><thead><tr><th>선수</th><th>1Q</th><th>2Q</th><th>3Q</th><th>4Q</th><th>출전</th></tr></thead><tbody>'+eligible().map(p=>{
    const rounds=match().lineups.map((line,i)=>line.includes(p.id)?'A':match().internal&&match().away[i].includes(p.id)?'B':'');
    return '<tr><td>'+esc(p.name)+'</td>'+rounds.map(s=>'<td>'+(s?(match().internal?s:'●'):'–')+'</td>').join('')+'<td>'+rounds.filter(Boolean).length+'Q</td></tr>';
  }).join('')+'</tbody></table></div>';
}
function squad(m){
  const yes=eligible(), bench=yes.filter(p=>!currentLine().includes(p.id)&&(!m.internal||!otherLine().includes(p.id)));
  const tabs=[0,1,2,3].map(i=>button(i+1+'쿼터','quarter',i===q?'active':'',i)).join('');
  return '<section class="card squad'+(canEdit()&&!m.cancelled?' squad-editable':'')+'"><div class="head"><h2>스쿼드 · '+esc(m.shape)+'</h2><div class="actions">'+button(table?'필드 보기':'출전표 보기','table')+button('자동 배치','auto','accent')+'</div></div><div class="tabs">'+tabs+(m.internal?button('A팀','side',side==='A'?'active':'','A')+button('B팀','side',side==='B'?'active':'','B'):'')+'<select data-change="shape" aria-label="포메이션">'+Object.keys(presets).map(s=>option(s,s,m.shape)).join('')+'</select></div>'+(table?appearanceTable():pitch()+'<div class="bench"><strong>대기 선수 '+bench.length+'명</strong><div class="actions">'+bench.map(p=>button(esc(p.num+' '+p.name),'queue',selected?.player===p.id?'active':'',p.id)).join('')+'</div><p class="muted note">선수를 끌어 배치하거나, 선수와 옮길 자리를 차례로 누르세요.</p></div>')+'</section>';
}
function attendanceManagement(m) {
  if (!canEdit()) return '';
  return '<details class="attendance-admin"><summary>선수 참석 상태 관리</summary><div class="head"><h3>참석 명단</h3><span class="pill">'+eligible().length+'명 참석</span></div><div class="list">'+team().players.filter(p=>!p.guest||p.guest===m.id).map(p=>'<div class="row"><span class="num">'+p.num+'</span><span class="name"><strong>'+esc(p.name)+'</strong> <small>'+p.role+'</small></span><select class="status" data-change="attendance" data-id="'+esc(p.id)+'" aria-label="'+esc(p.name+' 참석 상태')+'">'+[['','미응답'],['yes','참석'],['maybe','미정'],['no','불참']].map(([v,l])=>option(v,l,attendance(m,p.id)||'')).join('')+'</select></div>').join('')+'</div><p class="note">'+button('용병 추가','guest')+'</p></details>';
}
function board(m) {
  return hero(m) + '<div class="layout">' + squad(m) + (canEdit() ? '<aside class="card">' + attendanceManagement(m) + '</aside>' : '') + '</div>';
}
function matchDetail(m) {
  return '<div class="match-detail">' + hero(m) + votePanel(m, true) + squad(m) + recordCard(m) + mvpPanel(m) + feedbackSection(m) + '</div>';
}
const matchDate = new Intl.DateTimeFormat('ko-KR', {
  month: 'numeric', day: 'numeric', weekday: 'short',
});
const matchTime = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function matchListEntry(m, label, allowCancel = false) {
  const date = new Date(m.date || NaN);
  const hasDate = Number.isFinite(date.getTime());
  return '<li class="match-list-entry"><button type="button" class="match-list-link" data-action="open-match" data-value="' + esc(m.id) + '">' +
    '<span class="match-list-time"><strong>' + (hasDate ? esc(matchTime.format(date)) : '미정') + '</strong>' +
    (hasDate ? '<small>' + esc(matchDate.format(date)) + '</small>' : '') + '</span>' +
    '<span class="match-list-info"><strong>' + esc(matchTitle(m)) + '</strong><small>' + esc(m.place || '구장 미정') + '</small></span>' +
    '<span class="pill">' + esc(label) + '</span></button>' +
    (allowCancel ? button('일정 취소', 'match-cancel', 'cancel-match', m.id) : '') + '</li>';
}

function schedule(){
  const matches = team().matches.filter(m => !m.cancelled).sort((a, b) => a.date.localeCompare(b.date));
  return '<section class="card"><div class="head"><h2>경기 일정</h2>' + button('경기 등록', 'match-new', 'primary') + '</div>' +
    (matches.length ? '<ul class="match-list">' + matches.map(m =>
      matchListEntry(m, m.finished ? '종료' : '예정', !m.finished && canEdit())
    ).join('') + '</ul>' : '<p class="muted">등록된 경기가 없습니다.</p>') + '</section>';
}
function roster() {
  const players = team().players.filter(p => !p.guest);
  const groups = [
    ['공격', ['LW', 'RW', 'ST']], ['미드필더', ['DM', 'CM', 'AM', 'LM', 'RM']],
    ['수비', ['CB', 'LB', 'RB', 'WB']], ['골키퍼', ['GK']],
  ];
  return approvedRosterActions() + '<section class="card"><div class="head"><h2>선수단 · ' + players.length + '명</h2>' +
    (canEdit() ? '<button type="button" data-view="roster-bulk">선수 일괄 등록</button>' : '') + '</div>' +
    groups.map(([label, positions]) => {
      const group = players.filter(p => positions.includes(p.role)).sort((a, b) => a.num - b.num);
      return group.length ? '<section class="roster-group"><h3>' + label + ' <small>' + group.length + '명</small></h3>' +
        group.map(p => button('<span class="num">' + p.num + '</span><strong>' + esc(p.name) +
          '</strong><small>1순위 ' + esc(p.role) + (p.role2 ? ' · 2순위 ' + esc(p.role2) : '') +
          '</small>', 'player-profile', 'roster-person', p.id)).join('') + '</section>' : '';
    }).join('') + (players.length ? '' : '<p class="muted">등록된 선수가 없습니다.</p>') + '</section>';
}
function recordCard(m){
  const goals=m.goals.filter(g=>g.q===q);
  const total = matchScore(m).join(' : ');
  return '<section class="card"><div class="head"><h2>경기 기록</h2><div class="actions">'+button(m.finished?'경기 재개':'경기 종료','finish')+button('골 기록','goal','primary')+'</div></div><div class="tabs">'+[0,1,2,3].map(i=>button(i+1+'쿼터','quarter',i===q?'active':'',i)).join('')+'</div><div class="row"><span class="name"><strong>'+(m.internal?'A '+goals.filter(g=>g.side!=='B').length+' : '+goals.filter(g=>g.side==='B').length+' B':goals.length+' 득점 · '+m.against[q]+' 실점')+'</strong></span>'+(m.internal?'':button('실점 −','against','',-1)+button('실점 +','against','',1))+'</div>'+goals.map(g=>'<div class="row"><span class="name">'+(m.internal?(g.side||'A')+'팀 · ':'')+esc(player(g.scorer)?.name||'선수')+' 득점'+(g.assist?' · '+esc(player(g.assist)?.name||'선수')+' 도움':'')+'</span>'+button('기록 삭제','goal-delete','',g.id)+'</div>').join('')+'<p class="record-total">전체 스코어 <strong>'+total+'</strong></p>'+(m.finished?'<div class="row"><span class="name">확정 MVP</span><select aria-label="경기 MVP" data-change="mvp">'+option('','선택',m.mvp)+rosterOptions(eligible(),m.mvp)+'</select></div>':'')+'</section>';
}
function matchScore(m) {
  const away = m.internal ? m.goals.filter(goal => goal.side === 'B').length :
    m.against.reduce((sum, value) => sum + value, 0);
  return [m.internal ? m.goals.length - away : m.goals.length, away];
}

function opponentKey(name) {
  return (name || '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function opponentRecords(matches) {
  const results = new Map();
  for (const m of matches) {
    const key = opponentKey(m.opponent);
    if (!key || !m.finished || m.internal || m.cancelled) continue;
    const [ours, theirs] = matchScore(m);
    const record = results.get(key) || { wins: 0, draws: 0, losses: 0 };
    if (ours > theirs) record.wins++;
    else if (ours === theirs) record.draws++;
    else record.losses++;
    results.set(key, record);
  }
  return results;
}

function recordsPage() {
  const matches = team().matches.filter(m => !m.cancelled)
    .sort((a, b) => (weatherKickoff(b.date) || 0) - (weatherKickoff(a.date) || 0));
  const records = opponentRecords(matches);
  return '<section class="card"><div class="head"><h2>경기 기록</h2></div>' +
    (matches.length ? '<ul class="match-list record-list">' + matches.map(m => {
      const record = !m.internal && records.get(opponentKey(m.opponent));
      const history = m.internal ? '' : record
        ? '상대 전적 ' + record.wins + '승 ' + record.draws + '무 ' + record.losses + '패'
        : m.opponent ? '상대 전적 없음' : '';
      const score = m.finished || m.goals.length || m.against.some(Boolean) ? matchScore(m).join(' : ') : '—';
      const kickoff = weatherKickoff(m.date);
      return '<li class="match-list-entry"><button type="button" class="record-list-link" data-action="open-match" data-value="' +
        esc(m.id) + '"><span class="record-list-info"><small>' +
        esc(Number.isFinite(kickoff) ? recordKickoffFormat.format(kickoff) : '날짜 미정') + '</small><strong>' +
        esc(matchTitle(m)) + '</strong>' +
        (history ? '<small>' + esc(history) + '</small>' : '') +
        '</span><span class="record-list-score"><strong aria-label="스코어 ' + score + '">' + score +
        '</strong><small>' + (m.finished ? '경기 종료' : '종료 전') + '</small></span></button></li>';
    }).join('') + '</ul>' : '<p class="muted">등록된 경기가 없습니다.</p>') + '</section>';
}

const recordKickoffFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric',
  weekday: 'short', hour: '2-digit', minute: '2-digit',
});

function seasonTotals(t, previewWeights) {
  const finished = t.matches.filter(m => m.finished && !m.internal);
  return t.players.map(p => {
    let games = 0, goals = 0, assists = 0, clean = 0, mvp = 0, score = 0;
    for (const m of finished) {
      const weights = previewWeights || m.rankingWeights || defaultRanking;
      const played = m.lineups.some(line => line.includes(p.id));
      if (played) { games++; score += weights.attendance; }
      for (const goal of m.goals) {
        if (goal.scorer === p.id) { goals++; score += weights.goal; }
        if (goal.assist === p.id) { assists++; score += weights.assist; }
      }
      if (played && m.against.every(value => value === 0)) {
        if (['GK', 'CB', 'LB', 'RB', 'WB'].includes(p.role)) { clean++; score += weights.goalkeeper; }
        else if (['DM', 'CM'].includes(p.role)) { clean++; score += weights.defense; }
      }
      if (m.mvp === p.id) mvp++;
    }
    return { p, games, goals, assists, clean, mvp, score: Number(score.toFixed(6)) };
  }).filter(x => x.games || x.goals || x.assists || x.mvp).sort((a, b) => b.score - a.score || b.goals - a.goals);
}

function ranking(){
  const totals = seasonTotals(team());
  return '<section class="card"><div class="head"><h2>시즌 랭킹</h2><span class="pill">종료된 친선 경기 기준</span></div><p class="muted">경기 종료 시 저장된 배점으로 출전·득점·도움·클린시트를 합산합니다.</p>'+(totals.length?'<div class="scroll"><table><thead><tr><th>순위</th><th>선수</th><th>출전</th><th>골</th><th>도움</th><th>무실점</th><th>MVP</th><th>점수</th></tr></thead><tbody>'+totals.map((x,i)=>'<tr><td>'+(i+1)+'</td><td>'+esc(x.p.name)+'</td><td>'+x.games+'</td><td>'+x.goals+'</td><td>'+x.assists+'</td><td>'+x.clean+'</td><td>'+x.mvp+'</td><td><strong>'+x.score+'</strong></td></tr>').join('')+'</tbody></table></div>':'<p>경기 기록에서 경기를 종료하면 순위가 집계됩니다.</p>')+'</section>';
}
function homeHeading(id, title, destination, linkLabel, icon) {
  return '<div class="home-section-head"><h2 id="' + id + '"><span class="section-icon" aria-hidden="true">' + icon + '</span>' + title + '</h2>' +
    '<button type="button" class="home-link" data-view="' + destination + '" aria-label="' + linkLabel + '">전체 보기</button></div>';
}

function homePage() {
  const t = team();
  const totals = seasonTotals(t);
  const myRank = totals.findIndex(item => item.p.id === t.playerId) + 1;
  const now = Date.now();
  const upcoming = t.matches
    .filter(m => !m.finished && !m.cancelled && weatherKickoff(m.date) >= now)
    .sort((a, b) => weatherKickoff(a.date) - weatherKickoff(b.date))
    .slice(0, 3);
  const scheduleCards = upcoming.length ? '<ul class="match-list">' + upcoming.map(m =>
    matchListEntry(m, labels[myAttendance(m)] || '미응답')
  ).join('') + '</ul>' : '<div class="card home-empty"><span aria-hidden="true">🗓️</span><strong>예정된 경기가 없어요</strong>' +
    (canEdit() ? button('경기 등록', 'match-new', 'primary') : '') + '</div>';
  const rankingCards = totals.length ? '<ol class="home-list">' + totals.slice(0, 5).map((item, index) => {
    const mine = item.p.id === t.playerId;
    return '<li class="home-rank' + (mine ? ' home-rank-mine' : '') + '">' +
      '<span class="home-rank-place">' + (index + 1) + '위</span>' +
      '<strong>' + esc(item.p.name) + (mine ? ' <span class="pill">나</span>' : '') + '</strong>' +
      '<span class="home-rank-stats">골 ' + item.goals + ' · 도움 ' + item.assists + '</span>' +
      '<strong class="home-rank-score">' + item.score + '점</strong></li>';
  }).join('') + '</ol>' : '<p class="card home-empty muted">종료된 친선 경기의 기록이 여기에 표시돼요.</p>';
  return '<div class="home"><section class="home-welcome"><h1>안녕하세요, ' + esc(session?.name || '팀원') + '님 <span class="welcome-wave" aria-hidden="true">👋</span></h1>' +
    homeWeather(upcoming[0]) + (myRank ? '<span class="pill">내 시즌 랭킹 ' + myRank + '위</span>' : '') + '</section>' +
    '<section aria-labelledby="home-schedule">' + homeHeading('home-schedule', '다가오는 일정', 'matches', '경기 일정 전체 보기', '⚽') +
    scheduleCards + '</section><section aria-labelledby="home-ranking">' +
    homeHeading('home-ranking', '이번 시즌 TOP 5', 'ranking', '시즌 랭킹 전체 보기', '🏆') + rankingCards + '</section></div>';
}

function morePage() {
  const links = [['roster', '선수단'], ['records', '경기 기록']];
  if (canEdit()) links.push(['staff', '운영진']);
  return '<section class="card"><div class="head"><h2>더보기</h2></div><div class="more-menu">' +
    links.map(([page, label]) => '<button type="button" data-view="' + page + '">' + label + '</button>').join('') +
    '</div></section>';
}

const screenHistory = [];
let screenScope = '';
const snapshotScreen = () => ({ view, matchId: match()?.id, panel: staffPanel });
const sameScreen = (a, b) => a.view === b.view && a.matchId === b.matchId && a.panel === b.panel;

function updateBackButton() {
  const scope = JSON.stringify([session?.id, state.team, canEdit()]);
  if (scope !== screenScope) {
    screenScope = scope;
    screenHistory.length = 0;
  }
  document.querySelector('[data-action="screen-back"]').disabled = screenHistory.length === 0;
}

function navigate(change) {
  const from = snapshotScreen();
  change();
  if (!sameScreen(from, snapshotScreen())) screenHistory.push(from);
  render();
  window.scrollTo(0, 0);
}

function goBack() {
  const entry = screenHistory.pop();
  if (!entry) return;
  view = entry.view;
  staffPanel = entry.panel;
  const t = team();
  if (t) {
    t.match = t.matches.some(m => m.id === entry.matchId) ? entry.matchId : null;
    rememberSelection();
  }
  q = 0;
  side = 'A';
  selected = null;
  render();
  window.scrollTo(0, 0);
  if (view === 'roster-bulk') loadRosterProfiles();
  poll(true);
}

function render(){
  if (squadDrag) endSquadDrag({ type: 'pointercancel', pointerId: squadDrag.pointerId });
  const staffTab = document.querySelector('nav [data-view="staff"]');
  staffTab.hidden = !canEdit();
  if (['staff', 'branding', 'roster-bulk', 'team-settings'].includes(view) && staffTab.hidden) {
    staffPanel = null;
    view = team() ? 'home' : 'settings';
  }
  const teamName = team()?.name?.trim() || '';
  const teamMark = document.querySelector('.team-mark');
  teamMark.hidden = !teamName;
  const logo = team()?.logo;
  teamMark.classList.toggle('has-logo', Boolean(logo));
  const displayedLogo = teamLogo(team());
  if (teamMark.innerHTML !== displayedLogo) teamMark.innerHTML = displayedLogo;
  const brandName = document.querySelector('.team-brand-name');
  brandName.textContent = teamName || '내 팀';
  brandName.title = teamName;
  teamSelect.hidden = state.teams.length < 2;
  teamSelect.innerHTML=state.teams.map(t=>option(t.id,t.name,state.team)).join('');
  document.querySelectorAll('nav button').forEach(button => {
    const current = button.dataset.view === view || (['branding', 'team-settings'].includes(view) && button.dataset.view === 'staff') || (['coach-feedback', 'training-sessions'].includes(view) && button.dataset.view === 'posts') || (view === 'detail' && button.dataset.view === 'matches') || (button.dataset.view === 'more' && ['roster', 'records', 'staff', 'branding', 'roster-bulk', 'team-settings'].includes(view));
    button.classList.toggle('active', current);
    button.setAttribute('aria-current', current ? 'page' : 'false');
  });
  updateBackButton();
  renderClubbar();
  if (view === 'settings' || !team()) {
    main.innerHTML = settingsPage();
    return;
  }
  if (view === 'staff') {
    main.innerHTML = staffPage();
    return;
  }
  if (view === 'roster-bulk') {
    main.innerHTML = bulkRosterPage();
    return;
  }
  if (view === 'team-settings') {
    main.innerHTML = teamSettingsPage();
    return;
  }
  if (view === 'branding') {
    main.innerHTML = brandingPage();
    return;
  }
  const m=match();
  const attendanceOpen = main.querySelector('.attendance-admin')?.open && main.dataset.match === m?.id;
  main.dataset.match = m?.id || '';
  main.innerHTML=({home:homePage,more:morePage,posts:postsPage,'coach-feedback':()=>'<div class="community">'+feedbackSection()+'</div>','training-sessions':trainingPage,polls:pollsPage,board:()=>m?board(m):empty('첫 경기를 등록하고 스쿼드를 만들어 보세요.','match-new'),matches:schedule,detail:()=>m?matchDetail(m):schedule(),roster,records:recordsPage,ranking})[view]();
  if (attendanceOpen && main.querySelector('.attendance-admin')) main.querySelector('.attendance-admin').open = true;
  if (m && view === 'board') main.insertAdjacentHTML('afterbegin', votePanel(m));
  const allowEdits = canEdit() && !cancelledMatchView();
  main.querySelectorAll('[data-action],[data-change]').forEach(control => {
    if (!allowEdits && (mutations.has(control.dataset.action) || control.dataset.change)) {
      if (control.classList.contains('slot') || control.matches('[data-change]')) control.disabled = true;
      else control.hidden = true;
    }
    if (control.dataset.change === 'attendance' && linkedPlayers.has(control.dataset.id)) control.disabled = true;
  });
}
function edit(title, fields, save, layout = ""){
  form.className = layout;
  form.innerHTML='<div class="head"><h2>'+title+'</h2></div>'+fields+'<p class="form-error" role="alert"></p><div class="actions"><button class="primary">저장</button>'+button('취소','cancel')+'</div>';
  form.onsubmit=e=>{
    e.preventDefault();
    if (busy) { message('동기화 중입니다. 다시 시도해 주세요.'); return; }
    const data=Object.fromEntries(new FormData(form));
    for(const key in data)data[key]=data[key].trim();
    const error=save(data);
    if(error){form.querySelector('.form-error').textContent=error;return;}
    dialog.close();if (error !== false) commit('저장했습니다.');
  };
  dialog.showModal();
}
const input=(name,value='',attrs='')=>'<input name="'+name+'" value="'+esc(value)+'" '+attrs+'>';
function positionField(name, label, value, required = false) {
  return field(label, '<select name="' + name + '"' + (required ? ' required' : '') + '>' +
    option('', required ? '포지션 선택' : '미지정', value || '') +
    roles.map(role => option(role, role, value)).join('') + '</select>');
}
function editPlayer(p,guest,memberId = null){
  edit(memberId?'선수 등록':p?'선수 수정':guest?'용병 추가':'선수 등록',
    field('이름',input('name',p?.name?.slice(0, 28),'required maxlength="28"'))+
    field('등번호',input('num',p?.num,'type="number" min="0" max="999" required'))+
    positionField('role', '포지션 1', p?.role, true) +
    (guest ? '' : positionField('role2', '포지션 2', p?.role2, Boolean(memberId))), d=>{
      if(!d.name)return '이름을 입력해 주세요.';
      if(team().players.some(x=>x.num===Number(d.num)&&x.id!==p?.id))return '이미 사용 중인 등번호입니다.';
      if(d.role === d.role2)return '서로 다른 포지션을 선택해 주세요.';
      const values={name:d.name,num:Number(d.num),role:d.role};
      if (!guest) values.role2 = d.role2 || null;
      if (memberId) return saveRosterPlayer(memberId, values);
      if(p)Object.assign(p,values);
      else{
        const newPlayer={id:uid(),...values,...(guest?{guest:match().id}:{})};
        team().players.push(newPlayer);if(guest)match().attendance[newPlayer.id]='yes';
      }
    });
}
function editMatch(m){
  edit(m?'경기 설정':'경기 등록',
    field('경기 종류','<select name="type">'+option('friendly','친선 경기',m?.internal?'internal':'friendly')+option('internal','내전 A/B',m?.internal?'internal':'friendly')+'</select>')+
    field('대결 상대', input('opponent', m?.opponent, 'maxlength="60" placeholder="친선 경기 상대팀 이름"'))+
    field('킥오프',input('date',m?.date,'type="datetime-local" required'))+

    field('구장',input('place',m?.place,'maxlength="70"'))+
    field('구장 이름 또는 주소 검색 (선택)', input('venueAddress', m?.venue?.address, 'maxlength="240" placeholder="예: 오창 ○○축구장 또는 도로명 주소"'))+
    '<button type="button" id="venue-search">구장 검색</button><p id="venue-status" class="muted" role="status"></p>'+
    '<div id="venue-results"></div><small id="venue-source" hidden>주소 데이터 <a target="_blank" rel="noopener noreferrer"></a></small>'+
    '<p id="match-weather-preview" class="muted" aria-live="polite"></p>',d=>{
      const internal=d.type==='internal';
      if (!internal && !d.opponent) return '대결 상대를 입력해 주세요.';
      if (d.venueAddress && !matchVenue) return '구장 검색 결과에서 위치를 선택해 주세요.';
      const name = matchTitle({ internal, opponent: d.opponent });
      const updated=m||blankMatch(name,d.date,d.place);
      if(updated.internal!==internal){
        updated.away=Array.from({length:4},()=>[]);
        updated.internal=internal;
        side='A';
      }
      Object.assign(updated,{name,date:d.date,place:d.place,opponent:internal ? '' : d.opponent,venue:d.venueAddress ? matchVenue : null});
      if (!m) {
        screenHistory.push(snapshotScreen());
        team().matches.push(updated);
        team().match = updated.id;
        q = 0;
        side = 'A';
        view = 'detail';
        window.scrollTo(0, 0);
      }
      selected=null;
    });
  form.elements.namedItem('date').addEventListener('input', updateMatchWeather);
  form.elements.namedItem('date').addEventListener('change', updateMatchWeather);
  const type = form.elements.namedItem('type');
  const opponent = form.elements.namedItem('opponent');
  const updateOpponentField = () => {
    const internal = type.value === 'internal';
    opponent.closest('label').hidden = internal;
    opponent.required = !internal;
  };
  type.addEventListener('change', updateOpponentField);
  updateOpponentField();
  setupVenueSearch(m?.venue);
}
function place(index,id){
  const lines=side==='A'?match().lineups:match().away;
  if(lines.filter((l,i)=>i!==q&&l.includes(id)).length+(match().internal?(side==='A'?match().away:match().lineups).filter((l,i)=>i!==q&&l.includes(id)).length:0)>=3){
    message('이 선수는 다른 쿼터에 이미 3회 배치되어 있습니다.');return;
  }
  currentLine()[index]=id;selected=null;commit('선수를 배치했습니다.');
}
function moveSlot(from, to) {
  if (from === to) return;
  const line = currentLine();
  if (to === null) line[from] = null;
  else [line[from], line[to]] = [line[to] ?? null, line[from] ?? null];
  selected = null;
  commit(to === null ? '선수를 대기 명단으로 옮겼습니다.' : '라인업을 수정했습니다.');
}

let squadDrag = null;
let suppressSquadClick = false;

function dragTarget(drag) {
  const hit = document.elementFromPoint(drag.x, drag.y);
  const target = hit?.closest(drag.from === null ? '.slot' : '.slot, .bench');
  return target?.closest('.squad') === drag.squad && target !== drag.source ? target : null;
}

function updateDragTarget(drag) {
  const target = dragTarget(drag);
  if (target === drag.target) return;
  drag.target?.classList.remove('squad-drop-target');
  target?.classList.add('squad-drop-target');
  drag.target = target;
}

function scrollDuringDrag(drag) {
  const bottom = window.innerHeight - (window.matchMedia('(max-width: 760px)').matches ? 68 : 0);
  const delta = drag.y < 72 ? -10 : drag.y > bottom - 56 ? 10 : 0;
  if (delta) {
    window.scrollBy(0, delta);
    updateDragTarget(drag);
  }
  drag.frame = requestAnimationFrame(() => scrollDuringDrag(drag));
}

main.addEventListener('pointerdown', event => {
  const source = event.target.closest('.squad-editable [data-action="queue"], .squad-editable .slot:not(.empty)');
  if (!source || !event.isPrimary || event.button !== 0 || squadDrag || !canEdit() || busy) return;
  const from = source.dataset.action === 'slot' ? Number(source.dataset.value) : null;
  const id = from === null ? source.dataset.value : currentLine()[from];
  if (!player(id)) return;
  source.setPointerCapture(event.pointerId);
  squadDrag = { source, from, id, pointerId: event.pointerId, squad: source.closest('.squad'),
    startX: event.clientX, startY: event.clientY, ghost: null, target: null };
});

main.addEventListener('pointermove', event => {
  const drag = squadDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  if (!drag.ghost) {
    if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 7) return;
    const person = player(drag.id);
    if (!person) return;
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'squad-drag-preview';
    drag.ghost.textContent = person.num + ' · ' + person.name;
    drag.ghost.setAttribute('aria-hidden', 'true');
    document.body.append(drag.ghost);
    drag.source.classList.add('squad-drag-source');
    drag.frame = requestAnimationFrame(() => scrollDuringDrag(drag));
  }
  drag.ghost.style.left = drag.x + 'px';
  drag.ghost.style.top = drag.y + 'px';
  updateDragTarget(drag);
});

function endSquadDrag(event) {
  const drag = squadDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  squadDrag = null;
  if (!drag.ghost) return;
  drag.x = event.clientX;
  drag.y = event.clientY;
  const target = event.type === 'pointerup' ? dragTarget(drag) : null;
  suppressSquadClick = event.type === 'pointerup';
  cancelAnimationFrame(drag.frame);
  drag.ghost.remove();
  drag.source.classList.remove('squad-drag-source');
  drag.target?.classList.remove('squad-drop-target');
  if (!target || !canEdit() || busy) return;
  const to = target.matches('.slot') ? Number(target.dataset.value) : null;
  if (drag.from === null) place(to, drag.id);
  else moveSlot(drag.from, to);
}

for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  main.addEventListener(event, endSquadDrag);
}

const actions={
  'screen-back': goBack,
  team:()=>edit('새 팀 만들기',field('팀 이름',input('name','','required maxlength="32"')),d=>{
    if(!d.name)return '팀 이름을 입력해 주세요.';
    void createTeam({id:uid(),name:d.name,players:[],matches:[],match:null});
    return false;
  }),
  'match-new':()=>editMatch(null),'match-edit':()=>editMatch(match()),
  'match-cancel': id => {
    const m = team().matches.find(item => item.id === id);
    if (!m || m.finished || m.cancelled) return;
    edit('경기 일정 취소', '<p><strong>' + esc(matchTitle(m)) + '</strong> 경기를 취소할까요? ' +
      '참석 투표가 마감되고 경기 일정 목록에서 사라집니다.</p>', () => {
      m.cancelled = true;
      commit('경기 일정을 취소했습니다.');
      return false;
    });
    form.querySelector('button.primary').textContent = '일정 취소';
  },
  'open-match': id => {
    navigate(() => {
      team().match = id;
      view = 'detail';
      q = 0;
      side = 'A';
      selected = null;
      rememberSelection();
    });
    poll(true);
  },
  'guest':()=>editPlayer(null,true),
  cancel:()=>dialog.close(),quarter:value=>{q=Number(value);selected=null;render();},
  side:value=>{side=value;selected=null;render();},table:()=>{table=!table;selected=null;render();},
  auto:()=>{
    if(!eligible().length){message('참석 선수를 먼저 선택해 주세요.');return;}
    edit('4쿼터 자동 배치','<p>참석 선수 기준으로 현재 라인업을 다시 채웁니다. 선수당 최대 3쿼터를 배정합니다.</p>',()=>{generate(match(),eligible());selected=null;});
  },
  queue:id=>{
    if(selected?.slot!==undefined){place(selected.slot,id);return;}
    selected=selected?.player===id?null:{player:id};render();
  },
  slot:value=>{
    const index=Number(value);
    if(selected?.player){place(index,selected.player);return;}
    if(selected?.slot===index){selected=null;render();return;}
    if(selected?.slot!==undefined){
      moveSlot(selected.slot, index);
      return;
    }
    selected={slot:index};render();
  },
  goal:()=>{
    const people=eligible().filter(p=>match().lineups[q].includes(p.id)||(match().internal&&match().away[q].includes(p.id)));
    if(!people.length){message('이 쿼터의 선수를 먼저 배치해 주세요.');return;}
    edit((q+1)+'쿼터 골 기록',field('득점자','<select name="scorer" required>'+option('','득점자 선택','')+rosterOptions(people)+'</select>')+field('어시스트','<select name="assist">'+option('','없음','')+rosterOptions(people)+'</select>'),d=>{
      if(d.scorer===d.assist)return '득점자와 도움 선수는 달라야 합니다.';
      if(match().internal&&d.assist&&match().lineups[q].includes(d.scorer)!==match().lineups[q].includes(d.assist))return '같은 팀의 도움 선수를 선택해 주세요.';
      match().goals.push({id:uid(),q,scorer:d.scorer,assist:d.assist,side:match().internal&&match().away[q].includes(d.scorer)?'B':'A'});
    });
  },
  'goal-delete':id=>edit('골 기록 삭제','<p>선택한 골과 도움 기록을 삭제합니다.</p>',()=>{match().goals=match().goals.filter(g=>g.id!==id);}),
  against:n=>{match().against[q]=Math.max(0,match().against[q]+Number(n));commit();},
  finish:()=>{match().finished=!match().finished;commit(match().finished?'경기를 종료했습니다.':'경기를 재개했습니다.');}
};
document.addEventListener('pointerdown', () => { suppressSquadClick = false; }, true);
document.addEventListener('click',event=>{
  if (suppressSquadClick && event.detail > 0) {
    suppressSquadClick = false;
    event.preventDefault();
    return;
  }
  const target=event.target.closest('[data-action],[data-view]');
  if(!target)return;
  event.preventDefault();
  if (target.dataset.view) {
    if (['staff', 'branding', 'roster-bulk', 'team-settings'].includes(target.dataset.view) && !canEdit()) return;
    navigate(() => {
      view = target.dataset.view;
      staffPanel = null;
      selected = null;
    });
    if (view === 'roster-bulk') loadRosterProfiles();
    poll(true);
    return;
  }
  const action=target.dataset.action;
  if (mutations.has(action) && (!canEdit() || (action !== 'match-cancel' && cancelledMatchView()) || busy)) return;
  if (action === 'team' && (!session || busy)) return;
  (actions[action] || clubActions[action] || communityActions[action])?.(target.dataset.value);
});
teamSelect.addEventListener('change',()=>{selectTeam(teamSelect.value);});
main.addEventListener('change',event=>{
  const el = event.target;
  const m = match();
  if (!el.dataset.change || !m || m.cancelled || !canEdit() || busy || el.disabled) return;
  if(el.dataset.change==='shape'){
    const shape=el.value;
    if(m.lineups.concat(m.away).some(line=>line.some(Boolean))){
      render();
      edit('포메이션 변경','<p>'+esc(shape)+'으로 바꾸고 참석 선수 기준으로 4쿼터를 다시 배치합니다.</p>',()=>{m.shape=shape;generate(m,eligible());selected=null;});
      return;
    }
    m.shape=shape;
  }
  if(el.dataset.change==='attendance'){
    const id=el.dataset.id;m.attendance[id]=el.value;
    if(el.value!=='yes')for(const line of m.lineups.concat(m.away))for(let i=0;i<line.length;i++)if(line[i]===id)line[i]=null;
  }
  if(el.dataset.change==='mvp')m.mvp=el.value||null;
  selected=null;commit();
});
