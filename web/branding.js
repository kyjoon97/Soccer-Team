'use strict';

function teamLogo(t) {
  return t?.logo ? '<img src="' + esc(t.logo) + '" alt="">' :
    esc((Array.from(t?.name?.trim() || '')[0] || '').toUpperCase());
}

function brandingPage() {
  const t = team();
  return '<section class="card team-branding"><div class="head"><h2>팀 이름·로고 설정</h2></div>' +
    '<form id="branding-form">' +
    '<div class="branding-preview"><span class="team-mark' + (t.logo ? ' has-logo' : '') + '" aria-hidden="true">' +
    teamLogo(t) + '</span><strong>' + esc(t.name) + '</strong></div>' +
    field('팀 이름', input('teamName', t.name, 'required maxlength="80"')) +
    field('팀 로고', '<input name="logoFile" type="file" accept="image/png,image/jpeg,image/webp">') +
    '<p class="muted">PNG, JPG, WebP 이미지를 선택하면 정사각형 로고로 저장합니다.</p>' +
    (t.logo ? '<label class="brand-reset"><input type="checkbox" name="removeLogo"> 기본 방패 로고로 되돌리기</label>' : '') +
    '<p class="form-error" role="alert"></p><button class="primary" type="submit">저장</button></form></section>';
}

async function resizeTeamLogo(file) {
  if (file.size > 10_000_000) throw new Error('10MB 이하의 이미지를 선택해 주세요.');
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = objectUrl;
    try { await img.decode(); }
    catch { throw new Error('이미지를 열 수 없습니다. PNG, JPG 또는 WebP 파일을 선택해 주세요.'); }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const scale = 128 / Math.max(img.naturalWidth, img.naturalHeight);
    const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
    canvas.getContext('2d').drawImage(img, (128 - width) / 2, (128 - height) / 2, width, height);
    return canvas.toDataURL('image/png');
  } finally { URL.revokeObjectURL(objectUrl); }
}

main.addEventListener('input', event => {
  const settings = event.target.closest('#branding-form');
  if (settings) settings.dataset.dirty = 'true';
});

main.addEventListener('submit', async event => {
  const settings = event.target;
  if (settings.id !== 'branding-form') return;
  event.preventDefault();
  if (!canEdit() || busy || view !== 'branding') return;
  const data = new FormData(settings);
  const error = settings.querySelector('.form-error');
  const save = settings.querySelector('button[type="submit"]');
  const current = team();
  busy = true;
  save.disabled = true;
  error.textContent = '';
  try {
    const payload = { name: data.get('teamName').trim() };
    if (!payload.name) throw new Error('팀 이름을 입력해 주세요.');
    const file = data.get('logoFile');
    if (file.size) payload.logo = await resizeTeamLogo(file);
    else if (data.has('removeLogo')) payload.logo = null;
    await api('teams/' + current.id + '/branding', payload);
    await refresh(current.id);
    message('팀 이름과 로고를 저장했습니다.');
  } catch (problem) {
    error.textContent = problem.message;
  } finally {
    busy = false;
    save.disabled = false;
  }
});

const ochangWeather = { lat: 36.7376, lon: 127.4539 };
const forecastParams = { timezone: 'Asia/Seoul', past_days: '1', forecast_days: '7',
  hourly: 'temperature_2m,apparent_temperature,weather_code,precipitation_probability',
  current: 'temperature_2m,weather_code', daily: 'temperature_2m_min,temperature_2m_max,precipitation_probability_max',
};
const forecasts = new Map();

function describeWeather(code) {
  if (code === 0) return '맑음';
  if (code <= 2) return '구름 조금';
  if (code === 3) return '흐림';
  if (code <= 48) return '안개';
  if (code <= 57) return '이슬비';
  if (code <= 67 || (code >= 80 && code <= 82)) return '비';
  if (code <= 86) return '눈';
  return '뇌우';
}

function loadForecast(location) {
  const latitude = location.lat.toFixed(4);
  const longitude = location.lon.toFixed(4);
  const key = latitude + ',' + longitude;
  if (!forecasts.has(key)) forecasts.set(key, { data: null, pending: false, checked: 0 });
  const entry = forecasts.get(key);
  if (!entry.pending && Date.now() - entry.checked > (entry.data ? 900000 : 120000)) {
    entry.pending = true;
    const url = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({ ...forecastParams, latitude, longitude });
    void fetch(url, { credentials: 'omit', signal: AbortSignal.timeout?.(7000) })
      .then(async response => {
        if (!response.ok) throw new Error('날씨 응답 오류');
        const { current, daily, hourly } = await response.json();
        if (!Number.isFinite(current?.temperature_2m) || !Number.isFinite(current?.weather_code)) throw new Error('날씨 데이터 없음');
        entry.data = { current, daily, hourly };
      })
      .catch(() => { entry.data = null; })
      .finally(() => {
        entry.checked = Date.now();
        entry.pending = false;
        if (view === 'home' && team() && !dialog.open) render();
        updateMatchWeather();
      });
  }
  return entry;
}

const weatherTemperature = value => Math.round(value) + '°';
const weatherHour = 3600000;

const weatherKickoff = date => Date.parse(/T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(date) ? date + '+09:00' : date);

function matchForecast(date, hourly) {
  const kickoff = weatherKickoff(date);
  const times = hourly?.time?.map(time => Date.parse(time + '+09:00')) || [];
  if (!Number.isFinite(kickoff) || !times.length || kickoff - 2 * weatherHour < times[0] ||
      kickoff + 2 * weatherHour > times[times.length - 1]) return null;
  const indexes = times.flatMap((time, index) => Math.abs(time - kickoff) <= 2 * weatherHour ? [index] : []);
  const values = key => indexes.map(index => hourly[key]?.[index]).filter(Number.isFinite);
  const temperatures = values('temperature_2m');
  if (!temperatures.length) return null;
  const apparent = values('apparent_temperature');
  const chances = values('precipitation_probability');
  const codes = values('weather_code');
  const notes = [];
  if (codes.some(code => code >= 95)) notes.push('뇌우 예보');
  if (codes.some(code => (code >= 71 && code <= 77) || (code >= 85 && code <= 86))) notes.push('눈 예보');
  if (codes.some(code => (code >= 51 && code <= 67) || (code >= 80 && code <= 82))) notes.push('비 예보');
  if (!notes.length && Math.max(...chances) >= 50) notes.push('강수 확률 ' + Math.round(Math.max(...chances)) + '%');
  if (Math.max(...apparent) >= 32) notes.push('더위 주의');
  if (Math.min(...apparent) <= 0) notes.push('추위 주의');
  const low = weatherTemperature(Math.min(...temperatures));
  const high = weatherTemperature(Math.max(...temperatures));
  const complete = [apparent, chances, codes].every(values => values.length === indexes.length);
  return (low === high ? low : low + '~' + high) + ' · ' +
    (notes.length ? notes.join(' · ') : complete ? '특이사항 없음' : '일부 예보 정보 없음');
}

function matchWeatherText(date, venue) {
  if (!venue) return '구장 주소를 설정하면 예보가 표시돼요.';
  const entry = loadForecast(venue);
  if (!entry.data) return entry.pending ? '예보를 불러오는 중…' : '예보를 불러올 수 없습니다.';
  return matchForecast(date, entry.data.hourly) || '해당 시간대의 예보가 아직 제공되지 않습니다.';
}

let matchVenue = null;
const venueSearchCache = new Map();

function updateMatchWeather() {
  const output = form.querySelector('#match-weather-preview');
  if (!output || !dialog.open) return;
  const date = form.elements.namedItem('date').value;
  output.textContent = date ? '킥오프 전후 2시간 · ' + matchWeatherText(date, matchVenue) :
    '킥오프 날짜와 시간을 선택하면 예보가 표시돼요.';
}

function setupVenueSearch(initialVenue) {
  matchVenue = initialVenue || null;
  const address = form.elements.namedItem('venueAddress');
  const search = form.querySelector('#venue-search');
  const results = form.querySelector('#venue-results');
  const status = form.querySelector('#venue-status');
  const source = form.querySelector('#venue-source');
  const teamId = team().id;
  address.addEventListener('input', () => {
    matchVenue = null;
    results.replaceChildren();
    status.textContent = '';
    source.hidden = true;
    updateMatchWeather();
  });
  const place = form.elements.namedItem('place');
  address.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      search.click();
    }
  });
  search.addEventListener('click', async () => {
    const query = address.value.trim() || place.value.trim();
    if (!address.value.trim()) address.value = query;
    if (query.length < 3) { status.textContent = '구장 이름이나 주소를 3글자 이상 입력해 주세요.'; return; }
    search.disabled = true;
    results.replaceChildren();
    status.textContent = '구장 위치를 찾는 중…';
    source.hidden = true;
    try {
      const key = teamId + '/' + query;
      let result = venueSearchCache.get(key);
      if (!result) {
        result = await api('venue-search', { address: query, teamId });
        venueSearchCache.set(key, result);
      }
      const { venues, provider } = result;
      if (!search.isConnected || query !== address.value.trim()) return;
      const link = source.querySelector('a');
      link.href = provider === 'kakao' ? 'https://map.kakao.com/' : 'https://www.openstreetmap.org/copyright';
      link.textContent = provider === 'kakao' ? '카카오맵' : '© OpenStreetMap';
      source.hidden = false;
      status.textContent = venues.length ? '검색 결과에서 구장 위치를 선택해 주세요.' : '검색 결과가 없습니다. 구장 이름에 시·군을 붙이거나 도로명 주소로 찾아보세요.';
      for (const venue of venues) {
        const choice = document.createElement('button');
        choice.type = 'button';
        const name = document.createElement('strong');
        name.textContent = (venue.nearby ? '인근 후보 · ' : '') + (venue.name || venue.address);
        choice.append(name);
        if (venue.name && venue.name !== venue.address) {
          const detail = document.createElement('small');
          detail.textContent = venue.address;
          choice.append(detail);
        }
        choice.addEventListener('click', () => {
          matchVenue = { address: venue.address, lat: venue.lat, lon: venue.lon };
          if (!place.value.trim() && venue.name && !venue.nearby) place.value = venue.name.slice(0, 70);
          address.value = venue.address;
          status.textContent = '구장 위치를 선택했습니다.';
          results.replaceChildren();
          updateMatchWeather();
        });
        results.append(choice);
      }
    } catch (error) {
      if (query === address.value.trim()) status.textContent = error.message;
    } finally {
      search.disabled = false;
    }
  });
  updateMatchWeather();
}

function homeWeather(nextMatch) {
  const { data: forecast, pending } = loadForecast(ochangWeather);
  let status = pending ? '날씨를 불러오는 중…' : '날씨를 불러올 수 없습니다.';
  if (forecast) {
    const { current, daily } = forecast;
    const temp = weatherTemperature;
    const today = daily?.time?.indexOf(current.time?.slice(0, 10)) ?? -1;
    status = '<strong>' + temp(current.temperature_2m) + ' · ' + describeWeather(current.weather_code) + '</strong>';
    const low = daily?.temperature_2m_min?.[today], high = daily?.temperature_2m_max?.[today];
    if (Number.isFinite(low) && Number.isFinite(high)) status += ' · 최저 ' + temp(low) + ' / 최고 ' + temp(high);
    const rain = daily?.precipitation_probability_max?.[today];
    if (Number.isFinite(rain)) status += ' · 최대 강수 확률 ' + Math.round(rain) + '%';
  }
  const source = forecast
    ? '<a href="https://open-meteo.com/en/licence" target="_blank" rel="noopener noreferrer" aria-label="날씨 출처 Open-Meteo 라이선스">Open‑Meteo</a>'
    : '';
  return '<div class="home-weather"><span class="weather-heading"><span class="weather-location">오창 오늘 날씨</span>' +
    source + '</span><span>' + status + '</span>' +
    (nextMatch ? '<div class="weather-match-line"><strong>' + esc(matchTitle(nextMatch)) + '</strong> · 경기 전후 2시간 · ' +
      esc(matchWeatherText(nextMatch.date, nextMatch.venue)) + '</div>' : '') + '</div>';
}
