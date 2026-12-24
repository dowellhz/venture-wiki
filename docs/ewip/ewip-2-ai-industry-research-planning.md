---
Author: "@codex"
Created: 2026-07-26
Updated: 2026-07-26
Status: InProgress
---

# EWIP-2: AI 驱动的行业研究规划、分题搜索与证据闭环

## 动机

当前行业研究把用户标题、固定模板和补充要求直接交给 Open Deep Research，再按完整标题逐页审核来源。综合标题会让能够支持产业链、主要玩家或技术路线等具体章节的官方资料被误判为无关，也无法观察 Deep Research 是否覆盖了用户真正关心的问题。

目标不是只提高模型 thinking 或继续扩写 prompt，而是新增一个结构化、可持久化、可降级的研究规划阶段，让同一计划同时驱动搜索、写作、来源审计和发布判断。

## 设计原则

- 使用结构化模型生成研究计划，不请求、保存或展示隐藏思维过程。
- 固定模板是最低栏目契约；AI 可以补充研究问题和子章节，不得删除核心栏目。
- 规划失败自动回退固定模板并继续生成，不形成新的质量卡点。
- 来源能支持任一章节或证据需求即可采纳，不要求覆盖完整标题。
- 普通来源不足是 warning；只有正文不完整、实体歧义、审计不可用或仍生效的 critical/high 事实问题才阻断。
- 自动修复有固定上限，失败后保留正文、计划、来源、错误和重试入口。

## 目标流程

```text
用户标题与要求
  -> 结构化研究规划
  -> 分研究问题和查询组搜索
  -> Deep Research 写作
  -> 来源按章节归属
  -> 高风险事实与完整性审计
  -> 定点修复
  -> 自动发布或保留可见草稿
```

## 研究计划契约

首版写入现有 `researchPlan.planning`，不新增数据库列：

```json
{
  "version": 1,
  "status": "generated",
  "objective": "研究目标",
  "decisionSummary": "研究边界摘要",
  "scope": {
    "included": ["纳入范围"],
    "excluded": ["排除范围"],
    "geography": ["中国"],
    "timeHorizon": "当前及未来 3-5 年"
  },
  "definitions": [{
    "term": "Token 效率",
    "definition": "工作定义",
    "ambiguities": ["歧义"]
  }],
  "questions": [{
    "id": "q1",
    "question": "研究问题",
    "importance": "critical",
    "evidenceTypes": ["官方技术文档", "基准测试"]
  }],
  "sections": [{
    "id": "s1",
    "title": "动态研究子题",
    "templateSection": "技术变化",
    "questionIds": ["q1"],
    "requiredEvidence": ["官方技术文档"],
    "claimRisk": "high"
  }],
  "queryGroups": [{
    "id": "search_s1",
    "sectionIds": ["s1"],
    "queries": ["中文查询", "英文查询"],
    "preferredSourceTypes": ["official", "paper"]
  }],
  "entities": [{
    "name": "实体名称",
    "type": "company",
    "aliases": ["英文名"],
    "relevantSectionIds": ["s1"]
  }]
}
```

Schema normalizer 负责数量限制、去重、引用关系校验和模板栏目补全。旧数据缺少 `planning` 时按固定模板构造兼容计划。

## 架构方案

### 规划服务

新增：

```text
report/industry-research-plan-schema.js
report/industry-research-plan-service.js
```

`createIndustryResearchPlanService(deps)` 注入 `structuredJsonModelService`、审计器和时钟，公开 `planResearch({ title, template, requirements }, context)`。模型调用使用独立 operation `industry_research_plan`。

### 显式 Pipeline

现有 `industry-research-service.js` 降为 facade，新增：

```text
report/industry-research-pipeline.js
report/industry-research-context.js
report/steps/industry-plan-step.js
report/steps/industry-seed-source-step.js
report/steps/industry-generate-step.js
report/steps/industry-source-audit-step.js
report/steps/industry-repair-step.js
report/steps/industry-finalize-step.js
```

每一步使用统一 `Result`，外部调用复用已有 retry 抽象，失败状态记录 step、原因和可重试性。

### 计划驱动生成

Prompt 同时包含固定一级栏目、动态研究子题、研究问题、查询组、优先来源和证据要求。动态子题映射到固定栏目下，critical/high 问题优先搜索；缺少证据的内容必须降级为分析或待核验。

首版复用 Open Deep Research 的搜索能力，不复制 Search Provider。执行记录表明某些查询组未运行后，再评估是否由系统预执行搜索。

### 章节级来源审计

审计输出新增：

```json
{
  "index": 0,
  "relevant": true,
  "confidence": 0.91,
  "supportedSectionIds": ["s3"],
  "supportedQuestionIds": ["q2"],
  "supportType": "official_product_fact",
  "reason": "支持主要玩家与软硬件生态章节"
}
```

官方厂商页面可支持公司、产品、生态和产业链事实。低置信度来源保留为 warning，主题无关页面继续拒绝。结果写入 `researchPlan.sourceRelevanceReviews`。

### 发布分级

- `critical/high`：高风险硬事实冲突、正文严重截断、实体歧义或审计不可用。
- `medium`：重要章节只有单一来源、玩家或技术路线覆盖不足。
- `low/warning`：普通查询无结果、可选案例和预测缺少多方来源。

critical/high 先执行一次定点补搜、删除或降级；修复后无高风险阻断且正文完整即自动发布。来源总数为零本身不是独立阻断，系统应审查正文中的高风险事实。

## 自动闭环契约

### 自动通过

- 正文完整且结构质量通过。
- 动态框架覆盖模板核心栏目。
- 不存在仍生效的 critical/high 事实阻断。
- 规划 fallback、普通查询失败、单一来源和 medium/low warning 均不阻断。

### 自动修复

1. 规划失败回退固定模板。
2. 查询无结果时基于同义词、英文术语和实体别名补搜一次。
3. 来源不支持章节时只排除该来源，不重跑整篇。
4. 高风险结论缺证时定点补搜；仍无证据则删除确定性数字或标记待核验。
5. 截断或空章节定点续写一次。
6. 只复审受影响章节，禁止无界全量循环。

### 人工介入与内容保留

仅在审计不可用且存在无法隔离的高风险事实、严重截断修复失败、关键证据冲突、实体歧义或修复达到上限后仍有 critical/high 阻断时介入。已生成正文始终写入可见草稿，保留计划、来源、错误、次数和 checkpoint。

## 开发阶段

### 阶段 0：基线测试

- 复现“具体章节来源被完整标题误拒”。
- 固化旧 `researchPlan` 兼容和发布行为。

### 阶段 1：规划服务

- 实现 schema、normalizer、fallback builder 和规划服务。
- 接入 worker/server 依赖装配。
- 规划失败继续生成并记录 warning。

### 阶段 2：计划驱动生成

- 拆行业研究 pipeline。
- 将计划、查询组和证据要求写入 prompt。
- 保存计划、耗时、模式和警告。

### 阶段 3：章节级来源审计

- 审计来源支持的章节、问题和支持类型。
- 更新来源水合与可追踪记录。

### 阶段 4：发布分级与有界修复

- 区分来源 warning 与高风险 blocker。
- 删除来源数量的无条件阻断。
- 设置修复次数上限和明确终态。

### 阶段 5：前端与运维观测

- 展示规划、查询覆盖、章节来源覆盖、修复和发布原因。
- 增加按 job/entry 查询执行链的只读诊断。

### 阶段 6：灰度与线上验证

- 用综合标题、普通行业标题和既有报告做回归。
- 检查自动发布率、fallback 率、章节覆盖和卡住任务。

## 测试与验收

新增规划 schema/service/pipeline 测试，扩展 audit、source、publication、ingest 和 worker runtime 测试。必须覆盖规划成功与 fallback、章节/多章节/无关来源、高风险数字、普通来源 warning、审计不可用、截断、修复上限、checkpoint 恢复和旧数据兼容。

提交前运行 `npm run check:syntax`、`npm run lint`、`npm test`。

- [x] 标题提交后先生成版本化研究计划。
- [x] AI 扩展框架仍覆盖模板核心栏目。
- [x] 规划失败继续生成，不形成新卡点。
- [x] 计划问题和查询组进入 Deep Research prompt。
- [x] 来源按章节而不是完整标题判定。
- [x] medium/low warning 不阻止自动发布。
- [x] 缺证高风险事实能够定点补搜、删除或降级。
- [x] 自动修复有上限且失败进入明确终态。
- [x] 失败时正文、计划、来源和错误均保留。
- [x] 新 service 全部依赖注入并有单元测试。
- [ ] 全量检查通过并完成线上 smoke。

## 不做事项

- 不保存隐藏思维链。
- 不用正则替代语义规划和来源判断。
- 不复制现有搜索实现。
- 不要求每个普通判断都有多方来源。
- 不对历史报告做全量自动重写。
- 不在本 EWIP 中重构招股书、论文或 US 公司研究。

## 实施记录

- 已新增版本化研究计划 schema、结构化 AI 规划服务和固定模板 fallback。
- 已将规划、种子来源、生成、来源审计和定点修复收敛为显式 Pipeline。
- Deep Research prompt 已包含动态子题、研究问题、查询组和证据类型。
- 来源审计已改为章节/问题支持关系，并记录章节覆盖。
- 已新增硬事实风险审计；缺证的 critical/high 数字或结论只修复一次，仍未解决时阻断并保留草稿。
- 来源数量为零、单一来源和普通章节覆盖不足已降为 warning，不再单独阻断完整报告。
- 行业报告详情已增加研究规划、研究调用、章节来源覆盖和提示摘要。
- 本地语法、Lint、类型、依赖、复杂度、前端 bundle 和全量单元测试已通过；待提交、部署和线上 smoke 后更新为 `Implemented`。

## Review 意见

- @codex: 按结构化规划实施，不采用只提高 thinking 并扩写单个 prompt 的方案。
