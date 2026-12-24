---
Status: Reference
Updated: 2026-07-30
---

# 公司入库相关程序功能整理

> 整理日期：2026-06-28  
> 范围：本仓库中与“公司/资料入库”直接相关的前端入口、后端服务、后台任务、数据落点和运维脚本。本文只描述现有程序功能，不涉及代码改动方案。

## 1. 总体结论

当前入库不是单一接口，而是一组围绕 `/api/ingest-materials` 的程序族：

- 手工入库：网页端上传文件、粘贴文本、只填公司名、行业 Deep Research、人物资料入库。
- 批量入库：网页端一次提交多个公司名，后端 Postgres 队列逐条处理。
- 后台入库：`wiki_jobs` 持久化任务，由 `scripts/ingest-worker.mjs` 恢复和执行。
- 融资雷达自动入库：`scripts/financing-radar-worker.mjs` 发现融资候选后自动触发公司入库。
- 飞书入库：飞书 webhook / 长连接接收文本、链接、文件，路由为后台入库任务。
- 入库后联动：公司草稿发布后自动生成/更新 CEO 人物条目，并排队做人物补全。

核心处理链路为：

```text
入口提交
  -> 任务/队列包装
  -> 材料规范化和文件解析
  -> 公司公开资料检索和补充检索
  -> RAG / DeepSeek 分析生成草稿
  -> 来源归档和向量索引
  -> 质量门禁和自动发布
  -> 条目、来源、版本、审计、人物联动写入
```

## 2. 用户入口和 API

| 入口 | 前端/触发方 | 后端接口 | 功能 |
| --- | --- | --- | --- |
| 公司手工入库 | `frontend/ingest-action-controller.js`、`frontend/ingest-view-model.js` | `POST /api/ingest-materials` | 上传文件、粘贴文本、只填公司名；默认自动公开检索并自动审批发布。 |
| 行业研究报告入库 | 同上，`entryType = "行业"` | `POST /api/ingest-materials` | 调 Open Deep Research 生成 Markdown 报告，按原文/报告模式入库并发布。 |
| 人物资料入库 | 同上，`entryType = "人物"` | `POST /api/ingest-materials` | 要求上传或粘贴资料，按 Markdown 条目入库。当前更像“原文/文章入库”，不是公司链路的公开检索。 |
| 文件预解析 | `ingest-client.js` / 入库控制器 | `POST /api/extract-file` | 前端上传前提取文件内容；后台任务也可由后端再次解析 `dataBase64` 或 `stagedPath`。 |
| 批量公司入库 | `frontend/batch-ingest-controller.js` | `POST /api/batch-ingest`、`GET /api/batch-ingest/status`、`GET /api/batch-ingest/recent` | 提交公司名列表，逐条生成公司入库任务，支持状态轮询。 |
| 公司补全 | 后端服务调用 | `ingestService.researchCompany()` | 给公司名和可选 URL，构造“空公司条目补全”资料后进入公司入库/审批。 |
| 融资雷达自动入库 | `scripts/financing-radar-worker.mjs` | `POST /api/ingest-materials` | 候选融资公司满足条件后，以“融资雷达后台/融资雷达”身份提交公司入库。 |
| 飞书入库 | `connectors/feishu/*` | `POST /api/connectors/feishu/webhook`，后台转入 `wiki_jobs` | 接收飞书文本、链接、文件，识别入库意图并创建后台入库任务。 |
| 人物补全 | 人物详情页或后台 CEO 联动 | `/api/persons/:entryId/enrichment-jobs` 等 | 给人物条目补充 URL、文本、检索计划，生成/接受/拒绝人物事实。 |

## 3. 核心服务分工

### 3.1 `ingest-service.js`

公司/行业/人物通用入库编排器，主要职责：

- `ingestMaterials(payload, context)`：总入口。校验类型和名称，建立 checkpoint，逐份材料处理，最后持久化结果。
- `researchCompany(payload)`：公司名补全入口，把 URL 抓取或 AI 公开信息提示包装成资料后进入 `ingestMaterial`。
- `ingestMaterial(state, material, options, context, resume)`：公司入库主流程。
- `ingestMarkdownEntry(...)`：行业、人物、政策法规等非公司 Markdown 条目入库。
- `enrichMaterialWithPublicInfo(...)`：调用公开资料补全步骤。
- `approveGeneratedDraft(...)`：调用 `entry-workflow-service` 自动审批，审批后自动 lint 两轮。

公司入库的阶段事件大致为：

```text
prepare
public-enrichment
company-research-plan
ai-analysis / company-field-analysis
archive-vector
write-review / publish
```

### 3.2 `ingest-pipeline/*`

入库主流程拆出来的步骤模块：

- `prepare-materials.js`：统一 payload，支持 `公司/行业/人物/政策法规`，生成默认空白材料。
- `public-enrichment-step.js`：公司公开资料补全。合并上传资料、公开网页、搜索摘要、research agent 补充检索、融资轮次补搜。
- `analyze-draft-step.js`：调用 `modelAnalysisService.analyzeMaterial()`，生成 `source` 和 `draft`，同步公司结构化字段、证据和质量分。
- `archive-index-step.js`：归档材料并写入向量索引；Deep Research Markdown 报告不阻塞向量索引。
- `source-draft-builder.js`：构造 `wiki_sources_core` 和 `wiki_drafts` 所需 JSON 记录，并计算来源指纹去重。
- `ingest-checkpoint.js`：保存材料级 checkpoint，支持后台任务恢复，记录公司字段组进度。

### 3.3 `entry/entry-workflow-service.js`

草稿审批、发布、更新已有条目的核心服务。入库最终是否成为正式条目由这里决定：

- `approveDraft()` / `approveDraftInState()`：校验草稿、计算质量、执行公司质量门禁、合并或新建条目。
- 公司发布前会做 `canonicalizeCompanyEntry()`，修正融资历史等结构问题。
- 已有公司按名称/别名合并，新公司创建正式 `entry`。
- 发布后标记来源 `usedBy`，更新 pipeline 状态，删除草稿。
- 公司发布后调用 CEO 人物联动，创建/更新人物条目并排入人物补全任务。

### 3.4 模型、检索和质量相关服务

- `model-analysis-service.js`：以 DeepSeek 结构化分析生成草稿、Markdown 摘要和 CEO 名称等语义字段；`ingest/local-analyzer.js` 是模型不可用时的遗留最小草稿 fallback，不应被当作等价语义判断。
- `crawler/crawler-service.js`、`crawler/providers/*-provider.js`：公开网页搜索和抓取。
- `research-agent-service.js`：按资料缺口生成补充查询并抓取。
- `company/research/company-research-plan-service.js`：确定公司字段组研究计划。
- `company/evidence/company-evidence-service.js`：为公司字段生成证据状态。
- `draft-quality-service.js`、`company/quality/company-quality-gate-service.js`：草稿质量评分和自动发布门禁。
- `citation-evidence-service.js`：发布条目引用证据。
- `material-vector-indexer.js`、`postgres-vector-store.js`：材料切块、embedding、pgvector 入库。

## 4. 公司入库详细链路

### 4.1 材料准备

来源可以是：

- 上传文件：前端或后端解析为 Markdown/text。
- 粘贴文本：直接进入材料正文。
- 空公司名：生成 `company-only://公司名` 空材料，依赖公开检索补全。
- 飞书文件：下载后走同一套文档解析。
- 融资雷达候选：把候选摘要、来源 URL、融资信息包装成材料。

`prepareIngestMaterials()` 输出：

- `companyName`
- `normalizedMaterials`
- `options`：上传人、渠道、来源类型、入库类型、自动审批、是否绕过质量门禁等。

### 4.2 公开资料补全

只对 `entryType = "公司"` 走此步骤。逻辑在 `public-enrichment-step.js`：

- 先保留上传资料为最高优先级。
- 调 `crawlerService.fetchCompanyPublicInfo(companyName)` 获取公开网页。
- 无正文时用搜索摘要作为低可信线索。
- 调 `researchAgentService.enrichCompanyMaterial()` 根据缺口补充最多若干查询。
- 调融资轮次补搜，补齐早期/缺失融资历史。
- 合并后写入 `material.text`，并保留 `publicPages`、`researchPlan`、`sourcePriority`、`requireSourceVerification`。

### 4.3 模型分析和草稿生成

`analyze-draft-step.js`：

- 给材料附加公司分类配置。
- 调 `modelAnalysisService.analyzeMaterial()`。
- 推断 `type/title/summary`。
- 选择栏目并同步 `公司简介/companyIntro/companyIntroData/sections`。
- 生成 `source`、`draft`、`fieldEvidence`。
- 计算 `draft.quality`。

公司草稿核心字段：

- `title`、`type = "公司"`、`summary`
- `companyIntro`、`companyIntroData`
- `sections`、`formattedSections`
- `fieldEvidence`
- `sourceIds`
- `researchPlan`
- `quality`

### 4.4 归档和向量索引

`material-archive.js` 会写入：

```text
data/materials/<公司名>/<YYYYMMDD>/<sourceId>/
  manifest.json
  uploaded.txt / uploaded.md
  cleaned.txt / cleaned.md
  public-pages/page-xx.json|txt|md
  assets/...
```

`material-vector-indexer.js` 会把归档材料转换为文档和切块，写入：

- `wiki_documents`
- `wiki_chunks`

行业 Deep Research Markdown 报告会先发布，不让向量索引阻塞。

### 4.5 发布和合并

自动审批默认开启。`entry/entry-workflow-service.js` 做：

- 检查是否有可用来源正文。
- 规范化草稿内容。
- 计算质量分和公司门禁。
- 公司条目按名称/别名匹配已有条目，存在则合并，不存在则新建。
- 写入引用、字段证据、来源关联、版本记录。
- 更新 pipeline 为“已发布”。
- 发布后自动 lint 两轮。

## 5. 批量入库

相关文件：

- `batch-ingest-queue.js`
- `batch-ingest-queue-store.js`
- `frontend/batch-ingest-controller.js`
- `tests/batch-ingest-queue.test.js`

功能：

- 前端提交多个公司名。
- 每个公司生成一条 `wiki_batch_ingest_items`。
- 队列按顺序 claim 单条任务。
- 单条任务实际调用 `ingestService.ingestMaterials()`。
- 支持单条超时、重试、失败分类、状态轮询。
- 成功后记录 entry version，审计 `batch_ingest.item.succeeded`。

注意：

- 批量队列依赖 Postgres。
- 单条默认超时来自 `BATCH_INGEST_ITEM_TIMEOUT_MS`。
- 最大尝试次数来自 `BATCH_INGEST_MAX_ATTEMPTS`。

## 6. 后台任务和 worker

### 6.1 `job-manager.js`

提供：

- `startBackgroundJob()`：服务进程内后台任务。
- `enqueuePersistedJob()`：写入 `wiki_jobs`，等待 worker。
- `getJobStatus()`：前端轮询任务状态。
- checkpoint / progressEvents / result 摘要。
- 服务重启后恢复可恢复任务。

### 6.2 `scripts/ingest-worker.mjs`

后台 worker，处理：

- `ingest-materials`
- `person-ceo-enrichment`
- `person-enrichment`

主要功能：

- 从持久化 job 中恢复 queued/running 任务。
- 空闲阶段只加载队列、job lifecycle 和 Postgres 持久化核心；领取到任务后才按需加载 AI、爬虫、RAG、文档解析和研究服务。
- 跳过服务端自管的飞书运行中任务。
- 按优先级处理：手工任务优先，融资雷达任务较低。
- 执行 `ingestService.ingestMaterials()`。
- 超时、失败、取消、checkpoint 恢复。

## 7. 融资雷达自动入库

相关文件：

- `radar-company/admin-service.js`
- `scripts/financing-radar-worker.mjs`
- `radar-company/auto-ingest-utils.js`
- `radar-company/state.js`

功能链路：

```text
融资雷达扫描
  -> 发现候选公司/融资事件
  -> 去重、失败分类、限流/背压
  -> 获取跨进程自动入库 lease
  -> 补充来源证据并串行化选择本轮候选
  -> 调 /api/ingest-materials 创建公司入库任务
  -> 任务完成后回写候选 auto_ingest_status
  -> 可选飞书通知
```

数据落点：

- `wiki_financing_radar_candidates`
- `wiki_financing_radar_runs`
- `wiki_jobs`
- 成功后同普通公司入库写 `wiki_entries/wiki_sources_core/wiki_entry_versions`。

常驻 worker 和管理页触发的 `--once` 进程共享
`data/financing-radar-auto-ingest.lock`。lease 覆盖“完成任务对账、来源补证、候选
选择和入队”整个临界区，避免两个进程对同一候选重复搜索和消耗模型 Token。
持有进程退出或锁超过 stale 时由统一 worker lock 自动清理；拿不到 lease 的
进程只跳过本轮自动入库，候选和已有草稿保持不变，后续轮询会自动重试。

## 8. 飞书入库

相关文件：

- `connectors/feishu-connector.js`
- `connectors/feishu-long-connection-service.js`
- `connectors/feishu/qa-router.js`
- `connectors/feishu/event-utils.js`
- `connectors/feishu/conversation-store.js`
- `connectors/feishu/sender.js`

能力：

- HTTP webhook：`POST /api/connectors/feishu/webhook`。
- 长连接：服务启动后可自动连接飞书。
- 支持文本、链接、文件消息。
- 识别 `ingest_material` 意图后进入入库任务。
- 配置 `FEISHU_APP_ID/FEISHU_APP_SECRET` 后可下载文件附件。
- 入库完成后可回传状态、报告或广播消息。

本地辅助数据：

- `data/feishu-conversations.json`
- `data/pending-feishu-materials/*.json`
- `data/pending-feishu-reports/*.json`
- `data/feishu-receive-targets.json`

## 9. 人物/CEO 入库和补全

### 9.1 公司发布后的 CEO 人物联动

相关文件：

- `person/ceo/person-ceo-ingest-service.js`
- `person/ceo/person-ceo-enrichment-service.js`
- `person/model/person-fact-model.js`
- `person/services/person-fact-ai-cleaner-service.js`

功能：

- 公司条目发布后，从 `companyIntroData.basicInfo.CEO` 或公司 CEO 栏抽取姓名。
- 创建或更新 `type = "人物"` 条目。
- 写入 `personProfile`、`personFacts`、`evidence`、`sections`。
- 同名人物会按关联公司匹配，避免简单重复。
- 生成当前任职、工作经历、profile 等 accepted fact。
- 再排入 `person-ceo-enrichment` 做公开资料补全。

### 9.2 人物资料补全

相关文件：

- `person/services/person-source-enrichment-service.js`
- `person/services/person-entry-update-service.js`
- `person/routes/person-routes.js`

接口：

- `POST /api/persons/:entryId/enrichment-jobs`
- `GET /api/persons/:entryId/enrichment-jobs`
- `POST/PATCH/accept/reject/merge facts`
- `POST/GET evidence`

功能：

- 人工 URL、人工文本、搜索计划、研究计划。
- 从文本中抽候选 facts。
- 支持候选事实接受、拒绝、合并。
- 接受后重建人物 sections 和版本记录。

## 10. 数据落点

### 10.1 Postgres 主表

| 表 | 内容 |
| --- | --- |
| `wiki_entries` | 已发布条目，公司、行业、人物都在这里。 |
| `wiki_drafts` | 待审核/待发布草稿。自动审批成功后会删除对应草稿。 |
| `wiki_sources_core` | 入库来源记录，包含 path、publicPages、researchPlan、parsedText、archivePath 等。 |
| `wiki_pipeline_items` | 入库流水线展示状态。 |
| `wiki_entry_versions` | 条目版本快照和原因。 |
| `wiki_jobs` | 后台入库、人物补全等持久化任务。 |
| `wiki_batch_ingest_items` | 批量入库单条队列。 |
| `wiki_audit_events` | 入库、质量、发布、失败、雷达等审计事件。 |
| `wiki_industry_reports` | 行业 Deep Research 报告元数据。 |
| `wiki_financing_radar_candidates/runs` | 融资雷达候选和运行记录。 |
| `wiki_documents/wiki_chunks` | pgvector 文档和切块索引。 |

### 10.2 文件落点

- `data/materials/...`：入库资料归档。
- `data/state.json`：无 Postgres 时的本地主状态；Postgres 模式默认不读取、生成或维护该文件。
- `data/financing-radar-sources/...`：融资雷达来源文件。
- 飞书 pending 文件见第 8 节。

## 11. 运维开关和脚本

### 11.1 常用脚本

- `node server.mjs`：启动主服务。
- `node scripts/ingest-worker.mjs`：执行持久化入库任务。
- `node scripts/financing-radar-worker.mjs`：融资雷达扫描和自动入库。
- `node scripts/wiki-lint-worker.mjs`：Wiki 清洗/检查 worker。
- `npm test`：单元测试。
- `npm run check:syntax`：JS 语法检查。

### 11.2 关键环境变量

- `DATABASE_URL`：启用 Postgres 主路径、批量队列、持久化 job。
- 入库持久化不再使用独立 feature flag：启用 Postgres 时固定走定向 ingest repository；未启用 Postgres 时才通过 `storage/local/ingest-state-adapter.js` 使用带审计的本地 state 降级。
- `WIKI_INGEST_SECTION_TRACE=1`：打开公司入库字段链路追踪，写 `ingest.section_trace` 审计。
- `WIKI_POSTGRES_FILE_SNAPSHOT_ENABLED=1`：显式生成 Postgres 文件灾备快照；默认关闭。
- `WIKI_POSTGRES_FILE_MIRROR_WRITE_ENABLED=1`：显式维护 Postgres 写入后的文件镜像；默认关闭。
- `WIKI_WORKER_POSTGRES_FILE_SNAPSHOT_ENABLED=1`：允许 worker 参与灾备快照，同时要求开启 Postgres 文件快照；默认关闭。
- `BATCH_INGEST_ITEM_TIMEOUT_MS`：批量入库单条超时。
- `BATCH_INGEST_MAX_ATTEMPTS`：批量入库最大尝试次数。
- `FEISHU_APP_ID/FEISHU_APP_SECRET/FEISHU_VERIFICATION_TOKEN`：飞书接入。
- `FINANCING_RADAR_FEISHU_NOTIFY_ENABLED`：融资雷达完成后是否飞书通知。
- `FINANCING_RADAR_MAINTENANCE_POLL_MS`：融资候选恢复、补证和自动入库维护间隔，默认 10 分钟；手工扫描任务仍按轻量调度轮询及时领取。

## 12. 质量和风控机制

已有机制：

- 来源指纹去重：`buildSourceFingerprint()`。
- 上传资料优先级高于互联网补充资料。
- 无可用来源正文时禁止发布。
- 公司质量门禁：低质量、缺证据、结构异常时可阻断自动发布。
- 公司字段证据：`fieldEvidence`。
- 发布后自动 lint 两轮。
- stale state 写入重试：长任务写状态冲突时基于最新 state replay。
- 后台任务 checkpoint：材料级恢复，避免重启后完全重跑。
- 融资雷达背压和去重：防止自动入库堆积。
- 批量入库超时、重试、discard 分类。

## 13. 当前待确认/待统一点

以下是从代码阅读看到的边界问题，不代表一定是缺陷：

- “人物资料入库”和“公司 CEO 自动入库”是两条链路：前者走 Markdown 原文条目，后者走结构化 `personFacts`。需要明确产品上是否都叫“人物入库”。
- 行业报告先经过报告专用 publication decision 和事实审计；通过后才绕过通用 Entry 内容门并自动发布。“绕过通用门”不等于绕过质量检查。
- `state.json` 兼容路径仍存在，Postgres repository 路径和 full-state fallback 并存。
- 公司入库同时有公开检索、research agent、融资轮次补搜，失败会降级继续；需要在运营文档里定义哪些失败可接受。
- `ingest/local-analyzer.js` 仍会在模型不可用时组装带语义外观的公司栏目；后续应将其限制为确定性结构清理，并让未确认语义字段进入 AI 重试或阻断草稿。
- 自动审批默认开启，质量门禁和定点修复是主要防线；人工介入只用于审计不可用、正文严重缺失、实体身份不明、关键证据冲突或无法隔离的高风险事实，并必须保留草稿和重试入口。
- 飞书入库意图依赖消息识别和上下文，建议单独补一份“飞书消息格式规范”。

## 14. 快速定位索引

| 想看什么 | 文件 |
| --- | --- |
| 入库总编排 | `ingest-service.js` |
| 入库 API 路由 | `routes/api-router.js` |
| 前端入库表单 | `frontend/ingest-action-controller.js`、`frontend/ingest-view-model.js` |
| 批量入库 | `batch-ingest-queue.js`、`frontend/batch-ingest-controller.js` |
| 后台 job | `job-manager.js`、`job-store.js`、`scripts/ingest-worker.mjs` |
| 草稿审批发布 | `entry/entry-workflow-service.js`、`entry/entry-approval-merge-service.js` |
| 公司公开检索补全 | `ingest-pipeline/public-enrichment-step.js`、`crawler/crawler-service.js`、`research-agent-service.js` |
| 模型分析草稿 | `ingest-pipeline/analyze-draft-step.js`、`model-analysis-service.js` |
| 资料归档/向量 | `material-archive.js`、`material-vector-indexer.js`、`postgres-vector-store.js` |
| 公司质量/证据 | `company/quality/company-quality-gate-service.js`、`draft-quality-service.js`、`company/evidence/company-evidence-service.js` |
| 融资雷达入库 | `scripts/financing-radar-worker.mjs`、`radar-company/admin-service.js` |
| 飞书入库 | `connectors/feishu-*`、`connectors/feishu/*` |
| CEO 人物联动 | `person/ceo/person-ceo-ingest-service.js`、`person/ceo/person-ceo-enrichment-service.js` |
| 人物事实补全 | `person/services/person-source-enrichment-service.js`、`person/routes/person-routes.js` |
| 数据库 schema | `sql/postgres-wiki-core.sql`、`sql/postgres-vector-index.sql` |
