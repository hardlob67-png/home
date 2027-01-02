// 클리닉 화면의 «상담» 탭(2027-01-02). clinic-admin.html 에서만 부른다. 서버 함수 = counsel_2.sql.
// 학생이 적은 신입생 상담표를 보고 상담 결과를 적는다. 선생님 기록과 «다음에 할 일»은 서버가 내주지 않는다. 적은 글은 선생님의 학생 정보 «상담 내역»에 올라간다.
// 항목은 student-info.html 의 ASK 와 같다. 한쪽을 바꾸면 다른 쪽도 바꾼다.
(() => {
const ASK = [['school', '학교'], ['next', '1순위 지원 고등학교 / 영어 교과서'], ['score', '최근 영어 성적'], ['time', '하루 영어 공부 시간'], ...['단어', '어법', '독해', '서술형', '듣기'].map(a => ['a_' + a, a]),
  ['lose', '가장 취약한 영역 또는 유형'], ['goal', '목표 등급'], ['fix', '꼭 고치고 싶은 것'], ['hard', '숙제할 때 어려운 점'], ['slots', '클리닉에 올 수 있는 시간'], ['best', '가장 좋은 때'], ['say', '학생이 적은 말']];
const WHO = ['부모님', '학생', '함께'], BY = 'clinic_counsel_by', $ = id => document.getElementById(id);
const slots = v => ['월', '화', '수', '목', '금'].map(d => { const R = []; [2, 3, 4, 6, 7, 8, 9].filter(h => (v || []).includes(d + h)).forEach(h => { const z = R[R.length - 1]; if (z && z[1] === h) z[1] = h + 1; else R.push([h, h + 1]); }); return R.length ? d + ' ' + R.map(r => r[0] + '~' + r[1] + '시').join(', ') : ''; }).filter(Boolean).join(' / ');
const day = d => { const [y, m, x] = String(d || '').split('-').map(Number); return y ? m + '월 ' + x + '일(' + '일월화수목금토'[new Date(y, m - 1, x).getDay()] + ')' : ''; };
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
let HAVE = {}, cur = null, talks = [], edit = null, newId = '', dirty = false, turn = 0;
const leave = () => !dirty || confirm('저장하지 않은 글이 있습니다. 그대로 나갈까요?');

async function list(){
  const t = ++turn, el = $('cs-list'); if (!Object.keys(HAVE).length) el.innerHTML = '<div class="empty-msg">불러오는 중입니다</div>';
  const {data, error} = await sb.rpc('clinic_counsel_list'); if (t !== turn) return;
  if (error) { el.innerHTML = '<div class="empty-msg">상담 목록을 불러오지 못했습니다. 탭을 다시 눌러 주세요.</div>'; return; }
  HAVE = {}; (data || []).forEach(x => { HAVE[x.id] = x; });
  const c = $('cs-class'), was = c.value, names = [...new Set(allStudents.flatMap(s => s.class_names))].sort((a, b) => a.localeCompare(b, 'ko'));
  c.innerHTML = '<option value="">전체 분반</option>' + names.map(n => '<option value="' + esc(n) + '">' + esc(n) + '</option>').join(''); if (names.includes(was)) c.value = was;
  draw();
}
function draw(){
  const q = $('cs-q').value.trim(), c = $('cs-class').value, w = q ? '' : $('cs-show').value;
  const L = allStudents.filter(s => { const h = HAVE[s.id] || {}; return (!q || s.name.includes(q)) && (!c || s.class_names.includes(c)) && (w === 'todo' ? h.sheet && !h.n : w === 'done' ? h.n : w === 'sheet' ? h.sheet : true); });
  $('cs-count').textContent = L.length + '명';
  $('cs-list').innerHTML = L.map(s => { const h = HAVE[s.id] || {}; return '<button type="button" class="cs-item" data-id="' + esc(s.id) + '"><b>' + esc(whoOf(s)) + '</b><span>' + esc(classLabel(s)) + '</span><em>' + (h.n ? day(h.last) + ' 상담' + (h.n > 1 ? ' (모두 ' + h.n + '번)' : '') : h.sheet ? '상담 전' : '상담표 없음') + '</em></button>'; }).join('')
    || '<div class="empty-msg">' + (w === 'todo' ? '상담표를 낸 학생은 모두 상담했습니다.' : '찾는 학생이 없습니다.') + '</div>';
}
async function open(id){
  const s = allStudents.find(x => x.id === id); if (!s) return; const t = ++turn;
  cur = s; edit = null; dirty = false; $('cs-main').hidden = true; $('cs-one').hidden = false; $('cs-one').innerHTML = '<div class="empty-msg">불러오는 중입니다</div>'; scrollTo(0, 0);
  const {data, error} = await sb.rpc('clinic_counsel_get', {p_member: id}); if (t !== turn) return;
  if (error) { $('cs-one').innerHTML = '<button type="button" class="cs-back" data-a="back">학생 목록</button><div class="empty-msg">상담표를 불러오지 못했습니다. 목록에서 다시 눌러 주세요.</div>'; return; }
  talks = data.talks || []; const b = data.sheet && data.sheet.body, rows = b ? ASK.map(([k, n]) => [n, k === 'slots' ? slots(b[k]) : Array.isArray(b[k]) ? b[k].join(', ') : b[k]]).filter(x => x[1]) : [];
  $('cs-one').innerHTML = '<button type="button" class="cs-back" data-a="back">학생 목록</button><h3 class="cs-name">' + esc(whoOf(s)) + '<small>' + esc(classLabel(s)) + '</small></h3>'
    + '<section class="cs-box"><h4>신입생 상담표' + (data.sheet ? '<small>' + day(data.sheet.day) + '</small>' : '') + '</h4>' + (rows.length ? '<dl>' + rows.map(x => '<dt>' + esc(x[0]) + '</dt><dd>' + esc(x[1]) + '</dd>').join('') + '</dl>' : '<p class="cs-none">아직 낸 상담표가 없습니다.</p>') + '</section>'
    + '<section class="cs-box"><h4 id="cs-ft"></h4><form id="cs-form"><label for="cs-day">상담 날짜</label><input id="cs-day" class="form-input" type="date" required><label for="cs-by">상담한 사람</label><input id="cs-by" class="form-input" maxlength="30" required autocomplete="off" placeholder="선생님 이름">'
    + '<div class="cs-lb" id="cs-wl">상담 받은 사람</div><div class="cs-who" role="group" aria-labelledby="cs-wl">' + WHO.map(w => '<button type="button" data-w="' + w + '">' + w + '</button>').join('') + '</div><label for="cs-memo">상담 내용</label><textarea id="cs-memo" class="form-textarea" rows="7" maxlength="5000" required></textarea>'
    + '<button class="submit-btn" id="cs-ok" type="submit">저장</button><button class="cs-cancel" id="cs-no" type="button" data-a="cancel" hidden>고치기 취소</button><div id="cs-say" role="status"></div></form></section><div id="cs-talks"></div>';
  $('cs-form').oninput = () => { dirty = true; }; $('cs-form').onsubmit = save; form(null); past();
}
function who(v){ document.querySelectorAll('#cs-form [data-w]').forEach(b => b.setAttribute('aria-pressed', b.dataset.w === v)); }
function form(n){
  edit = n; newId = uuid(); dirty = false; $('cs-ft').textContent = n ? day(n.day) + ' 상담 고치기' : '상담 결과 쓰기'; $('cs-day').max = kstYmd(0); $('cs-day').value = n ? n.day : kstYmd(0);
  $('cs-by').value = n ? n.by || '' : localStorage.getItem(BY) || ''; who(n ? n.who || '부모님' : '부모님'); $('cs-memo').value = n ? n.memo || '' : ''; $('cs-no').hidden = !n; $('cs-say').textContent = '';
}
function past(){
  $('cs-talks').innerHTML = talks.map(n => '<section class="cs-box"><h4>' + day(n.day) + ' 상담<button type="button" data-e="' + esc(n.id) + '">고치기</button></h4><dl><dt>상담한 사람</dt><dd>' + esc(n.by) + '</dd><dt>상담 받은 사람</dt><dd>' + esc(n.who) + '</dd><dt>상담 내용</dt><dd>' + esc(n.memo) + '</dd></dl></section>').join('');
}
async function save(e){
  e.preventDefault(); const s = cur, t = turn, by = $('cs-by').value.trim(), memo = $('cs-memo').value.trim(), say = x => { if (t === turn) $('cs-say').textContent = x; };
  if (!by) return say('상담한 사람을 적어 주세요.'); if (!memo) return say('상담 내용을 적어 주세요.');
  const box = $('cs-form'), sent = {p_id: edit ? edit.id : newId, p_member: s.id, p_day: $('cs-day').value, p_by: by, p_who: box.querySelector('[data-w][aria-pressed="true"]').dataset.w, p_memo: memo, p_ver: edit ? edit.ver : null};
  const lock = v => box.querySelectorAll('input,textarea,button').forEach(x => { x.disabled = v; }); lock(true); say('저장하는 중입니다.');
  let r; try { r = await sb.rpc('clinic_counsel_save', sent); } catch (x) { r = {error: x}; }
  if (t !== turn) { if (r.error || r.data !== 'ok') toast(s.name + ' 상담을 저장하지 못했습니다', 1); return; }
  lock(false);
  if (r.error || r.data !== 'ok') return say(r.data === 'changed' ? '그 사이 다른 분이 이 기록을 고쳤습니다. 적은 글을 복사해 두고 학생 목록에서 다시 열어 주세요.' : r.data === 'gone' ? '이 기록이 지워졌습니다. 적은 글을 복사해 두고 새로 써 주세요.' : r.data === 'bad' ? '날짜와 이름, 내용을 다시 봐 주세요. 날짜는 오늘까지만 됩니다.' : '저장하지 못했습니다. 적은 글은 그대로 있으니 다시 눌러 주세요.');
  localStorage.setItem(BY, by); dirty = false; toast('저장했습니다'); open(s.id);
}
function back(){ dirty = false; cur = null; $('cs-one').hidden = true; $('cs-one').innerHTML = ''; $('cs-main').hidden = false; list(); scrollTo(0, 0); }

$('cs-q').oninput = $('cs-class').onchange = $('cs-show').onchange = draw;
$('cs-list').onclick = e => { const b = e.target.closest('[data-id]'); if (b) open(b.dataset.id); };
$('cs-one').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.a === 'back') { if (leave()) back(); }
  else if (b.dataset.a === 'cancel') { if (leave()) form(null); }
  else if (b.dataset.w) { who(b.dataset.w); dirty = true; }
  else if (b.dataset.e && leave()) { form(talks.find(n => n.id === b.dataset.e)); $('cs-ft').scrollIntoView({block: 'center'}); }
};
document.querySelector('.tab-btn[data-tab="counsel"]').addEventListener('click', () => { if (!cur) list(); });
addEventListener('beforeunload', e => { if (dirty) e.preventDefault(); });
})();
