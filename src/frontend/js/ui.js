/* 轻量 UI 工具：提示、空态、弹窗 */
const ui = (() => {
  let toastTimer = null;

  function toast(msg, ms = 2200) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function empty(text) {
    return `<div class="empty">${text}</div>`;
  }

  /** 骨架屏占位（替代"加载中…"纯文字） */
  function skeleton(n = 3) {
    let html = '';
    for (let i = 0; i < n; i++) html += '<div class="skeleton block"></div>';
    return html;
  }

  /** 简单的确认弹窗，返回 Promise<boolean> */
  function confirm(title, lines) {
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'mask';
      mask.innerHTML = `
        <div class="modal">
          <h3>${title}</h3>
          <div class="muted small" style="margin:6px 0 14px">${lines || ''}</div>
          <div class="row" style="justify-content:center">
            <button data-act="no">取消</button>
            <button class="primary" data-act="ok">确定</button>
          </div>
        </div>`;
      document.body.appendChild(mask);
      mask.addEventListener('click', e => {
        const act = e.target.getAttribute('data-act');
        if (act) {
          mask.remove();
          resolve(act === 'ok');
        }
      });
    });
  }

  /** 预约成功 / 核销令牌弹窗 */
  function showQr(vo, title = '预约成功') {
    const mask = document.createElement('div');
    mask.className = 'mask';
    const img = vo.qrImage
      ? `<img src="data:image/png;base64,${esc(vo.qrImage)}" alt="核销二维码">`
      : '';
    const place = `${vo.venueTypeName || ''} ${vo.courtNo || ''} ${vo.slotDate || ''} ${vo.timeRange || ''}`.trim();
    mask.innerHTML = `
      <div class="modal">
        <h3>${esc(title)}</h3>
        <div class="muted small">${esc(place)}</div>
        ${img}
        <div class="small muted" style="margin-bottom:4px">现场出示二维码，或管理员输入令牌核销</div>
        <div class="token">${esc(vo.qrToken || '')}</div>
        <div class="small" style="margin-top:8px">核销截止：${esc(vo.checkinDeadline || '-')}</div>
        <div class="row" style="justify-content:center;margin-top:14px">
          <button class="primary" data-act="ok">知道了</button>
        </div>
      </div>`;
    document.body.appendChild(mask);
    mask.addEventListener('click', e => {
      if (e.target.getAttribute('data-act') === 'ok') mask.remove();
    });
  }

  /** 通用信息展示弹窗（成员名单、场地列表等） */
  function infoModal(title, bodyHtml) {
    const mask = document.createElement('div');
    mask.className = 'mask';
    mask.innerHTML = `
      <div class="modal" style="max-width:480px;width:92%">
        <h3>${title}</h3>
        <div class="member-list">${bodyHtml}</div>
        <div class="row" style="justify-content:flex-end;margin-top:12px">
          <button class="primary" data-act="close">关闭</button>
        </div>
      </div>`;
    document.body.appendChild(mask);
    mask.addEventListener('click', e => {
      if (e.target.getAttribute('data-act') === 'close' || e.target === mask) mask.remove();
    });
    return mask;
  }

  /** 模拟收银台弹窗：不接真实支付渠道，完整演示付费锁场/失败重试/支付转核销 */
  function showMockPay(vo, onPaid) {
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'mask';
      const amt = Number(vo.amount || 0).toFixed(2);
      const place = `${vo.venueTypeName || ''} ${vo.courtNo || ''} ${vo.slotDate || ''} ${vo.timeRange || ''}`.trim();
      const dl = (vo.payDeadline || '').replace('T', ' ').slice(0, 16) || '-';
      mask.innerHTML = `
        <div class="modal" style="max-width:430px;width:92%">
          <h3>模拟支付收银台</h3>
          <div class="muted small">${esc(place)} · 预约 #${vo.reservationId}</div>
          <div class="pay-amount">¥${amt}</div>
          <div class="xs muted">请在 <b>${esc(dl)}</b> 前完成模拟支付，逾期将自动释放场地（不扣信用分）。<br>仅功能演示，不发生真实资金扣款。</div>
          <div class="pay-channels">
            <label class="pay-ch"><input type="radio" name="payCh" value="CAMPUS_CARD" checked> 校园一卡通（模拟）</label>
            <label class="pay-ch"><input type="radio" name="payCh" value="WECHAT_SIM"> 微信支付（模拟）</label>
            <label class="pay-ch"><input type="radio" name="payCh" value="ALIPAY_SIM"> 支付宝（模拟）</label>
          </div>
          <div class="form-err" data-err style="display:none;margin-bottom:8px"></div>
          <div class="row" style="justify-content:center;gap:8px;flex-wrap:wrap">
            <button data-act="later">稍后支付</button>
            <button class="ghost-danger" data-act="fail">模拟支付失败</button>
            <button class="primary" data-act="pay">确认模拟支付</button>
          </div>
        </div>`;
      document.body.appendChild(mask);

      const errEl = mask.querySelector('[data-err]');
      const getCh = () => {
        const checked = mask.querySelector('input[name="payCh"]:checked');
        return checked ? checked.value : 'CAMPUS_CARD';
      };

      mask.addEventListener('click', async e => {
        const act = e.target.getAttribute('data-act');
        if (!act) return;
        if (act === 'later') {
          mask.remove();
          toast('已保留场地，可在「我的预约」中继续完成模拟支付');
          resolve(null);
          return;
        }
        if (act === 'pay' || act === 'fail') {
          const btns = mask.querySelectorAll('button');
          btns.forEach(b => b.disabled = true);
          errEl.style.display = 'none';
          try {
            const paid = await api.post(`/payments/${vo.reservationId}/pay`,
              { channel: getCh(), simulateFail: act === 'fail' }, { silent: true });
            mask.remove();
            showQr(paid, '模拟支付成功');
            if (typeof onPaid === 'function') onPaid(paid);
            resolve(paid);
          } catch (err) {
            errEl.textContent = err.message || '支付失败';
            errEl.style.display = '';
          } finally {
            btns.forEach(b => b.disabled = false);
          }
        }
      });
    });
  }

  /**
   * 通用表单弹窗。
   *
   * <p>fields: [{name, label, type, value, options, required, hint, min, max, step, placeholder}]
   *   type 支持 text / date / time / number / select / textarea / checkbox
   * onSubmit(values) 返回 Promise；抛错则保持弹窗打开并显示错误，方便改完再提交。
   */
  function form(title, desc, fields, onSubmit, submitText = '提交') {
    return new Promise(resolve => {
      const mask = document.createElement('div');
      mask.className = 'mask';
      const body = fields.map(f => {
        const v = f.value === undefined || f.value === null ? '' : f.value;
        let input;
        if (f.type === 'select') {
          input = `<select data-f="${esc(f.name)}">${(f.options || []).map(o =>
            `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`
          ).join('')}</select>`;
        } else if (f.type === 'textarea') {
          input = `<textarea data-f="${esc(f.name)}" rows="${f.rows || 3}"
                     placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
        } else if (f.type === 'checkbox') {
          input = `<label class="chk"><input type="checkbox" data-f="${esc(f.name)}"
                     ${v === true || v === 'true' ? 'checked' : ''}> ${esc(f.hint || '')}</label>`;
        } else {
          const extra = [
            f.min !== undefined ? `min="${esc(f.min)}"` : '',
            f.max !== undefined ? `max="${esc(f.max)}"` : '',
            f.step !== undefined ? `step="${esc(f.step)}"` : '',
            f.required ? 'required' : ''
          ].filter(Boolean).join(' ');
          input = `<input type="${esc(f.type || 'text')}" data-f="${esc(f.name)}" value="${esc(v)}"
                     placeholder="${esc(f.placeholder || '')}" ${extra}>`;
        }
        return `<div class="field">
            <div class="flabel">${esc(f.label)}${f.required ? ' <span class="req">*</span>' : ''}</div>
            ${input}
            ${f.hint && f.type !== 'checkbox' ? `<div class="fhint">${esc(f.hint)}</div>` : ''}
          </div>`;
      }).join('');

      mask.innerHTML = `
        <div class="modal">
          <h3>${esc(title)}</h3>
          ${desc ? `<div class="muted small" style="margin:6px 0 14px">${desc}</div>` : ''}
          <div class="form">${body}</div>
          <div class="form-err" data-err style="display:none"></div>
          <div class="row" style="justify-content:flex-end;margin-top:14px">
            <button data-act="no">取消</button>
            <button class="primary" data-act="ok">${esc(submitText)}</button>
          </div>
        </div>`;
      document.body.appendChild(mask);

      const okBtn = mask.querySelector('[data-act="ok"]');
      const errEl = mask.querySelector('[data-err]');

      function collect() {
        const out = {};
        mask.querySelectorAll('[data-f]').forEach(el => {
          const name = el.getAttribute('data-f');
          if (el.type === 'checkbox') out[name] = el.checked;
          else out[name] = el.value;
        });
        return out;
      }

      mask.addEventListener('click', async e => {
        const act = e.target.getAttribute('data-act');
        if (act === 'no') {
          mask.remove();
          resolve(null);
        }
        if (act === 'ok') {
          const values = collect();
          // 浏览器原生 required 只对 form 生效，这里手动兜一层
          const missing = fields.find(f => f.required &&
            (values[f.name] === '' || values[f.name] === null || values[f.name] === undefined));
          if (missing) {
            errEl.textContent = `请填写：${missing.label}`;
            errEl.style.display = '';
            return;
          }
          // 浏览器原生 min/max 也不在 div 表单上生效，手写一层范围校验
          for (const f of fields) {
            if (f.type === 'number' && values[f.name] !== '' && values[f.name] !== null && values[f.name] !== undefined) {
              const num = Number(values[f.name]);
              if (Number.isNaN(num)) {
                errEl.textContent = `${f.label} 必须为有效数字`;
                errEl.style.display = '';
                return;
              }
              if (f.min !== undefined && num < Number(f.min)) {
                errEl.textContent = `${f.label} 不能小于 ${f.min}`;
                errEl.style.display = '';
                return;
              }
              if (f.max !== undefined && num > Number(f.max)) {
                errEl.textContent = `${f.label} 不能大于 ${f.max}`;
                errEl.style.display = '';
                return;
              }
            }
          }
          okBtn.disabled = true;
          errEl.style.display = 'none';
          try {
            const r = await onSubmit(values);
            mask.remove();
            resolve(r === undefined ? values : r);
          } catch (err) {
            errEl.textContent = err.message || '提交失败';
            errEl.style.display = '';
          } finally {
            okBtn.disabled = false;
          }
        }
      });
    });
  }

  /** 剩余秒数 → "m:ss"，负数返回空串 */
  function countdown(sec) {
    if (sec === null || sec === undefined || sec < 0) return '';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  /**
   * 转义用户可控文本，拼进 innerHTML 前必须过一遍。
   *
   * 页面里到处是 `${x}` 拼字符串，服务端字段大多可信（场地名、时段），
   * 但申诉理由、处理意见、昵称这些是用户自己填的，原样拼进去就是一个存储型 XSS：
   * 学生提一条带 <img onerror=...> 的申诉，管理员一打开管理端令牌就被读走了。
   * 所以凡是"人写进去的字"，渲染前统一 esc()。
   */
  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  return { toast, empty, skeleton, confirm, showQr, infoModal, showMockPay, form, countdown, esc };
})();
