-- ============================================================================
--  初始化数据（可重复执行）
--  账号：本地/测试环境直登用，生产环境对接校园统一身份认证后不使用
--  场地：4 类场地 × 4 块，配 60 分钟场次、08:00-22:00
-- ============================================================================

SET NAMES utf8mb4;

-- ---------- 测试账号 ----------
INSERT INTO sys_user (account, name, phone, department, role, credit_score, account_status)
SELECT * FROM (
    SELECT '2021001' AS account, '张三' AS name, NULL AS phone,
           '信息管理学院' AS department, 'STUDENT' AS role, 100 AS credit_score, 'NORMAL' AS account_status
    UNION ALL SELECT '2021002', '李四', NULL, '信息管理学院', 'STUDENT', 95, 'NORMAL'
    UNION ALL SELECT 'T1001',   '王老师', NULL, '体育部',      'TEACHER',  100, 'NORMAL'
    UNION ALL SELECT 'C1001',   '羽毛球社', NULL, '体育学院',   'CLUB_LEADER', 100, 'NORMAL'
    UNION ALL SELECT 'V1001',   '张师傅', NULL, '体育部',   'VENUE_ADMIN', 100, 'NORMAL'
    UNION ALL SELECT 'A1001',   '王主任', NULL, '体育部', 'SPORTS_ADMIN', 100, 'NORMAL'
    -- 并发测试专用账号（2021003 ~ 2021010）
    UNION ALL SELECT '2021003', '并发测试03', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021004', '并发测试04', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021005', '并发测试05', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021006', '并发测试06', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021007', '并发测试07', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021008', '并发测试08', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021009', '并发测试09', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
    UNION ALL SELECT '2021010', '并发测试10', NULL, '信息管理学院', 'STUDENT', 100, 'NORMAL'
) t
WHERE NOT EXISTS (SELECT 1 FROM sys_user u WHERE u.account = t.account);

-- ---------- 场地类型（室内羽毛球馆/乒乓球室与网球场启用模拟计费，篮球场免费开放） ----------
INSERT INTO venue_type (type_name, indoor, court_count, fee_required, fee_per_slot, status)
SELECT * FROM (
    SELECT '羽毛球馆' AS type_name, 1 AS indoor, 4 AS court_count, 1 AS fee_required, 20.00 AS fee_per_slot, 'AVAILABLE' AS status
    UNION ALL SELECT '篮球场', 0, 4, 0, 0.00, 'AVAILABLE'
    UNION ALL SELECT '网球场', 0, 4, 1, 15.00, 'AVAILABLE'
    UNION ALL SELECT '乒乓球室', 1, 4, 1, 10.00, 'AVAILABLE'
) t
WHERE NOT EXISTS (SELECT 1 FROM venue_type v WHERE v.type_name = t.type_name);

-- ---------- 具体场地：每个类型 4 块 ----------
INSERT INTO court (venue_type_id, court_no, status)
SELECT vt.venue_type_id, CONCAT(n.i, '号场'), 'AVAILABLE'
FROM venue_type vt
JOIN (SELECT 1 AS i UNION ALL SELECT 2 UNION ALL SELECT 3 UNION ALL SELECT 4) n
WHERE NOT EXISTS (
    SELECT 1 FROM court c
    WHERE c.venue_type_id = vt.venue_type_id
      AND c.court_no = CONCAT(n.i, '号场')
);

-- ---------- 场地类型 ↔ 运动项目 ----------
INSERT INTO venue_type_sport (venue_type_id, sport_id)
SELECT vt.venue_type_id, s.sport_id
FROM venue_type vt
JOIN sport s ON (
       (vt.type_name = '羽毛球馆' AND s.sport_name = '羽毛球')
    OR (vt.type_name = '篮球场'   AND s.sport_name = '篮球')
    OR (vt.type_name = '网球场'   AND s.sport_name = '网球')
    OR (vt.type_name = '乒乓球室' AND s.sport_name = '乒乓球')
)
WHERE NOT EXISTS (
    SELECT 1 FROM venue_type_sport x
    WHERE x.venue_type_id = vt.venue_type_id AND x.sport_id = s.sport_id
);

-- ---------- 时段模板：每类场地 60 分钟一场，08:00-22:00 ----------
INSERT INTO slot_template (venue_type_id, slot_minutes, open_start, open_end, valid_from, valid_to)
SELECT vt.venue_type_id, 60, '08:00:00', '22:00:00', '2026-01-01', '2027-12-31'
FROM venue_type vt
WHERE NOT EXISTS (
    SELECT 1 FROM slot_template t WHERE t.venue_type_id = vt.venue_type_id
);

-- ---------- 登录密码：统一 123456（PBKDF2-HMAC-SHA256，12 万次迭代） ----------
-- 演示环境使用；生产必须强制修改，并由 password_hash 的迭代次数与盐保证不可逆。
UPDATE sys_user SET password_hash = 'pbkdf2$120000$kGCeeWZBpsJUCYJ9Vsvf5Q==$pJ5QSi7UPnB47/s97Ekd5u+qvPOYr1i7o55LthiDHgs=' WHERE account = '2021001';
UPDATE sys_user SET password_hash = 'pbkdf2$120000$Z6GBf27FHe+skvhKJqk4YQ==$Rceb45UH+vPnF+MXnKgL5dc3FzewsQzfpiatsUircdk=' WHERE account = '2021002';
UPDATE sys_user SET password_hash = 'pbkdf2$120000$jaIMDFKIaJ/gtRRVl++2ww==$Zu1EylBS9Et/pDgWhLryF6M0vHTioqZLc0RHkO3NwZQ=' WHERE account = 'C1001';
UPDATE sys_user SET password_hash = 'pbkdf2$120000$n5LBcyPi3eeKSWLbcCoKXw==$iCZLsRI7WZHhBIRGBIq5eQBfhA8XWG63gtRNc5s2qj8=' WHERE account = 'V1001';
UPDATE sys_user SET password_hash = 'pbkdf2$120000$kRI25FzzP+6/Rh14pX3vSA==$zfwIG5jyeHJuiXoKI5ZK7WizSjyYZszCVujWIVMvmCM=' WHERE account = 'A1001';
UPDATE sys_user SET password_hash = 'pbkdf2$120000$2yjERPmhR8pSOiBgJo2FkA==$A4tsLVd6qXlQfdKOv3kWEkK/T9GRDH4MHl5G2tgXF9Y='
 WHERE account IN ('T1001','2021003','2021004','2021005','2021006','2021007','2021008','2021009','2021010');

-- ---------- 配套体育器材（凭校园卡免费借用） ----------
INSERT INTO equipment (name, sport_id, total_qty, available_qty, deposit_note, status)
SELECT t.name, s.sport_id, t.total_qty, t.total_qty, t.deposit_note, 'AVAILABLE'
FROM (
    SELECT '羽毛球拍（副）' AS name, '羽毛球' AS sport_name, 20 AS total_qty, '凭校园卡免费借用，用完归还前台' AS deposit_note
    UNION ALL SELECT '训练羽毛球（筒）', '羽毛球', 15, '凭校园卡免费领用，归还球筒'
    UNION ALL SELECT '比赛用篮球', '篮球', 12, '凭校园卡免费借用，请勿带离场地'
    UNION ALL SELECT '网球拍（副）', '网球', 10, '凭校园卡免费借用，用完归还前台'
    UNION ALL SELECT '乒乓球拍（副）', '乒乓球', 20, '凭校园卡免费借用，含乒乓球 2 枚'
) t
LEFT JOIN sport s ON s.sport_name = t.sport_name
WHERE NOT EXISTS (SELECT 1 FROM equipment e WHERE e.name = t.name);

-- ---------- 默认场馆公告 ----------
INSERT INTO announcement (title, content, level, pinned, active, publisher_id)
SELECT '场馆开放与模拟计费说明',
       '室外篮球场免费开放；室内羽毛球馆（20元/场）、网球场（15元/场）、乒乓球室（10元/场）支持预约后在线模拟支付（教学与校级活动免单）。按时取消或场馆停用将自动模拟退款，爽约不退款并扣信用分。',
       'INFO', 1, 1, u.user_id
FROM sys_user u
WHERE u.account = 'A1001'
  AND NOT EXISTS (SELECT 1 FROM announcement a WHERE a.title = '场馆开放与模拟计费说明');
