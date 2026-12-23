if (!auth.require()) throw new Error('need login');
auth.renderTopbar(document.getElementById('who'));
auth.applyRoleUi();

const params = new URLSearchParams(location.search);
let qrToken = params.get('token') || '';
if (!qrToken && location.hash.startsWith('#token=')) {
  qrToken = decodeURIComponent(location.hash.slice('#token='.length));
}

const tokenText = document.getElementById('tokenText');
const resultEl = document.getElementById('result');
const btn = document.getElementById('btnCheckin');

if (!qrToken) {
  tokenText.textContent = '未识别到核销令牌';
  resultEl.innerHTML = '<div class="tag dead">请从预约二维码或"我的预约"进入</div>';
} else {
  tokenText.textContent = qrToken;
  btn.disabled = false;
}

btn.onclick = async () => {
  btn.disabled = true;
  try {
    const r = await api.post('/checkin/' + encodeURIComponent(qrToken), null, { silent: true });
    resultEl.innerHTML = `
      <div class="tag done" style="font-size:14px">核销成功</div>
      <div class="small muted" style="margin-top:8px">
        预约号 #${r.reservationId} · 时间 ${(r.checkinTime || '').replace('T', ' ').slice(0, 19)}
      </div>
      <div class="small" style="margin-top:4px">
        信用分 ${r.creditScoreAfter}${r.addedScore > 0 ? '（+' + r.addedScore + '）' : ''}
      </div>`;
  } catch (e) {
    resultEl.innerHTML = `<div class="tag dead">${e.message || '核销失败'}</div>`;
  } finally {
    btn.disabled = true;   // 核销是一次性的，成功后不再允许点击
  }
};
