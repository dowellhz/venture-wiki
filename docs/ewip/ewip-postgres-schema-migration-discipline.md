---
Author: "@codex"
Created: 2026-07-19
Updated: 2026-07-19
Status: InProgress
---

# EWIP: PostgreSQL Schema Migration Discipline

## 动机

生产库当前依赖 `ensureSchema()` 在启动或首次查询时重复执行幂等 SQL。这个方式适合早期
建库，但不能回答以下问题：

- 某个数据库已经应用了哪些结构变更。
- 已执行的 SQL 是否被后来修改。
- 多个进程同时启动时由谁负责升级。
- 非幂等 `ALTER` 失败后停在什么位置。
- 应用回滚时数据库结构是否仍与旧代码兼容。

数据修复脚本与 schema migration 也混在 `scripts/migrations/` 概念下，缺少明确边界。

## 决策

引入前向 PostgreSQL migration runner：

1. `wiki_schema_migrations` 记录 migration id、checksum、描述、执行时间和应用时间。
2. migration 按稳定 id 排序，已执行 migration 不允许修改。
3. runner 使用 PostgreSQL advisory lock，避免部署和多进程启动并发升级。
4. 每个 migration 独立事务；失败立即回滚并停止后续 migration。
5. 默认命令只输出 plan，只有 `--apply` 才写数据库。
6. 不提供自动 down migration。结构回退优先使用向前修复；破坏性迁移必须先做兼容发布、
   数据备份和独立回退方案。
7. 业务请求最终只验证 schema readiness，不再隐式执行 DDL。

## 阶段

### Phase 1：核心 schema 基线

- 把现有 `postgres-wiki-core.sql` 和 `postgres-us-company.sql` 登记为冻结基线。
- 增加 migration registry、checksum 校验、advisory lock 和事务 runner。
- `ensure-postgres-schema.js` 改为通过 runner 应用并验证核心表。
- 部署继续在服务重启前执行 schema migration。
- 在真实 PostgreSQL 16 上验证首次应用、重复执行和版本记录。

### Phase 2：模块 schema 纳管

- 将 legal document schema 拆成可独立执行的 migration。
- 将 vector schema 纳管，并为 pgvector extension 缺失提供明确的前置检查。
- 禁止继续直接修改已冻结的基线 SQL。

### Phase 3：移除运行时 DDL

- `postgres-wiki-pool-lifecycle` 的 `ensureSchema()` 改为 readiness 验证。
- legal/vector store 不再在普通查询中读取和执行 schema 文件。
- 本地开发启动在连接空数据库时给出明确迁移命令，不静默修改结构。

### Phase 4：发布治理

- migration 文件变更自动触发部署备份策略。
- CI 检查 migration id、顺序和 checksum。
- 破坏性 migration 必须有 expand → migrate data → contract 三阶段记录。
- 部署验收输出数据库 migration head，并与代码 registry head 对齐。

## 验收标准

- [x] 空 PostgreSQL 16 schema 可以按顺序创建核心和 US 公司表。
- [x] 第二次执行没有重复 DDL，pending migration 为 0。
- [x] 已执行 migration checksum 与代码不一致时失败关闭。
- [x] migration 失败时当前事务回滚，后续 migration 不执行。
- [x] 两个 runner 并发时由 advisory lock 串行化。
- [x] 默认 CLI 不写数据库，`--apply` 才执行。
- [x] GitHub CI 使用真实 PostgreSQL 执行 migration 回归。
- [ ] 生产部署在服务重启前应用 migration 并报告 migration head。
- [x] legal/vector schema 纳入统一 registry。
- [x] 普通业务查询不再隐式执行 DDL。

## 回滚边界

- 应用代码可以回滚，但旧版本必须容忍新 schema 中的附加表、列和索引。
- 删除列、改类型、重命名等 contract 操作不得与首次代码切换放在同一发布。
- 必须回退数据时使用部署前已验证的 `pg_dump`，不能依赖未经验证的 down SQL。

## Review 意见

- @codex: 第一阶段只纳管当前部署脚本已经保证存在的 core/US schema；legal/vector 需要
  pgvector 能力判断，单独进入第二阶段，避免把扩展依赖隐藏在核心迁移中。

## 2026-07-19 实施记录

- 新增 migration registry、冻结基线 checksum、`wiki_schema_migrations` 和 advisory lock。
- 每个 migration 使用统一 `withTransaction`，失败通过统一 `Result` 返回。
- `postgres:migrate` 默认为完全只读 plan；`postgres:migrate:apply` 才允许写入。
- `ensure-postgres-schema.js` 已改为部署前应用 migration，并输出代码与数据库 migration head。
- core、US company、vector 和 legal document 四组 schema 已全部纳入统一 registry。
- wiki、vector 和 legal document store 已移除运行时 schema SQL，只执行 readiness 校验。
- 使用临时 PostgreSQL 17 + pgvector 验证空 schema、并发 apply、重复执行和版本记录。
- 远端验收增加只读 migration head 校验；数据库落后于代码 registry 时部署验收失败。
- GitHub `PostgreSQL Migrations` workflow 在 pull request 和 `main` push 中启动独立
  PostgreSQL 16，验证 migration 并发执行、重复执行和 registry head；CI 强制模式缺少
  数据库连接时直接失败，不允许静默跳过。
