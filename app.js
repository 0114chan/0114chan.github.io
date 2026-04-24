// ──────────────────────────────────────────────
//  출석체크 앱 — app.js
//  Firebase Firestore 실시간 연동
// ──────────────────────────────────────────────
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, collection, doc,
  onSnapshot, addDoc, updateDoc, deleteDoc,
  query, orderBy, serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ── Firebase 설정 (코드에 고정) ───────────────
const FIREBASE_CONFIG = {
  apiKey:     "AIzaSyB04tn_n_03KSFq4rRN0JBgV5pnmCdRenc",
  authDomain: "member-check-2794e.firebaseapp.com",
  projectId:  "member-check-2794e",
};
const ADMIN_PW = '3315';
const LOCKED_TABS = ['add', 'log', 'settings'];

// ── 상태 ──────────────────────────────────────
let db = null;
let members = [];
let logs = [];
let filter = 'all';
let unsubMembers = null;
let unsubLogs = null;
let isAdminUnlocked = false;

// ── DOM 준비 완료 ─────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  setDateLabel();
  initTabs();
  initFilters();
  initSearch();
  initAdminModal();

  // 버튼 이벤트
  document.getElementById('btn-save-cfg').addEventListener('click', onSettingsSave);
  document.getElementById('btn-reset-all').addEventListener('click', onResetAll);
  document.getElementById('btn-add').addEventListener('click', onAddMember);
  document.getElementById('btn-clear-log').addEventListener('click', onClearLog);

  // 탭별 비밀번호
  bindTabLock('add',      'btn-add-pw-confirm', 'add-pw',   'add-pw-error',  'add-lock',      'add-content');
  bindTabLock('log',      'btn-log-pw-confirm', 'log-pw',   'log-pw-error',  'log-lock',      'log-content');
  bindTabLock('settings', 'btn-pw-confirm',     'admin-pw', 'pw-error',      'settings-lock', 'settings-content');

  // 전화번호 자동 하이픈
  document.getElementById('inp-phone')?.addEventListener('input', e => {
    let v = e.target.value.replace(/\D/g, '');
    if (v.length > 3 && v.length <= 7)  v = v.slice(0,3) + '-' + v.slice(3);
    else if (v.length > 7) v = v.slice(0,3) + '-' + v.slice(3,7) + '-' + v.slice(7,11);
    e.target.value = v;
  });
  document.getElementById('inp-name')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('inp-phone')?.focus();
  });
  document.getElementById('inp-phone')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') onAddMember();
  });

  // Firebase 바로 시작 (설정 화면 없이)
  try {
    await startApp(FIREBASE_CONFIG);
  } catch (e) {
    document.getElementById('member-list').innerHTML =
      `<div class="empty-msg" style="color:var(--red)">Firebase 연결 실패: ${e.message}</div>`;
    document.getElementById('setup-screen').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
  }
});

// ── Firebase 시작 ─────────────────────────────
async function startApp(cfg) {
  const firebaseApp = initializeApp(cfg);
  db = getFirestore(firebaseApp);
  // 설정 화면 숨기고 앱 표시
  document.getElementById('setup-screen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  subscribeMembers();
  subscribeLogs();
}

// ── Firestore 구독 ────────────────────────────
function subscribeMembers() {
  if (unsubMembers) unsubMembers();
  const q = query(collection(db, 'members'), orderBy('joinedAt', 'asc'));
  unsubMembers = onSnapshot(q, snap => {
    members = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderMembers();
    renderStats();
  }, err => {
    showToast('오류: ' + err.message);
    console.error(err);
  });
}

function subscribeLogs() {
  if (unsubLogs) unsubLogs();
  const q = query(collection(db, 'logs'), orderBy('ts', 'desc'));
  unsubLogs = onSnapshot(q, snap => {
    logs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    renderLog();
  });
}

// ── 멤버 추가 ─────────────────────────────────
async function onAddMember() {
  const nameEl  = document.getElementById('inp-name');
  const phoneEl = document.getElementById('inp-phone');
  const btn     = document.getElementById('btn-add');
  const name  = nameEl.value.trim();
  const phone = phoneEl.value.trim();

  if (!name)  { showToast('이름을 입력해주세요'); nameEl.focus(); return; }
  if (!phone) { showToast('전화번호를 입력해주세요'); phoneEl.focus(); return; }
  if (members.find(m => m.phone === phone)) { showToast('이미 등록된 전화번호입니다'); return; }

  setLoading(btn, true, '등록 중...');
  try {
    await addDoc(collection(db, 'members'), { name, phone, present: false, joinedAt: serverTimestamp() });
    await addDoc(collection(db, 'logs'), { name, action: 'registered', ts: serverTimestamp() });
    nameEl.value = '';
    phoneEl.value = '';
    nameEl.focus();
    showToast(`"${name}" 등록 완료`);
    switchTab('members');
  } catch (e) {
    showToast('등록 실패: ' + e.message);
  } finally {
    setLoading(btn, false, '등록하기');
  }
}

// ── 입장/퇴장 ─────────────────────────────────
async function togglePresent(memberId, currentPresent, name) {
  const btn = document.getElementById(`toggle-${memberId}`);
  if (btn) btn.disabled = true;
  try {
    await updateDoc(doc(db, 'members', memberId), { present: !currentPresent });
    await addDoc(collection(db, 'logs'), {
      name, action: !currentPresent ? 'in' : 'out', ts: serverTimestamp()
    });
  } catch (e) {
    showToast('오류: ' + e.message);
    if (btn) btn.disabled = false;
  }
}

// ── 멤버 삭제 ─────────────────────────────────
async function deleteMember(memberId, name) {
  if (!isAdminUnlocked) { showToast('관리자 인증이 필요합니다'); return; }
  if (!confirm(`"${name}"을(를) 삭제할까요?`)) return;
  try {
    await deleteDoc(doc(db, 'members', memberId));
    await addDoc(collection(db, 'logs'), { name, action: 'deleted', ts: serverTimestamp() });
    showToast(`"${name}" 삭제됨`);
  } catch (e) {
    showToast('삭제 실패: ' + e.message);
  }
}

// ── 로그 초기화 ───────────────────────────────
async function onClearLog() {
  if (!confirm('모든 로그를 삭제할까요?')) return;
  try {
    const batch = writeBatch(db);
    logs.forEach(l => batch.delete(doc(db, 'logs', l.id)));
    await batch.commit();
    showToast('로그 초기화 완료');
  } catch (e) {
    showToast('초기화 실패: ' + e.message);
  }
}

// ── 설정 저장 ─────────────────────────────────
async function onSettingsSave() {
  showToast('설정이 코드에 고정되어 있습니다. app.js를 직접 수정하세요.');
}

async function onResetAll() {
  if (!confirm('페이지를 새로고침할까요?')) return;
  location.reload();
}

// ── 탭별 잠금 ────────────────────────────────
function bindTabLock(tabName, btnId, inputId, errorId, lockId, contentId) {
  const btn   = document.getElementById(btnId);
  const input = document.getElementById(inputId);
  if (!btn || !input) return;
  btn.addEventListener('click', () => checkTabPw(inputId, errorId, lockId, contentId, tabName));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') checkTabPw(inputId, errorId, lockId, contentId, tabName);
  });
}

function checkTabPw(inputId, errorId, lockId, contentId, tabName) {
  const input = document.getElementById(inputId);
  const error = document.getElementById(errorId);
  if (input.value === ADMIN_PW) {
    unlockTab(lockId, contentId, tabName);
    input.value = '';
    error.textContent = '';
  } else {
    error.textContent = '비밀번호가 올바르지 않습니다.';
    input.value = '';
    input.focus();
    triggerShake(error);
  }
}

function unlockTab(lockId, contentId, tabName) {
  document.getElementById(lockId).classList.add('hidden');
  document.getElementById(contentId).classList.remove('hidden');
  if (tabName === 'settings') {
    document.getElementById('s-api-key').value     = FIREBASE_CONFIG.apiKey || '';
    document.getElementById('s-auth-domain').value = FIREBASE_CONFIG.authDomain || '';
    document.getElementById('s-project-id').value  = FIREBASE_CONFIG.projectId || '';
  }
}

function lockTab(lockId, contentId, inputId, errorId) {
  document.getElementById(lockId).classList.remove('hidden');
  document.getElementById(contentId).classList.add('hidden');
  const input = document.getElementById(inputId);
  const error = document.getElementById(errorId);
  if (input) input.value = '';
  if (error) error.textContent = '';
}

// ── 헤더 관리자 모달 ──────────────────────────
function initAdminModal() {
  const toggleBtn  = document.getElementById('btn-admin-toggle');
  const overlay    = document.getElementById('admin-modal-overlay');
  const modalPw    = document.getElementById('modal-pw');
  const modalErr   = document.getElementById('modal-pw-error');
  const confirmBtn = document.getElementById('btn-modal-confirm');
  const cancelBtn  = document.getElementById('btn-modal-cancel');

  toggleBtn.addEventListener('click', () => {
    if (isAdminUnlocked) {
      lockAllTabs();
    } else {
      overlay.classList.remove('hidden');
      modalPw.value = '';
      modalErr.textContent = '';
      setTimeout(() => modalPw.focus(), 50);
    }
  });

  confirmBtn.addEventListener('click', confirmAdminModal);
  modalPw.addEventListener('keydown', e => {
    if (e.key === 'Enter') confirmAdminModal();
    if (e.key === 'Escape') closeModal();
  });
  cancelBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });

  function confirmAdminModal() {
    if (modalPw.value === ADMIN_PW) {
      isAdminUnlocked = true;
      unlockAllTabs();
      closeModal();
      showToast('관리자 모드 활성화');
      toggleBtn.textContent = '🔓';
      toggleBtn.classList.add('unlocked');
      toggleBtn.title = '관리자 잠금';
    } else {
      modalErr.textContent = '비밀번호가 올바르지 않습니다.';
      modalPw.value = '';
      modalPw.focus();
      triggerShake(modalErr);
    }
  }

  function closeModal() {
    overlay.classList.add('hidden');
    modalPw.value = '';
    modalErr.textContent = '';
  }
}

function unlockAllTabs() {
  unlockTab('add-lock',      'add-content',      'add');
  unlockTab('log-lock',      'log-content',      'log');
  unlockTab('settings-lock', 'settings-content', 'settings');
}

function lockAllTabs() {
  isAdminUnlocked = false;
  lockTab('add-lock',      'add-content',      'add-pw',   'add-pw-error');
  lockTab('log-lock',      'log-content',      'log-pw',   'log-pw-error');
  lockTab('settings-lock', 'settings-content', 'admin-pw', 'pw-error');
  const toggleBtn = document.getElementById('btn-admin-toggle');
  toggleBtn.textContent = '🔒';
  toggleBtn.classList.remove('unlocked');
  toggleBtn.title = '관리자 모드';
  showToast('관리자 모드 잠금');
}

// ── 렌더링 ────────────────────────────────────
function renderStats() {
  const total   = members.length;
  const inCount = members.filter(m => m.present).length;
  document.getElementById('s-total').textContent = total;
  document.getElementById('s-in').textContent    = inCount;
  document.getElementById('s-out').textContent   = total - inCount;
}

function renderMembers() {
  const list    = document.getElementById('member-list');
  const keyword = document.getElementById('search')?.value.trim().toLowerCase() || '';
  const filtered = members.filter(m => {
    if (filter === 'in'  && !m.present) return false;
    if (filter === 'out' &&  m.present) return false;
    if (keyword && !m.name.toLowerCase().includes(keyword)) return false;
    return true;
  });

  if (!filtered.length) {
    list.innerHTML = `<div class="empty-msg">${members.length === 0 ? '등록된 멤버가 없습니다' : '해당하는 멤버가 없습니다'}</div>`;
    return;
  }

  list.innerHTML = filtered.map(m => `
    <div class="member-card ${m.present ? 'present' : 'absent'}">
      <div class="avatar ${m.present ? 'in' : 'out'}">${initials(m.name)}</div>
      <div class="member-info">
        <div class="member-name">${esc(m.name)}</div>
        <div class="member-phone">${esc(m.phone)}</div>
      </div>
      <span class="badge ${m.present ? 'in' : 'out'}">${m.present ? '출석 중' : '미출석'}</span>
      <div class="card-actions">
        <button id="toggle-${m.id}"
          class="btn-toggle ${m.present ? 'exit' : 'enter'}"
          onclick="window._toggle('${m.id}', ${m.present}, '${esc(m.name)}')">
          ${m.present ? '퇴장' : '입장'}
        </button>
        <button class="btn-delete" onclick="window._delete('${m.id}', '${esc(m.name)}')" title="삭제">×</button>
      </div>
    </div>
  `).join('');
}

function renderLog() {
  const list = document.getElementById('log-list');
  if (!list) return;
  if (!logs.length) { list.innerHTML = '<div class="empty-msg">로그가 없습니다</div>'; return; }
  const actionLabel = { in: '입장', out: '퇴장', registered: '등록', deleted: '삭제' };
  list.innerHTML = logs.slice(0, 100).map(l => {
    const cls = l.action === 'registered' ? 'reg' : l.action === 'deleted' ? 'del' : l.action;
    const ts  = l.ts?.toDate ? l.ts.toDate() : new Date(l.ts || Date.now());
    return `
      <div class="log-item">
        <div class="log-dot ${cls}"></div>
        <div class="log-name">${esc(l.name)}</div>
        <div class="log-action ${cls}">${actionLabel[l.action] || l.action}</div>
        <div class="log-time">${fmtTime(ts)}</div>
      </div>`;
  }).join('');
}

// ── 탭 전환 ──────────────────────────────────
function initTabs() {
  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
}

function switchTab(name) {
  document.querySelectorAll('.tab').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-section').forEach(s =>
    s.classList.toggle('active', s.id === `tab-${name}`));
  if (LOCKED_TABS.includes(name) && !isAdminUnlocked) {
    if (name === 'add')      lockTab('add-lock',      'add-content',      'add-pw',   'add-pw-error');
    if (name === 'log')      lockTab('log-lock',      'log-content',      'log-pw',   'log-pw-error');
    if (name === 'settings') lockTab('settings-lock', 'settings-content', 'admin-pw', 'pw-error');
  }
}

// ── 필터 & 검색 ───────────────────────────────
function initFilters() {
  document.querySelectorAll('.filter').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      filter = btn.dataset.filter;
      renderMembers();
    });
  });
}

function initSearch() {
  document.getElementById('search')?.addEventListener('input', renderMembers);
}

// ── 유틸 ─────────────────────────────────────
function setDateLabel() {
  const days = ['일','월','화','수','목','금','토'];
  const d = new Date();
  document.getElementById('today-label').textContent =
    `${d.getFullYear()}.${p2(d.getMonth()+1)}.${p2(d.getDate())} (${days[d.getDay()]})`;
}

function initials(name) { return name.slice(0, 2); }
function esc(str) {
  return String(str)
    .replace(/&/g,'&amp;').replace(/</g,'&lt;')
    .replace(/>/g,'&gt;').replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}
function p2(n) { return String(n).padStart(2, '0'); }
function fmtTime(d) {
  return `${p2(d.getMonth()+1)}/${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}
function setLoading(btn, loading, text) {
  btn.disabled = loading;
  btn.innerHTML = loading ? `<span class="spinner"></span>${text}` : text;
}
function triggerShake(el) {
  el.style.animation = 'none';
  requestAnimationFrame(() => { el.style.animation = ''; });
}

let toastTimer;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

window._toggle = togglePresent;
window._delete = deleteMember;
