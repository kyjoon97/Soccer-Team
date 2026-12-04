'use strict';

const rosterColumns = ['번호', '이름', '등번호', '선호 포지션1', '선호 포지션2', '생년월일', '전화번호'];

function bulkRosterPage() {
  return '<div class="community"><section class="card"><div class="head"><h1>선수 일괄 등록</h1></div>' +
    '<p><a href="/roster-template.xlsx" download="선수-명단-양식.xlsx">엑셀 양식 다운로드</a></p>' +
    '<p class="muted">양식의 첫 시트에 선수 정보를 입력해 주세요. 전화번호는 앞자리 0까지 입력하고, 기존 선수와 겹치는 등번호는 사용할 수 없어요.</p>' +
    '<form id="roster-upload"><label>작성한 엑셀 파일 <input name="workbook" type="file" accept=".xlsx" required></label> ' +
    '<button class="primary">일괄 등록</button><p class="form-error" role="alert"></p></form></section>' +
    '<div id="roster-profiles"></div></div>';
}

async function loadRosterProfiles() {
  const target = document.querySelector('#roster-profiles');
  if (!canEdit() || !target) return;
  const currentTeam = team();
  try {
    const result = await api('teams/' + currentTeam.id + '/roster-bulk');
    if (!target.isConnected || currentTeam.id !== team()?.id) return;
    const profiles = new Map(result.profiles.map(profile => [profile.playerId, profile]));
    const players = currentTeam.players.filter(player => profiles.has(player.id));
    if (!players.length) return;
    target.innerHTML = '<section class="card"><div class="head"><h2>일괄 등록한 선수</h2></div><div class="scroll"><table>' +
      '<thead><tr>' + rosterColumns.slice(1).map(label => '<th scope="col">' + label + '</th>').join('') +
      '</tr></thead><tbody>' + players.map(player => {
        const profile = profiles.get(player.id);
        return '<tr>' + [player.name, player.num, player.role, player.role2, profile.birthDate, profile.phone]
          .map(value => '<td>' + esc(value) + '</td>').join('') + '</tr>';
      }).join('') + '</tbody></table></div></section>';
  } catch (error) {
    if (target.isConnected) target.textContent = error.message;
  }
}

// XLSX stores spreadsheet XML in a ZIP archive. Read only the parts used by the first worksheet.
function xlsxParts(buffer) {
  const data = new Uint8Array(buffer);
  const zip = new DataView(buffer);
  const decoder = new TextDecoder();
  let end = data.length - 22;
  while (end >= Math.max(0, data.length - 65557) && zip.getUint32(end, true) !== 0x06054b50) end--;
  if (end < Math.max(0, data.length - 65557)) throw new Error('엑셀 파일(.xlsx)을 확인해 주세요.');
  let cursor = zip.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < zip.getUint16(end + 10, true); i++) {
    if (zip.getUint32(cursor, true) !== 0x02014b50) throw new Error('엑셀 파일을 읽을 수 없습니다.');
    const nameLength = zip.getUint16(cursor + 28, true);
    const name = decoder.decode(data.subarray(cursor + 46, cursor + 46 + nameLength));
    entries.set(name, {
      method: zip.getUint16(cursor + 10, true), compressed: zip.getUint32(cursor + 20, true),
      size: zip.getUint32(cursor + 24, true), local: zip.getUint32(cursor + 42, true),
    });
    cursor += 46 + nameLength + zip.getUint16(cursor + 30, true) + zip.getUint16(cursor + 32, true);
  }
  return async name => {
    const entry = entries.get(name);
    if (!entry) return null;
    const limit = 4_000_000;
    if (entry.size > limit || ![0, 8].includes(entry.method) || zip.getUint32(entry.local, true) !== 0x04034b50) {
      throw new Error('엑셀 파일의 크기 또는 형식을 확인해 주세요.');
    }
    const offset = entry.local + 30 + zip.getUint16(entry.local + 26, true) + zip.getUint16(entry.local + 28, true);
    if (offset + entry.compressed > data.length) throw new Error('엑셀 파일을 읽을 수 없습니다.');
    const packed = data.subarray(offset, offset + entry.compressed);
    const stream = new Blob([packed]).stream();
    const reader = (entry.method === 8 ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream).getReader();
    let length = 0;
    let source = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        throw new Error('엑셀 시트가 너무 큽니다.');
      }
      source += decoder.decode(value, { stream: true });
    }
    const xml = new DOMParser().parseFromString(source + decoder.decode(), 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('엑셀 시트를 읽을 수 없습니다.');
    return xml;
  };
}

function rosterBirthDate(value, date1904) {
  if (/^\d{1,5}(?:\.0+)?$/.test(value)) {
    const day = Number(value);
    const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, day < 60 ? 31 : 30);
    return new Date(base + day * 86400000).toISOString().slice(0, 10);
  }
  const parts = /^(\d{4})[-./]\s*(\d{1,2})[-./]\s*(\d{1,2})\.?$/.exec(value);
  return parts ? [parts[1], parts[2].padStart(2, '0'), parts[3].padStart(2, '0')].join('-') : value;
}

async function readRosterWorkbook(file) {
  const readPart = xlsxParts(await file.arrayBuffer());
  const [book, relations, shared] = await Promise.all([
    readPart('xl/workbook.xml'), readPart('xl/_rels/workbook.xml.rels'), readPart('xl/sharedStrings.xml'),
  ]);
  const key = book?.querySelector('sheet')?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const relation = [...(relations?.querySelectorAll('Relationship') || [])].find(item => item.getAttribute('Id') === key);
  const target = relation?.getAttribute('Target');
  const sheet = target && await readPart(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
  if (!sheet) throw new Error('첫 번째 엑셀 시트를 찾을 수 없습니다.');
  const textOf = node => [...node.querySelectorAll('t')].map(text => text.textContent).join('');
  const strings = [...(shared?.querySelectorAll('si') || [])].map(textOf);
  const date1904 = ['1','true'].includes(book.querySelector('workbookPr')?.getAttribute('date1904'));
  const rows = [];
  let header = false;
  for (const row of sheet.querySelectorAll('sheetData > row')) {
    const values = Array(7).fill('');
    for (const cell of row.querySelectorAll('c')) {
      const column = /^([A-G])[0-9]+$/.exec(cell.getAttribute('r') || '');
      const index = column ? column[1].charCodeAt(0) - 65 : -1;
      if (index < 0) continue;
      const value = cell.querySelector('v')?.textContent || '';
      const type = cell.getAttribute('t');
      values[index] = (type === 's' ? strings[Number(value)] || '' : type === 'inlineStr' ? textOf(cell) : value).trim();
    }
    const rowNumber = Number(row.getAttribute('r'));
    if (rowNumber === 1) {
      header = rosterColumns.every((column, i) => values[i] === column);
      continue;
    }
    const [, name, number, first, second, birth, phone] = values;
    if (!values.slice(1).some(Boolean)) continue;
    rows.push({ row: rowNumber, name, num: /^\d{1,3}$/.test(number) ? Number(number) : null,
      role1: first.toUpperCase(), role2: second.toUpperCase(), birthDate: rosterBirthDate(birth, date1904), phone });
  }
  if (!header) throw new Error('다운로드한 엑셀 양식의 첫 행 제목과 열 순서를 확인해 주세요.');
  if (!rows.length || rows.length > 500) throw new Error('선수 정보를 1명 이상, 최대 500명까지 입력해 주세요.');
  return rows;
}

main.addEventListener('submit', async event => {
  if (event.target.id !== 'roster-upload') return;
  event.preventDefault();
  if (!canEdit() || busy) return;
  const upload = event.target;
  const currentTeamId = team().id;
  const error = upload.querySelector('.form-error');
  const submit = upload.querySelector('button');
  const file = new FormData(upload).get('workbook');
  error.textContent = '';
  if (!file?.name.toLowerCase().endsWith('.xlsx') || file.size > 4_000_000) {
    error.textContent = '4MB 이하의 엑셀 파일(.xlsx)을 선택해 주세요.';
    return;
  }
  busy = true;
  submit.disabled = true;
  try {
    const rows = await readRosterWorkbook(file);
    const { count } = await api('teams/' + currentTeamId + '/roster-bulk', { rows });
    message(count + '명을 등록했습니다.');
    try { await refresh(currentTeamId); }
    catch { message(count + '명을 등록했습니다. 최신 명단을 보려면 새로고침해 주세요.'); }
    if (view === 'roster-bulk') loadRosterProfiles();
  } catch (problem) {
    error.textContent = problem instanceof RangeError ? '엑셀 파일을 읽을 수 없습니다.' : problem.message;
  } finally {
    busy = false;
    submit.disabled = false;
  }
});
