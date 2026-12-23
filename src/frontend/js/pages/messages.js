if (!auth.require()) throw new Error('need login');
auth.renderTopbar(document.getElementById('who'));
auth.applyRoleUi();

const listEl = document.getElementById('messages');
const moreBtn = document.getElementById('btnMore');
const unreadOnlyEl = document.getElementById('unreadOnly');

const TYPES = {
  RESERVE_OK: { text: '预约', cls: 'done' },
  CHECKIN_OK: { text: '核销', cls: 'done' },
  NO_SHOW:    { text: '爽约', cls: 'dead' },
  WAITLIST:   { text: '候补', cls: 'pending' },
  OFFLINE:    { text: '停用', cls: 'warn' },
  CREDIT:     { text: '信用', cls: 'muted' },
  TEAM_UP:    { text: '组局', cls: 'done' },
  APPEAL:     { text: '申诉', cls: 'warn' },
  ACTIVITY:   { text: '活动', cls: 'pending' },
  PAYMENT:    { text: '支付', cls: 'warn' },
  SYSTEM:     { text: '系统', cls: 'muted' }
};

const state = { type: '', unreadOnly: false, page: 1, size: 20, total: 0, loaded: 0 };

function timeText(s) {
  return (s || '').replace('T', ' ').slice(0, 16);
}

function itemHtml(n) {
  const t = TYPES[n.noticeType] || { text: n.noticeType || '其它', cls: 'muted' };
  return `<div class="item msg-item ${n.isRead ? '' : 'unread'}" data-id="${n.noticeId}" data-unread="${n.isRead ? '0' : '1'}">
    <div class="title">
      <span>${ui.esc(n.title)}</span>
      <span class="tag ${t.cls}">${t.text}</span>
    </div>
    <div class="meta">${ui.esc(n.content)}</div>
    <div class="meta">${timeText(n.createdAt)}${n.isRead ? '' : ' · <b>未读</b>'}</div>
  </div>`;
}

async function loadSummary() {
  try {
    const s = await api.get('/notifications/summary', { silent: true });
    document.getElementById('sumTotal').textContent = s.total;
    document.getElementById('sumUnread').textContent = s.unread;
    document.getElementById('sumTeamup').textContent = (s.byType && s.byType.TEAM_UP) || 0;
    document.getElementById('sumAppeal').textContent = (s.byType && s.byType.APPEAL) || 0;
  } catch (e) { /* 概览失败不影响列表 */ }
}

async function loadPage(reset) {
  const targetPage = reset ? 1 : state.page + 1;
  if (reset) {
    state.loaded = 0;
    listEl.innerHTML = ui.skeleton(3);
  }
  const qs = new URLSearchParams({
    page: targetPage, size: state.size, unreadOnly: state.unreadOnly
  });
  if (state.type) qs.set('type', state.type);
  try {
    const page = await api.get('/notifications/page?' + qs.toString(), { silent: true });
    state.page = targetPage;
    state.total = page.total;
    if (reset) listEl.innerHTML = '';
    if (!page.list.length && reset) {
      listEl.innerHTML = ui.empty(state.unreadOnly ? '没有未读消息，全部处理完了'
        : '这个分类下还没有消息');
      moreBtn.style.display = 'none';
      return;
    }
    listEl.insertAdjacentHTML('beforeend', page.list.map(itemHtml).join(''));
    state.loaded += page.list.length;
    moreBtn.style.display = state.loaded < state.total ? '' : 'none';
    moreBtn.textContent = `加载更多（已显示 ${state.loaded}/${state.total}）`;
  } catch (e) {
    if (reset) listEl.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
    else ui.toast('加载更多失败，请重试');
  }
}

/* 点单条 → 标为已读 */
listEl.addEventListener('click', async e => {
  const item = e.target.closest('.msg-item');
  if (!item || item.dataset.unread !== '1') return;
  try {
    await api.post('/notifications/' + item.dataset.id + '/read', null, { silent: true });
    item.dataset.unread = '0';
    item.classList.remove('unread');
    const tag = item.querySelector('.meta b');
    if (tag) tag.remove();
    // 未读数本地减一，避免为了一个已读再拉一次概览
    const unreadEl = document.getElementById('sumUnread');
    unreadEl.textContent = Math.max(0, (parseInt(unreadEl.textContent, 10) || 0) - 1);
  } catch (err) { /* 已提示 */ }
});

/* 分类筛选 */
document.getElementById('chips').addEventListener('click', e => {
  const b = e.target.closest('.chip');
  if (!b) return;
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === b));
  state.type = b.dataset.type || '';
  loadPage(true);
});

unreadOnlyEl.onchange = () => {
  state.unreadOnly = unreadOnlyEl.checked;
  loadPage(true);
};

moreBtn.onclick = () => {
  loadPage(false);
};

document.getElementById('btnReadAll').onclick = async e => {
  e.target.disabled = true;
  try {
    const n = await api.post('/notifications/read-all', null, { silent: true });
    ui.toast(n > 0 ? `已标记 ${n} 条为已读` : '没有未读消息');
    loadSummary();
    loadPage(true);
  } catch (err) {
    ui.toast(err.message || '操作失败');
  } finally {
    e.target.disabled = false;
  }
};

loadSummary();
loadPage(true);
