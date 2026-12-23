if (!auth.require()) throw new Error('need login');
/* 组局面向需求方；场馆管理员回管理端 */
if (!auth.canBook()) location.replace('/pages/admin.html');
auth.renderTopbar(document.getElementById('who'));
auth.applyRoleUi();

const listEl = document.getElementById('teamups');
const mineEl = document.getElementById('mine');
const sportFilter = document.getElementById('sportFilter');
const dateFilter = document.getElementById('dateFilter');
const countHint = document.getElementById('countHint');

const STATUS = {
  RECRUITING: { text: '招募中', cls: 'pending' },
  FORMED:     { text: '已成局', cls: 'done' },
  EXPIRED:    { text: '已流局', cls: 'dead' },
  CANCELLED:  { text: '已取消', cls: 'muted' }
};

function pad(n) { return String(n).padStart(2, '0'); }
function fmtDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function tomorrow() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return fmtDate(d);
}
/** 秒 → "2天3小时" / "3小时12分" / "5分20秒" */
function humanRemain(sec) {
  if (sec === null || sec === undefined) return '-';
  if (sec <= 0) return '已截止';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分 ${sec % 60} 秒`;
}

/* 场地与项目缓存 */
let sports = [];
let venueTypes = [];
let courtOptions = [];
/** venueTypeId → 该类型支持的 sportId 列表（由 venue_type_sport 反查得到） */
let sportOfType = {};
let mineTeamUpMap = new Map();

async function loadOptions() {
  try { sports = await api.get('/sports', { silent: true }); } catch (e) { sports = []; }
  sportFilter.innerHTML = '<option value="">全部运动项目</option>'
    + sports.map(s => `<option value="${s.sportId}">${ui.esc(s.sportName)}</option>`).join('');

  try { venueTypes = await api.get('/venue-types', { silent: true }); } catch (e) { venueTypes = []; }
  courtOptions = [];
  for (const t of venueTypes) {
    try {
      const courts = await api.get('/courts?venueTypeId=' + t.venueTypeId, { silent: true });
      (courts || []).forEach(c => {
        if (c.status === 'AVAILABLE') {
          courtOptions.push({
            value: c.courtId,
            label: `${t.typeName} · ${c.courtNo}`,
            venueTypeId: t.venueTypeId
          });
        }
      });
    } catch (e) { /* 单个类型失败不影响其它 */ }
  }

  /* 哪些场地类型能玩哪些项目（venue_type_sport 多对多）。
     接口没有直接给这个关系，按项目反查场地类型：5 个项目 = 5 次轻量请求，
     换来的是表单里不会出现"篮球场 + 羽毛球"这种现实不存在的组合。 */
  sportOfType = {};
  for (const s of sports) {
    try {
      const types = await api.get('/venue-types?sportId=' + s.sportId, { silent: true });
      (types || []).forEach(t => {
        (sportOfType[t.venueTypeId] = sportOfType[t.venueTypeId] || []).push(s.sportId);
      });
    } catch (e) { /* 忽略，退化成不限制 */ }
  }
}

/** 某场地类型能玩的项目；查不到关系就返回全部（宁可让后端拦，也别把表单卡死） */
function sportsOfVenue(venueTypeId) {
  const ids = sportOfType[venueTypeId];
  if (!ids || !ids.length) return sports;
  return sports.filter(s => ids.indexOf(s.sportId) >= 0);
}

/* ---------------- 列表 ---------------- */

function cardHtml(t, opts) {
  const st = STATUS[t.status] || { text: t.status, cls: 'muted' };
  const pct = t.targetCount ? Math.min(100, Math.round(t.currentCount / t.targetCount * 100)) : 0;
  const place = `${t.venueTypeName || ''} ${t.courtNo || ''}`.trim();
  const head = opts && opts.mine
    ? `<span>${ui.esc(place)}</span>`
    : `<span>${ui.esc(place)} · ${ui.esc(t.sportName || '')}</span>`;

  let ops = `<button class="ghost small" data-members="${t.teamUpId}">查看成员</button>`;
  if (t.status === 'RECRUITING') {
    if (t.mine) {
      ops += `<button class="ghost-danger small" data-cancel="${t.teamUpId}">取消组局</button>`;
    } else if (t.joined) {
      ops += `<button class="ghost-danger small" data-leave="${t.teamUpId}">退出组局</button>`;
    } else {
      ops += `<button class="primary small" data-join="${t.teamUpId}">报名</button>`;
    }
  }
  if (t.status === 'FORMED' && t.reservationId) {
    const needPay = t.reservation && (t.reservation.status === 'UNPAID' || t.reservation.needPay);
    if (needPay) {
      const amt = Number(t.reservation.amount || 0).toFixed(2);
      if (t.mine) {
        ops += `<button class="primary small" data-pay-team="${t.teamUpId}">立即模拟支付（¥${amt}）</button>`;
        ops += `<a class="small" href="/pages/my.html">去我的预约查看</a>`;
      } else {
        ops += `<span class="tag warn">待发起人 ${ui.esc(t.organizerName) || '-'} 完成模拟支付（¥${amt}）</span>`;
      }
    } else {
      if (t.reservation && t.reservation.qrToken) {
        ops += `<button class="small" data-qr-team="${t.teamUpId}">查看核销令牌</button>`;
      }
      if (t.mine) {
        ops += `<a class="small" href="/pages/my.html">已转预约 #${t.reservationId} · 去我的预约看核销码</a>`;
      } else {
        ops += `<span class="small muted">已转预约 #${t.reservationId}（由发起人 ${ui.esc(t.organizerName) || '-'} 登记）</span>`;
      }
    }
  }

  return `<div class="item">
    <div class="title">${head}<span class="tag ${st.cls}">${st.text}</span></div>
    <div class="meta">${t.slotDate || ''} ${t.timeRange || ''} · 发起人 ${ui.esc(t.organizerName) || '-'}
      ${t.mine ? '<span class="tag muted">我发起的</span>' : ''}</div>
    <div class="progress" aria-label="已报名 ${t.currentCount}/${t.targetCount}">
      <i style="width:${pct}%"></i>
    </div>
    <div class="meta">
      <span class="m">${t.currentCount}/${t.targetCount}</span> 人
      ${t.status === 'RECRUITING' ? `· 还差 ${t.remainCount} 人` : ''}
      · 招募截止 ${(t.deadline || '').replace('T', ' ').slice(5, 16)}
      ${t.status === 'RECRUITING' ? `（剩 ${humanRemain(t.deadlineRemainSeconds)}）` : ''}
    </div>
    ${ops ? `<div class="ops">${ops}</div>` : ''}
  </div>`;
}

async function loadList() {
  const qs = new URLSearchParams();
  if (sportFilter.value) qs.set('sportId', sportFilter.value);
  if (dateFilter.value) qs.set('slotDate', dateFilter.value);
  listEl.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/team-ups?' + qs.toString(), { silent: true });
    countHint.textContent = list.length ? `${list.length} 个组局在招人` : '';
    if (!list.length) {
      listEl.innerHTML = ui.empty('这段时间还没有人组局。点上面的「发起组局」，凑够人就自动约上');
      return;
    }
    listEl.innerHTML = list.map(t => cardHtml(t)).join('');
  } catch (e) {
    listEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

async function loadMine() {
  mineEl.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/team-ups/mine', { silent: true });
    if (!list.length) {
      mineTeamUpMap = new Map();
      mineEl.innerHTML = ui.empty('还没有发起或报名过组局');
      return;
    }
    mineTeamUpMap = new Map(list.map(t => [String(t.teamUpId), t]));
    // 进行中的放前面，历史折叠到「展开」
    const active = list.filter(t => t.status === 'RECRUITING');
    const history = list.filter(t => t.status !== 'RECRUITING');
    const shown = active.concat(history.slice(0, 3));
    const rest = history.slice(3);
    mineEl.innerHTML = shown.map(t => cardHtml(t, { mine: true })).join('')
      + (rest.length
        ? `<div class="wait-more"><button class="ghost small" data-more>展开全部 ${history.length} 条历史</button></div>
           <div id="mineRest" hidden>${rest.map(t => cardHtml(t, { mine: true })).join('')}</div>`
        : '');
  } catch (e) {
    mineEl.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

/* ---------------- 发起 ---------------- */

function deadlineOf(date, start) {
  // 默认开场前 2 小时；若已经是过去时间，就取当前时间 +30 分钟
  const startAt = new Date(`${date}T${start}:00`);
  const d = new Date(startAt.getTime() - 2 * 3600 * 1000);
  const now = new Date();
  const chosen = d > now ? d : new Date(now.getTime() + 30 * 60 * 1000);
  return `${chosen.getFullYear()}-${pad(chosen.getMonth() + 1)}-${pad(chosen.getDate())}`
    + `T${pad(chosen.getHours())}:${pad(chosen.getMinutes())}`;
}

document.getElementById('btnNew').onclick = async () => {
  if (!courtOptions.length) await loadOptions();
  if (!courtOptions.length) {
    ui.toast('没有可用场地');
    return;
  }
  const day = dateFilter.value || tomorrow();
  const firstCourt = courtOptions[0];
  const allowSports = firstCourt ? sportsOfVenue(firstCourt.venueTypeId) : sports;
  await ui.form('发起组局',
    '招募期间不占用时段，人齐那一刻才去抢场；抢不到会自动流局并通知所有人。',
    [
      { name: 'courtId', label: '场地', type: 'select', required: true, options: courtOptions },
      { name: 'sportId', label: '运动项目', type: 'select', required: true,
        options: allowSports.map(s => ({ value: s.sportId, label: s.sportName })) },
      { name: 'slotDate', label: '日期', type: 'date', required: true, value: day },
      { name: 'startTime', label: '开始', type: 'time', required: true, value: '18:00' },
      { name: 'endTime', label: '结束', type: 'time', required: true, value: '20:00' },
      { name: 'targetCount', label: '目标人数（含自己）', type: 'number', required: true,
        value: 4, min: 2, max: 20 },
      { name: 'deadline', label: '招募截止', type: 'datetime-local', required: true,
        value: deadlineOf(day, '18:00') }
    ],
    async v => {
      if (v.startTime >= v.endTime) throw new Error('结束时间必须晚于开始时间');
      const body = {
        courtId: Number(v.courtId),
        sportId: Number(v.sportId),
        slotDate: v.slotDate,
        startTime: v.startTime.length === 5 ? v.startTime + ':00' : v.startTime,
        endTime: v.endTime.length === 5 ? v.endTime + ':00' : v.endTime,
        targetCount: Number(v.targetCount),
        deadline: v.deadline.replace('T', ' ') + (v.deadline.length === 16 ? ':00' : '')
      };
      const vo = await api.post('/team-ups', body, { silent: true });
      ui.toast(`已发起，还差 ${vo.remainCount} 人成局`);
      loadList();
      loadMine();
      return vo;
    }, '发起');
};

/* 场地换了就把运动项目收窄到该场地类型支持的几个。
   ui.form 不支持字段回调，所以走 document 上的 change 委托（弹窗挂在 body 下）。 */
document.addEventListener('change', e => {
  const el = e.target;
  if (!el || el.getAttribute('data-f') !== 'courtId') return;
  const opt = courtOptions.find(o => String(o.value) === String(el.value));
  if (!opt) return;
  const allows = sportsOfVenue(opt.venueTypeId);
  const sel = document.querySelector('.mask [data-f="sportId"]');
  if (!sel || !allows.length) return;
  const cur = sel.value;
  sel.innerHTML = allows.map(s => `<option value="${s.sportId}">${ui.esc(s.sportName)}</option>`).join('');
  if (allows.some(s => String(s.sportId) === String(cur))) sel.value = cur;
});

/* ---------------- 报名 / 取消 ---------------- */

async function showMembers(teamUpId) {
  try {
    const d = await api.get(`/team-ups/${teamUpId}`, { silent: true });
    const members = d.members || [];
    const html = members.length
      ? members.map((m, idx) => `<div class="member-row">
          <span>${idx + 1}. ${ui.esc(m.userName || ('用户 #' + m.userId))} ${m.userId === d.organizerId ? '<span class="tag done">发起人</span>' : ''}</span>
          <span class="xs muted">${(m.joinedAt || '').replace('T', ' ').slice(5, 16)}</span>
        </div>`).join('')
      : ui.empty('暂无成员信息');
    ui.infoModal(`成员名单（${d.currentCount}/${d.targetCount}）`, html);
  } catch (err) {
    ui.toast(err.message || '加载成员失败');
  }
}

async function leaveTeamUp(teamUpId) {
  const ok = await ui.confirm('退出组局', '退出后名额会释放给其他同学，确定退出吗？');
  if (!ok) return;
  try {
    await api.post(`/team-ups/${teamUpId}/leave`, null);
    ui.toast('已退出组局');
    loadList();
    loadMine();
  } catch (err) { /* 已提示 */ }
}

listEl.addEventListener('click', async e => {
  const membersId = e.target.getAttribute('data-members');
  if (membersId) { showMembers(membersId); return; }
  const leaveId = e.target.getAttribute('data-leave');
  if (leaveId) { leaveTeamUp(leaveId); return; }

  const joinId = e.target.getAttribute('data-join');
  const cancelId = e.target.getAttribute('data-cancel');

  if (joinId) {
    e.target.disabled = true;
    try {
      const r = await api.post(`/team-ups/${joinId}/join`, null, { silent: true });
      if (r.formed) {
        if (r.reservation && (r.reservation.needPay || r.reservation.status === 'UNPAID')) {
          ui.toast(`人齐了！已锁定收费场地（预约 #${r.reservationId}），等待发起人完成模拟支付后生效`);
        } else if (r.reservation && (r.reservation.qrToken || r.reservation.qrImage)) {
          ui.showQr(r.reservation, '组局成功，已转为正式预约');
        } else {
          ui.toast(`人齐了，已转成正式预约 #${r.reservationId}`);
        }
      } else if (r.status === 'EXPIRED') {
        ui.toast(r.message || '人满了但场地被抢，组局已流局');
      } else {
        ui.toast(r.message || '报名成功');
      }
      loadList();
      loadMine();
    } catch (err) {
      ui.toast(err.message || '报名失败');
    } finally {
      e.target.disabled = false;
    }
  }

  if (cancelId) {
    const ok = await ui.confirm('取消组局', '取消后所有已报名的人都会收到通知，且不可恢复。');
    if (!ok) return;
    try {
      await api.del('/team-ups/' + cancelId);
      ui.toast('已取消');
      loadList();
      loadMine();
    } catch (err) { /* 已提示 */ }
  }
});

mineEl.addEventListener('click', async e => {
  const membersId = e.target.getAttribute('data-members');
  if (membersId) { showMembers(membersId); return; }
  const leaveId = e.target.getAttribute('data-leave');
  if (leaveId) { leaveTeamUp(leaveId); return; }
  const payTeamId = e.target.getAttribute('data-pay-team');
  if (payTeamId) {
    const t = mineTeamUpMap.get(payTeamId);
    if (t && t.reservation) {
      await ui.showMockPay(t.reservation, () => loadMine());
    }
    return;
  }
  const qrTeamId = e.target.getAttribute('data-qr-team');
  if (qrTeamId) {
    const t = mineTeamUpMap.get(qrTeamId);
    if (t && t.reservation) {
      ui.showQr(t.reservation, '核销令牌');
    }
    return;
  }
  const cancelId = e.target.getAttribute('data-cancel');
  if (cancelId) {
    const ok = await ui.confirm('取消组局', '取消后所有已报名的人都会收到通知，且不可恢复。');
    if (!ok) return;
    try {
      await api.del('/team-ups/' + cancelId);
      ui.toast('已取消');
      loadList();
      loadMine();
    } catch (err) { /* 已提示 */ }
    return;
  }
  const joinId = e.target.getAttribute('data-join');
  if (joinId) {
    try {
      const r = await api.post(`/team-ups/${joinId}/join`, null, { silent: true });
      if (r.formed) {
        if (r.reservation && (r.reservation.needPay || r.reservation.status === 'UNPAID')) {
          ui.toast(`人齐了！已锁定收费场地（预约 #${r.reservationId}），等待发起人完成模拟支付后生效`);
        } else if (r.reservation && (r.reservation.qrToken || r.reservation.qrImage)) {
          ui.showQr(r.reservation, '组局成功，已转为正式预约');
        } else {
          ui.toast(r.message || `人齐了，已转成正式预约 #${r.reservationId}`);
        }
      } else {
        ui.toast(r.message || '报名成功');
      }
      loadList();
      loadMine();
    } catch (err) {
      ui.toast(err.message || '报名失败');
    }
    return;
  }
  if (e.target.hasAttribute('data-more')) {
    const rest = document.getElementById('mineRest');
    if (rest) rest.hidden = false;
    e.target.parentElement.remove();
  }
});

document.getElementById('btnClear').onclick = () => {
  dateFilter.value = '';
  loadList();
};
sportFilter.onchange = loadList;
dateFilter.onchange = loadList;

(async () => {
  await loadOptions();
  /* 默认不限日期：广场的语义是"看看有什么局能加入"，后端已经只返回
     "招募中且未截止"的，前端再锁死成某一天就会出现
     "明明有人组局、广场却空着"的观感。想按天筛再自己选日期。 */
  dateFilter.value = '';
  loadList();
  loadMine();
})();
