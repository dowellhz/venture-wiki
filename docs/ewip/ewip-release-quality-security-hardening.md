---
Author: "@codex"
Created: 2026-08-02
Updated: 2026-08-02
Status: Reference
---

# EWIP: Release Quality and Supply-chain Hardening

## 动机

当前仓库已经具备较完整的本地质量门、发布检查、数据备份和运行健康检查，但仍存在五个会随代码规模放大的缺口：两个新增长函数使复杂度门失败；普通 Pull Request 没有统一执行完整质量检查；生产代码直接 rsync 到正在使用的目录，失败时可能留下部分同步；业务模块仍保留 runtime config 和 Postgres 基础设施边界例外；依赖与代码安全扫描没有形成 Pull Request 门禁。

本提案不通过增加复杂度基线、隐藏依赖边界或降低测试范围让检查恢复绿色。目标是把问题从实现、持续集成、发布和供应链四个层面同时关闭。

## 方案

### 1. 复杂度清零

- 将入库 worker 的调度、运行时解析、任务执行和回收生命周期拆为单职责协作者。
- 将 US 雷达 Postgres Store 的工厂装配与状态、指标查询实现分离。
- 继续执行统一的函数 250 行、圈复杂度 50 门禁，不增加任何 baseline 条目。

### 2. Pull Request 统一质量门

- 新增通用 PR workflow，使用仓库锁定的 Node/npm 依赖运行语法、ESLint、类型、依赖边界、复杂度、测试和覆盖率检查。
- 对 main push 保留独立 smoke，PR 门负责在合并前阻断确定性代码问题。
- workflow 使用最小权限、并发取消和超时，检查名称保持稳定，便于在 GitHub branch protection 中设为 required check。

### 3. 原子发布

- 代码先同步到版本化 release 目录，不再覆盖正在运行的目录。
- `.env`、数据、备份、输出和版本化依赖保留在稳定 runtime 根目录，通过受控链接提供给 release。
- staged release 先完成 lockfile、依赖、schema 和启动前校验，再通过原子重命名切换 `current` 软链接。
- 所有 systemd unit 只引用稳定的 `current` 链接；readiness 失败时自动切回上一 release 并重启。
- 保留最近 release，清理前验证路径和 current/previous 引用，禁止递归删除宽泛目录。

### 4. 配置与存储边界收口

- 业务 service 通过构造参数接收配置，不再自行导入 `shared/runtime-config.js`。
- runtime 配置的唯一环境读取层保持在 `shared/runtime-config.js`；业务模块直接 `process.env` 必须为零，现有集中配置消费者继续用精确 baseline 阻止增长，并在后续触达时迁移为组合根注入。
- 业务服务不直接依赖具体 Postgres Store；为现有三条边界建立领域 port，并从组合根注入 adapter。
- 依赖检查的 baseline 只能减少，最终清零后删除例外机制。

### 5. 供应链安全门

- 新增 CodeQL、Dependency Review、Dependabot 配置和生产依赖 `npm audit` 高危门禁。
- workflow 权限最小化；依赖更新按 npm 与 GitHub Actions 分组，避免无界自动升级。
- 安全检查失败只阻断合并，不自动修改生产或自动部署。

## 自动通过与失败保留策略

- PR 只有在确定性质量与安全检查全部通过后才允许合并；不增加人工内容审核节点。
- 原子发布在 staged release 校验通过后自动切换；readiness 失败自动回滚到 previous release。
- 失败 release、检查日志和部署版本信息保留用于诊断；运行数据、草稿和任务状态存放在共享持久化目录，不随代码回滚丢失。
- 只有无法安全判定 current/previous 路径、数据库迁移不可逆且失败，或回滚后的服务仍不健康时才要求人工介入。

## 影响范围

- 质量与 CI：`package.json`、`.github/`、`scripts/check-*`、`tests/`。
- 入库与雷达：`ingest/`、`storage/postgres/`。
- 配置与存储组合：`server/`、`scripts/`、各业务领域 service。
- 部署：`scripts/deploy-remote.sh`、deployment runtime、systemd installers、运维文档。

## 验收标准

- [x] `npm run complexity:check` 通过且复杂度 baseline 仍为空。
- [x] 通用 Pull Request workflow 覆盖完整确定性质量门，检查名称可配置为 required。
- [x] 部署只在 staged release 验证后原子切换，注入失败测试证明 current 不变。
- [x] readiness 失败测试证明会恢复 previous release，数据和任务状态不丢失。
- [x] 业务目录直接 `process.env` 和业务到 Postgres 实现的边界均为零；集中 runtime-config 消费者有精确、只能缩减的治理清单。
- [x] CodeQL、Dependency Review、Dependabot 和生产依赖 audit 均已配置。
- [x] 聚焦测试与完整 `npm run check` 通过。

## 实施记录

- 复杂度检查结果为 1846 个文件、24635 个函数、0 个 baseline 条目。
- 依赖检查结果为 3342 个模块、0 个循环依赖、0 个业务直接 `process.env`、0 个业务到 Postgres 实现依赖；61 个集中 runtime-config 消费者继续由精确缩减清单治理。
- 发布执行测试会在临时目录真实切换 `current`，并注入切换后失败，验证自动恢复 `previous`；共享数据目录不随 release 切换。
- `npm audit` 当前为 0 个已知漏洞；完整 `npm run check` 于 2026-08-02 通过。
- GitHub required checks 和私有仓库安全功能授权属于仓库设置，配置合并后仍需由管理员启用并观察首次 workflow 结果。

## Review 意见

- @codex: 不采用扩大 allowlist、降低覆盖率或把 rsync 的 `--delay-updates` 误称为原子发布；发布安全以版本化 release、单一 current 指针和可验证回滚为准。
