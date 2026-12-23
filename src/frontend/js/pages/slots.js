if (!auth.require()) throw new Error('need login');
/* 场馆管理员不参与预约，直接送回管理端（服务端同样会拒绝其提交） */
if (!auth.canBook()) location.replace('/pages/admin.html');
auth.renderTopbar(document.getElementById('who'));
auth.applyRoleUi();

const dateEl = document.getElementById('date');
const venueTypeEl = document.getElementById('venueType');
const courtsEl = document.getElementById('courts');
const barEl = document.getElementById('bar');
const pickedEl = document.getElementById('picked');
const btnSubmit = document.getElementById('btnSubmit');
const annBannerEl = document.getElementById('annBanner');
const equipSelEl = document.getElementById('equipSel');
const equipQtyEl = document.getElementById('equipQty');

let venueTypeByName = new Map();
let courtFeeMap = new Map();

/* 幂等令牌：进入页面生成一次，重试沿用；预约成功后重置 */
let clientToken = newToken();
function newToken() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'ct-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}

/* 已选：仅允许同一场地、连续时段 */
let picked = { courtId: null, slots: [] };

const STATUS_TEXT = { FREE: '可约', BOOKED: '已占', RELEASED: '释放中', DISABLED: '停用', LOCKED: '锁定', DEPRECATED: '停用', EXPIRED: '已过' };

/* 我的候补状态，用于在格子上打标记 */
const MY_WAIT = { WAITING: '排队中', NOTIFIED: '待确认' };

async function loadAnnouncements() {
  if (!annBannerEl) return;
  try {
    const data = await api.get('/announcements?limit=5', { silent: true });
    const parts = [];
    (data.todayClosures || []).forEach(c => {
      parts.push(`<div class="notice-banner warn">
        <div class="ntitle">今日停用提醒 · ${ui.esc(c.venueTypeName || '场地')} ${c.courtNo ? ui.esc(c.courtNo) : '（整类）'}</div>
        <div class="nbody">${ui.esc(c.reason)}（${c.startDate} ~ ${c.endDate}）</div>
      </div>`);
    });
    (data.announcements || []).forEach(a => {
      parts.push(`<div class="notice-banner ${a.level === 'WARN' ? 'warn' : ''}">
        <div class="ntitle">${a.pinned ? '【置顶】' : ''}${ui.esc(a.title)}</div>
        <div class="nbody">${ui.esc(a.content)}</div>
      </div>`);
    });
    annBannerEl.innerHTML = parts.join('');
  } catch (e) { /* 公告加载失败不影响主流程 */ }
}

async function loadEquipments() {
  if (!equipSelEl) return;
  try {
    const list = await api.get('/equipments', { silent: true });
    equipSelEl.innerHTML = '<option value="">不借用器材</option>' +
      (list || []).filter(e => e.availableQty > 0).map(e =>
        `<option value="${e.equipmentId}">${ui.esc(e.name)}（余 ${e.availableQty}/${e.totalQty}）</option>`
      ).join('');
  } catch (e) { /* 忽略 */ }
}

(async function init() {
  loadAnnouncements();
  loadEquipments();
  try {
    const types = await api.get('/venue-types');
    venueTypeByName = new Map();
    types.forEach(t => {
      venueTypeByName.set(t.typeName, t);
      const o = document.createElement('option');
      o.value = t.venueTypeId;
      const feeTag = t.feeRequired && Number(t.feePerSlot) > 0
        ? `（¥${Number(t.feePerSlot).toFixed(0)}/场）` : '（免费）';
      o.textContent = t.typeName + feeTag;
      venueTypeEl.appendChild(o);
    });
  } catch (e) { /* 已在 request 层提示 */ }
  load();
})();

async function load() {
  const selectedDate = dateEl.value;
  const qs = new URLSearchParams();
  if (selectedDate) qs.set('date', selectedDate);
  if (venueTypeEl.value) qs.set('venueTypeId', venueTypeEl.value);
  const query = qs.toString();
  courtsEl.innerHTML = ui.skeleton(4);
  try {
    const data = await api.get(query ? '/slots?' + query : '/slots');
    if (!selectedDate) {
      dateEl.min = data.date;
      if (!dateEl.value) dateEl.value = data.date;
    }
    if (dateEl.value === data.date) render(data);
  } catch (e) {
    courtsEl.innerHTML = ui.empty('加载失败：' + (e.message || '未知错误'));
  }
}

function render(data) {
  picked = { courtId: null, slots: [] };
  updateBar();

  if (!data.courts || data.courts.length === 0) {
    courtsEl.innerHTML = ui.empty('该日期暂无可预约场地，可能尚未生成时段（管理员可在管理端生成）');
    return;
  }

  const totalFree = data.courts.reduce(
    (n, c) => n + c.slots.filter(s => s.status === 'FREE').length, 0);
  const dayStat = document.getElementById('dayStat');
  if (dayStat) {
    dayStat.textContent = totalFree > 0
      ? `${data.courts.length} 块场地 · ${totalFree} 个空闲`
      : '当日无可约时段';
  }

  courtFeeMap = new Map();
  courtsEl.innerHTML = data.courts.map(c => {
    const vt = venueTypeByName.get(c.venueTypeName);
    const fee = vt && vt.feeRequired && Number(vt.feePerSlot) > 0 ? Number(vt.feePerSlot) : 0;
    courtFeeMap.set(c.courtId, fee);
    const feeBadge = fee > 0
      ? `<span class="tag warn" style="margin-left:6px">¥${fee.toFixed(0)}/场</span>`
      : `<span class="tag muted" style="margin-left:6px">免费</span>`;
    return `
    <div class="court ${c.closureReason ? 'closed' : ''}">
      ${c.closureReason ? `<div class="court-closed">该场地已停用：${ui.esc(c.closureReason)}</div>` : ''}
      <div class="head">
        <div class="name">${ui.esc(c.venueTypeName)} · ${ui.esc(c.courtNo)}${feeBadge}</div>
        <div class="small muted">空闲 <span class="num" style="font-weight:700;color:var(--ink)">${c.slots.filter(s => s.status === 'FREE').length}</span></div>
      </div>
      <div class="slots">
        ${c.slots.map(s => slotHtml(c.courtId, s)).join('')}
      </div>
    </div>`;
  }).join('');
}

function slotHtml(courtId, s) {
  const free = s.status === 'FREE';
  let cls = free ? 'free' : (s.status === 'BOOKED' ? 'booked' : 'disabled');

  // 候补相关：只在"不可约且可排队"或"我已经排了"时才加角标/交互
  const myWait = s.myWaitStatus;
  const waitable = !free && s.canWait;
  if (s.status === 'BOOKED' && waitable) cls += ' waitable';
  if (myWait === 'NOTIFIED') cls += ' notified';

  const badge = (s.status === 'BOOKED' && s.waitCount > 0)
    ? `<span class="wait-badge" title="当前 ${s.waitCount} 人候补">+${s.waitCount}</span>` : '';

  // 副标题只有一行，位置有限：把我的候补状态做得比通用状态文字更抢眼，
  // 而不是再叠一层绝对定位的角标（46px 高的格子里会压住上一行）。
  const sub = myWait
    ? (myWait === 'NOTIFIED' ? '待确认'
        : (s.myPosition ? '我第' + s.myPosition : (MY_WAIT[myWait] || '排队中')))
    : (STATUS_TEXT[s.status] || s.status);

  return `<div class="slot ${cls}" data-court="${courtId}" data-id="${s.slotId}"
               data-start="${s.startTime}" data-end="${s.endTime}" data-status="${s.status}"
               data-waitable="${waitable ? '1' : '0'}"
               ${waitable ? 'title="点此加入候补"' : ''}>
            ${badge}
            <span class="t">${s.startTime}</span>
            <span class="s${myWait ? ' wait-mark' : ''}">${sub}</span>
          </div>`;
}

/* 点击选择：同场地、连续、最多 6 段 */
courtsEl.addEventListener('click', e => {
  // 先处理候补入口：已占用的格子点了是排队，不是选时段
  const wEl = e.target.closest('.slot.waitable');
  if (wEl) {
    joinWaitlist(Number(wEl.dataset.id), wEl);
    return;
  }

  const el = e.target.closest('.slot.free');
  if (!el) return;

  const courtId = Number(el.dataset.court);
  const slot = {
    slotId: Number(el.dataset.id),
    start: el.dataset.start,
    end: el.dataset.end
  };

  // 换场地则清空重来
  if (picked.courtId !== null && picked.courtId !== courtId) {
    picked = { courtId: null, slots: [] };
  }

  const idx = picked.slots.findIndex(s => s.slotId === slot.slotId);
  if (idx >= 0) {
    picked.slots.splice(idx, 1);
    if (picked.slots.length === 0) picked.courtId = null;
  } else {
    const next = [...picked.slots, slot].sort((a, b) => a.start.localeCompare(b.start));
    if (next.length > 6) {
      ui.toast('一次最多选 6 个连续时段');
      return;
    }
    for (let i = 1; i < next.length; i++) {
      if (next[i - 1].end !== next[i].start) {
        ui.toast('请选择连续的时段');
        return;
      }
    }
    picked.slots = next;
    picked.courtId = courtId;
  }
  markSelected();
  updateBar();
});

function markSelected() {
  const ids = new Set(picked.slots.map(s => s.slotId));
  courtsEl.querySelectorAll('.slot').forEach(el => {
    el.classList.toggle('selected', ids.has(Number(el.dataset.id)));
  });
}

function updateBar() {
  const n = picked.slots.length;
  if (n === 0) {
    barEl.style.display = 'none';
    btnSubmit.disabled = true;
    pickedEl.textContent = '未选择时段';
    return;
  }
  const first = picked.slots[0];
  const last = picked.slots[n - 1];
  const [h1, m1] = first.start.split(':').map(Number);
  const [h2, m2] = last.end.split(':').map(Number);
  const hours = ((h2 * 60 + m2) - (h1 * 60 + m1)) / 60;
  const feePerSlot = courtFeeMap.get(picked.courtId) || 0;
  const totalFee = feePerSlot * n;
  const feeText = totalFee > 0 ? ` · 预计 ¥${totalFee.toFixed(2)}（模拟支付）` : ' · 免费';
  pickedEl.textContent = `已选 ${n} 段：${dateEl.value} ${first.start}-${last.end}（共 ${hours} 小时）${feeText}`;
  barEl.style.display = '';
  btnSubmit.disabled = false;
}

btnSubmit.onclick = async () => {
  if (picked.slots.length === 0) return;
  btnSubmit.disabled = true;
  const body = {
    courtId: picked.courtId,
    slotDate: dateEl.value,
    startTimes: picked.slots.map(s => s.start + ':00'),
    resType: 'LEISURE',
    clientToken
  };
  if (equipSelEl && equipSelEl.value) {
    const qty = Math.max(1, Math.min(5, parseInt(equipQtyEl.value, 10) || 1));
    body.equipmentItems = [{ equipmentId: Number(equipSelEl.value), quantity: qty }];
  }
  try {
    const vo = await api.post('/reservations', body, { silent: true });
    clientToken = newToken();       // 本次已完成，换新令牌
    picked = { courtId: null, slots: [] };
    if (equipSelEl) equipSelEl.value = '';
    if (equipQtyEl) equipQtyEl.value = '1';
    if (vo.needPay || vo.status === 'UNPAID') {
      ui.showMockPay(vo, () => { load(); loadEquipments(); });
    } else {
      ui.showQr(vo);
    }
    load();
    loadEquipments();
  } catch (e) {
    ui.toast(e.message || '预约失败');
    if (e.code === 40901 || e.code === 40902) {
      load();                        // 被抢先：刷新状态
    }
  } finally {
    btnSubmit.disabled = false;
  }
};

document.getElementById('btnQuery').onclick = load;
dateEl.onchange = load;
venueTypeEl.onchange = load;
document.addEventListener('venue-agent-reservation', () => {
  load();
  loadEquipments();
});

/* ==================================================================
   候补：占位提醒，不预占时段
   ------------------------------------------------------------------
   被占用的格子点一下就排队。有人取消时，队首会收到"10 分钟内确认"
   的提醒；超时自动顺延给下一位。所以候补不是"抢到就归我"，这一点
   必须在 toast 里讲清楚，否则用户以为点了就已经占到。
   ================================================================== */

async function joinWaitlist(slotId, el) {
  el.style.pointerEvents = 'none';
  try {
    const vo = await api.post('/waitlist/slots/' + slotId, null, { silent: true });
    ui.toast(`已加入候补，当前第 ${vo.position} 位（前方 ${vo.aheadCount} 人）`);
    load();
  } catch (e) {
    // 60102 = 已在队列里；其余照常提示
    ui.toast(e.message || '加入候补失败');
    el.style.pointerEvents = '';
  }
}

/* 我的候补：轮询有没有变成 NOTIFIED，弹一次确认提示即可 */
let notifiedShown = new Set();
async function pollWaitlist() {
  if (document.hidden) return;
  try {
    const list = await api.get('/waitlist/mine', { silent: true });
    const hot = list.filter(w => w.status === 'NOTIFIED');
    const fresh = hot.find(w => !notifiedShown.has(w.waitlistId));
    if (fresh) {
      notifiedShown.add(fresh.waitlistId);
      const label = `${fresh.venueTypeName || ''} ${fresh.courtNo || ''} ${fresh.slotDate || ''} ${fresh.timeRange || ''}`.trim();
      const ok = await ui.confirm('候补到位，请确认',
        `<b>${ui.esc(label)}</b><br>你排到了队首，需在 <span class="countdown">${
          ui.countdown(fresh.confirmRemainSeconds)}</span> 内确认。<br>
         超时未确认会自动顺延给下一位，且不扣信用分。`);
      if (ok) {
        try {
          const vo = await api.post('/waitlist/' + fresh.waitlistId + '/confirm', null, { silent: true });
          if (vo.needPay || vo.status === 'UNPAID') {
            ui.showMockPay(vo, load);
          } else {
            ui.showQr(vo, '补位成功');
          }
          load();
        } catch (err) {
          ui.toast(err.message || '确认失败，可能已超时');
          load();
        }
      }
      return;
    }
    // 没变化时，若有待确认项就刷新页面上的倒计时观感（轻量：只重载）
    if (hot.length && document.visibilityState === 'visible') {
      // 保持安静，避免每秒刷屏
    }
  } catch (e) { /* 轮询失败静默 */ }
}

setInterval(pollWaitlist, 20000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && picked.slots.length === 0) load();
});
