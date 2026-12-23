# 校园体育设施借用管理系统（Windows 交付版）

校园体育场馆 / 场地借用管理系统演示项目，包含 Spring Boot 应用、本地解析助手、MySQL 演示数据以及 Windows 一键启动器。

## 快速开始

1. 将仓库克隆或下载到普通文件夹。
2. 双击 `Start.bat`。首次启动需要联网，启动器会从官方下载并校验 Java 21 和 MySQL 8.4.13，约 315 MiB；校验信息见 `runtime-lock.json`。
3. 启动完成后会打开登录页。页面提供学生、体育部等演示账号，演示密码为 `123456`。
4. 学生可进入「查空场」页面预约场地；管理端可使用「运营副驾」。
5. 关闭服务时双击 `Stop.bat`，演示数据会保留。

仅适用 Windows 10 / 11 64 位。应用、助手和数据库均只监听 `127.0.0.1`，默认网页端口为 `8082`，被占用时会自动选择空闲端口。

## 目录结构

```
.
├─ Start.bat / Stop.bat        一键启动与停止
├─ launcher.py                 Windows 启动器（下载并拉起 Java / MySQL / 助手）
├─ agent/main.py               本地解析助手
├─ db/                         MySQL 建表与演示数据 SQL
├─ app/sports-venue.jar        Spring Boot 应用（可运行构建产物）
├─ runtime/                    随包 Python 运行时及依赖许可证
├─ runtime-lock.json           Java / MySQL 下载地址与 SHA-256
├─ 使用说明.txt                 原始交付说明
└─ src/
   ├─ frontend/                从应用包提取的静态页面、脚本和样式
   └─ backend/                 后端补丁类反编译源码、配置与 Mapper XML（见目录内说明）
```

## 源码说明

- `launcher.py`、`agent/main.py`、`db/schema.sql`、`db/data.sql` 为完整可读源码。
- `src/frontend/` 为管理端与学生端页面的 HTML / CSS / JavaScript 源码。
- `src/backend/` 保存了后端两个已修复类的反编译源码、`application.yml` 与 MyBatis Mapper XML。本交付包原始内容不包含完整的 Maven / Spring Boot 工程源码，`app/sports-venue.jar` 为可运行构建产物。详见 `src/backend/README.md`。
- 仓库同时保留 `app/sports-venue.jar` 和 `runtime/`，克隆后即可在 Windows 上直接运行。

## 已包含的修复

- **单场停用范围**：`SlotServiceImpl.queryDay` 改为按场地判断停用记录，只有 `court_id` 为空（整类停用）或等于当前场地时才显示停用原因，修复「停用一块场地导致同类型所有场地显示停用」。
- **过期停用自动结束**：`ClosureServiceImpl.list` 查询前先执行 `autoCloseExpired`，并将 `app.job.closure-interval-ms` 调整为 60 秒，过期停用记录会自动转为 `CLOSED`。

## 数据与隐私

- 运行数据和启动日志保存在当前用户的 `%LOCALAPPDATA%\CampusSportsVenue` 下。
- MySQL 专用账户密码、应用密钥和登录令牌会在本机随机生成，不包含在仓库中。
- 仓库未包含本机运行数据库、日志、临时文件或 `.workbuddy` 内部记录。
