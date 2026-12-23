-- ============================================================================
--  校园体育设施借用管理系统 —— 数据库设计（MySQL 8.0 / InnoDB / utf8mb4）
--  范围：MVP 必须骨架 + 关键扩展
--  说明：
--    1) 表名前缀无重复语义；枚举以 VARCHAR + 注释表达，便于参数化扩展；
--    2) 并发抢场的原子性由 time_slot 的条件更新（UPDATE ... WHERE status='FREE'，
--       靠 InnoDB 行锁串行化）保证；uk_court_slot 保证"同一场次只有一行"，
--       是上述策略成立的前提，二者分工不同，不可互相替代；
--    3) 幂等由三个唯一键承担：reservation.uk_user_token（防连点重复下单）、
--       checkin_record.uk_reservation（防重复核销）、
--       credit_record.uk_reservation_event（防重复记分）；
--    4) time_slot.reservation_id 使"一个时段至多属于一个预约"，
--       从而 Reservation 1 --(1..*)-- SlotTime 的占用关系得以在库层强制。
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;


-- ---------------------------------------------------------------------------
-- 一、用户与权限域
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sys_user (
  user_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT       COMMENT '用户ID',
  account        VARCHAR(32)     NOT NULL                      COMMENT '账号（学号/工号，对接统一身份认证）',
  name           VARCHAR(32)     NOT NULL                      COMMENT '姓名',
  phone          VARCHAR(20)     DEFAULT NULL                  COMMENT '手机号',
  department     VARCHAR(64)     DEFAULT NULL                  COMMENT '所属院系',
  password_hash  VARCHAR(255)    DEFAULT NULL                  COMMENT '登录密码哈希（PBKDF2-HMAC-SHA256，格式 pbkdf2$迭代$盐$哈希）',
  role           VARCHAR(20)     NOT NULL                      COMMENT '角色：STUDENT/TEACHER/CLUB_LEADER/VENUE_ADMIN/SPORTS_ADMIN',
  credit_score   INT             NOT NULL DEFAULT 100          COMMENT '信用积分',
  account_status VARCHAR(16)     NOT NULL DEFAULT 'NORMAL'     COMMENT '账号状态：NORMAL/LIMITED/DISABLED',
  token_version  INT             NOT NULL DEFAULT 0            COMMENT '令牌版本号（改密/注销自增，立即失效旧令牌）',
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id),
  UNIQUE KEY uk_account (account)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户（MVP）';

CREATE TABLE IF NOT EXISTS club (
  club_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  club_name  VARCHAR(64)     NOT NULL                          COMMENT '社团名称',
  leader_id  BIGINT UNSIGNED NOT NULL                          COMMENT '社团负责人用户ID',
  status     VARCHAR(16)     NOT NULL DEFAULT 'ACTIVE'         COMMENT 'ACTIVE/DISABLED',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (club_id),
  UNIQUE KEY uk_club_name (club_name),
  KEY idx_leader (leader_id),
  CONSTRAINT fk_club_leader FOREIGN KEY (leader_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='体育社团（关键扩展）';

-- ---------------------------------------------------------------------------
-- 二、场地资源域
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS sport (
  sport_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sport_name VARCHAR(32)     NOT NULL                          COMMENT '项目名称：羽毛球/篮球/网球/乒乓球/田径…',
  PRIMARY KEY (sport_id),
  UNIQUE KEY uk_sport_name (sport_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='运动项目（MVP）';

CREATE TABLE IF NOT EXISTS venue_type (
  venue_type_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type_name     VARCHAR(64)     NOT NULL                       COMMENT '场地类型名称',
  indoor        TINYINT(1)      NOT NULL DEFAULT 0             COMMENT '室内外：1室内 0室外',
  court_count   INT             NOT NULL DEFAULT 1             COMMENT '场地数量',
  fee_required  TINYINT(1)      NOT NULL DEFAULT 0             COMMENT '是否收费',
  fee_per_slot  DECIMAL(8,2)    NOT NULL DEFAULT 0.00          COMMENT '每时段费用（元，模拟计费）',
  status        VARCHAR(16)     NOT NULL DEFAULT 'AVAILABLE'   COMMENT 'AVAILABLE/DISABLED/MAINTENANCE',
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (venue_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='场地类型/资源池（MVP）';

CREATE TABLE IF NOT EXISTS venue_type_sport (
  venue_type_id BIGINT UNSIGNED NOT NULL,
  sport_id      BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (venue_type_id, sport_id),
  KEY idx_sport (sport_id),
  CONSTRAINT fk_vts_type  FOREIGN KEY (venue_type_id) REFERENCES venue_type (venue_type_id),
  CONSTRAINT fk_vts_sport FOREIGN KEY (sport_id)      REFERENCES sport (sport_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='场地类型-适用项目（MVP，多对多）';

CREATE TABLE IF NOT EXISTS court (
  court_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  venue_type_id BIGINT UNSIGNED NOT NULL,
  court_no      VARCHAR(16)     NOT NULL                       COMMENT '场地序号',
  status        VARCHAR(16)     NOT NULL DEFAULT 'AVAILABLE'   COMMENT 'AVAILABLE/DISABLED/MAINTENANCE',
  PRIMARY KEY (court_id),
  UNIQUE KEY uk_type_no (venue_type_id, court_no),
  CONSTRAINT fk_court_type FOREIGN KEY (venue_type_id) REFERENCES venue_type (venue_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='具体场地单元（MVP）';

CREATE TABLE IF NOT EXISTS slot_template (
  template_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  venue_type_id BIGINT UNSIGNED NOT NULL,
  slot_minutes  INT             NOT NULL                       COMMENT '场次时长：30/45/60',
  open_start    TIME            NOT NULL                       COMMENT '开放开始时间',
  open_end      TIME            NOT NULL                       COMMENT '开放结束时间',
  valid_from    DATE            NOT NULL                       COMMENT '生效开始日期',
  valid_to      DATE            NOT NULL                       COMMENT '生效结束日期',
  PRIMARY KEY (template_id),
  KEY idx_type (venue_type_id),
  CONSTRAINT fk_tpl_type FOREIGN KEY (venue_type_id) REFERENCES venue_type (venue_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='时段模板（MVP）';

CREATE TABLE IF NOT EXISTS time_slot (
  slot_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  court_id       BIGINT UNSIGNED NOT NULL,
  slot_date      DATE            NOT NULL                      COMMENT '日期',
  start_time     TIME            NOT NULL                      COMMENT '开始时间',
  end_time       TIME            NOT NULL                      COMMENT '结束时间',
  status         VARCHAR(16)     NOT NULL DEFAULT 'FREE'       COMMENT 'FREE/LOCKED/BOOKED/RELEASED/DISABLED/DEPRECATED',
  reservation_id BIGINT UNSIGNED DEFAULT NULL                  COMMENT '占用该时段的预约（空=空闲）',
  version        INT             NOT NULL DEFAULT 0            COMMENT '乐观锁版本号',
  PRIMARY KEY (slot_id),
  UNIQUE KEY uk_court_slot (court_id, slot_date, start_time),  -- 并发抢场最终兜底
  KEY idx_date_status (slot_date, status),
  KEY idx_reservation (reservation_id),
  CONSTRAINT fk_slot_court FOREIGN KEY (court_id) REFERENCES court (court_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='可预约时段（MVP，冲突检测核心）';

-- ---------------------------------------------------------------------------
-- 三、预约与调度域
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS periodic_plan (
  plan_id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       BIGINT UNSIGNED NOT NULL                       COMMENT '发起人（体育部/社团负责人）',
  club_id       BIGINT UNSIGNED DEFAULT NULL,
  venue_type_id BIGINT UNSIGNED NOT NULL,
  plan_type     VARCHAR(20)     NOT NULL                       COMMENT 'TEACHING/TEAM_TRAINING',
  day_of_week   TINYINT         NOT NULL                       COMMENT '星期几 1-7',
  start_time    TIME            NOT NULL,
  end_time      TIME            NOT NULL,
  term          VARCHAR(32)     NOT NULL                       COMMENT '学期',
  effective_from DATE           NOT NULL,
  effective_to   DATE           NOT NULL,
  status        VARCHAR(16)     NOT NULL DEFAULT 'ACTIVE'      COMMENT 'ACTIVE/CANCELLED',
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (plan_id),
  KEY idx_user (user_id),
  CONSTRAINT fk_plan_user FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='周期性占用计划（关键扩展）';

CREATE TABLE IF NOT EXISTS reservation (
  reservation_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         BIGINT UNSIGNED NOT NULL                     COMMENT '预约人',
  club_id         BIGINT UNSIGNED DEFAULT NULL                 COMMENT '以社团名义预约时的社团',
  venue_type_id   BIGINT UNSIGNED NOT NULL,
  res_type        VARCHAR(20)     NOT NULL                     COMMENT 'TEACHING/TEAM_TRAINING/CLUB/LEISURE/ACTIVITY',
  status          VARCHAR(16)     NOT NULL DEFAULT 'PENDING'   COMMENT 'PENDING/CHECKED_IN/COMPLETED/CANCELLED/NO_SHOW/RELEASED',
  priority        INT             NOT NULL DEFAULT 0           COMMENT '优先级（由规则计算）',
  plan_id         BIGINT UNSIGNED DEFAULT NULL                 COMMENT '来源周期计划',
  checkin_deadline DATETIME       NOT NULL                     COMMENT '核销截止时间',
  qr_token        VARCHAR(64)     NOT NULL                     COMMENT '核销二维码令牌',
  client_token    VARCHAR(64)     DEFAULT NULL                 COMMENT '客户端幂等令牌（前端 UUID），同一用户同一令牌只生成一笔预约',
  -- 下单快照：时段一旦释放（取消/爽约/停用/征用），time_slot.reservation_id 会被置空，
  -- 靠 JOIN time_slot 反查日期/场地会全部丢失。统计口径与台账必须读快照，不能读会被回收的关联。
  court_id        BIGINT UNSIGNED DEFAULT NULL                 COMMENT '场地快照',
  first_slot_date DATE            DEFAULT NULL                 COMMENT '首个时段日期快照（统计归属日）',
  last_slot_date  DATE            DEFAULT NULL                 COMMENT '末个时段日期快照',
  first_start_time TIME           DEFAULT NULL                 COMMENT '首段开始时刻快照',
  last_end_time   TIME            DEFAULT NULL                 COMMENT '末段结束时刻快照',
  amount          DECIMAL(8,2)    NOT NULL DEFAULT 0.00        COMMENT '应付金额（元，模拟支付）',
  pay_status      VARCHAR(16)     NOT NULL DEFAULT 'FREE'      COMMENT 'FREE/UNPAID/PAID/REFUNDED/CLOSED',
  pay_deadline    DATETIME        DEFAULT NULL                 COMMENT '待支付锁场截止时间',
  created_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (reservation_id),
  UNIQUE KEY uk_qr_token (qr_token),
  UNIQUE KEY uk_user_token (user_id, client_token),            -- 幂等：同一用户同一 client_token 只允许一笔（NULL 不参与唯一性）
  KEY idx_user (user_id),
  KEY idx_plan (plan_id),
  KEY idx_status_deadline (status, checkin_deadline),
  KEY idx_status_pay_deadline (status, pay_deadline),
  CONSTRAINT fk_res_user FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='预约（MVP）';

CREATE TABLE IF NOT EXISTS payment_order (
  order_id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  order_no       VARCHAR(40)     NOT NULL                      COMMENT '模拟支付单号',
  reservation_id BIGINT UNSIGNED NOT NULL                      COMMENT '关联预约',
  user_id        BIGINT UNSIGNED NOT NULL                      COMMENT '付款人',
  amount         DECIMAL(8,2)    NOT NULL DEFAULT 0.00         COMMENT '金额（元）',
  channel        VARCHAR(20)     DEFAULT NULL                  COMMENT 'CAMPUS_CARD/WECHAT_SIM/ALIPAY_SIM',
  status         VARCHAR(16)     NOT NULL DEFAULT 'UNPAID'     COMMENT 'UNPAID/PAID/REFUNDED/CLOSED',
  paid_at        DATETIME        DEFAULT NULL                  COMMENT '模拟支付时间',
  refunded_at    DATETIME        DEFAULT NULL                  COMMENT '模拟退款时间',
  refund_reason  VARCHAR(200)    DEFAULT NULL                  COMMENT '退款或关闭原因',
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (order_id),
  UNIQUE KEY uk_order_no (order_no),
  UNIQUE KEY uk_payment_res (reservation_id),
  KEY idx_pay_user (user_id, created_at),
  KEY idx_pay_status (status, created_at),
  CONSTRAINT fk_pay_res  FOREIGN KEY (reservation_id) REFERENCES reservation (reservation_id),
  CONSTRAINT fk_pay_user FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='模拟支付订单';

CREATE TABLE IF NOT EXISTS team_up (
  team_up_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  organizer_id   BIGINT UNSIGNED NOT NULL,
  sport_id       BIGINT UNSIGNED NOT NULL,
  court_id       BIGINT UNSIGNED NOT NULL,
  slot_date      DATE            NOT NULL,
  start_time     TIME            NOT NULL,
  end_time       TIME            NOT NULL,
  target_count   INT             NOT NULL                      COMMENT '目标人数',
  current_count  INT             NOT NULL DEFAULT 0            COMMENT '当前人数',
  status         VARCHAR(16)     NOT NULL DEFAULT 'RECRUITING' COMMENT 'RECRUITING/FORMED/CANCELLED/EXPIRED',
  deadline       DATETIME        NOT NULL                      COMMENT '招募截止',
  reservation_id BIGINT UNSIGNED DEFAULT NULL                  COMMENT '满员后生成的正式预约',
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (team_up_id),
  KEY idx_organizer (organizer_id),
  CONSTRAINT fk_team_organizer FOREIGN KEY (organizer_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='组局招募（关键扩展）';

CREATE TABLE IF NOT EXISTS team_up_member (
  member_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  team_up_id BIGINT UNSIGNED NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  joined_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (member_id),
  UNIQUE KEY uk_team_user (team_up_id, user_id),
  CONSTRAINT fk_member_team FOREIGN KEY (team_up_id) REFERENCES team_up (team_up_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='组局成员（关键扩展）';

CREATE TABLE IF NOT EXISTS waitlist (
  waitlist_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slot_id          BIGINT UNSIGNED NOT NULL,
  user_id          BIGINT UNSIGNED NOT NULL,
  queue_no         INT             NOT NULL                    COMMENT '队列序号',
  status           VARCHAR(16)     NOT NULL DEFAULT 'WAITING'  COMMENT 'WAITING/NOTIFIED/CONFIRMED/EXPIRED/CANCELLED',
  notified_at      DATETIME        DEFAULT NULL,
  confirm_deadline DATETIME        DEFAULT NULL                COMMENT '确认截止时间',
  created_at       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  active_user_id   BIGINT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN status IN ('WAITING', 'NOTIFIED') THEN user_id END) VIRTUAL,
  PRIMARY KEY (waitlist_id),
  UNIQUE KEY uk_slot_queue (slot_id, queue_no),
  UNIQUE KEY uk_slot_active_user (slot_id, active_user_id),
  KEY idx_slot_status (slot_id, status),
  CONSTRAINT fk_wait_slot FOREIGN KEY (slot_id) REFERENCES time_slot (slot_id),
  CONSTRAINT fk_wait_user FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='候补队列（关键扩展）';

CREATE TABLE IF NOT EXISTS priority_rule (
  rule_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  res_type    VARCHAR(20)     NOT NULL                         COMMENT '预约类型',
  priority    INT             NOT NULL                         COMMENT '优先级（值越大越优先）',
  quota_ratio DECIMAL(5,2)    NOT NULL DEFAULT 0.00            COMMENT '配额比例 0.00-1.00',
  time_window VARCHAR(64)     DEFAULT NULL                     COMMENT '适用时段，空=全时段',
  enabled     TINYINT(1)      NOT NULL DEFAULT 1,
  PRIMARY KEY (rule_id),
  UNIQUE KEY uk_type (res_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='优先级与配额规则（关键扩展·参数化）';

CREATE TABLE IF NOT EXISTS closure_record (
  closure_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  venue_type_id BIGINT UNSIGNED NOT NULL,
  court_id      BIGINT UNSIGNED DEFAULT NULL                   COMMENT '为空=整类场地停用',
  start_date    DATE            NOT NULL,
  end_date      DATE            NOT NULL,
  reason        VARCHAR(255)    NOT NULL                       COMMENT '停用原因（雨雪/维修/活动征用）',
  operator_id   BIGINT UNSIGNED NOT NULL,
  status        VARCHAR(16)     NOT NULL DEFAULT 'ACTIVE'      COMMENT 'ACTIVE/CLOSED',
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (closure_id),
  KEY idx_type_date (venue_type_id, start_date),
  CONSTRAINT fk_closure_type FOREIGN KEY (venue_type_id) REFERENCES venue_type (venue_type_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='场地停用记录（关键扩展）';

-- ---------------------------------------------------------------------------
-- 四、核销与信用治理域
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS checkin_record (
  checkin_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reservation_id BIGINT UNSIGNED NOT NULL,
  user_id        BIGINT UNSIGNED NOT NULL,
  checkin_time   DATETIME        NOT NULL,
  method         VARCHAR(16)     NOT NULL DEFAULT 'QR'         COMMENT 'QR扫码/MANUAL人工',
  operator_id    BIGINT UNSIGNED DEFAULT NULL                  COMMENT '人工核销时的操作人',
  remark         VARCHAR(200)    DEFAULT NULL                  COMMENT '人工核销/异常登记备注（扫码核销为空）',
  PRIMARY KEY (checkin_id),
  UNIQUE KEY uk_reservation (reservation_id),
  KEY idx_user (user_id),
  CONSTRAINT fk_checkin_res FOREIGN KEY (reservation_id) REFERENCES reservation (reservation_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='核销记录（MVP）';

CREATE TABLE IF NOT EXISTS credit_rule (
  rule_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  event_type VARCHAR(20)     NOT NULL                          COMMENT 'ON_TIME/CANCEL/NO_SHOW/APPEAL',
  score      INT             NOT NULL                          COMMENT '分值（正加负减）',
  enabled    TINYINT(1)      NOT NULL DEFAULT 1,
  PRIMARY KEY (rule_id),
  UNIQUE KEY uk_event (event_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='信用规则（关键扩展·参数化）';

CREATE TABLE IF NOT EXISTS credit_record (
  credit_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  change_value   INT             NOT NULL                      COMMENT '本次变动分值',
  balance_after  INT             NOT NULL                      COMMENT '变动后余额',
  event_type     VARCHAR(20)     NOT NULL                      COMMENT 'ON_TIME/CANCEL/NO_SHOW/APPEAL',
  reservation_id BIGINT UNSIGNED DEFAULT NULL                  COMMENT '关联预约',
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (credit_id),
  UNIQUE KEY uk_reservation_event (reservation_id, event_type), -- 幂等：同一预约同一事件只记一次分（reservation_id 为 NULL 时不受限）
  KEY idx_user_time (user_id, created_at),
  CONSTRAINT fk_credit_user FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='信用变动记录（关键扩展）';

CREATE TABLE IF NOT EXISTS appeal (
  appeal_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  credit_id  BIGINT UNSIGNED NOT NULL                          COMMENT '被申诉的信用记录',
  user_id    BIGINT UNSIGNED NOT NULL,
  reason     VARCHAR(500)    NOT NULL,
  status     VARCHAR(16)     NOT NULL DEFAULT 'PENDING'        COMMENT 'PENDING/APPROVED/REJECTED',
  handler_id BIGINT UNSIGNED DEFAULT NULL,
  handled_at DATETIME        DEFAULT NULL,
  handler_remark VARCHAR(255) DEFAULT NULL                     COMMENT '处理意见（迭代三补充：驳回理由要能告知申诉人）',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (appeal_id),
  UNIQUE KEY uk_credit (credit_id),                            -- 一次判罚只有一次申诉机会，靠约束兜住并发连点
  KEY idx_user (user_id),
  CONSTRAINT fk_appeal_credit FOREIGN KEY (credit_id) REFERENCES credit_record (credit_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='信用申诉（关键扩展）';

-- ---------------------------------------------------------------------------
-- 五、消息与审计支撑域
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS notification (
  notice_id   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  notice_type VARCHAR(32)     NOT NULL                         COMMENT 'RESERVE_OK/WAITLIST/OFFLINE/CREDIT…',
  title       VARCHAR(128)    NOT NULL,
  content     VARCHAR(500)    NOT NULL,
  is_read     TINYINT(1)      NOT NULL DEFAULT 0,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (notice_id),
  KEY idx_user_read (user_id, is_read),
  CONSTRAINT fk_notice_user FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='站内消息（MVP）';

CREATE TABLE IF NOT EXISTS audit_log (
  log_id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  operator_id  BIGINT UNSIGNED NOT NULL,
  action       VARCHAR(32)     NOT NULL                        COMMENT '操作类型',
  target_type  VARCHAR(32)     NOT NULL                        COMMENT '目标对象类型',
  target_id    BIGINT UNSIGNED NOT NULL,
  before_value VARCHAR(1000)   DEFAULT NULL                    COMMENT '修改前值(JSON)',
  after_value  VARCHAR(1000)   DEFAULT NULL                    COMMENT '修改后值(JSON)',
  ip           VARCHAR(45)     DEFAULT NULL,
  created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (log_id),
  KEY idx_operator (operator_id),
  KEY idx_target (target_type, target_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='操作审计（关键扩展）';

CREATE TABLE IF NOT EXISTS sys_config (
  config_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  config_key   VARCHAR(64)     NOT NULL                        COMMENT '参数键',
  config_value VARCHAR(255)    NOT NULL                        COMMENT '参数值',
  description  VARCHAR(255)    DEFAULT NULL,
  PRIMARY KEY (config_id),
  UNIQUE KEY uk_key (config_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='系统参数（关键扩展·参数化）';

-- ---------------------------------------------------------------------------
-- 六、器材借用与场馆公告域
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS equipment (
  equipment_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name          VARCHAR(64)     NOT NULL                       COMMENT '器材名称',
  sport_id      BIGINT UNSIGNED DEFAULT NULL                   COMMENT '关联运动项目',
  total_qty     INT             NOT NULL DEFAULT 0             COMMENT '总库存',
  available_qty INT             NOT NULL DEFAULT 0             COMMENT '当前可借库存',
  deposit_note  VARCHAR(100)    DEFAULT NULL                   COMMENT '借用说明',
  status        VARCHAR(16)     NOT NULL DEFAULT 'AVAILABLE'   COMMENT 'AVAILABLE/DISABLED',
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (equipment_id),
  UNIQUE KEY uk_equipment_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='体育器材';

CREATE TABLE IF NOT EXISTS equipment_loan (
  loan_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reservation_id BIGINT UNSIGNED DEFAULT NULL                  COMMENT '关联场地预约（可为空支持独立借用）',
  equipment_id   BIGINT UNSIGNED NOT NULL,
  user_id        BIGINT UNSIGNED NOT NULL,
  quantity       INT             NOT NULL DEFAULT 1,
  status         VARCHAR(16)     NOT NULL DEFAULT 'RESERVED'   COMMENT 'RESERVED/BORROWED/RETURNED/CANCELLED',
  borrowed_at    DATETIME        DEFAULT NULL,
  returned_at    DATETIME        DEFAULT NULL,
  operator_id    BIGINT UNSIGNED DEFAULT NULL,
  created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (loan_id),
  KEY idx_loan_res (reservation_id),
  KEY idx_loan_user (user_id, created_at),
  KEY idx_loan_status (status),
  CONSTRAINT fk_loan_equip FOREIGN KEY (equipment_id) REFERENCES equipment (equipment_id),
  CONSTRAINT fk_loan_user  FOREIGN KEY (user_id) REFERENCES sys_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='器材借用记录';

CREATE TABLE IF NOT EXISTS announcement (
  announcement_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title           VARCHAR(128)    NOT NULL                     COMMENT '公告标题',
  content         VARCHAR(1000)   NOT NULL                     COMMENT '公告正文',
  level           VARCHAR(16)     NOT NULL DEFAULT 'INFO'      COMMENT 'INFO/WARN',
  pinned          TINYINT(1)      NOT NULL DEFAULT 0           COMMENT '是否置顶',
  active          TINYINT(1)      NOT NULL DEFAULT 1           COMMENT '是否展示',
  publisher_id    BIGINT UNSIGNED NOT NULL                     COMMENT '发布人',
  created_at      DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (announcement_id),
  KEY idx_ann_active (active, pinned, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='场馆公告';

SET FOREIGN_KEY_CHECKS = 1;

-- ============================================================================
--  初始化数据（参数化配置示例）
-- ============================================================================

INSERT INTO sys_config (config_key, config_value, description) VALUES
  ('checkin.timeout.minutes', '15',  '核销超时阈值（分钟），超时未核销自动释放'),
  ('checkin.early.minutes',   '30',  '最早提前核销时间（分钟）：开场前 N 分钟内才允许扫码，防止提前几天刷信用分'),
  ('waitlist.confirm.minutes', '10', '候补补位确认窗口（分钟），超时自动顺延'),
  ('payment.timeout.minutes', '15',  '待支付锁场超时（分钟），超时未支付自动释放时段'),
  ('credit.limit.threshold',  '60',  '信用分低于该值限制预约权限'),
  ('credit.no_show.deduct',   '10',  '爽约扣分'),
  ('credit.on_time.add',      '2',   '按时核销加分');

INSERT INTO credit_rule (event_type, score, enabled) VALUES
  ('ON_TIME',  2,  1),
  ('CANCEL',   0,  1),
  ('NO_SHOW', -10, 1),
  ('APPEAL',   10, 1);

INSERT INTO priority_rule (res_type, priority, quota_ratio, time_window, enabled) VALUES
  ('TEACHING',       100, 1.00, NULL,          1),
  ('TEAM_TRAINING',   60, 0.50, 'WORKDAY_EVE', 1),
  ('CLUB',            40, 0.30, NULL,          1),
  ('LEISURE',         20, 0.20, NULL,          1),
  ('ACTIVITY',        80, 1.00, NULL,          1);

INSERT INTO sport (sport_name) VALUES
  ('羽毛球'), ('篮球'), ('网球'), ('乒乓球'), ('田径');
