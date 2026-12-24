---
Author: "@codex"
Created: 2026-07-23
Updated: 2026-07-23
Status: Reference
---

# 招股书估值与后台任务权威模型

## 动机

Momenta 招股书任务暴露出两个同源问题：系统把表现文本和进程内状态当成了领域事实。

- 估值生成器、确定性补全器和事实审计分别从 Markdown 或 AI 自由文本重新解析收入、币种、单位和隐含价值。AI 给出的 `24.13亿人民币`、`21.94亿港元`、`百万元` 等文本被不同组件解释后，产生约百倍单位错误；修复稿又会被后续装配器用旧档案覆盖。
- 后台任务的内存 Map、恢复扫描和 Postgres 整行 upsert 都能改写状态。在终态提交窗口内，恢复器可以把刚完成的任务降回 `queued`；过期的 `shutdownAt` 又能覆盖新心跳，把实际仍在运行的任务标成失败。

本提案建立两个权威领域模型：估值只从类型化场景计算并渲染一次；任务只通过带版本和租约的状态机迁移。AI 继续负责研究假设和事实语义，不再负责算术、币种换算或任务状态。

## 方案

### 1. 类型化估值场景

新增 `ProspectusValuationModel`，统一保存收入年度、实际/预测属性、金额、币种、单位、来源页、估值指标、倍数区间、触发条件和失效条件。系统遵循以下规则：

1. 招股书收入是事实锚点；AI 只提出预测收入、倍数和情景假设。
2. 隐含价值始终由程序执行 `收入 × 倍数`，忽略 AI 自由文本中的隐含价值结果。
3. 未提供汇率及汇率日期时不做跨币种换算，整张表沿用收入币种。
4. 装配、修复、发布前规范化和估值审计使用同一模型及同一渲染器。
5. 已有自由文本档案通过兼容适配器升级；无法确定币种时明确标为未知，不擅自按港元或人民币解释。

### 2. 持久化任务状态机

新增统一 `JobStateMachine`，允许的主迁移为：

```text
queued -> running -> completed | failed | cancelled
running -> queued 仅允许持有当前版本的恢复调度器执行
terminal -> non-terminal 永远禁止
```

Postgres `wiki_jobs` 增加 `version`、`lease_id`、`lease_expires_at` 和 `outcome`：

- worker 原子领取任务并获得租约；领取时清空历史 `shutdownAt`。
- 更新使用版本比较，旧快照不能覆盖新状态。
- 心跳与租约决定运行任务是否失效，历史停机时间不再优先于新心跳。
- 终态写入完成前任务仍保留在 active 集合，关闭终态提交竞态窗口。
- 报告已生成但因真实事实冲突保留草稿时，任务状态为 `completed`，业务结果为 `draft_blocked`。

文件状态存储保留兼容实现，但同样调用领域状态机并禁止终态回退。

### 3. 恢复与可观测性

- 每次恢复扫描先清理过期内存完成缓存。
- Postgres 恢复使用原子 claim/requeue，不再回写读取时的整份任务快照。
- 恢复后的运行记录清除停机标记并写入新 lease。
- 状态摘要返回 `version`、`leaseId`、`leaseExpiresAt` 和 `outcome`，便于区分执行失败与质量阻断草稿。
- 现有 checkpoint 继续作为阶段恢复凭证；本次先保证 checkpoint 不被旧快照覆盖，模块级细分 checkpoint 由各领域流水线渐进接入。

## 影响范围

- `industry-prospectus/prospectus-valuation-model.js`
- `industry-prospectus/prospectus-valuation-table-builder.js`
- `industry-prospectus/prospectus-valuation-context-service.js`
- `industry-prospectus/prospectus-research-dossier-service.js`
- `storage/jobs/job-state-machine.js`
- `storage/jobs/background-job-starter.js`
- `storage/jobs/persisted-job-service.js`
- `storage/jobs/persisted-job-lifecycle.js`
- `storage/jobs/job-store.js`
- `storage/postgres/postgres-job-store.js`
- `storage/postgres/jobs/postgres-job-lease-store.js`
- `storage/postgres/jobs/postgres-job-write-repository.js`
- Postgres migration registry and focused regression tests

## 验收标准

- [x] Momenta 式 `亿人民币/亿港元/百万元` 混合文本不会改变程序计算单位；无汇率时不跨币种换算。
- [x] AI 提供的错误隐含价值不会进入最终 Bear/Base/Bull 表，三种情景均可从类型化字段复算。
- [x] 修复后重新装配不会恢复旧的错误金额。
- [x] terminal 状态不能被延迟的 queued/running 快照覆盖。
- [x] worker 恢复时清空旧 shutdown 标记，新心跳优先于历史停机时间。
- [x] 恢复扫描与终态提交并发时不会产生幽灵 queued 任务。
- [x] 阻断草稿记录为 `completed + draft_blocked`，执行失败记录为 `failed`。
- [x] 专项测试、语法、lint、迁移注册检查和全量测试通过。

## 验证记录

- Momenta 混合币种回归确认 AI 自由文本中的 `320/600/1300亿港元` 不进入最终表，程序按人民币收入计算为 `193.04/432/864亿元人民币`。
- 估值、修复、任务状态、并发恢复、Postgres 写入和迁移专项回归 96 项通过。
- 全量 `tests/*.test.js` 通过，包含架构行数、Postgres 顶层模块数和模板使用守卫。
- `npm run check:syntax`、`npm run lint`、迁移校验和和 `git diff --check` 通过。

## Review 意见

- 2026-07-23：用户确认采用“类型化估值模型 + 数据库权威任务状态机”的系统方案，不再通过增加 prompt、正则或放松事实审计解决。
