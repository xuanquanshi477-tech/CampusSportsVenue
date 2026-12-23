/* 登录态、用户信息与角色可见性 */
const ROLE_TEXT = {
  STUDENT: '学生',
  TEACHER: '教职工',
  CLUB_LEADER: '社团负责人',
  VENUE_ADMIN: '场馆管理员',
  SPORTS_ADMIN: '体育部管理员'
};

const auth = {
  token() {
    return sessionStorage.getItem('token');
  },
  user() {
    const raw = sessionStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  },
  save(loginVO) {
    sessionStorage.setItem('token', loginVO.token);
    sessionStorage.setItem('user', JSON.stringify(loginVO));
  },
  async logout() {
    const token = sessionStorage.getItem('token');
    if (token) {
      try {
        await fetch('/api/auth/logout', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token },
          keepalive: true
        });
      } catch (e) { /* 服务端吊销失败不阻塞本地退出 */ }
    }
    sessionStorage.clear();
    location.href = '/login.html';
  },
  /* 页面入口调用：未登录直接跳登录页 */
  require() {
    if (!auth.token()) {
      location.href = '/login.html';
      return false;
    }
    return true;
  },

  /* ---------- 角色判断 ---------- */
  isRole(...roles) {
    const u = auth.user();
    return !!u && roles.indexOf(u.role) >= 0;
  },
  /* 能进管理端：场馆管理员或体育部管理员 */
  isAdmin() {
    return auth.isRole('VENUE_ADMIN', 'SPORTS_ADMIN');
  },
  /* 能改资源模型（场地/模板/生成时段）：仅体育部 */
  isSportsAdmin() {
    return auth.isRole('SPORTS_ADMIN');
  },
  /* 能预约：学生、教职工、社团负责人，以及可代订的体育部；
     场馆管理员是执行方，只做核销/释放/台账，不预约 */
  canBook() {
    return auth.isRole('STUDENT', 'TEACHER', 'CLUB_LEADER', 'SPORTS_ADMIN');
  },

  /* ---------- 角色相关的界面控制 ---------- */
  renderTopbar(el) {
    const u = auth.user();
    if (!u || !el) return;
    const role = ROLE_TEXT[u.role] || u.role;
    el.innerHTML = '';
    const span = document.createElement('span');
    span.className = 'who';
    span.textContent = `${u.name}（${role}） 信用 ${u.creditScore}`;
    el.appendChild(span);
  },

  /**
   * 按角色显示/隐藏元素：
   *   data-role="booker"       仅能预约的角色可见（查空场、我的预约）
   *   data-role="admin"        仅场馆/体育部管理员可见
   *   data-role="sports-admin" 仅体育部管理员可见
   */
  applyRoleUi() {
    document.querySelectorAll('[data-role]').forEach(el => {
      const need = el.getAttribute('data-role');
      let visible = true;
      if (need === 'booker') visible = auth.canBook();
      if (need === 'admin') visible = auth.isAdmin();
      if (need === 'sports-admin') visible = auth.isSportsAdmin();
      el.style.display = visible ? '' : 'none';
    });
  }
};
