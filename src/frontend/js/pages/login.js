const DEMO_PASSWORD = '123456';
const DEMO_ACCOUNTS = [
  { account: '2021001', label: '学生 张三' },
  { account: '2021002', label: '学生 李四' },
  { account: 'C1001', label: '社团' },
  { account: 'V1001', label: '场馆管理员' },
  { account: 'A1001', label: '体育部' }
];

const form = document.getElementById('loginForm');
const accountEl = document.getElementById('account');
const passwordEl = document.getElementById('password');
const errorEl = document.getElementById('formError');
const btn = document.getElementById('btnLogin');
const toggleBtn = document.getElementById('togglePw');

/* 演示账号：一键填入账号与密码 */
const quick = document.getElementById('quick');
DEMO_ACCOUNTS.forEach(a => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = a.label;
  b.onclick = () => {
    accountEl.value = a.account;
    passwordEl.value = DEMO_PASSWORD;
    setError('');
    accountEl.focus();
  };
  quick.appendChild(b);
});

/* 密码可见切换 */
toggleBtn.onclick = () => {
  const show = passwordEl.type === 'password';
  passwordEl.type = show ? 'text' : 'password';
  toggleBtn.textContent = show ? '隐藏' : '显示';
  passwordEl.focus();
};

function setError(msg) {
  errorEl.textContent = msg || '';
}

async function submit() {
  const account = accountEl.value.trim();
  const password = passwordEl.value;

  if (!account) {
    setError('请输入账号');
    accountEl.focus();
    return;
  }
  if (!password) {
    setError('请输入密码');
    passwordEl.focus();
    return;
  }

  setError('');
  btn.disabled = true;
  btn.textContent = '登录中…';
  try {
    const vo = await api.post('/auth/login', { account, password }, { silent: true });
    auth.save(vo);
    /* 管理员进管理端，需求方进查空场 */
    location.replace(auth.isAdmin() ? '/pages/admin.html' : '/pages/slots.html');
  } catch (e) {
    // 登录失败用表单内提示，不弹全局 toast
    setError(e.message || '登录失败，请重试');
    passwordEl.select();
    btn.disabled = false;
    btn.textContent = '登录';
  }
}

form.addEventListener('submit', e => {
  e.preventDefault();
  submit();
});

accountEl.focus();
