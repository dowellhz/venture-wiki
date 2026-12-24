---
Status: Reference
Updated: 2026-10-08
---

# 日志、部署备份和磁盘门禁运维手册

## 范围

本手册只覆盖 systemd journal、`backups/deploy` 和部署前磁盘门禁。数据库中的
`wiki_jobs` 等运行记录继续由 `npm run jobs:cleanup` 管理；人工、治理、恢复和专项
数据库备份不在自动删除范围内。

## 安全默认值

- `BACKUP_RETENTION_MODE=dry-run`：每日 timer 只计算候选，不删除。
- 部署备份文件名按生产服务器本地时间生成；默认按 UTC+08:00 解析，可用
  `BACKUP_RETENTION_TIMESTAMP_UTC_OFFSET_MINUTES` 显式覆盖。
- `WIKI_JOURNAL_RETENTION_MODE=off`：部署不会隐式修改全局 journald 配置。
- 部署预计达到 85% 磁盘用量或剩余不足 5 GiB 时阻断。
- 清理和部署共用 `data/deploy-operation.lock`，不会并发修改部署备份；部署内的保留步骤只会在核对同一锁的所有权令牌后复用该锁。

运行默认值只存在于执行层；设置页没有 env 值时不得把这些默认值伪装成已配置值。

## 备份保留

只读预览：

```bash
npm run backups:retention
```

显式执行：

```bash
npm run backups:retention:apply
```

生产长期自动执行必须在真实 `.env` 中设置：

```dotenv
BACKUP_RETENTION_MODE=apply
BACKUP_RETENTION_TIMESTAMP_UTC_OFFSET_MINUTES=480
```

切换前至少观察一个完整 dry-run 周期，并确认：

- 最新 3 个数据库恢复点均被保留。
- checksum 和 `pg_restore --list` 均通过。
- 未知、不完整和符号链接资产只进入 blocked，不进入删除候选。
- `manual/`、`governance/`、`database/`、`recovery/` 等目录没有出现在扫描集合。

timer 状态：

```bash
systemctl status enterprise-wiki-backup-retention.timer --no-pager
journalctl -u enterprise-wiki-backup-retention.service --since today --no-pager
```

紧急停用只需把 `.env` 中的 `BACKUP_RETENTION_MODE` 改为 `off`；timer 可以继续保留，
后续执行会返回 skipped。不要通过扩大扫描根目录处理磁盘告警。

## journald 保留

先渲染计划，不修改系统：

```bash
npm run journald:retention
```

专用 Wiki 主机可设置：

```dotenv
WIKI_JOURNAL_RETENTION_MODE=global
WIKI_JOURNAL_MAX_USE=1G
WIKI_JOURNAL_KEEP_FREE=3G
WIKI_JOURNAL_MAX_RETENTION=14day
```

共享主机必须使用 namespace：

```dotenv
WIKI_JOURNAL_RETENTION_MODE=namespace
WIKI_JOURNAL_NAMESPACE=enterprise-wiki
WIKI_JOURNAL_SERVICE_NAMES=enterprise-wiki.service
```

部署脚本读取真实 `.env` 后安装配置。验证命令：

```bash
systemd-analyze cat-config systemd/journald.conf
journalctl --disk-usage
journalctl -u enterprise-wiki.service --since today --no-pager
```

`global` 会影响整台主机，不能因为配置文件名带 `enterprise-wiki` 就认为它只作用于
Wiki 服务。切回 `off` 只会停止后续自动安装，不会自动删除已有系统配置；回滚时应先
核对脚本输出的 `configPaths`，再由运维人员处理精确文件并 reload journald。

## 部署磁盘门禁

本地查看判定逻辑：

```bash
npm run deploy:disk-risk -- --project-dir . --backup-required 1
```

生产部署会在 `pg_dump` 之前把门禁所需的精确代码复制到远端临时目录，执行后清理。
需要新建数据备份时，部署会先执行一次受删除组数和总字节上限约束的保留策略；数据库
恢复点必须先通过 checksum 和 `pg_restore --list` 校验，且始终保留最新 3 个恢复点。
随后磁盘门禁只读取根分区和已有部署 dump 大小，不读取数据库内容。水位含义：

- 低于 70%：正常。
- 70%–80%：warning，部署输出风险摘要。
- 80%–85%：critical，仍需满足最低剩余空间。
- 达到 85% 或预计备份后不足 5 GiB：fail closed，不继续备份或同步代码。

被门禁阻断时，先运行备份保留 dry-run，确认可安全释放的部署恢复点。若安全候选不足，
人工检查专项备份或扩容磁盘；不得临时降低阈值绕过。

紧急情况下可在本地部署命令设置 `DEPLOY_PREFLIGHT_BACKUP_RETENTION=0` 禁用部署前自动保留；
这不会绕过磁盘门禁，空间不足时部署仍会在创建备份前停止。

## Wiki 数据与对象存储观测

运行 `node scripts/state-architecture-audit.mjs` 可查看 `data/`、`state.json`、`objects/`
的体积水位，以及 Postgres JSONB 表的行数和大对象。告警阈值从真实 env 读取：

```dotenv
WIKI_STORAGE_WARN_DATA_BYTES=2147483648
WIKI_STORAGE_WARN_STATE_BYTES=33554432
WIKI_STORAGE_WARN_OBJECTS_BYTES=1073741824
WIKI_OBJECT_RETENTION_MIN_AGE_MS=604800000
```

输出中的 `objectRetention` 永远是 `dry-run`，`deletionAuthorized=false`，并且
`referenceScope=state_snapshot` 只说明它核对了当前文件状态快照，不能证明 Postgres、备份或
外部系统没有引用。状态文件缺失或解析失败时计划返回 `unavailable`，不得生成删除候选。
该诊断命令本身不删除文件。正式对象保留流程已接入 `npm run jobs:cleanup`：它在
PostgreSQL 当前 schema 的同一个 repeatable-read 快照中动态枚举全部基础表的 JSON/JSONB/
文本字段，并合并仍存在的本地 `state.json` 引用。任何字段扫描、状态解析或引用容量检查失败
都会阻断本轮对象变更。

对象默认至少闲置 30 天后才从 `objects/entries` 或 `objects/sources` 移入
`objects/.retention-quarantine`；读取 Store 会继续从隔离区校验摘要并读取，因此扫描与数据库
提交交错时不会立即丢失正文。隔离至少再保留 30 天，并在第二次权威引用扫描仍未发现引用后
才物理删除。单次最多处理 100 个对象、256 MiB，最多接受 100000 个唯一引用。对应 env 为：

```dotenv
CONTENT_OBJECT_RETENTION_ENABLED=true
CONTENT_OBJECT_RETENTION_DAYS=30
CONTENT_OBJECT_QUARANTINE_DAYS=30
CONTENT_OBJECT_RETENTION_BATCH=100
CONTENT_OBJECT_RETENTION_MAX_BYTES=268435456
CONTENT_OBJECT_RETENTION_MAX_REFERENCES=100000
```

`jobs:cleanup --dry-run` 在 `preview.contentObjects` 返回两个阶段的候选数、字节数、引用范围和
批次截断状态；正式运行在 `cleanup.contentObjects` 返回隔离/删除数量及跳过原因。生产首次
启用前仍应先检查 dry-run、数据库扫描耗时和对象目录容量，不能依据旧的 state-only 诊断执行
手工删除。

## 失败与恢复

- 锁冲突：本轮 skipped，下次 timer 自动重试。
- 读取或校验短暂失败：统一 Retry 后仍失败则不删除。
- 最新受保护恢复点校验失败：整轮删除阻断，先修复或补建可用恢复点。
- 删除移动阶段失败：adapter 尝试回滚已移动文件；残留 `.retention-trash-*` 必须人工核验，
  不会被下一轮当作正常恢复点。
- 审计在删除开始前不可用：整轮删除阻断。

任何手工处理前都应记录目标文件、所属 timestamp、checksum 结果和恢复验证结果。
