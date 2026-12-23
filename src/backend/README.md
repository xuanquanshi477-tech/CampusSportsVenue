# 后端源码说明

本目录中的 Java 文件是从 `app/sports-venue.jar` 中提取 / 反编译得到的源码，用于记录并复核本交付版对后端所做的修复：

- `src/main/java/com/campus/sports/service/impl/SlotServiceImpl.java`
  - 修复单场停用被错误应用到同类型全部场地的问题：新增 `closureReasonAt(...)`，按 `venueTypeId` + `courtId` + 日期区间判断停用原因。
- `src/main/java/com/campus/sports/service/impl/ClosureServiceImpl.java`
  - `list(...)` 查询前先调用 `autoCloseExpired(200)`，并移除该方法的只读事务，确保过期停用记录及时转为 `CLOSED`。
- `src/main/resources/application.yml`
  - `app.job.closure-interval-ms` 调整为 `60000`（每 1 分钟检查一次到期停用）。
- `src/main/resources/mapper/*.xml`
  - 从应用包提取的 MyBatis Mapper XML，供查阅 SQL 逻辑。

注意：本交付包不包含完整的 Maven / Spring Boot 工程源码，以上两个类由 CFR 反编译后修改并重新编译回 `app/sports-venue.jar`，仅供查阅与复用，不能单独构成完整可构建工程。
