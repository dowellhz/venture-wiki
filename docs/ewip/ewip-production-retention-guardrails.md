---
Author: "@codex"
Created: 2026-07-31
Updated: 2026-07-31
Status: Reference
---

# EWIP: 生产日志、部署备份生命周期与磁盘门禁

## 动机

生产服务把 stdout/stderr 交给 systemd-journald，但主机没有显式 journal
容量或保留时间上限。部署脚本会为数据敏感变更生成 PostgreSQL、state 和远端
文件备份，却没有与恢复语义一致的生命周期策略。2026-07-31 只读检查时，journal
占用约 493 MB，`backups/` 占用约 4.9 GB，其中 `backups/deploy` 占 3.5 GB。
29 GB 根分区仍有空间，但继续无界增长会把正常部署变成磁盘耗尽风险。

日志和备份不能用同一个删除脚本处理。journal 应使用系统原生轮转；部署备份必须
先识别完整恢复点、验证路径和校验文件，再按分层策略删除。人工、治理、恢复和专项
数据库备份不属于自动清理范围。

## 方案

### 领域边界

- `ops/backup-artifact-catalog.js` 只负责把部署目录文件归类为数据库恢复点、文件快照、
  不完整集合和未知资产。
- `ops/retention-policy.js` 是唯一保留策略，使用注入时钟计算最新、日、周、月保留层级。
- 部署文件名的无时区时间戳按显式服务器 UTC offset 转换为真实时间，避免新备份被误判为
  `future_timestamp`；生产默认 UTC+08:00。
- `ops/backup-retention-service.js` 编排锁、校验、预览、限额删除、审计和失败保留。
- 文件系统、恢复校验和部署锁分别放在独立 adapter，领域服务不直接访问文件系统。
- `ops/deployment-disk-risk.js` 是部署磁盘水位的唯一判定实现。

### 默认策略

- 数据库恢复点始终保留最新 3 个；7 天内每天 1 个、28 天内每周 1 个、90 天内
  每月 1 个。
- 远端文件快照至少保留 14 天且始终保留最新 3 个。
- 不完整、校验失败、未知或越界资产全部 fail closed，不自动删除。
- `manual/`、`governance/`、`database/`、`recovery/` 等目录不进入扫描根目录。
- 单次删除受恢复点数量和总字节双重上限保护。

### 日志策略

journald 配置由脚本生成和安装，不在 Node 服务里删除日志。专用主机可配置全局
`SystemMaxUse=1G`、`SystemKeepFree=3G`、`MaxRetentionSec=14day` 和压缩。共享主机
必须使用 `LogNamespace=enterprise-wiki`，避免影响无关服务。默认模式为 `off`，需要
明确选择 `global` 或 `namespace`；备份 timer 默认 `dry-run`，首次核对候选后再切换
为 `apply`。

### 部署门禁

部署前根据根分区当前用量、预计备份大小和最低剩余空间计算 projected usage：70%
warning、80% critical、85% 或预计剩余不足 5 GiB 时阻断。门禁在数据备份之前执行，
失败后不继续备份、同步代码或数据操作。

### 自动闭环和失败保留

- 路径、资产类型、完整性、锁和删除限额全部通过时，定时任务自动清理，无固定人工审批。
- 锁冲突跳过本轮；读取和恢复校验使用统一 Retry，下轮 timer 仍会自动重试。
- 任一关键校验失败时不删除对应恢复点；未知和人工资产原地保留并进入结构化结果。
- 首次从 dry-run 切换 apply，以及需要删除专项目录时才要求人工介入。

## 影响范围

- 新增 `ops/` 运维生命周期领域。
- 新增备份保留 CLI、systemd timer、journald 配置脚本和部署磁盘门禁 CLI。
- `shared/runtime-config/` 增加运维保留配置读取。
- `scripts/deploy-remote.sh` 安装 timer、按显式模式安装 journal 策略，并在备份前执行门禁。
- `package.json` 增加预览、应用和 systemd 配置命令。
- 新增策略、服务、adapter、systemd 和部署脚本测试及运维文档。

## 验收标准

- [x] dry-run 能稳定输出保留、候选删除、阻断和未知集合。
- [x] 最新 3 个完整数据库恢复点和所有首版保护目录不会被自动删除。
- [x] checksum 或 `pg_restore --list` 失败时 fail closed。
- [x] 清理与部署复用同一把远端操作锁，不并发修改备份目录。
- [x] journald 支持显式 global/namespace 配置且默认不做隐式全局修改。
- [x] 部署在 projected usage 达到 85% 或预计剩余不足 5 GiB 时阻断。
- [x] 新模块使用依赖注入，单元测试不访问真实数据库、网络或生产目录。
- [x] `npm run check:syntax`、`npm run lint` 和全量测试通过。

## Review 意见

- 2026-07-31：采用 journald 原生生命周期，不新增第二套应用日志文件。
- 2026-07-31：备份删除属于不可逆高风险操作，默认 dry-run；完成一次候选核对后才允许 apply。
- 2026-07-31：自动清理仅覆盖 `backups/deploy`，专项备份保持 fail closed。
- 2026-07-31：实现完成。备份 timer 默认 dry-run，journald 默认 off；部署门禁在 `pg_dump`
  前运行。全量测试、依赖检查、复杂度、类型、文档和覆盖率门禁通过；覆盖率总计
  lines 90.35%、branches 71.67%、functions 81.80%。
