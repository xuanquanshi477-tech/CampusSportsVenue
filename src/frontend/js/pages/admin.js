if (!auth.require()) throw new Error('need login');
auth.renderTopbar(document.getElementById('who'));
auth.applyRoleUi();

/* ==================================================================
   工具
   ================================================================== */
function fmt(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function todayStr() { return fmt(new Date()); }
function addDays(s, n) {
  const d = new Date(s + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return fmt(d);
}
function pct(v, digits = 1) {
  return v === null || v === undefined ? '-' : (v * 100).toFixed(digits) + '%';
}
function showResult(el, ok, text) {
  el.style.display = '';
  el.textContent = text;
  el.className = 'op-result ' + (ok ? 'ok' : 'fail');
}

const TYPE_TEXT = {
  TEACHING: '教学', TEAM_TRAINING: '代表队训练', CLUB: '社团活动',
  LEISURE: '日常锻炼', ACTIVITY: '大型活动'
};
const CLOSURE_STATUS = { ACTIVE: { text: '停用中', cls: 'warn' }, CLOSED: { text: '已结束', cls: 'muted' } };

/* 场馆类型缓存：多处下拉都要用 */
let venueTypes = [];
async function ensureTypes() {
  if (venueTypes.length) return venueTypes;
  try {
    venueTypes = await api.get('/venue-types');
  } catch (e) {
    venueTypes = [];
  }
  return venueTypes;
}
function typeOptions() {
  return venueTypes.map(t => ({ value: t.venueTypeId, label: t.typeName }));
}

let allCourts = [];
async function courtsOf(venueTypeId) {
  try {
    const list = await api.get('/courts?venueTypeId=' + venueTypeId, { silent: true });
    return list || [];
  } catch (e) {
    return [];
  }
}

/* ==================================================================
   非管理员：只显示提示
   ================================================================== */
function denyAccess() {
  const u = auth.user();
  document.getElementById('myRole').textContent = (window.ROLE_TEXT && ROLE_TEXT[u.role]) || u.role;
  document.getElementById('noPerm').style.display = '';
  document.getElementById('adminWrap').style.display = 'none';
}

/* ==================================================================
   标签切换
   ================================================================== */
const loaded = new Set();
const TAB_LOADERS = {
  ops: loadPendingCheckins,
  venue: loadVenueAdmin,
  equipment: loadEquipmentAdmin,
  closure: loadClosures,
  plan: loadPlans,
  activity: loadActivities,
  appeal: loadAppeals,
  rule: loadRules,
  stat: loadStat,
  audit: loadAudit
};

function switchTab(name) {
  const targetBtn = document.querySelector(`#tabs button[data-tab="${name}"]`);
  if (!targetBtn || targetBtn.style.display === 'none') return;
  document.querySelectorAll('#tabs button').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === name);
  });
  document.querySelectorAll('.tab-pane').forEach(p => {
    p.classList.toggle('on', p.dataset.pane === name);
  });
  // 懒加载：加载成功才记入 loaded；若某次请求失败，切回该页签会自动重试
  if (!loaded.has(name) && TAB_LOADERS[name]) {
    loaded.add(name);
    Promise.resolve(TAB_LOADERS[name]()).catch(() => loaded.delete(name));
  }
}

document.getElementById('tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (b) switchTab(b.dataset.tab);
});

/* ==================================================================
   运维：生成时段 / 释放收尾 / 现场核销
   ================================================================== */
function bootOps() {
  document.getElementById('btnGenerate').onclick = async e => {
    const el = document.getElementById('genResult');
    e.target.disabled = true;
    showResult(el, true, '生成中…');
    try {
      const r = await api.post('/admin/slots/generate', null);
      showResult(el, true,
        `计划 ${r.planned} 条，新增 ${r.inserted} 条，跳过 ${r.skipped} 条（已存在）`);
    } catch (err) {
      showResult(el, false, err.message || '生成失败');
    } finally {
      e.target.disabled = false;
    }
  };

  document.getElementById('btnRelease').onclick = async e => {
    const el = document.getElementById('relResult');
    e.target.disabled = true;
    showResult(el, true, '执行中…');
    try {
      const r = await api.post('/admin/jobs/release', null);
      showResult(el, true,
        `待支付超时释放 ${r.unpaidReleased || 0} 条；扫描 ${r.scanned} 条核销超时，释放 ${r.released} 条，收尾 ${r.completed} 条`);
      loadPendingCheckins();
    } catch (err) {
      showResult(el, false, err.message || '执行失败');
    } finally {
      e.target.disabled = false;
    }
  };

  /* 现场核销：令牌 + 可选备注，失败原因如实显示 */
  const qrEl = document.getElementById('qrToken');
  const remarkEl = document.getElementById('qrRemark');
  const manualEl = document.getElementById('manualResult');
  document.getElementById('btnManual').onclick = async e => {
    const qrToken = qrEl.value.trim();
    const remark = remarkEl.value.trim();
    if (!qrToken) {
      showResult(manualEl, false, '请先粘贴二维码令牌');
      qrEl.focus();
      return;
    }
    e.target.disabled = true;
    showResult(manualEl, true, '核销中…');
    try {
      const r = await api.post('/checkin/manual',
        { qrToken: qrToken, remark: remark || null }, { silent: true });
      const when = (r.checkinTime || '').replace('T', ' ');
      showResult(manualEl, true,
        `预约 #${r.reservationId} 已核销 · ${when} · 信用 ${r.creditScoreAfter}（+${r.addedScore}）` +
        (r.remark ? `｜备注：${r.remark}` : ''));
      qrEl.value = '';
      remarkEl.value = '';
      loadPendingCheckins();
    } catch (err) {
      showResult(manualEl, false, err.message || '核销失败');
    } finally {
      e.target.disabled = false;
    }
  };

  /* 今日待核销看板 */
  const pdEl = document.getElementById('pendingDate');
  const pkEl = document.getElementById('pendingKw');
  if (pdEl) pdEl.value = todayStr();
  const reloadBtn = document.getElementById('btnReloadPending');
  if (reloadBtn) reloadBtn.onclick = loadPendingCheckins;
  if (pdEl) pdEl.onchange = loadPendingCheckins;
  if (pkEl) pkEl.onkeydown = e => { if (e.key === 'Enter') loadPendingCheckins(); };
  const pendingListEl = document.getElementById('pendingList');
  if (pendingListEl) {
    pendingListEl.addEventListener('click', async e => {
      const token = e.target.getAttribute('data-quick-checkin');
      if (!token) return;
      e.target.disabled = true;
      try {
        const r = await api.post('/checkin/manual',
          { qrToken: token, remark: '现场待核销看板一键核销' }, { silent: true });
        ui.toast(`预约 #${r.reservationId} 已核销（+${r.addedScore} 信用分）`);
        loadPendingCheckins();
      } catch (err) {
        ui.toast(err.message || '核销失败');
        e.target.disabled = false;
      }
    });
  }
}

async function loadPendingCheckins() {
  const el = document.getElementById('pendingList');
  if (!el) return;
  const pd = document.getElementById('pendingDate');
  const pk = document.getElementById('pendingKw');
  const qs = new URLSearchParams();
  if (pd && pd.value) qs.set('date', pd.value);
  if (pk && pk.value.trim()) qs.set('keyword', pk.value.trim());
  el.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/checkin/pending?' + qs.toString(), { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('该日暂无待核销预约');
      return;
    }
    el.innerHTML = list.map(p => {
      const amt = Number(p.amount || 0);
      const feeTag = amt > 0 ? ` · <span class="tag done">已付 ¥${amt.toFixed(0)}</span>` : '';
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(p.userName)}（${ui.esc(p.userAccount || '')}） · ${ui.esc(p.venueTypeName || '')} ${ui.esc(p.courtNo || '')}</span>
          <span class="tag pending">待核销</span>
        </div>
        <div class="meta"><span class="m">${p.slotDate || ''} ${p.timeRange || ''}</span> · 截止 <span class="m">${(p.checkinDeadline || '').replace('T', ' ').slice(5, 16)}</span> · 预约 #${p.reservationId}${feeTag}</div>
        <div class="ops">
          <button class="primary small" data-quick-checkin="${ui.esc(p.qrToken)}">一键核销</button>
          <span class="xs muted m">${ui.esc(p.qrToken)}</span>
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    el.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

/* ==================================================================
   场地停用
   ================================================================== */
async function loadClosures() {
  const el = document.getElementById('closureList');
  el.innerHTML = ui.skeleton(3);
  try {
    const list = await api.get('/closures?limit=100');
    if (!list.length) {
      el.innerHTML = ui.empty('还没有停用记录。雨雪天关场地时从这里新建');
      return;
    }
    // 停用中/未开始的永远全列；已结束的只留最近 5 条。
    // 反复建停用之后列表会攒到几十条，"还在停用"的那几条不能被历史压到看不见。
    const live = list.filter(c => c.status === 'ACTIVE' || c.status === 'PENDING');
    const done = list.filter(c => c.status !== 'ACTIVE' && c.status !== 'PENDING');
    const shown = live.concat(done.slice(0, 5));
    const rest = done.slice(5);
    const itemHtml = c => {
      const st = CLOSURE_STATUS[c.status] || { text: c.status, cls: 'muted' };
      const place = c.courtId
        ? `${c.venueTypeName || ''} · ${c.courtNo || ('#' + c.courtId)}`
        : `${c.venueTypeName || ''} · 整类场地`;
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(place)}</span>
          <span class="tag ${st.cls}">${ui.esc(st.text)}</span>
        </div>
        <div class="meta"><span class="m">${ui.esc(c.startDate)} ~ ${ui.esc(c.endDate)}</span> · ${ui.esc(c.reason)}</div>
        <div class="ops">
          ${c.status === 'ACTIVE'
            ? `<button class="ghost-danger small" data-close="${c.closureId}">提前恢复</button>` : ''}
        </div>
      </div>`;
    };
    el.innerHTML = shown.map(itemHtml).join('')
      + (rest.length
        ? `<div class="wait-more"><button class="ghost small" data-more-closure>
             展开全部 ${list.length} 条记录
           </button></div>
           <div id="closureRest" hidden>${rest.map(itemHtml).join('')}</div>`
        : '');
  } catch (e) {
    loaded.delete('closure');
    el.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

document.getElementById('closureList').addEventListener('click', async e => {
  if (e.target.hasAttribute('data-more-closure')) {
    const rest = document.getElementById('closureRest');
    if (rest) rest.hidden = false;
    e.target.parentElement.remove();
    return;
  }
  const id = e.target.getAttribute('data-close');
  if (!id) return;
  const ok = await ui.confirm('提前恢复场地',
    '会恢复今天及以后的空闲时段。已作废的时段（原预约人已收到通知）不会恢复，需另行处理。');
  if (!ok) return;
  try {
    const n = await api.post('/closures/' + id + '/close', null);
    ui.toast(`已恢复 ${n} 个时段`);
    loadClosures();
  } catch (err) { /* 已提示 */ }
});

document.getElementById('btnNewClosure').onclick = async () => {
  await ensureTypes();
  const r = await ui.form('新建场地停用',
    '停用期间该范围不可预约。存在已占用时段时，默认释放并通知本人。',
    [
      { name: 'venueTypeId', label: '场地类型', type: 'select', options: typeOptions(), required: true },
      { name: 'courtId', label: '指定场地', type: 'select', required: false,
        options: [{ value: '', label: '整类场地停用（推荐雨天）' }],
        hint: '选"整类场地"会把该类型下所有场地一起关掉' },
      { name: 'startDate', label: '开始日期', type: 'date', value: todayStr(), required: true },
      { name: 'endDate', label: '结束日期', type: 'date', value: todayStr(), required: true },
      { name: 'reason', label: '停用原因', type: 'text', required: true,
        placeholder: '如：连续降雨，室外场地湿滑', hint: '会写进通知正文，请写清楚' },
      { name: 'conflictPolicy', label: '已有预约的处理', type: 'select',
        options: [
          { value: 'RELEASE', label: '自动释放并通知（不扣信用分）' },
          { value: 'REJECT', label: '有冲突就整笔拒绝' }
        ],
        required: true },
      { name: 'notifyUsers', label: '通知受影响用户', type: 'checkbox', value: true,
        hint: '发站内消息告知已释放，不影响信用分' }
    ],
    async v => {
      // 场地列表要跟着场地类型走，动态填进第二个下拉
      const body = {
        venueTypeId: Number(v.venueTypeId),
        courtId: v.courtId ? Number(v.courtId) : null,
        startDate: v.startDate,
        endDate: v.endDate,
        reason: v.reason,
        conflictPolicy: v.conflictPolicy,
        notifyUsers: v.notifyUsers
      };
      const res = await api.post('/closures', body, { silent: true });
      ui.toast(`停用完成：停用 ${res.disabledSlots} 格 / 作废 ${res.deprecatedSlots} 格 / ` +
        `释放 ${res.releasedReservations} 笔 / 影响 ${res.affectedUsers} 人`);
      loaded.delete('closure');
      loadClosures();
      return res;
    }, '确认停用');
};

/* 场地类型变化时刷新"指定场地"下拉 */
document.addEventListener('change', async e => {
  if (e.target.getAttribute('data-f') !== 'venueTypeId') return;
  const mask = e.target.closest('.mask');
  if (!mask) return;
  const courtSel = mask.querySelector('[data-f="courtId"]');
  if (!courtSel) return;
  const list = await courtsOf(e.target.value);
  courtSel.innerHTML = '<option value="">不指定（停用=整类场地 / 征用=该类型全部场地）</option>' +
    list.map(c => `<option value="${c.courtId}">${ui.esc(c.courtNo)}（${c.status === 'AVAILABLE' ? '可用' : ui.esc(c.status)}）</option>`).join('');
});

/* ==================================================================
   周期计划
   ================================================================== */
const WEEK_TEXT = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

async function loadPlans() {
  const el = document.getElementById('planList');
  el.innerHTML = ui.skeleton(3);
  try {
    const all = auth.isSportsAdmin();
    const list = await api.get('/plans?limit=50' + (all ? '&all=true' : ''));
    if (!list.length) {
      el.innerHTML = ui.empty(all ? '还没有周期计划' : '你还没有提交过周期计划');
      return;
    }
    el.innerHTML = list.map(p => {
      const st = p.status === 'ACTIVE'
        ? { text: '生效中', cls: 'done' } : { text: '已取消', cls: 'muted' };
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(p.venueTypeName || '')} · ${ui.esc(p.planTypeText || p.planType)} · ${ui.esc(p.dayOfWeekText)} ${ui.esc(p.timeRange)}</span>
          <span class="tag ${st.cls}">${st.text}</span>
        </div>
        <div class="meta">${ui.esc(p.term)} · 生效 <span class="m">${ui.esc(p.effectiveFrom)} ~ ${ui.esc(p.effectiveTo)}</span>
          · 计划号 #<span class="m">${p.planId}</span></div>
        <div class="ops">
          ${p.status === 'ACTIVE'
            ? `<button class="ghost-danger small" data-cancel="${p.planId}">取消计划</button>` : ''}
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    loaded.delete('plan');
    el.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

document.getElementById('planList').addEventListener('click', async e => {
  const id = e.target.getAttribute('data-cancel');
  if (!id) return;
  const ok = await ui.confirm('取消周期计划',
    '会一并释放该计划下所有<b>待核销</b>的预约。已核销的不回收（人已经到场用了）。');
  if (!ok) return;
  try {
    const n = await api.post('/plans/' + id + '/cancel', null);
    ui.toast(`已取消，释放 ${n} 笔预约`);
    loadPlans();
  } catch (err) { /* 已提示 */ }
});

document.getElementById('btnNewPlan').onclick = async () => {
  await ensureTypes();
  const r = await ui.form('新建周期计划',
    '按周展开：从生效开始日期起，每个指定星期几自动排定。<br>每一周只占一片场地，冲突的周自动跳过。',
    [
      { name: 'venueTypeId', label: '场地类型', type: 'select', options: typeOptions(), required: true },
      { name: 'planType', label: '计划类型', type: 'select', required: true,
        options: [
          { value: 'TEACHING', label: '教学' },
          { value: 'TEAM_TRAINING', label: '代表队训练' }
        ],
        hint: '社团与日常锻炼按次预约，不能长期占用' },
      { name: 'dayOfWeek', label: '星期几', type: 'select', required: true,
        options: [1, 2, 3, 4, 5, 6, 7].map(d => ({ value: d, label: WEEK_TEXT[d] })) },
      { name: 'startTime', label: '开始时间', type: 'time', value: '16:00', required: true },
      { name: 'endTime', label: '结束时间', type: 'time', value: '17:00', required: true,
        hint: '需与场地类型的时段网格对齐（演示数据 60 分钟/格，08:00–22:00），单次不超过 6 小时' },
      { name: 'term', label: '学期', type: 'text', value: '2026 秋季学期', required: true },
      { name: 'effectiveFrom', label: '生效开始日期', type: 'date', value: todayStr(), required: true },
      { name: 'effectiveTo', label: '生效结束日期', type: 'date', value: addDays(todayStr(), 90), required: true },
      { name: 'generateNow', label: '提交时立即展开', type: 'checkbox', value: true,
        hint: '立即按周生成预约（推荐；不勾则只落计划）' }
    ],
    async v => {
      const body = {
        venueTypeId: Number(v.venueTypeId),
        planType: v.planType,
        dayOfWeek: Number(v.dayOfWeek),
        startTime: v.startTime.length === 5 ? v.startTime + ':00' : v.startTime,
        endTime: v.endTime.length === 5 ? v.endTime + ':00' : v.endTime,
        term: v.term,
        effectiveFrom: v.effectiveFrom,
        effectiveTo: v.effectiveTo,
        generateNow: v.generateNow
      };
      const res = await api.post('/plans', body, { silent: true });
      renderPlanResult(res);
      loaded.delete('plan');
      loadPlans();
      return res;
    }, '提交');
};

function renderPlanResult(res) {
  const el = document.getElementById('planResult');
  el.style.display = '';
  if (res.duplicate) {
    el.className = 'op-result ok';
    el.innerHTML = `该计划已存在（#${res.planId}），未重复创建。${res.generated ? `本次新增 ${res.generated} 条。` : ''}`;
    return;
  }
  el.className = 'op-result ' + (res.skipped > 0 ? 'fail' : 'ok');
  el.innerHTML = `计划 #${res.planId} 已创建：生成 <b>${res.generated}</b> 条，跳过 <b>${res.skipped}</b> 条`
    + (res.skipDetails && res.skipDetails.length
      ? `<div class="skip-list">${res.skipDetails.map(s =>
          `<div>${ui.esc(s.date)} ${ui.esc(s.weekday)} · ${ui.esc(s.reason)}</div>`).join('')}</div>`
      : '');
}

/* ==================================================================
   规则调参
   ================================================================== */
async function loadRules() {
  const rulesEl = document.getElementById('rules');
  const cfgsEl = document.getElementById('configs');
  rulesEl.innerHTML = ui.skeleton(2);
  cfgsEl.innerHTML = ui.skeleton(2);

  try {
    const rules = await api.get('/admin/config/priority-rules');
    rulesEl.innerHTML = `<table class="plain rule-table">
      <thead><tr>
        <th>预约类型</th><th class="num">优先级</th><th class="num">配额上限</th>
        <th>时段窗口</th><th>启用</th><th></th>
      </tr></thead>
      <tbody>${rules.map(r => `<tr data-type="${ui.esc(r.resType)}">
        <td>${ui.esc(TYPE_TEXT[r.resType] || r.resType)}<br><span class="xs muted num">${ui.esc(r.resType)}</span></td>
        <td class="num"><input type="number" data-k="priority" min="0" max="100" value="${r.priority ?? 0}"></td>
        <td class="num"><input type="number" data-k="quotaRatio" min="0" max="1" step="0.05"
              value="${r.quotaRatio ?? 0}"></td>
        <td><input type="text" data-k="timeWindow" style="width:116px" placeholder="如 16:00-22:00"
              value="${ui.esc(r.timeWindow || '')}"></td>
        <td><input type="checkbox" data-k="enabled" ${r.enabled === 1 ? 'checked' : ''}></td>
        <td><button class="small primary" data-save="${ui.esc(r.resType)}">保存</button></td>
      </tr>`).join('')}</tbody></table>
      <div class="small muted" style="margin-top:10px">
        配额 1.00 = 不限额；取消勾选「启用」将立即暂停该类型的新增预约。
        <br>「时段窗口」支持填 <code>HH:mm-HH:mm</code>（如 <code>16:00-22:00</code>）以限制该类型的可预约时间段；留空表示全时段不限。
      </div>`;
  } catch (e) {
    loaded.delete('rule');
    rulesEl.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }

  try {
    const list = await api.get('/admin/config/sys-configs');
    const LABEL = {
      'checkin.timeout.minutes': '核销超时（分钟）',
      'checkin.early.minutes': '最早提前核销（分钟）',
      'waitlist.confirm.minutes': '候补确认窗口（分钟）',
      'payment.timeout.minutes': '待支付锁场超时（分钟）',
      'credit.limit.threshold': '信用分下限（低于则受限）'
    };
    cfgsEl.innerHTML = list.length ? `<table class="plain rule-table">
      <thead><tr><th>参数</th><th>值</th><th>说明</th><th></th></tr></thead>
      <tbody>${list.map(c => `<tr data-key="${ui.esc(c.configKey)}">
        <td>${ui.esc(LABEL[c.configKey] || c.configKey)}<br><span class="xs muted num">${ui.esc(c.configKey)}</span></td>
        <td><input type="number" data-v value="${ui.esc(c.configValue ?? '')}"></td>
        <td class="small muted">${ui.esc(c.description || '')}</td>
        <td><button class="small primary" data-csave="${ui.esc(c.configKey)}">保存</button></td>
      </tr>`).join('')}</tbody></table>` : ui.empty('没有可调参数');
  } catch (e) {
    loaded.delete('rule');
    cfgsEl.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

document.getElementById('rules').addEventListener('click', async e => {
  const type = e.target.getAttribute('data-save');
  if (!type) return;
  const tr = e.target.closest('tr');
  const val = k => tr.querySelector(`[data-k="${k}"]`);
  const body = {
    resType: type,
    priority: Number(val('priority').value),
    quotaRatio: Number(val('quotaRatio').value),
    timeWindow: val('timeWindow').value.trim() || null,
    enabled: val('enabled').checked ? 1 : 0
  };
  e.target.disabled = true;
  try {
    await api.put('/admin/config/priority-rules', body, { silent: true });
    ui.toast(`${TYPE_TEXT[type] || type} 规则已更新`);
  } catch (err) {
    ui.toast(err.message || '保存失败');
  } finally {
    e.target.disabled = false;
  }
});

document.getElementById('configs').addEventListener('click', async e => {
  const key = e.target.getAttribute('data-csave');
  if (!key) return;
  const tr = e.target.closest('tr');
  const value = tr.querySelector('[data-v]').value.trim();
  e.target.disabled = true;
  try {
    const applied = await api.put('/admin/config/sys-configs', { [key]: value }, { silent: true });
    ui.toast(`${key} 已更新为 ${applied[key]}`);
  } catch (err) {
    ui.toast(err.message || '保存失败');
  } finally {
    e.target.disabled = false;
  }
});

/* ==================================================================
   统计分析
   ================================================================== */
const fromEl = document.getElementById('from');
const toEl = document.getElementById('to');
const statTypeEl = document.getElementById('statType');

async function bootStat() {
  fromEl.value = addDays(todayStr(), -30);
  toEl.value = addDays(todayStr(), 6);
  await ensureTypes();
  statTypeEl.innerHTML = '<option value="">全部场地</option>' +
    venueTypes.map(t => `<option value="${t.venueTypeId}">${ui.esc(t.typeName)}</option>`).join('');

  document.getElementById('btnStat').onclick = loadStat;
  document.getElementById('btnExport').onclick = async e => {
    const qs = new URLSearchParams({ from: fromEl.value, to: toEl.value });
    if (statTypeEl.value) qs.set('venueTypeId', statTypeEl.value);
    e.target.disabled = true;
    e.target.textContent = '导出中…';
    try {
      const name = await api.download('/stats/export?' + qs.toString(),
        `预约台账_${fromEl.value}_${toEl.value}.xlsx`);
      ui.toast('已下载 ' + name);
    } catch (err) {
      // api.download 内部已提示，这里只在不是用户取消时补一句
    } finally {
      e.target.disabled = false;
      e.target.textContent = '导出 Excel';
    }
  };
}

async function loadStat() {
  const qs = new URLSearchParams({ from: fromEl.value, to: toEl.value });
  if (statTypeEl.value) qs.set('venueTypeId', statTypeEl.value);
  const q = qs.toString();

  document.getElementById('util').innerHTML = ui.skeleton(3);
  document.getElementById('heat').innerHTML = ui.skeleton(2);
  document.getElementById('demand').innerHTML = ui.skeleton(2);
  document.getElementById('noshows').innerHTML = ui.skeleton(2);

  const [ov, ut, hm, ds, ns] = await Promise.allSettled([
    api.get('/stats/overview?' + q),
    api.get('/stats/utilization?' + q),
    api.get('/stats/heatmap?' + q),
    api.get('/stats/demand-structure?' + qsForRange()),
    api.get('/stats/no-show-ranking?' + qsForRange() + '&minTotal=3&limit=30')
  ]);

  /* 概览 */
  const overviewEl = document.getElementById('overview');
  if (ov.status === 'fulfilled') {
    const v = ov.value;
    const cell = (label, val) => `<div class="grow"><div class="small muted">${label}</div>
      <div class="num" style="font-size:28px;font-weight:700;letter-spacing:-.03em">${val}</div></div>`;
    overviewEl.innerHTML = cell('预约数', v.reservationCount) +
      cell('已核销', v.checkedInCount) + cell('核销率', pct(v.checkinRate));
  } else {
    overviewEl.innerHTML = ui.empty('概览加载失败');
  }

  /* 利用率 */
  const utilEl = document.getElementById('util');
  if (ut.status === 'fulfilled') {
    const v = ut.value;
    if (!v.items || !v.items.length) {
      utilEl.innerHTML = ui.empty('该区间还没有时段数据，先到"运维"生成时段');
    } else {
      utilEl.innerHTML = `<table class="plain">
        <thead><tr>
          <th>场地类型</th><th class="num">时段</th><th class="num">已约</th>
          <th class="num">已核销</th><th class="num">账面</th><th class="num">真实</th>
        </tr></thead>
        <tbody>${v.items.map(i => `<tr>
            <td>${ui.esc(i.venueTypeName)}</td>
            <td class="num">${i.slotTotal}</td>
            <td class="num">${i.bookedSlots}</td>
            <td class="num">${i.checkedSlots}</td>
            <td class="num">${pct(i.bookedRatio)}</td>
            <td class="num">${pct(i.realRatio)}</td>
          </tr>`).join('')}
        </tbody></table>
        <div class="small muted" style="margin-top:10px">
          合计：账面 ${pct(v.bookedRatio, 2)}，真实 ${pct(v.realRatio, 2)}。${ui.esc(v.gapInterpretation)}。
        </div>
        <div class="small muted">两个比率的差值就是"约了没来"，这是本系统要治理的核心指标。</div>`;
    }
  } else {
    utilEl.innerHTML = ui.empty('利用率加载失败：' + (ut.reason.message || ''));
  }

  /* 热力图 */
  const heatEl = document.getElementById('heat');
  if (hm.status === 'fulfilled') {
    renderHeatmap(heatEl, hm.value);
  } else {
    heatEl.innerHTML = ui.empty('热力图加载失败');
  }

  /* 需求结构 */
  const demandEl = document.getElementById('demand');
  if (ds.status === 'fulfilled') {
    renderDemand(demandEl, ds.value);
  } else {
    demandEl.innerHTML = ui.empty('需求结构加载失败');
  }

  /* 爽约排行 */
  const nsEl = document.getElementById('noshows');
  if (ns.status === 'fulfilled') {
    const list = ns.value;
    nsEl.innerHTML = list.length ? `<table class="plain">
      <thead><tr>
        <th class="num">#</th><th>姓名</th><th>学号/工号</th><th>院系</th>
        <th class="num">预约</th><th class="num">爽约</th><th class="num">爽约率</th>
      </tr></thead>
      <tbody>${list.map((u, i) => `<tr>
        <td class="num">${i + 1}</td>
        <td>${ui.esc(u.name || '-')}</td>
        <td class="num">${ui.esc(u.account || '-')}</td>
        <td>${ui.esc(u.department || '-')}</td>
        <td class="num">${u.total}</td>
        <td class="num" style="color:var(--red);font-weight:700">${u.noShow}</td>
        <td class="num">${pct(u.noShowRate)}</td>
      </tr>`).join('')}</tbody></table>` : ui.empty('该区间没有达到门槛（≥3 次预约）的爽约记录');
  } else {
    nsEl.innerHTML = ui.empty('爽约排行加载失败');
  }

  loadPaymentStats();
}

async function loadPaymentStats() {
  const sumEl = document.getElementById('paySummary');
  const listEl = document.getElementById('payAdminList');
  if (!sumEl || !listEl) return;
  const stEl = document.getElementById('payStatusFilter');
  try {
    const s = await api.get('/payments/summary', { silent: true });
    const cell = (label, val) => `<div class="grow"><div class="small muted">${label}</div>
      <div class="num" style="font-size:24px;font-weight:700">${val}</div></div>`;
    sumEl.innerHTML =
      cell('模拟净营收', '¥' + Number(s.netRevenue || 0).toFixed(2)) +
      cell('已支付笔数', s.paidCount || 0) +
      cell('模拟退款总额', '¥' + Number(s.totalRefundedAmount || 0).toFixed(2)) +
      cell('待支付 / 已关闭', `${s.unpaidCount || 0} / ${s.closedCount || 0}`);
  } catch (e) {
    sumEl.innerHTML = ui.empty('模拟营收加载失败');
  }
  try {
    const qs = new URLSearchParams({ limit: '80' });
    if (stEl && stEl.value) qs.set('status', stEl.value);
    const list = await api.get('/payments/admin?' + qs.toString(), { silent: true });
    if (!list.length) {
      listEl.innerHTML = ui.empty('暂无模拟支付流水');
      return;
    }
    listEl.innerHTML = `<table class="plain">
      <thead><tr><th>单号 / 用户</th><th>场地 / 时段</th><th class="num">金额</th><th>方式</th><th>状态</th><th>时间 / 原因</th></tr></thead>
      <tbody>${list.map(p => `<tr>
        <td><span class="m">${ui.esc(p.orderNo)}</span><br><span class="xs muted">${ui.esc(p.userName || '')}（${ui.esc(p.userAccount || '')}）</span></td>
        <td class="small">${ui.esc(p.venueTypeName || '')} ${ui.esc(p.courtNo || '')}<br><span class="xs muted m">${p.slotDate || ''} ${p.timeRange || ''}</span></td>
        <td class="num">¥${Number(p.amount || 0).toFixed(2)}</td>
        <td class="small">${ui.esc(p.channelText || '-')}</td>
        <td><span class="tag ${p.status === 'PAID' ? 'done' : (p.status === 'UNPAID' ? 'warn' : 'muted')}">${ui.esc(p.statusText || p.status)}</span></td>
        <td class="xs muted">${ui.esc(p.refundReason || (p.paidAt || p.createdAt || '').replace('T', ' ').slice(0, 16))}</td>
      </tr>`).join('')}</tbody></table>`;
  } catch (e) {
    listEl.innerHTML = ui.empty('支付流水加载失败');
  }
}

function qsForRange() {
  return new URLSearchParams({ from: fromEl.value, to: toEl.value }).toString();
}

function renderHeatmap(el, v) {
  if (!v.cells || !v.cells.length) {
    el.innerHTML = ui.empty('该区间没有预约数据');
    return;
  }
  const max = v.maxCount || 0;
  const map = {};
  v.cells.forEach(c => { map[c.dayOfWeek + ':' + c.hour] = c.count; });

  // 5 档色阶：0 留白，其余按 max 等分
  const level = n => {
    if (!n) return '';
    if (!max) return 'lv1';
    const r = n / max;
    if (r <= 0.2) return 'lv1';
    if (r <= 0.4) return 'lv2';
    if (r <= 0.6) return 'lv3';
    if (r <= 0.8) return 'lv4';
    return 'lv5';
  };

  const head = v.hours.map(h => `<th>${String(h).padStart(2, '0')}</th>`).join('');
  const rows = v.weekdays.map(d => {
    const cells = v.hours.map(h => {
      const n = map[d + ':' + h] || 0;
      return `<td class="${level(n)}" title="${WEEK_TEXT[d]} ${String(h).padStart(2, '0')}:00 · ${n} 次">${n}</td>`;
    }).join('');
    return `<tr><th class="rowhead">${WEEK_TEXT[d]}</th>${cells}</tr>`;
  }).join('');

  el.innerHTML = `<div class="heat">
      <table><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>
    </div>
    <div class="heat-legend">
      峰值 <b class="num">${max}</b>
      <span style="margin-left:8px">少</span>
      <i style="background:var(--paper)"></i>
      <i style="background:#D9E8E0"></i>
      <i style="background:#A9CCBA"></i>
      <i style="background:#6DA98D"></i>
      <i style="background:#35775A"></i>
      <i style="background:var(--green)"></i>
      <span>多</span>
    </div>`;
}

function renderDemand(el, v) {
  if (!v.items || !v.items.length) {
    el.innerHTML = ui.empty('无数据');
    return;
  }
  // 需要容纳"占比"和"配额线"，所以横轴按两者的较大值归一
  const maxRatio = Math.max(0.01, ...v.items.map(i => Math.max(i.ratio || 0, i.quotaRatio || 0)));
  el.innerHTML = v.items.map(i => {
    const ratio = i.ratio || 0;
    const quota = i.quotaRatio;
    const over = quota !== null && quota !== undefined && quota < 1 && ratio > quota;
    const w = Math.min(100, (ratio / maxRatio) * 100);
    const qw = quota === null || quota === undefined ? null
      : Math.min(100, (quota / maxRatio) * 100);
    return `<div class="bar-row">
      <div>${i.label || i.resType}
        ${quota !== null && quota !== undefined
          ? `<br><span class="xs muted num">配额 ${(quota * 100).toFixed(0)}%</span>` : ''}</div>
      <div class="bar-track">
        <div class="bar-fill ${over ? 'over' : ''}" style="width:${w}%"></div>
        ${qw !== null ? `<div class="bar-quota" style="left:${qw}%" title="配额上限"></div>` : ''}
      </div>
      <div class="bar-val">${pct(ratio)}</div>
    </div>`;
  }).join('');
}

/* ==================================================================
   迭代三：活动征用 / 申诉处理 / 审计日志
   ================================================================== */

const RES_STATUS = {
  PENDING: '待核销', CHECKED_IN: '已核销', COMPLETED: '已完成',
  CANCELLED: '已取消', NO_SHOW: '爽约', RELEASED: '已释放'
};
const APPEAL_STATUS = {
  PENDING: { text: '待处理', cls: 'pending' },
  APPROVED: { text: '已通过', cls: 'done' },
  REJECTED: { text: '已驳回', cls: 'dead' }
};

/* ---------------- 活动征用 ---------------- */
async function loadActivities() {
  const el = document.getElementById('activityList');
  if (!el) return;
  el.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/activities?limit=50', { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('还没有征用记录。校级活动占场时点右上角「发起征用」');
      return;
    }
    el.innerHTML = list.map(a => `<div class="item">
      <div class="title">
        <span>${ui.esc(a.title || '（未命名活动）')}</span>
        <span class="tag done">${ui.esc(RES_STATUS[a.status] || a.status)}</span>
      </div>
      <div class="meta">${ui.esc(a.venueTypeName || '')} ${ui.esc(a.courtNo || '')} · <span class="m">${ui.esc(a.slotDate || '')} ${ui.esc(a.timeRange || '')}</span>
        · 预约号 #<span class="m">${a.reservationId}</span></div>
      <div class="meta">登记时间 ${(a.createdAt || '').replace('T', ' ').slice(0, 16)}</div>
    </div>`).join('');
  } catch (e) {
    loaded.delete('activity');
    el.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

document.getElementById('btnNewRequisition').onclick = async () => {
  await ensureTypes();
  if (!venueTypes.length) {
    ui.toast('没有可用场地类型');
    return;
  }
  await ui.form('临时活动征用',
    '按「场地 + 日期区间 + 每天时段」整片收走。冲突的个人预约会被释放并通知本人，不扣信用分。',
    [
      { name: 'venueTypeId', label: '场地类型', type: 'select', required: true,
        options: typeOptions() },
      { name: 'courtId', label: '指定场地', type: 'select', required: false,
        options: [{ value: '', label: '不指定（该类型全部可用场地）' }],
        hint: '选中后会跟着上面的场地类型刷新' },
      { name: 'startDate', label: '开始日期', type: 'date', required: true, value: todayStr() },
      { name: 'endDate', label: '结束日期', type: 'date', required: true, value: todayStr() },
      { name: 'startTime', label: '每天开始', type: 'time', required: true, value: '14:00' },
      { name: 'endTime', label: '每天结束', type: 'time', required: true, value: '16:00' },
      { name: 'title', label: '活动名称', type: 'text', required: true,
        placeholder: '如：校运会开幕式', hint: '会写进台账和通知正文' },
      { name: 'notifyUsers', label: '通知被挤掉的预约人', type: 'checkbox', value: true,
        hint: '不通知会挨投诉' }
    ],
    async v => {
      if (v.startTime >= v.endTime) throw new Error('结束时间必须晚于开始时间');
      if (v.endDate < v.startDate) throw new Error('结束日期不能早于开始日期');
      const body = {
        venueTypeId: Number(v.venueTypeId),
        courtId: v.courtId ? Number(v.courtId) : null,
        startDate: v.startDate,
        endDate: v.endDate,
        startTime: v.startTime.length === 5 ? v.startTime + ':00' : v.startTime,
        endTime: v.endTime.length === 5 ? v.endTime + ':00' : v.endTime,
        title: v.title,
        notifyUsers: v.notifyUsers
      };
      const r = await api.post('/activities/requisitions', body, { silent: true });
      ui.toast(r.summary || '征用完成');
      loadActivities();
      return r;
    }, '确认征用');
};

/* ---------------- 申诉处理 ---------------- */
const appealFilterEl = document.getElementById('appealFilter');

async function loadAppeals() {
  const el = document.getElementById('appealList');
  if (!el) return;
  el.innerHTML = ui.skeleton(2);
  const qs = new URLSearchParams({ limit: '100' });
  if (appealFilterEl.value) qs.set('status', appealFilterEl.value);
  try {
    const list = await api.get('/appeals?' + qs.toString(), { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty(appealFilterEl.value === 'PENDING'
        ? '没有待处理的申诉' : '这个筛选下没有记录');
      return;
    }
    el.innerHTML = list.map(a => {
      const st = APPEAL_STATUS[a.status] || { text: a.status, cls: 'muted' };
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(a.userName) || ('用户 #' + a.userId)} · ${a.creditEventText || a.creditEvent || ''}
            ${a.creditChangeValue || ''} 分</span>
          <span class="tag ${st.cls}">${st.text}</span>
        </div>
        <div class="meta">${ui.esc(a.reason)}</div>
        <div class="meta">提交 ${(a.createdAt || '').replace('T', ' ').slice(0, 16)}
          ${a.handledAt ? ` · 处理 ${(a.handledAt || '').replace('T', ' ').slice(0, 16)}` : ''}
          ${a.handlerName ? ` · 处理人 ${ui.esc(a.handlerName)}` : ''}</div>
        ${a.handlerRemark ? `<div class="meta">处理意见：${ui.esc(a.handlerRemark)}</div>` : ''}
        ${a.status === 'PENDING' ? `<div class="ops">
          <button class="primary small" data-approve="${a.appealId}">通过并补分</button>
          <button class="ghost-danger small" data-reject="${a.appealId}">驳回</button>
        </div>` : ''}
      </div>`;
    }).join('');
  } catch (e) {
    loaded.delete('appeal');
    el.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

document.getElementById('btnReloadAppeal').onclick = loadAppeals;
if (appealFilterEl) appealFilterEl.onchange = loadAppeals;

document.getElementById('appealList').addEventListener('click', async e => {
  const approveId = e.target.getAttribute('data-approve');
  const rejectId = e.target.getAttribute('data-reject');
  if (!approveId && !rejectId) return;

  if (approveId) {
    const ok = await ui.confirm('通过申诉', '通过后会立即补回信用分，并通知申诉人。');
    if (!ok) return;
    try {
      const vo = await api.post(`/appeals/${approveId}/handle`,
        { approve: true, remark: '情况属实，予以补回' }, { silent: true });
      ui.toast(`已通过，补回 ${vo.creditChangeValue ? Math.abs(vo.creditChangeValue) : 0} 分`);
      loadAppeals();
    } catch (err) {
      ui.toast(err.message || '处理失败');
    }
    return;
  }

  // 驳回：必须写处理意见，会原样发给申诉人
  await ui.form('驳回申诉',
    '驳回后该判罚不能再申诉。请写清楚为什么不予补回，申诉人会收到这段话。',
    [
      { name: 'remark', label: '处理意见', type: 'textarea', required: true, rows: 3,
        placeholder: '如：当天天气正常，核销记录显示未到场，不予补回' }
    ],
    async v => {
      await api.post(`/appeals/${rejectId}/handle`,
        { approve: false, remark: v.remark }, { silent: true });
      ui.toast('已驳回');
      loadAppeals();
      return true;
    }, '确认驳回');
});

/* ---------------- 审计日志 ---------------- */
const auditTargetEl = document.getElementById('auditTarget');

async function loadAudit() {
  const el = document.getElementById('auditList');
  if (!el) return;
  el.innerHTML = ui.skeleton(2);
  const qs = new URLSearchParams({ limit: '100' });
  if (auditTargetEl.value) qs.set('targetType', auditTargetEl.value);
  try {
    const list = await api.get('/admin/audit-logs?' + qs.toString(), { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('还没有审计记录');
      return;
    }
    el.innerHTML = `<table class="plain">
      <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>变更</th></tr></thead>
      <tbody>${list.map(a => {
        const diffLines = [];
        if (a.beforeValue) diffLines.push('前：' + a.beforeValue);
        if (a.afterValue) diffLines.push('后：' + a.afterValue);
        const diffHtml = diffLines.length
          ? `<details><summary>查看变更</summary><pre class="xs" style="white-space:pre-wrap;margin:4px 0 0">${ui.esc(diffLines.join('\n'))}</pre></details>`
          : '<span class="xs muted">-</span>';
        return `<tr>
          <td class="m">${ui.esc((a.createdAt || '').replace('T', ' ').slice(5, 16))}</td>
          <td>${ui.esc(a.operatorName || ('#' + a.operatorId))}</td>
          <td><span class="tag muted">${ui.esc(a.action)}</span></td>
          <td>${ui.esc(a.targetType)}${
            a.targetId ? `<span class="m"> #${a.targetId}</span>` : '<span class="m"> 批量</span>'
          }</td>
          <td class="small muted" style="max-width:420px;word-break:break-all">${diffHtml}</td>
        </tr>`;
      }).join('')}</tbody></table>`;
  } catch (e) {
    loaded.delete('audit');
    el.innerHTML = ui.empty('加载失败：' + ui.esc(e.message || ''));
  }
}

document.getElementById('btnReloadAudit').onclick = loadAudit;
if (auditTargetEl) auditTargetEl.onchange = loadAudit;

/* ==================================================================
   场地管理（场地类型 / 收费 / 具体场地 / 时段模板 / 公告）
   ================================================================== */
let sportsCache = [];
async function ensureSports() {
  if (sportsCache.length) return sportsCache;
  try { sportsCache = await api.get('/sports', { silent: true }); } catch (e) { sportsCache = []; }
  return sportsCache;
}

async function loadVenueAdmin() {
  await Promise.all([loadVenueTypeTable(), loadTemplatesTable(), loadAdminAnnouncements()]);
}

async function loadVenueTypeTable() {
  const el = document.getElementById('venueTypeList');
  if (!el) return;
  el.innerHTML = ui.skeleton(2);
  try {
    venueTypes = await api.get('/venue-types', { silent: true });
    if (!venueTypes.length) {
      el.innerHTML = ui.empty('暂无场地类型');
      return;
    }
    el.innerHTML = `<table class="plain">
      <thead><tr><th>场地类型</th><th>室内外</th><th class="num">场地数</th><th>模拟收费</th><th>操作</th></tr></thead>
      <tbody>${venueTypes.map(t => `<tr>
        <td><b>${ui.esc(t.typeName)}</b></td>
        <td>${t.indoor === 1 ? '室内' : '室外'}</td>
        <td class="num">${t.courtCount}</td>
        <td>${t.feeRequired === 1
          ? `<span class="tag warn">收费 ¥${Number(t.feePerSlot || 0).toFixed(2)}/场</span>`
          : '<span class="tag muted">免费</span>'}</td>
        <td>
          <button class="small" data-edit-fee="${t.venueTypeId}">改收费</button>
          <button class="small" data-mgr-courts="${t.venueTypeId}" data-tname="${ui.esc(t.typeName)}">管场地</button>
        </td>
      </tr>`).join('')}</tbody></table>`;
  } catch (e) {
    el.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

document.getElementById('venueTypeList').addEventListener('click', async e => {
  const feeId = e.target.getAttribute('data-edit-fee');
  if (feeId) {
    const vt = venueTypes.find(x => String(x.venueTypeId) === String(feeId));
    if (!vt) return;
    await ui.form(`调整收费 · ${vt.typeName}`,
      '开启收费后，预约此场地将走模拟支付流程（教学与活动自动免单）。',
      [
        { name: 'feeRequired', label: '是否收费', type: 'select', required: true,
          value: vt.feeRequired || 0,
          options: [{ value: 0, label: '免费开放' }, { value: 1, label: '启用模拟收费' }] },
        { name: 'feePerSlot', label: '每时段单价（元）', type: 'number', required: true,
          value: Number(vt.feePerSlot || 0), min: 0, max: 99999.99, step: 1,
          hint: '启用模拟收费时单价须大于 0 且不超过 99999.99 元' }
      ],
      async v => {
        const feeReq = Number(v.feeRequired);
        const feeVal = Number(v.feePerSlot);
        if (feeReq === 1 && !(feeVal > 0)) {
          throw new Error('启用模拟收费时，每时段单价必须大于 0');
        }
        await api.put(`/venue-types/${feeId}/fee`,
          { feeRequired: feeReq, feePerSlot: feeVal }, { silent: true });
        ui.toast('收费配置已更新');
        loadVenueTypeTable();
        return true;
      }, '保存');
    return;
  }
  const mgrId = e.target.getAttribute('data-mgr-courts');
  if (mgrId) {
    openCourtManager(mgrId, e.target.getAttribute('data-tname') || '');
  }
});

async function openCourtManager(venueTypeId, typeName) {
  let courts = [];
  try {
    courts = await api.get('/admin/courts?venueTypeId=' + venueTypeId, { silent: true });
  } catch (e) {
    ui.toast('加载场地失败');
    return;
  }
  const stText = { AVAILABLE: '可用', MAINTENANCE: '维护中', DISABLED: '已停用' };
  const html = `
    <div class="row" style="margin-bottom:10px">
      <input id="newCourtNo" class="grow" placeholder="新增场地编号，如 5号场" maxlength="16">
      <button class="primary small" data-add-court="${venueTypeId}">添加场地</button>
    </div>
    ${courts.map(c => `<div class="member-row">
      <span><b>${ui.esc(c.courtNo)}</b> <span class="tag ${c.status === 'AVAILABLE' ? 'done' : 'warn'}">${stText[c.status] || c.status}</span></span>
      <select data-court-status="${c.courtId}" style="height:26px">
        <option value="AVAILABLE" ${c.status === 'AVAILABLE' ? 'selected' : ''}>可用</option>
        <option value="MAINTENANCE" ${c.status === 'MAINTENANCE' ? 'selected' : ''}>维护中</option>
        <option value="DISABLED" ${c.status === 'DISABLED' ? 'selected' : ''}>停用</option>
      </select>
    </div>`).join('')}`;
  const mask = ui.infoModal(`管理具体场地 · ${ui.esc(typeName)}`, html);
  mask.addEventListener('click', async ev => {
    const addTypeId = ev.target.getAttribute('data-add-court');
    if (addTypeId) {
      const inp = mask.querySelector('#newCourtNo');
      const no = inp ? inp.value.trim() : '';
      if (!no) { ui.toast('请填写场地编号'); return; }
      try {
        await api.post(`/venue-types/${addTypeId}/courts`, { courtNo: no }, { silent: true });
        ui.toast('已添加场地 ' + no);
        mask.remove();
        loadVenueTypeTable();
        openCourtManager(venueTypeId, typeName);
      } catch (err) { ui.toast(err.message || '添加失败'); }
    }
  });
  mask.addEventListener('change', async ev => {
    const cid = ev.target.getAttribute('data-court-status');
    if (!cid) return;
    try {
      await api.put(`/courts/${cid}/status`, { status: ev.target.value }, { silent: true });
      ui.toast('场地状态已更新');
    } catch (err) { ui.toast(err.message || '更新失败'); }
  });
}

document.getElementById('btnNewVenueType').onclick = async () => {
  await ensureSports();
  await ui.form('新增场地类型',
    '新增后自动按数量生成对应编号的场地单元，随后配置开放时段模板并生成时段即可预约。',
    [
      { name: 'typeName', label: '场地类型名称', type: 'text', required: true, placeholder: '如：室内排球馆' },
      { name: 'indoor', label: '室内外', type: 'select', required: true, value: 1,
        options: [{ value: 1, label: '室内' }, { value: 0, label: '室外' }] },
      { name: 'courtCount', label: '场地数量', type: 'number', required: true, value: 2, min: 1, max: 99 },
      { name: 'sportId', label: '关联运动项目', type: 'select', required: false,
        options: [{ value: '', label: '暂不关联' }].concat(sportsCache.map(s => ({ value: s.sportId, label: s.sportName }))) },
      { name: 'feeRequired', label: '是否收费', type: 'select', required: true, value: 0,
        options: [{ value: 0, label: '免费开放' }, { value: 1, label: '启用模拟收费' }] },
      { name: 'feePerSlot', label: '每时段单价（元）', type: 'number', required: true, value: 0, min: 0, max: 99999.99, step: 1,
        hint: '启用模拟收费时单价须大于 0 且不超过 99999.99 元' }
    ],
    async v => {
      const feeReq = Number(v.feeRequired);
      const feeVal = Number(v.feePerSlot);
      if (feeReq === 1 && !(feeVal > 0)) {
        throw new Error('启用模拟收费时，每时段单价必须大于 0');
      }
      const body = {
        typeName: v.typeName,
        indoor: Number(v.indoor),
        courtCount: Number(v.courtCount),
        feeRequired: feeReq,
        feePerSlot: feeVal,
        sportIds: v.sportId ? [Number(v.sportId)] : []
      };
      await api.post('/venue-types', body, { silent: true });
      ui.toast('场地类型已新增');
      loadVenueTypeTable();
      return true;
    }, '新增');
};

async function loadTemplatesTable() {
  const el = document.getElementById('templateList');
  if (!el) return;
  el.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/slot-templates', { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('还没有配置开放时段模板');
      return;
    }
    el.innerHTML = `<table class="plain">
      <thead><tr><th>场地类型</th><th class="num">粒度(分)</th><th>开放时间</th><th>生效日期</th><th></th></tr></thead>
      <tbody>${list.map(t => `<tr>
        <td>${ui.esc(t.venueTypeName || ('#' + t.venueTypeId))}</td>
        <td class="num">${t.slotMinutes}</td>
        <td class="m">${(t.openStart || '').slice(0, 5)} - ${(t.openEnd || '').slice(0, 5)}</td>
        <td class="m">${t.validFrom} ~ ${t.validTo}</td>
        <td><button class="ghost-danger small" data-del-tpl="${t.templateId}">删除</button></td>
      </tr>`).join('')}</tbody></table>`;
  } catch (e) {
    el.innerHTML = ui.empty('加载失败：' + (e.message || ''));
  }
}

document.getElementById('templateList').addEventListener('click', async e => {
  const tid = e.target.getAttribute('data-del-tpl');
  if (!tid) return;
  const ok = await ui.confirm('删除时段模板', '删除后不再按该模板生成新时段（已生成的历史时段不受影响）。');
  if (!ok) return;
  try {
    await api.del('/slot-templates/' + tid);
    ui.toast('模板已删除');
    loadTemplatesTable();
  } catch (err) { /* 已提示 */ }
});

document.getElementById('btnNewTemplate').onclick = async () => {
  await ensureTypes();
  await ui.form('新增开放时段模板',
    '开放时长需能被场次粒度整除；同一场地类型在同一日期区间不能有重叠模板。',
    [
      { name: 'venueTypeId', label: '场地类型', type: 'select', required: true, options: typeOptions() },
      { name: 'slotMinutes', label: '每场时长（分钟）', type: 'select', required: true, value: 60,
        options: [{ value: 60, label: '60 分钟' }, { value: 45, label: '45 分钟' }, { value: 30, label: '30 分钟' }] },
      { name: 'openStart', label: '开放开始', type: 'time', required: true, value: '08:00' },
      { name: 'openEnd', label: '开放结束', type: 'time', required: true, value: '22:00' },
      { name: 'validFrom', label: '生效开始日期', type: 'date', required: true, value: todayStr() },
      { name: 'validTo', label: '生效结束日期', type: 'date', required: true, value: addDays(todayStr(), 365) }
    ],
    async v => {
      const body = {
        venueTypeId: Number(v.venueTypeId),
        slotMinutes: Number(v.slotMinutes),
        openStart: v.openStart.length === 5 ? v.openStart + ':00' : v.openStart,
        openEnd: v.openEnd.length === 5 ? v.openEnd + ':00' : v.openEnd,
        validFrom: v.validFrom,
        validTo: v.validTo
      };
      await api.post('/slot-templates', body, { silent: true });
      ui.toast('时段模板已创建，请到「运维」生成可约时段');
      loadTemplatesTable();
      return true;
    }, '保存模板');
};

async function loadAdminAnnouncements() {
  const el = document.getElementById('annAdminList');
  if (!el) return;
  el.innerHTML = ui.skeleton(1);
  try {
    const data = await api.get('/announcements?limit=20', { silent: true });
    const list = data.announcements || [];
    if (!list.length) {
      el.innerHTML = ui.empty('暂无生效中的场馆公告');
      return;
    }
    el.innerHTML = list.map(a => `<div class="item">
      <div class="title">
        <span>${a.pinned ? '【置顶】' : ''}${ui.esc(a.title)}</span>
        <span class="tag ${a.level === 'WARN' ? 'warn' : 'done'}">${a.level === 'WARN' ? '提醒' : '通知'}</span>
      </div>
      <div class="meta">${ui.esc(a.content)}</div>
      <div class="ops">
        <button class="ghost-danger small" data-del-ann="${a.announcementId}">下线公告</button>
      </div>
    </div>`).join('');
  } catch (e) {
    el.innerHTML = ui.empty('加载失败');
  }
}

document.getElementById('annAdminList').addEventListener('click', async e => {
  const id = e.target.getAttribute('data-del-ann');
  if (!id) return;
  const ok = await ui.confirm('下线公告', '下线后「查空场」顶部不再展示该公告。');
  if (!ok) return;
  try {
    await api.del('/announcements/' + id);
    ui.toast('公告已下线');
    loadAdminAnnouncements();
  } catch (err) { /* 已提示 */ }
});

document.getElementById('btnNewAnnouncement').onclick = async () => {
  await ui.form('发布场馆公告',
    '发布后立即在「查空场」页面顶部对全体师生展示。',
    [
      { name: 'title', label: '标题', type: 'text', required: true, placeholder: '如：本周末羽毛球馆灯光检修通知' },
      { name: 'content', label: '正文', type: 'textarea', required: true, rows: 3 },
      { name: 'level', label: '级别', type: 'select', required: true, value: 'INFO',
        options: [{ value: 'INFO', label: '普通通知' }, { value: 'WARN', label: '重要提醒（橙色高亮）' }] },
      { name: 'pinned', label: '置顶展示', type: 'checkbox', value: true, hint: '优先展示在公告栏最上方' }
    ],
    async v => {
      await api.post('/announcements', v, { silent: true });
      ui.toast('公告已发布');
      loadAdminAnnouncements();
      return true;
    }, '发布');
};

/* ==================================================================
   器材借用管理
   ================================================================== */
const LOAN_ST = {
  RESERVED: { text: '待领用', cls: 'pending' },
  BORROWED: { text: '借用中', cls: 'warn' },
  RETURNED: { text: '已归还', cls: 'done' },
  CANCELLED: { text: '已取消', cls: 'muted' }
};

async function loadEquipmentAdmin() {
  await Promise.all([loadEquipStock(), loadAdminLoans()]);
}

async function loadEquipStock() {
  const el = document.getElementById('equipStockList');
  if (!el) return;
  el.innerHTML = ui.skeleton(1);
  try {
    const list = await api.get('/equipments?all=true', { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('暂无器材');
      return;
    }
    el.innerHTML = `<table class="plain">
      <thead><tr><th>器材名称</th><th>项目</th><th class="num">可借 / 总量</th><th>借用说明</th></tr></thead>
      <tbody>${list.map(x => `<tr>
        <td><b>${ui.esc(x.name)}</b></td>
        <td>${ui.esc(x.sportName || '通用')}</td>
        <td class="num">${x.availableQty} / ${x.totalQty}</td>
        <td class="small muted">${ui.esc(x.depositNote || '')}</td>
      </tr>`).join('')}</tbody></table>`;
  } catch (e) {
    el.innerHTML = ui.empty('加载失败');
  }
}

async function loadAdminLoans() {
  const el = document.getElementById('equipLoanList');
  if (!el) return;
  const stEl = document.getElementById('loanStatusFilter');
  const qs = new URLSearchParams({ limit: '100' });
  if (stEl && stEl.value) qs.set('status', stEl.value);
  el.innerHTML = ui.skeleton(2);
  try {
    const list = await api.get('/equipments/loans?' + qs.toString(), { silent: true });
    if (!list.length) {
      el.innerHTML = ui.empty('暂无器材借用记录');
      return;
    }
    el.innerHTML = list.map(l => {
      const st = LOAN_ST[l.status] || { text: l.statusText || l.status, cls: 'muted' };
      const rel = l.reservationId ? `关联预约 #${l.reservationId}（${ui.esc(l.venueTypeName || '')} ${ui.esc(l.courtNo || '')}）` : '独立借用';
      return `<div class="item">
        <div class="title">
          <span>${ui.esc(l.userName)}（${ui.esc(l.userAccount || '')}） · ${ui.esc(l.equipmentName)} × ${l.quantity}</span>
          <span class="tag ${st.cls}">${st.text}</span>
        </div>
        <div class="meta">${rel} · 登记于 ${(l.createdAt || '').replace('T', ' ').slice(0, 16)}
          ${l.borrowedAt ? ` · 领用 ${(l.borrowedAt || '').replace('T', ' ').slice(5, 16)}` : ''}
          ${l.returnedAt ? ` · 归还 ${(l.returnedAt || '').replace('T', ' ').slice(5, 16)}` : ''}</div>
        <div class="ops">
          ${l.status === 'RESERVED' ? `<button class="primary small" data-pickup="${l.loanId}">确认领用</button>` : ''}
          ${l.status === 'BORROWED' ? `<button class="primary small" data-return="${l.loanId}">确认归还</button>` : ''}
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    el.innerHTML = ui.empty('加载失败');
  }
}

const loanFilterEl = document.getElementById('loanStatusFilter');
if (loanFilterEl) loanFilterEl.onchange = loadAdminLoans;
const btnReloadLoans = document.getElementById('btnReloadLoans');
if (btnReloadLoans) btnReloadLoans.onclick = loadAdminLoans;

const payFilterEl = document.getElementById('payStatusFilter');
if (payFilterEl) payFilterEl.onchange = loadPaymentStats;
const btnReloadPay = document.getElementById('btnReloadPay');
if (btnReloadPay) btnReloadPay.onclick = loadPaymentStats;

document.getElementById('equipLoanList').addEventListener('click', async e => {
  const pid = e.target.getAttribute('data-pickup');
  const rid = e.target.getAttribute('data-return');
  if (pid) {
    try {
      await api.post(`/equipments/loans/${pid}/pickup`, null);
      ui.toast('已登记领用');
      loadEquipmentAdmin();
    } catch (err) { /* 已提示 */ }
  }
  if (rid) {
    try {
      await api.post(`/equipments/loans/${rid}/return`, null);
      ui.toast('已登记归还并恢复库存');
      loadEquipmentAdmin();
    } catch (err) { /* 已提示 */ }
  }
});

const btnNewEquip = document.getElementById('btnNewEquip');
if (btnNewEquip) {
  btnNewEquip.onclick = async () => {
    await ensureSports();
    await ui.form('新增体育器材',
      '新增后师生即可在查空场预约或「我的预约」中预借。',
      [
        { name: 'name', label: '器材名称', type: 'text', required: true, placeholder: '如：排球（比赛用）' },
        { name: 'sportId', label: '关联运动项目', type: 'select', required: false,
          options: [{ value: '', label: '通用' }].concat(sportsCache.map(s => ({ value: s.sportId, label: s.sportName }))) },
        { name: 'totalQty', label: '总库存', type: 'number', required: true, value: 10, min: 1, max: 999 },
        { name: 'depositNote', label: '借用说明', type: 'text', value: '凭校园卡免费借用，用完归还前台' }
      ],
      async v => {
        await api.post('/equipments', {
          name: v.name,
          sportId: v.sportId ? Number(v.sportId) : null,
          totalQty: Number(v.totalQty),
          depositNote: v.depositNote
        }, { silent: true });
        ui.toast('器材已新增');
        loadEquipStock();
        return true;
      }, '保存');
  };
}

/* ==================================================================
   启动
   ================================================================== */
if (auth.isAdmin()) {
  const subEl = document.getElementById('adminSub');
  if (subEl) {
    subEl.textContent = auth.isSportsAdmin()
      ? '运维核销、场地与模板管理、器材借用、场地停用、周期计划、活动征用、申诉、规则、统计与审计'
      : '现场核销、今日待核销看板、器材领还、场地停用与统计分析（场馆运维视角）';
  }
  bootOps();
  bootStat();
  switchTab('ops');   // 触发首次加载（ops 顺带加载今日待核销看板）
} else {
  denyAccess();
}
