'use strict';

const communityLabels = { feedback: '코치진 피드백', training: '훈련 세션', post: '일반 게시글', poll: '일정 투표' };
let communityFeed = null;
const isCommunityView = () => ['posts', 'polls', 'coach-feedback', 'training-sessions', 'detail'].includes(view);
const communityData = () => communityFeed?.teamId === team()?.id ? communityFeed.data : null;

async function fetchCommunity(teamId, signal) {
  try {
    return { teamId, data: await api('teams/' + teamId + '/community', undefined, signal) };
  } catch (error) {
    return { teamId, error: error.message };
  }
}

function communityStatus(data) {
  if (data) return '';
  const error = communityFeed?.teamId === team().id && communityFeed.error;
  return '<p class="muted" role="status">' + (error
    ? esc(error) + ' ' + button('다시 불러오기', 'community-retry')
    : '불러오는 중…') + '</p>';
}

function communityEntry(entry) {
  const event = [entry.eventDate && dateLabel(entry.eventDate), entry.place].filter(Boolean).join(' · ');
  return '<h3>' + esc(entry.title) + '</h3><p class="community-meta">' +
    esc(entry.author) + ' · ' + esc(dateLabel(new Date(entry.createdAt))) + '</p>' +
    (event ? '<p class="community-event">' + esc(event) + '</p>' : '') +
    (entry.body ? '<p class="community-body">' + esc(entry.body) + '</p>' : '');
}

function feedbackEntry(entry, comments, showMatch) {
  const linked = showMatch && team().matches.find(m => m.id === entry.matchId);
  return '<article class="community-entry">' +
    (linked ? button(esc(matchTitle(linked)) + ' · 경기 상세', 'open-match', 'feedback-match', linked.id) : '') +
    communityEntry(entry) + '<div class="feedback-comments">' +
    comments.filter(comment => comment.entryId === entry.id).map(comment =>
      '<div class="feedback-comment"><strong>' + esc(comment.author) + '</strong> <small>' +
      esc(dateLabel(new Date(comment.createdAt))) + '</small><p>' + esc(comment.body) + '</p></div>'
    ).join('') + button('댓글 쓰기', 'feedback-comment', '', entry.id) + '</div></article>';
}

function feedbackSection(currentMatch) {
  const data = communityData();
  const entries = (data?.feedback || []).filter(entry => !currentMatch || entry.matchId === currentMatch.id);
  const action = canEdit() ? button('피드백 작성', currentMatch ? 'match-feedback' : 'community-create', 'primary', currentMatch?.id || 'feedback') : '';
  return '<section class="card"><div class="head"><h2>코치 피드백</h2>' + action + '</div>' +
    communityStatus(data) + (data && !entries.length ? '<p class="muted">등록된 피드백이 없습니다.</p>' : '') +
    entries.map(entry => feedbackEntry(entry, data.comments || [], !currentMatch)).join('') + '</section>';
}

function trainingPage() {
  const data = communityData();
  return '<div class="community"><section class="card"><div class="head"><h1>훈련 세션</h1>' +
    (canEdit() ? button('훈련 게시글 등록', 'community-create', 'primary', 'training') : '') + '</div>' +
    communityStatus(data) + (data && !data.training.length ? '<p class="muted">등록된 훈련 세션이 없습니다.</p>' : '') +
    (data?.training || []).map(entry => '<article class="community-entry">' + communityEntry(entry) + '</article>').join('') +
    '</section></div>';
}

function postsPage() {
  const data = communityData();
  return '<div class="community"><h1>게시판</h1><div class="board-links">' +
    '<button type="button" data-view="coach-feedback">📝 코치 피드백</button>' +
    '<button type="button" data-view="training-sessions">⚽ 훈련 세션</button></div>' +
    '<section class="card"><div class="head"><h2>일반 게시글</h2>' + button('글쓰기', 'community-create', 'primary', 'post') +
    '</div>' + communityStatus(data) + (data && !data.posts.length ? '<p class="muted">아직 등록된 글이 없습니다.</p>' : '') +
    (data?.posts || []).map(entry => '<article class="community-entry">' + communityEntry(entry) + '</article>').join('') +
    '</section></div>';
}

function pollsPage() {
  const data = communityFeed?.teamId === team().id ? communityFeed.data : null;
  const tally = new Map((data?.tally || []).map(row => [row.entryId + '/' + row.choice, row]));
  const polls = data?.polls || [];
  return '<div class="community"><div class="head"><h1>투표</h1>' + button('투표 만들기', 'community-create', 'primary', 'poll') +
    '</div>' + communityStatus(data) + (data && !polls.length ? '<p class="card muted">등록된 일정 투표가 없습니다.</p>' : '') +
    polls.map(entry => '<article class="card community-poll"><div class="head"><span class="pill">' +
      (entry.closed ? '마감' : '투표 중') + '</span>' +
      (!entry.closed && (entry.mine || canEdit()) ? button('투표 마감', 'community-close', '', entry.id) : '') + '</div>' +
      communityEntry(entry) + '<div class="vote-options">' + Object.entries(labels).map(([choice, label]) => {
        const result = tally.get(entry.id + '/' + choice);
        return '<button type="button" class="vote-choice" data-action="community-vote" data-value="' + esc(entry.id + '/' + choice) +
          '" aria-pressed="' + Boolean(result?.mine) + '"' + (entry.closed ? ' disabled' : '') +
          '>' + label + ' <strong>' + (result?.count || 0) + '</strong></button>';
      }).join('') + '</div></article>').join('') + '</div>';
}

function saveCommunity(payload, messageText) {
  void run(async () => {
    const teamId = team().id;
    await api('teams/' + teamId + '/community', payload);
    communityFeed = await fetchCommunity(teamId);
    message(messageText);
  });
}

function editCommunity(kind, linkedMatch) {
  if (!isShared() || busy || !Object.hasOwn(communityLabels, kind)) return;
  if ((kind === 'feedback' || kind === 'training') && !canEdit()) return;
  const pollEntry = kind === 'poll';
  const event = pollEntry || kind === 'training';
  edit(pollEntry ? '일정 투표 만들기' : communityLabels[kind] + ' 작성',
    field('제목', input('title', linkedMatch ? matchTitle(linkedMatch).slice(0, 80) : '', 'required maxlength="80"')) +
    (event ? field('일시 (선택)', input('eventDate', '', 'type="datetime-local"')) +
      field('장소 (선택)', input('place', '', 'maxlength="100"')) : '') +
    field(pollEntry ? '설명 (선택)' : '내용', '<textarea name="body" rows="5" maxlength="3000"' + (pollEntry ? '' : ' required') + '></textarea>'),
    data => {
      if (!data.title || (!pollEntry && !data.body)) return '제목과 내용을 입력해 주세요.';
      saveCommunity({ ...data, action: 'create', kind, matchId: linkedMatch?.id ?? null }, pollEntry ? '투표를 만들었습니다.' : '등록했습니다.');
      return false;
    });
}

const communityActions = {
  'community-retry': () => poll(true),
  'community-create': kind => editCommunity(kind),
  'match-feedback': matchId => {
    const linked = team()?.matches.find(m => m.id === matchId);
    if (linked) editCommunity('feedback', linked);
  },
  'feedback-comment': entryId => {
    if (!isShared() || busy) return;
    edit('피드백 댓글', field('댓글', '<textarea name="body" rows="4" required maxlength="1000"></textarea>'), data => {
      if (!data.body) return '댓글 내용을 입력해 주세요.';
      saveCommunity({ action: 'comment', entryId, body: data.body }, '댓글을 등록했습니다.');
      return false;
    });
  },
  'community-vote': value => {
    if (!isShared()) return;
    const [entryId, choice] = value.split('/');
    saveCommunity({ action: 'vote', entryId, choice }, '투표를 저장했습니다.');
  },
  'community-close': entryId => {
    if (!isShared() || busy) return;
    edit('투표 마감', '<p>투표를 마감할까요? 마감 후에는 응답을 바꿀 수 없습니다.</p>', () => {
      saveCommunity({ action: 'close', entryId }, '투표를 마감했습니다.');
      return false;
    });
    form.querySelector('button.primary').textContent = '투표 마감';
  },
};
