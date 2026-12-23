/* 统一请求出口：页面里不要出现裸 fetch */
const BASE = '/api';

async function request(method, path, body, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  const token = sessionStorage.getItem('token');
  if (token) headers['Authorization'] = 'Bearer ' + token;

  let resp;
  try {
    resp = await fetch(BASE + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    });
  } catch (e) {
    if (options.silent !== true) ui.toast('网络异常，请检查后端是否启动');
    throw e;
  }

  if (resp.status === 401) {
    sessionStorage.clear();
    location.href = '/login.html';
    throw new Error('未登录');
  }

  let json;
  try {
    json = await resp.json();
  } catch (e) {
    if (options.silent !== true) ui.toast('服务返回异常');
    throw e;
  }

  if (json.code !== 0) {
    if (json.code === 40101 && path !== '/auth/login') {
      sessionStorage.clear();
      if (options.silent !== true) ui.toast(json.message || '登录已过期，请重新登录');
      location.href = '/login.html';
      const err = new Error(json.message || '未登录');
      err.code = 40101;
      throw err;
    }
    if (options.silent !== true) ui.toast(json.message || '操作失败');
    const err = new Error(json.message || 'failed');
    err.code = json.code;
    throw err;
  }
  return json.data;
}

/**
 * 下载二进制文件。
 *
 * <p>走 fetch 而不是 window.open：导出接口要带 Bearer 令牌，而 window.open
 * 没法加请求头。这里手动取 blob 再触发 a[download]。
 */
async function download(path, fallbackName) {
  const token = sessionStorage.getItem('token');
  const resp = await fetch(BASE + path, {
    headers: token ? { Authorization: 'Bearer ' + token } : {}
  });
  if (resp.status === 401) {
    sessionStorage.clear();
    location.href = '/login.html';
    throw new Error('未登录');
  }
  const ct = (resp.headers.get('Content-Type') || '').toLowerCase();
  if (!resp.ok || ct.includes('application/json')) {
    // 业务/鉴权失败时后端返回统一 JSON（HTTP 200 或 4xx），绝不能把 JSON 存成 .xlsx
    let msg = '导出失败';
    let code = null;
    try {
      const j = await resp.json();
      msg = j.message || msg;
      code = j.code;
    } catch (e) { /* 非 JSON 响应，用默认文案 */ }
    if (code === 40101) {
      sessionStorage.clear();
      ui.toast(msg || '登录已过期，请重新登录');
      location.href = '/login.html';
      throw new Error(msg || '未登录');
    }
    ui.toast(msg);
    throw new Error(msg);
  }
  // 文件名优先取服务端 Content-Disposition（含 UTF-8 编码的中文名）
  let name = fallbackName || 'download';
  const cd = resp.headers.get('Content-Disposition') || '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const plain = /filename="?([^";]+)"?/i.exec(cd);
  if (star) name = decodeURIComponent(star[1]);
  else if (plain) name = plain[1];

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 立刻 revoke 在部分浏览器会打断下载，延后释放
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return name;
}

const api = {
  get: (p, o) => request('GET', p, null, o),
  post: (p, b, o) => request('POST', p, b, o),
  put: (p, b, o) => request('PUT', p, b, o),
  del: (p, o) => request('DELETE', p, null, o),
  download
};
