---
Status: Done
Archived: 2026-07-03
ArchiveReason: Completed ingest architecture convergence plan; retained for history.
---

# 入库架构收敛开发计划

> 日期：2026-06-28  
> 目标：把现有“入口很多、自动副作用多、状态双轨”的入库架构，逐步收敛为任务协议统一、状态机清晰、发布策略显式、测试可覆盖的工作流。

## 总体原则

- 先新增纯模块和测试，再小范围接入现有链路。
- 不一次性重写 `ingest-service.js` 和 `entry/entry-workflow-service.js`。
- 每个阶段都必须有测试代码，避免只停留在文档设计。
- 先统一协议和策略，再迁移存储和事实模型。

## 阶段 1：统一入库任务协议

目标：

- 所有入口统一生成 `IngestJob` 形态。
- 手工、批量、飞书、融资雷达都至少带有统一 `origin`、`priority`、`idempotencyKey`、`payload`。
- 先保持现有执行路径不变，只把 payload 规范化。

开发任务：

1. 新增 `ingest-job-protocol.js`
   - 提供 `normalizeIngestJobPayload(payload, meta)`。
   - 提供 `buildCompanyIngestPayload(input, meta)`。
   - 提供 `buildIngestIdempotencyKey(payload)`。
   - 提供 `resolveIngestPriority(payload)`。

测试：

- 新增 `tests/ingest-job-protocol.test.js`。
- 覆盖手工入库、批量入库、融资雷达、飞书来源的 origin/priority/idempotencyKey。
- 覆盖公司名、entryName、entryType 的统一规范化。

接入点：

- `routes/api-router.js` 的 `/api/ingest-materials` 入参规范化。
- `batch-ingest-queue.js` 生成队列 payload 时使用协议模块。

## 阶段 2：显式入库状态机

目标：

- 将入库阶段固定为可验证状态机。
- 统一 progress stage，减少各入口随意写字符串。

开发任务：

1. 新增 `ingest-state-machine.js`
   - 定义 `INGEST_STAGES`。
   - 提供 `normalizeIngestStage(stage)`。
   - 提供 `buildIngestProgressEvent(stage, patch)`。
   - 提供 `canTransitionIngestStage(from, to)`。

测试：

- 新增 `tests/ingest-state-machine.test.js`。
- 覆盖合法/非法状态跳转。
- 覆盖旧 stage alias 到新 stage 的归一。
- 覆盖 progress event 必带 `stageIndex/status/updatedAt`。

接入点：

- `ingest-service.js` 中核心 progress 事件使用 `buildIngestProgressEvent()`。
- 保留现有 stage 字符串兼容，但通过 alias 归一。

## 阶段 3：发布策略显式化

目标：

- 入库是否自动发布不再只靠 `autoApprove/bypassQualityGate` 两个布尔值隐式决定。
- 对“无上传资料且无公开证据”的公司入库默认降级为待审核。
- 行业报告可保留自动发布，但策略中明确原因。

开发任务：

1. 新增 `ingest-publish-policy.js`
   - 提供 `resolveIngestPublishPolicy({ entryType, options, material, draft })`。
   - 返回 `autoApprove`、`bypassQualityGate`、`requiresHumanReview`、`reasons`。

测试：

- 新增 `tests/ingest-publish-policy.test.js`。
- 覆盖公司有上传资料、公司纯公开证据不足、行业报告、显式关闭自动发布、显式绕过门禁等场景。

接入点：

- `ingest-service.js` 在调用 `approveGeneratedDraft()` 前应用策略。
- 被策略降级的草稿仍入库、归档、进入待审核，不自动发布。

## 阶段 4：发布后副作用隔离

目标：

- 公司发布后 CEO 人物联动从审批函数内联逻辑逐步迁出。
- 先封装为 post-publish hook，后续再改为异步事件。

开发任务：

1. 新增 `entry/entry-post-publish-hooks.js`
   - 提供 `runEntryPostPublishHooks({ state, entry, context })`。
   - 第一版只封装现有 CEO 人物创建/补全排队。

测试：

- 新增 `tests/entry-post-publish-hooks.test.js`。
- 覆盖非公司不触发。
- 覆盖公司 CEO 触发人物 upsert。
- 覆盖 hook 失败时不影响主发布结果，记录审计事件。

接入点：

- `entry/entry-workflow-service.js` 发布成功后调用 hook。
- 第一版保持同步执行，后续改异步任务。

## 阶段 5：统一事实/证据模型设计

目标：

- 公司字段证据和人物 facts 统一到 `claims/evidence/sourceRefs`。
- 这一阶段先出 schema 和迁移测试，不急于全量迁移。

开发任务：

1. 新增 `fact-claim-model.js`
   - 定义统一 claim/evidence/sourceRef normalize。
   - 支持从公司 `fieldEvidence` 和人物 `personFacts` 适配。

测试：

- 新增 `tests/fact-claim-model.test.js`。
- 覆盖公司字段证据转换。
- 覆盖人物事实转换。
- 覆盖 sourceRef 去重。

## 本轮已计划落地的任务

本轮先完成阶段 1-3：

- 新增入库任务协议模块和测试。
- 新增入库状态机模块和测试。
- 新增发布策略模块和测试。
- 接入 `/api/ingest-materials` 和批量入库 payload。
- 接入公司入库自动发布策略，证据不足时自动降级到待审核。

阶段 4-5 作为后续迭代，避免在已有大量未提交改动的工作区里重构审批核心。

## 本轮完成情况

已完成：

- `ingest-job-protocol.js`：统一入库 payload 的 origin、priority、idempotencyKey、entryType/companyName/entryName。
- `ingest-state-machine.js`：定义入库标准阶段和旧 stage alias 归一。
- `ingest-publish-policy.js`：显式判断自动发布、绕过质量门禁和人工审核原因。
- `/api/ingest-materials`：入口 payload 先经过统一任务协议规范化。
- `batch-ingest-queue.js`：批量入库单条 payload 使用统一公司入库构造器。
- `ingest-service.js`：公司公开证据不足且无上传证据时，不再自动发布，保留草稿待审核，并记录 `ingest.publish_policy.review_required` 审计。

已补测试：

- `tests/ingest-job-protocol.test.js`
- `tests/ingest-state-machine.test.js`
- `tests/ingest-publish-policy.test.js`
- `tests/ingest-service.test.js` 增加“弱公开证据保留待审核草稿”集成测试。
- `tests/batch-ingest-queue.test.js` 现有批量 payload 测试继续覆盖接入后的行为。

已验证：

- `node --test tests/ingest-job-protocol.test.js tests/ingest-state-machine.test.js tests/ingest-publish-policy.test.js tests/ingest-service.test.js tests/batch-ingest-queue.test.js`
- `npm run check:syntax`

## 后续迭代记录

### 2026-06-28 第二轮：发布后 hook 隔离

提交：`23b95e1 Isolate entry post-publish hooks`

完成：

- 新增 `entry/entry-post-publish-hooks.js`。
- 将公司发布后的 CEO 人物联动封装为 post-publish hook。
- hook 对非公司条目无副作用。
- hook 失败时记录 `entry.post_publish_hook.failed`，不阻断主发布结果。

测试：

- `tests/entry-post-publish-hooks.test.js`
- `tests/entry-workflow-service.test.js`
- `tests/person-ceo-ingest-service.test.js`

### 2026-06-28 第三轮：统一 claim 适配层

提交：`0444130 Add unified fact claim adapter`

完成：

- 新增 `fact-claim-model.js`。
- 支持公司 `fieldEvidence` 转统一 `claim/sourceRefs`。
- 支持人物 `personFacts + evidence` 转统一 `claim/sourceRefs`。
- 支持 sourceRef 去重和 claim 状态归一。

测试：

- `tests/fact-claim-model.test.js`

### 2026-06-28 第四轮：公司草稿写入 claims

提交：`125dfd1 Project company evidence into draft claims`

完成：

- `ingest-pipeline/source-draft-builder.js` 在公司草稿保留 `fieldEvidence` 的同时，新增 `claims` 投影。
- 不迁移旧字段，不影响现有详情页/审核页读取。

测试：

- `tests/fact-claim-model.test.js`
- `tests/ingest-service.test.js`

### 2026-06-28 第五轮：发布条目 claims 投影

提交：`57e5bdf Project published entries into claims`

完成：

- 新增 `entry/entry-claims-service.js`。
- 新建公司条目和更新已有公司条目时，根据 `fieldEvidence` 重建 `entry.claims`。
- 人物条目可通过同一服务从 `personFacts/evidence` 投影 claims。

测试：

- `tests/entry-claims-service.test.js`
- `tests/entry-workflow-service.test.js`
- `tests/fact-claim-model.test.js`
- `tests/ingest-service.test.js`

### 2026-06-28 第六轮：claims 覆盖率摘要

提交：`86a2333 Add claim coverage summaries`

完成：

- 新增 `claim-summary-service.js`。
- 统计 claim 总数、状态分布、来源覆盖率、字段分布和是否需要审核。

测试：

- `tests/claim-summary-service.test.js`

### 2026-06-28 第七轮：entry claimSummary

提交：`3cfe5f0 Store claim summaries on entries`

完成：

- `attachEntryClaims()` 维护 `entry.claimSummary`。
- 无 claims 的条目会清理旧 `claims/claimSummary`。

测试：

- `tests/entry-claims-service.test.js`
- `tests/claim-summary-service.test.js`
- `tests/entry-workflow-service.test.js`

### 2026-06-28 第八轮：draft claimSummary

提交：`0c8eb40 Store claim summaries on drafts`

完成：

- 公司草稿生成 `claims` 时同步写入 `draft.claimSummary`。

测试：

- `tests/ingest-service.test.js`
- `tests/claim-summary-service.test.js`

## 下一步建议

下一轮建议做“读取层暴露 claims 摘要”：

- 在 `postgres-wiki-store.js` compact entry 中保留 `claimSummary`，避免目录页加载完整 claims。
- 在 entry detail API 中返回完整 `claims` 和 `claimSummary`。
- 前端先只展示摘要，不展开所有 claim 明细。

这一轮需要小心 `postgres-wiki-store.js`、`routes/api-router.js` 当前仍有其他未提交重构差异，建议继续使用局部暂存，避免混入无关改动。
