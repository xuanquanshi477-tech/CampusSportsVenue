if (!auth.require()) throw new Error('need login');
/* "我的预约/信用/消息"是需求方视角，场馆管理员没有预约，回管理端 */
if (!auth.canBook()) location.replace('/pages/admin.html');
auth.renderTopbar(document.getElementById('who'));
auth.applyRoleUi();

const listEl = document.getElementById('list');
const creditsEl = document.getElementById('credits');
const noticesEl = document.getElementById('notices');
const statusFilter = document.getElementById('statusFilter');
let reservationMap = new Map();

const STATUS = {
  UNPAID:    { text: '待支付', cls: 'warn' },
  PENDING:   { text: '待核销', cls: 'pending' },
  CHECKED_IN:{ text: '已核销', cls: 'done' },
  COMPLETED: { text: '已完成', cls: 'done' },
  CANCELLED: { text: '已取消', cls: 'muted' },
  NO_SHOW:   { text: '爽约',   cls: 'dead' },
  RELEASED:  { text: '已释放', cls: 'dead' }
};

const PAY_STATUS_TEXT = {
  FREE: '免费',
  UNPAID: '待支付',
  PAID: '已模拟支付',
  REFUNDED: '已模拟退款',
  CLOSED: '支付关闭'
};

const LOAN_STATUS = {
  RESERVED:  { text: '待领用', cls: 'pending' },
  BORROWED:  { text: '借用中', cls: 'warn' },
  RETURNED:  { text: '已归还', cls: 'done' },
  CANCELLED: { text: '已取消', cls: 'muted' }
};

const EVENTS = {
  ON_TIME: '按时核销', CANCEL: '主动取消', NO_SHOW: '爽约', APPEAL: '申诉补回'
};

async function loadAll() {
  loadHead();
  loadMyStats();
  loadReservations();
  loadEquipLoans();
  loadPayOrders();
  loadWaitlist();
  loadCredits();
  loadAppeals();
  loadNotices();
}

async function loadMyStats() {
  const el = document.getElementById('myStats');
  if (!el) return;
  try {
    const s = await api.get('/auth/my-stats', { silent: true });
    const rate = (s.checkinRate === null || s.checkinRate === undefined)
      ? '-' : (Number(s.checkinRate) * 100).toFixed(0) + '%';
    el.innerHTML = `
      <div><div class="k">累计预约</div><div class="v num">${s.totalReservations} 次</div></div>
      <div><div class="k">按时核销率</div><div class="v num">${rate}</div></div>
      <div><div class="k">最常去场地</div><div class="v">${ui.esc(s.favoriteVenueType || '暂无')}</div></div>
      <div><div class="k">累计模拟消费</div><div class="v num">¥${Number(s.totalPaidAmount || 0).toFixed(2)}</div></div>
      <div><div class="k">器材借用</div><div class="v num">${s.equipmentLoanCount || 0} 次</div></div>`;
  } catch (e) { el.innerHTML = ''; }
}

async function loadHead() {
  try {
    const me = await api.get('/auth/me');
    document.getElementById('credit').textContent = me.creditScore;
    document.getElementById('accStatus').textContent =
      me.accountStatus === 'NORMAL' ? '正常' : (me.accountStatus === 'LIMITED' ? '受限（信用不足）' : me.accountStatus);
    // 顶栏信息同步刷新
    sessionStorage.setItem('user', JSON.stringify({
      ...auth.user(), name: me.name, creditScore: me.creditScore, role: me.role
    }));
    auth.renderTopbar(document.getElementById('who'));
  } catch (e) { /* ignore */ }
  try {
    const n = await api.get('/notifications/unread-count');
    document.getElementById('unread').textContent = n;
  } catch (e) { /* ignore */ }
}

async function loadReservations() {
  const qs = new URLSearchParams({ page: '1', size: '20' });
  if (statusFilter.value) qs.set('status', statusFilter.value);
  listEl.innerHTML = ui.skeleton(3);
  try {
    const page = await api.get('/reservations/mine?' + qs.toString());
    if (!page.list.length) {
      reservationMap = new Map();
      listEl.innerHTML = ui.empty('还没有预约，去<a href="/pages/slots.html">查空场</a>约一个吧');
      return;
    }
    reservationMap = new Map(page.list.map(r => [String(r.reservationId), r]));
    listEl.innerHTML = page.list.map(r => {
      const st = STATUS[r.status] || { text: r.status, cls: 'muted' };
      const place = (r.venueTypeName || r.courtNo)
        ? `${r.venueTypeName || ''} ${r.courtNo || ''}`
        : '（场地信息随预约释放）';
      const when = r.slotDate
        ? `${r.slotDate} ${r.timeRange || ''}`
        : '时段已释放';
      const amt = Number(r.amount || 0);
      const payDesc = amt > 0
        ? `¥${amt.toFixed(2)}（${PAY_STATUS_TEXT[r.payStatus] || r.payStatus || ''}）`
        : '免费';
      const deadlineLine = r.status === 'UNPAID'
        ? `支付截止：<span class="m">${(r.payDeadline || '-').replace('T', ' ').slice(0, 16)}</span>（逾期自动释放，不扣分）`
        : `核销截止：<span class="m">${(r.checkinDeadline || '-').replace('T', ' ').slice(0, 16)}</span>`;
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(place)}</span>
          <span class="tag ${st.cls}">${ui.esc(st.text)}</span>
        </div>
        <div class="meta"><span class="m">${ui.esc(when)}</span> · ${ui.esc(r.resType || '')} · ${ui.esc(payDesc)} · 预约号 #<span class="m">${r.reservationId}</span></div>
        <div class="meta">${deadlineLine}</div>
        <div class="ops">
          ${r.status === 'UNPAID' ? `<button class="primary" data-pay-id="${r.reservationId}">立即模拟支付</button>` : ''}
          ${r.canCancel ? `<button class="ghost-danger" data-cancel="${r.reservationId}">取消预约</button>` : ''}
          ${r.status === 'PENDING' && r.qrToken ? `<button data-qr-id="${r.reservationId}" data-qr="${ui.esc(r.qrToken)}">查看核销令牌</button>` : ''}
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    listEl.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

/* ---------------- 我的候补 ----------------
   候补是"占位提醒"而不是"预占时段"：看到 NOTIFIED 才算轮到我，
   且只有 confirmRemainSeconds 内点确认才算数。列表里把剩余时间摆出来，
   是因为这个数字在页面停留时也在走，光靠站内消息容易错过。 */
const WAIT_STATUS = {
  WAITING: { text: '排队中', cls: 'pending' },
  NOTIFIED: { text: '待确认', cls: 'warn' },
  CONFIRMED: { text: '已确认', cls: 'done' },
  EXPIRED: { text: '已过期', cls: 'dead' },
  CANCELLED: { text: '已退出', cls: 'muted' }
};

function waitItemHtml(w) {
  const st = WAIT_STATUS[w.status] || { text: w.status, cls: 'muted' };
  const place = `${w.venueTypeName || ''} ${w.courtNo || ''}`.trim() || '（场地信息已失效）';
  const when = w.slotDate ? `${w.slotDate} ${w.timeRange || ''}` : '';
  const isHot = w.status === 'NOTIFIED';
  const posHtml = (w.status === 'WAITING' || isHot) && w.position
    ? `<div class="wait-pos ${isHot ? 'warn' : ''}">${w.position}<small>${isHot ? '待确认' : '排位'}</small></div>`
    : `<div class="wait-pos" style="color:var(--ink-3)">—</div>`;
  const cd = isHot && w.confirmRemainSeconds > 0
    ? `<div class="meta">请在 <span class="countdown" data-wl="${w.waitlistId}">${
        ui.countdown(w.confirmRemainSeconds)}</span> 内确认，超时顺延下一位</div>` : '';
  return `<div class="item wait-item" data-wait="${w.waitlistId}" data-remain="${
      w.confirmRemainSeconds || 0}" data-status="${w.status}">
    <div class="left-bar">
      ${posHtml}
      <div style="flex:1;min-width:0">
        <div class="title"><span>${ui.esc(place)}</span><span class="tag ${st.cls}">${ui.esc(st.text)}</span></div>
        <div class="meta">${ui.esc(when)}</div>
        ${cd}
        <div class="ops">
          ${isHot ? `<button class="primary small" data-confirm="${w.waitlistId}">立即确认</button>` : ''}
          ${(w.status === 'WAITING' || isHot)
            ? `<button class="ghost-danger small" data-leave="${w.waitlistId}">退出候补</button>` : ''}
        </div>
      </div>
    </div>
  </div>`;
}

async function loadWaitlist() {
  const waitEl = document.getElementById('waitlist');
  const hintEl = document.getElementById('waitHint');
  waitEl.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/waitlist/mine', { silent: true });
    const active = list.filter(w => w.status === 'WAITING' || w.status === 'NOTIFIED');
    const history = list.filter(w => w.status !== 'WAITING' && w.status !== 'NOTIFIED');
    hintEl.textContent = active.length ? `${active.length} 项进行中` : '';

    if (!list.length) {
      waitEl.innerHTML = ui.empty('还没有排过队。查空场时点已占用的时段就能加入候补');
      return;
    }
    // 进行中的全部展示；历史只露最近 3 条。排过几十次之后，一堆"已退出"
    // 会把真正要处理的那条"待确认"挤到看不见。
    const shown = active.concat(history.slice(0, 3));
    const rest = history.slice(3);
    waitEl.innerHTML = shown.map(waitItemHtml).join('')
      + (rest.length
        ? `<div class="wait-more"><button class="ghost small" data-more>
             展开全部 ${history.length} 条历史
           </button></div>
           <div id="waitRest" hidden>${rest.map(waitItemHtml).join('')}</div>`
        : '');
  } catch (e) {
    waitEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

/* 倒计时：按 data-remain 每秒自减，归零后不再动（真实过期由后端定时任务判定） */
setInterval(() => {
  document.querySelectorAll('[data-wl]').forEach(el => {
    const item = el.closest('[data-wait]');
    if (!item) return;
    let left = parseInt(item.dataset.remain, 10) - 1;
    item.dataset.remain = Math.max(0, left);
    if (left >= 0) el.textContent = ui.countdown(left);
    if (left === 0) el.textContent = '0:00';
  });
}, 1000);

async function loadCredits() {
  creditsEl.innerHTML = ui.skeleton(2);
  try {
    const data = await api.get('/credits/mine?page=1&size=10');
    const rows = data.records.list;
    if (!rows.length) {
      creditsEl.innerHTML = ui.empty('暂无信用流水');
      return;
    }
    creditsEl.innerHTML = `<table class="plain">
      <thead><tr><th>时间</th><th>事件</th><th class="num">变动</th><th class="num">余额</th></tr></thead>
      <tbody>${rows.map(x => `<tr>
        <td>${(x.createdAt || '').replace('T', ' ').slice(5, 16)}</td>
        <td>${EVENTS[x.eventType] || x.eventType}</td>
        <td class="num" style="color:${x.changeValue >= 0 ? 'var(--ok)' : 'var(--danger)'}">
          ${x.changeValue > 0 ? '+' : ''}${x.changeValue}</td>
        <td class="num">${x.balanceAfter}</td>
      </tr>`).join('')}</tbody></table>`;
  } catch (e) {
    creditsEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

/* ---------------- 信用申诉 ----------------
   只能对扣分流水申诉，一次判罚一次机会；提交后由体育部处理，
   通过会补一条 APPEAL 正向流水，原扣分记录保留。 */
const APPEAL_STATUS = {
  PENDING:  { text: '待处理', cls: 'pending' },
  APPROVED: { text: '已通过', cls: 'done' },
  REJECTED: { text: '已驳回', cls: 'dead' }
};
const appealableEl = document.getElementById('appealable');
const appealListEl = document.getElementById('appealList');

async function loadAppeals() {
  appealableEl.innerHTML = ui.skeleton(1);
  appealListEl.innerHTML = ui.skeleton(1);
  try {
    const rows = await api.get('/appeals/appealable', { silent: true });
    if (!rows.length) {
      appealableEl.innerHTML = ui.empty('没有可申诉的扣分记录');
    } else {
      appealableEl.innerHTML = rows.map(r => `<div class="appeal-row">
        <div class="grow">
          <div class="title"><span>${EVENTS[r.eventType] || r.eventType}</span>
            <span class="tag dead">${r.changeValue} 分</span></div>
          <div class="meta">${(r.createdAt || '').replace('T', ' ').slice(0, 16)}
            · 变动后余额 <span class="m">${r.balanceAfter}</span></div>
        </div>
        <button class="small" data-appeal="${r.creditId}">申诉</button>
      </div>`).join('');
    }
  } catch (e) {
    appealableEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }

  try {
    const list = await api.get('/appeals/mine', { silent: true });
    if (!list.length) {
      appealListEl.innerHTML = ui.empty('还没有提交过申诉');
      return;
    }
    appealListEl.innerHTML = list.slice(0, 5).map(a => {
      const st = APPEAL_STATUS[a.status] || { text: a.status, cls: 'muted' };
      return `<div class="appeal-row">
        <div class="grow">
          <div class="title"><span>${ui.esc(a.reason)}</span><span class="tag ${st.cls}">${st.text}</span></div>
          <div class="meta">提交于 ${(a.createdAt || '').replace('T', ' ').slice(0, 16)}
            · 被申诉：${EVENTS[a.creditEvent] || a.creditEvent || '-'} ${a.creditChangeValue || ''} 分</div>
          ${a.handlerRemark ? `<div class="meta">处理意见：${ui.esc(a.handlerRemark)}</div>` : ''}
          ${a.handledAt ? `<div class="meta">处理时间：${(a.handledAt || '').replace('T', ' ').slice(0, 16)}</div>` : ''}
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    appealListEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

appealableEl.addEventListener('click', async e => {
  const creditId = e.target.getAttribute('data-appeal');
  if (!creditId) return;
  await ui.form('提交信用申诉',
    '请说明当天发生了什么、有什么可以核实的依据。体育部会据此复核，理由写清楚通过率更高。',
    [
      { name: 'reason', label: '申诉理由', type: 'textarea', required: true, rows: 4,
        placeholder: '如：当天暴雨红色预警，学校封路，附辅导员证明',
        hint: '10~500 字，一次判罚只有一次申诉机会' }
    ],
    async v => {
      const reason = (v.reason || '').trim();
      if (reason.length < 10) throw new Error('申诉理由至少 10 个字，写清楚一点更有说服力');
      await api.post('/appeals', { creditId: Number(creditId), reason }, { silent: true });
      ui.toast('申诉已提交，结果会通过站内消息通知你');
      loadAppeals();
      loadNotices();
      return true;
    }, '提交申诉');
});

async function loadNotices() {
  noticesEl.innerHTML = ui.skeleton(3);
  try {
    const list = await api.get('/notifications?limit=10');
    if (!list.length) {
      noticesEl.innerHTML = ui.empty('暂无消息');
      return;
    }
    noticesEl.innerHTML = list.map(n => {
      const unread = !n.isRead;
      return `<div class="item" data-notice="${n.noticeId}" data-unread="${unread ? '1' : '0'}"
                   ${unread ? 'style="cursor:pointer" title="点击标为已读"' : ''}>
        <div class="title"><span>${ui.esc(n.title)}</span>
          ${unread ? '<span class="tag pending">未读</span>' : ''}</div>
        <div class="meta">${ui.esc(n.content)}</div>
        <div class="meta">${(n.createdAt || '').replace('T', ' ').slice(0, 16)}</div>
      </div>`;
    }).join('');
  } catch (e) {
    noticesEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

/* 点单条消息标为已读 */
noticesEl.addEventListener('click', async e => {
  const item = e.target.closest('.item[data-notice]');
  if (!item || item.dataset.unread !== '1') return;
  try {
    await api.post('/notifications/' + item.dataset.notice + '/read', null);
    item.dataset.unread = '0';
    item.removeAttribute('style');
    item.removeAttribute('title');
    const tag = item.querySelector('.tag');
    if (tag) tag.remove();
    const unreadEl = document.getElementById('unread');
    unreadEl.textContent = Math.max(0, (parseInt(unreadEl.textContent, 10) || 0) - 1);
  } catch (err) { /* 已由 request 层提示 */ }
});

/* 全部标为已读 */
document.getElementById('btnReadAll').onclick = async e => {
  e.target.disabled = true;
  try {
    const n = await api.post('/notifications/read-all', null);
    ui.toast(n > 0 ? `已标记 ${n} 条为已读` : '没有未读消息');
    document.getElementById('unread').textContent = 0;
    loadNotices();
  } catch (err) { /* 已提示 */ } finally {
    e.target.disabled = false;
  }
};

listEl.addEventListener('click', async e => {
  const payId = e.target.getAttribute('data-pay-id');
  const cancelId = e.target.getAttribute('data-cancel');
  const qrId = e.target.getAttribute('data-qr-id');
  const qrToken = e.target.getAttribute('data-qr');

  if (payId) {
    const res = reservationMap.get(payId);
    if (res) {
      await ui.showMockPay(res, () => loadAll());
    }
    return;
  }

  if (cancelId) {
    const res = reservationMap.get(cancelId);
    const refundHint = res && res.payStatus === 'PAID'
      ? '取消后时段立即释放，已支付费用将自动原路模拟退款，且不扣信用分。'
      : '取消后时段会立即释放，主动取消不扣信用分。';
    const ok = await ui.confirm('取消预约', refundHint);
    if (!ok) return;
    try {
      await api.del('/reservations/' + cancelId);
      ui.toast(res && res.payStatus === 'PAID' ? '已取消并自动模拟退款' : '已取消');
      loadAll();
    } catch (err) { /* 已提示 */ }
  }

  if (qrId || qrToken) {
    const res = (qrId && reservationMap.get(qrId)) || { qrToken };
    ui.showQr(res, '核销令牌');
  }
});

/* ---------------- 我的器材借用 & 模拟支付流水 & 修改密码 ---------------- */
async function loadEquipLoans() {
  const el = document.getElementById('equipLoans');
  if (!el) return;
  el.innerHTML = ui.skeleton(1);
  try {
    const list = await api.get('/equipments/loans/mine?limit=30', { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('还没有借用过器材');
      return;
    }
    el.innerHTML = list.map(l => {
      const st = LOAN_STATUS[l.status] || { text: l.statusText || l.status, cls: 'muted' };
      const rel = l.reservationId ? `关联预约 #${l.reservationId}` : '独立借用';
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(l.equipmentName)} × ${l.quantity}</span>
          <span class="tag ${st.cls}">${st.text}</span>
        </div>
        <div class="meta">${rel} · 登记于 ${(l.createdAt || '').replace('T', ' ').slice(0, 16)}
          ${l.returnedAt ? ` · 归还 ${(l.returnedAt || '').replace('T', ' ').slice(5, 16)}` : ''}</div>
        ${l.status === 'RESERVED' ? `<div class="ops"><button class="ghost-danger small" data-cancel-loan="${l.loanId}">取消借用</button></div>` : ''}
      </div>`;
    }).join('');
  } catch (e) {
    el.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

document.getElementById('equipLoans').addEventListener('click', async e => {
  const id = e.target.getAttribute('data-cancel-loan');
  if (!id) return;
  const ok = await ui.confirm('取消器材借用', '取消后器材库存会立即释放。');
  if (!ok) return;
  try {
    await api.post(`/equipments/loans/${id}/cancel`, null);
    ui.toast('已取消器材借用');
    loadEquipLoans();
    loadMyStats();
  } catch (err) { /* 已提示 */ }
});

document.getElementById('btnBorrowEquip').onclick = async () => {
  let list = [];
  try { list = await api.get('/equipments', { silent: true }); } catch (e) { /* ignore */ }
  const avail = (list || []).filter(x => x.availableQty > 0);
  if (!avail.length) {
    ui.toast('暂无可借器材');
    return;
  }
  await ui.form('借用体育器材',
    '凭校园卡在前台免费领用，用完请及时归还。',
    [
      { name: 'equipmentId', label: '器材', type: 'select', required: true,
        options: avail.map(x => ({ value: x.equipmentId, label: `${x.name}（剩余 ${x.availableQty}/${x.totalQty}）` })) },
      { name: 'quantity', label: '数量', type: 'number', required: true, value: 1, min: 1, max: 5 }
    ],
    async v => {
      await api.post('/equipments/borrow',
        { equipmentId: Number(v.equipmentId), quantity: Number(v.quantity) }, { silent: true });
      ui.toast('器材预借成功，请到前台凭校园卡领用');
      loadEquipLoans();
      loadMyStats();
      loadNotices();
      return true;
    }, '确认借用');
};

async function loadPayOrders() {
  const el = document.getElementById('payOrders');
  if (!el) return;
  el.innerHTML = ui.skeleton(1);
  try {
    const list = await api.get('/payments/mine?limit=30', { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('暂无模拟支付记录（收费场地预约后会生成记录）');
      return;
    }
    el.innerHTML = `<table class="plain">
      <thead><tr><th>单号 / 场地</th><th class="num">金额</th><th>方式</th><th>状态</th><th>备注 / 时间</th></tr></thead>
      <tbody>${list.map(p => `<tr>
        <td><span class="m">${ui.esc(p.orderNo)}</span><br><span class="xs muted">${ui.esc(p.venueTypeName || '')} ${ui.esc(p.courtNo || '')} ${p.slotDate || ''}</span></td>
        <td class="num">¥${Number(p.amount || 0).toFixed(2)}</td>
        <td class="small">${ui.esc(p.channelText || '-')}</td>
        <td><span class="tag ${p.status === 'PAID' ? 'done' : (p.status === 'UNPAID' ? 'warn' : 'muted')}">${ui.esc(p.statusText || p.status)}</span></td>
        <td class="xs muted">${ui.esc(p.refundReason || (p.paidAt || p.createdAt || '').replace('T', ' ').slice(0, 16))}</td>
      </tr>`).join('')}</tbody></table>`;
  } catch (e) {
    el.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

document.getElementById('btnPwd').onclick = async () => {
  await ui.form('修改登录密码',
    '演示账号初始密码均为 123456，修改后下次登录请使用新密码。',
    [
      { name: 'oldPassword', label: '原密码', type: 'password', required: true },
      { name: 'newPassword', label: '新密码', type: 'password', required: true, hint: '6~32 位字符' },
      { name: 'confirmPassword', label: '确认新密码', type: 'password', required: true }
    ],
    async v => {
      if (v.newPassword.length < 6 || v.newPassword.length > 32) {
        throw new Error('新密码长度需在 6~32 位之间');
      }
      if (v.newPassword !== v.confirmPassword) {
        throw new Error('两次输入的新密码不一致');
      }
      await api.post('/auth/change-password',
        { oldPassword: v.oldPassword, newPassword: v.newPassword }, { silent: true });
      ui.toast('密码已修改，正在跳转登录页，请用新密码重新登录');
      setTimeout(() => {
        sessionStorage.clear();
        location.href = '/login.html';
      }, 900);
      return true;
    }, '确认修改');
};

statusFilter.onchange = loadReservations;
document.getElementById('btnRefresh').onclick = loadAll;

/* 候补操作：确认补位 / 退出队列 */
document.getElementById('waitlist').addEventListener('click', async e => {
  const confirmId = e.target.getAttribute('data-confirm');
  const leaveId = e.target.getAttribute('data-leave');
  if (confirmId) {
    e.target.disabled = true;
    try {
      const vo = await api.post('/waitlist/' + confirmId + '/confirm', null, { silent: true });
      if (vo.needPay || vo.status === 'UNPAID') {
        await ui.showMockPay(vo, () => loadAll());
      } else {
        ui.showQr(vo, '补位成功');
      }
      loadAll();
    } catch (err) {
      ui.toast(err.message || '确认失败，可能已超时');
      loadAll();
    } finally {
      e.target.disabled = false;
    }
  }
  if (leaveId) {
    const ok = await ui.confirm('退出候补', '退出后需重新排队，队伍不会为你保留位置。');
    if (!ok) return;
    try {
      await api.del('/waitlist/' + leaveId);
      ui.toast('已退出候补');
      loadAll();
    } catch (err) { /* 已提示 */ }
  }
  if (e.target.hasAttribute('data-more')) {
    const rest = document.getElementById('waitRest');
    if (rest) rest.hidden = false;
    e.target.parentElement.remove();
  }
});

document.addEventListener('venue-agent-reservation', loadAll);
loadAll();
