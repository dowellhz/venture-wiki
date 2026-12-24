---
Status: Reference
Updated: 2026-07-30
---

# Wiki 运行流程说明

本文按当前代码实际行为说明 Wiki 的主要自动化流程。粒度统一为：触发入口、核心链路、是否使用 AI、搜索/抓取方式、数据写入位置、是否会覆盖正式条目、后台配置和主要风险边界。

## 1. 普通公司入库

触发入口：

- 前端入库表单 `POST /api/ingest-materials`
- 批量入库队列最终也会调用同一入口
- 融资雷达自动入库也会提交公司入库任务

核心链路：

```text
资料输入/公司名
  -> prepareIngestMaterials()
  -> 公开资料补充 public-enrichment-step
  -> 公司研究计划 company-research-plan-service
  -> RAG 召回 embedding-rag-service
  -> DeepSeek 结构化分析 model-analysis-service
  -> normalizeAnalysisResult()
  -> wiki-text-normalizer 归一化
  -> buildSourceRecord/buildDraftRecord
  -> 质量检查和定点修复
  -> approveGeneratedDraft 或保留带阻断原因的可见草稿
  -> 写 entries/sources/drafts/pipeline/audit
```

是否使用 AI：

- 使用。主要由 `model-analysis-service.js` 调 DeepSeek 做结构化整理。
- AI 输出不会直接写入正式条目，会再经过 schema/normalizer/字段同步。
- AI 失败时当前仍会调用 `ingest/local-analyzer.js` 生成最小草稿。该遗留 fallback 会产生带语义外观的栏目，不能视为 CEO、融资、风险等事实已经得到模型确认；应保留材料和可重试状态，并继续收敛为“确定性规则只做格式、URL、日期、金额和 schema 清洗”。

搜索和抓取：

- 公司公开资料搜索由 `crawler-service.js` 组织。
- 通用搜索固定使用 Chromium Search；Bocha、DeepSeek WebSearch 和创业媒体站内搜索是独立补充来源。
- 网页正文读取先查全局网页语料和短期缓存，未命中时走静态 HTTP + Readability/Trafilatura；只有 SPA 空壳、反爬、空正文或质量信号要求渲染时才升级共享 Crawl4AI 浏览器。
- 静态和浏览器结果经过确定性质量检查及可选 AI 内容有效性审计；完整正文写入 `wiki_web_page_corpus`，模型调用方在自己的消费边界分块或裁剪。

数据写入：

- 来源：`sources`
- 草稿：`drafts`
- 正式条目：`entries`
- 归档材料：`data/materials/<公司>/<日期>/<sourceId>/`
- 向量索引：Postgres vector store
- 审计：`audit-log.jsonl` 和 Postgres audit 表

是否会覆盖正式条目：

- 可能会更新正式公司条目。
- 是否自动发布由 `ingest-publish-policy.js` 和入口 options 决定。
- 自动修复后正文仍为空或严重截断、实体身份无法可靠判定、关键证据互相矛盾，或仍存在无法隔离的 critical/high 事实阻断时保留草稿，不应直接覆盖。
- 可选来源不足、medium/low warning 或一般性警示必须保留并可观测，但不得单独阻止自动发布。

目录分类边界：

- 目录分类描述公司对外提供或研发的核心产品与服务，不描述内部采用的辅助技术。
- “大模型”属于必须经 AI 主营分类确认的高精度类目。只有把自研基础模型、通用模型、
  模型 API 或 MaaS 模型服务作为核心交付的公司才可进入；利用大模型驱动睡眠、医疗、
  教育、消费、硬件等产品的公司不得因此归为大模型公司。
- “传感器”同样需要 AI 主营确认。销售智能床垫、智能枕头、可穿戴设备等完整智能硬件
  的公司应归入“消费电子”；只有把传感器、传感芯片或模组作为核心产品销售的上游厂商
  才归入“传感器”。
- “AI 应用”需要 AI 主营确认。AI 软件或服务本身是核心交付时才可归入；内置 AI 的
  完整消费硬件仍按“消费电子”等产品赛道分类。
- 模型不可用或主营证据不足时，宁可暂不归入“大模型”，不得使用关键词规则直接写入。

主要代码：

- `ingest/ingest-service.js`
- `ingest-pipeline/public-enrichment-step.js`
- `ingest-pipeline/analyze-draft-step.js`
- `ai/model-analysis-service.js`
- `text/wiki-text-normalizer.js`

## 2. 网页正文读取

触发入口：

- 公司入库公开资料补充
- 研究 agent 补充检索
- 融资雷达候选 hydrate
- Open Deep Research 的 `search_api=wiki` 回调内部搜索时也会间接复用

核心链路：

```text
crawlerService.fetchPublicPage(url)
  -> webContentExtractor.extractUrl(url)
  -> scripts/extract-web-content-crawl4ai.py
  -> 若正文可用，返回 crawl4ai 结果
  -> 若失败，fetch HTML
  -> trafilatura / Readability / html-to-text 兜底
  -> cleanPublicPageText 去噪
```

是否使用 AI：

- 不使用大模型。
- 这是抓取和正文抽取流程。

是否是 Chromium：

- 是。`crawl4ai` 通常基于 Playwright/Chromium 读取页面。
- Node 服务不直接控制 Chromium，而是调用 Python 脚本，Python 里的 `crawl4ai` 负责浏览器抓取。

数据写入：

- 单次抓取结果会进入 `material.publicPages`
- 入库后成为 source 的 `publicPages`
- 归档时会写入材料目录

主要风险边界：

- Chromium 抓取比普通 HTTP 慢，适合正文读取，不适合作为无限高频 crawler。
- 抓取失败不代表来源不可用，系统会保留搜索摘要作为待核验线索。
- 搜索摘要不能当成已确认事实，只能作为补充检索线索。

主要代码：

- `crawler/crawler-service.js`
- `crawler/web-content-extractor.js`
- `scripts/extract-web-content-crawl4ai.py`
- `scripts/extract-web-content.py`

## 3. Open Deep Research

触发入口：

- 行业入库：`entryType = "行业"` 的 `/api/ingest-materials`
- 测试连接：`POST /api/open-deep-research-test`
- 脚本 smoke：`scripts/open-deep-research-smoke.mjs`

核心链路：

```text
buildIndustryResearchPrompt()
  -> open-deep-research-client.runResearch()
  -> POST /threads
  -> POST /threads/:id/runs/wait
  -> OpenDR LangGraph 服务执行搜索/压缩/报告生成
  -> extractFinalReport/extractSources
  -> 行业报告质量检查
  -> 保存 Markdown source/entry
```

- `runs/wait` 固定传递 `on_disconnect=cancel`；调用方超时、部署终止连接或任务被取消时，OpenDR 必须终止服务端 run，不能继续占用内存并写入 checkpoint。
- 内部研究并发默认是 `1`，可通过 `OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS` 在 `1..4` 范围内调整。

是否使用 AI：

- 使用 Open Deep Research 服务内部的多阶段 LLM 流程。
- 本项目会把当前主模型配置转发给 OpenDR，包括 provider、model、baseUrl、apiKey。

搜索方式：

- 本项目传给 OpenDR 的默认配置是 `search_api=wiki`。
- `wiki` 搜索模式会调用受控接口 `/api/odr/search`，默认 `scope=mixed`。
- 该接口同时查询本地 Wiki 索引和公开网页；混合结果为两类来源保留配额，避免公开网页把本地命中全部挤掉。
- 本地结果只返回标题、摘要、条目标识和来源类型，OpenDR 不直接访问 Postgres 或服务器文件系统；公开网页仍复用 crawler provider、抓取、去重和清洗链路。
- 非回环请求必须携带服务端配置的内部令牌。搜索端点、令牌、provider 和 scope 由服务端锁定，单次研究任务不能覆盖。
- 如果 OpenDR 服务侧配置了 fallback，DuckDuckGo 等可能由 OpenDR 服务自己兜底。

数据写入：

- 行业 OpenDR 报告作为 Markdown source 保存。
- 行业条目以 `renderMode=markdown` 展示完整报告。
- OpenDR 返回的结构化 sources 保存为 `publicPages`。
- 不信任报告正文里模型自行写出的 URL 作为正式来源兜底。

是否会覆盖正式条目：

- 行业研究当前设计是生成完整 Markdown 报告并发布/更新行业条目。
- 公司 Deep Research 还不是正式公司入库主流程；公司条目仍应保持结构化、可编辑，不应直接用长 Markdown 覆盖公司详情。

主要代码：

- `ai/open-deep-research-client.js`
- `report/industry-research-service.js`
- `routes/api-router.js` 的 `/api/internal/research-search`
- `ARCHITECTURE.md` 的行业 Deep Research 设计段落

## 4. 行业研究报告

触发入口：

- 入库表单选择「行业」
- 填写条目名称和研究模板

核心链路：

```text
entryType=行业
  -> buildIndustryResearchMaterial()
  -> Open Deep Research
  -> normalizeIndustryReport()
  -> inspectIndustryReportQuality()
  -> appendIndustryReferenceSectionFromSources()
  -> ingestMarkdownEntry()
  -> 发布 Markdown 行业条目
```

是否使用 AI：

- 使用 Open Deep Research。
- 不走公司结构化字段清洗，不生成公司字段组。

是否会覆盖：

- 会更新行业条目。
- 行业报告以整篇 Markdown 为主，不适合拆成公司式可编辑字段。

质量门禁：

- 报告太短会拒绝。
- 缺少一级标题会拒绝。
- 缺少正式参考来源 URL 会尝试从 OpenDR structured sources 修复。
- 修复后仍不满足会报错，不写入。

主要代码：

- `report/industry-research-service.js`
- `ingest/ingest-service.js`

## 5. 公司 Deep Research

当前状态：

- 有公司研究计划和公司 Deep Research 架构设计。
- 正式公司入库仍以结构化字段为主。
- 不应把 OpenDR 长报告直接覆盖公司条目。

建议链路：

```text
公司名
  -> OpenDR 生成公司研究报告
  -> 报告作为 source/material
  -> 进入公司 AI 结构化清洗
  -> 生成公司 draft
  -> 正文完整、发布质量门通过且无 critical/high 事实阻断时自动发布
  -> 自动定点修复仍失败的实体冲突或高风险事实进入人工介入
```

为什么不直接覆盖：

- 公司详情页需要结构化字段、可编辑模块、引用证据和质量门禁。
- OpenDR 报告是研究材料，不是公司详情数据模型。
- 直接写 Markdown 会绕开公司字段归一、引用证据和行业/融资/团队等结构化校验。

主要文档：

- `docs/architecture/company-deep-research.md`
- `company/research/company-research-plan-service.js`

## 6. Wiki 自动清洗

触发入口：

- 后台 worker：`scripts/wiki-lint-worker.mjs`
- 管理后台手动运行：`POST /api/wiki-lint/run`
- 单条修复：`POST /api/wiki-lint/apply`
- 草稿发布后也会触发一次 lint 检查

核心链路：

```text
读取 entries/sources
  -> computeLintFindings()
  -> 生成 findings
  -> autoApplyDeterministicFindings()
  -> clean_source_text / rebuild_citations / rebuild_company_intro / expire_pending_source
  -> 写回 lintHealth/lintFindings/lintExecutions/lintRuns
```

是否使用 AI：

- 默认不使用 AI。
- 这是确定性 lint 和规则修复。
- 如果需要额外研究，会生成 finding research material，而不是直接用 AI 覆盖条目。

能自动修什么：

- 清洗 source 正文噪声。
- 清洗 publicPages 的 rawText/rawMarkdown。
- 重建 citations。
- 公司介绍像来源堆叠时，从来源重建公司介绍。
- 淘汰过期未引用来源。

不会做什么：

- 不会发现新公司。
- 不会自动跑 OpenDR。
- 不会主动做行业研究。
- 不会替代融资雷达。

后台配置：

- `WIKI_LINT_WORKER_ENABLED`
- `WIKI_LINT_WORKER_INTERVAL_MS`
- `WIKI_LINT_WORKER_RUN_ON_START`
- 管理后台里的「检查间隔」对应 interval。

注意：

- 管理后台「订阅行业」目前写入 `WIKI_SUBSCRIBED_INDUSTRIES`，更偏融资雷达发现查询，不是 wiki-lint-worker 本身使用的字段。
- 该字段和「Wiki 自动清洗」放在同一块 UI 容易误解，后续建议拆到融资雷达配置。

主要代码：

- `scripts/wiki-lint-worker.mjs`
- `quality/wiki-lint-service.js`

## 7. 融资雷达

触发入口：

- 后台 worker：`scripts/financing-radar-worker.mjs`
- 管理后台状态/动作接口：`/api/financing-radar/*`

核心链路：

```text
按配置构造融资发现查询
  -> 搜索近期融资新闻/候选
  -> 候选去重和状态管理
  -> 判断是否自动入库
  -> 调 /api/ingest-materials
  -> 普通公司入库链路
  -> 回写 candidate auto_ingest_status
  -> 可选飞书通知
```

是否使用 AI：

- 候选理解、去重、摘要可能使用模型。
- 真正入库仍走普通公司入库 AI 结构化链路。

搜索方式：

- 使用 crawler/search provider 配置。
- 会读取订阅行业作为发现查询的方向之一。

是否会覆盖正式条目：

- 可能触发公司自动入库或更新现有公司。
- 自动更新由融资雷达配置、入库策略和质量门禁共同决定。

主要代码：

- `scripts/financing-radar-worker.mjs`
- `radar-company/admin-service.js`
- `radar-company/auto-ingest-utils.js`

## 8. 人物入库和人物补全

触发入口：

- 人物资料入库：`entryType = "人物"` 的 `/api/ingest-materials`
- 人物补全 job：`person-enrichment`
- CEO/核心团队联动：`person-ceo-enrichment`

核心链路：

```text
人物资料/URL/公司核心团队线索
  -> 人物 enrichment service
  -> AI cleaner 按 schema 输出结构化 JSON
  -> personFacts/personProfile/evidence
  -> 人工接受/拒绝/合并
  -> 更新人物详情展示
```

是否使用 AI：

- 使用。人物事实清洗要求交给 AI cleaner 输出结构化 JSON。
- 程序负责 schema、校验、去重、展示。

关键约束：

- 教育经历、工作经历等容易互相污染的字段必须是独立 JSON 字段。
- 不应从展示文本反向正则拆字段。
- 不能把公司团队里的 CEO/CTO 文本直接当人物事实，需要来源证据和 AI 清洗。

是否会覆盖：

- 人物事实通常进入可审核事实模型。
- 接受后才更新展示 sections。

主要代码：

- `person/services/person-source-enrichment-service.js`
- `person/ceo/person-ceo-enrichment-service.js`
- `person/model/person-fact-model.js`

## 9. 人物重复合并

触发入口：

- 后台 worker 判断疑似重复人物。
- 管理界面人工审核低分结果。
- 高分结果可自动 apply 到合并服务。

核心链路：

```text
读取人物候选
  -> 生成 pair key
  -> AI 判断是否同一人
  -> 高分自动合并
  -> 低分进入 reviewQueue
  -> 人工选择 merge 或 keep separate
```

是否使用 AI：

- 使用 AI 判断同名/近似名人物是否同一人。
- 程序负责阈值、队列、合并执行、审计。

是否会覆盖：

- 高置信合并会改人物实体和关系。
- 低置信不自动合并，只进入审核。

主要代码：

- `person/services/person-duplicate-ai-judge-service.js`
- `person/services/person-duplicate-judge-worker-service.js`
- `person/services/person-duplicate-merge-service.js`
- `scripts/person/person-duplicate-judge-worker.mjs`

## 10. 问答和搜索

触发入口：

- `/api/ask`
- `/api/search`
- 飞书问答

核心链路：

```text
用户问题
  -> 本地条目/来源搜索
  -> 公司名解析和别名匹配
  -> RAG 召回
  -> 模型生成答案
  -> 返回引用
```

是否使用 AI：

- 问答生成使用模型。
- 公司名解析、query 构造、引用匹配有本地规则和模型混合。

数据写入：

- 通常不写正式 Wiki。
- 会写审计、token usage、飞书会话等运行记录。

主要代码：

- `qa/qa-service.js`
- `qa/company-resolver.js`
- `qa/local-search-query.js`

## 11. 飞书入口

触发入口：

- 飞书 webhook
- 飞书长连接

核心链路：

```text
飞书消息
  -> intent router
  -> company_lookup / ingest_material / question / switch_context
  -> 调对应服务
  -> 回复飞书
  -> 写会话和审计
```

是否使用 AI：

- 意图识别可能使用模型。
- 入库和问答会分别进入对应 AI 链路。

是否会覆盖：

- 如果意图是入库，最终可能触发公司入库更新。
- 如果只是问答，不更新正式条目。

主要代码：

- `connectors/feishu/feishu-intent-router-service.js`
- `connectors/feishu-long-connection-service.js`

## 12. PDF、PPTX 和 Markdown 导出

触发入口：

- 条目详情导出 PDF/PPTX/Markdown
- 行业报告下载

核心链路：

```text
读取 entry + sources
  -> PDF/Markdown 在各自导出服务中读取权威内容
  -> PPT API 创建或复用版本化后台任务
  -> 独立 PPT worker 生成有证据约束的 slide plan
  -> presentation 公共模块执行预检、渲染、后检和一次定点修复
  -> artifact store 原子保存 plan.json 与可编辑 PPTX
  -> 下载接口只返回当前内容与设计版本的 ready 产物
```

是否使用 AI：

- PDF 和 Markdown 同步下载不调用 AI。
- 公司和人物 PPT 使用确定性规划；符合条件的行业、周报和月报可由 worker 调用结构化模型生成受 schema 与证据约束的 plan。
- 模型失败、计划不合法或外部 renderer 失败时自动回退确定性规划与本地 PptxGenJS，不在 API 请求内生成。

主要风险边界：

- 行业 OpenDR 报告不能把 `sections` 再追加一遍，否则 PDF 会像多份报告合并。
- 公司条目和行业 Markdown 条目的 PDF 渲染方式不同。
- PPTX 必须通过 slide plan 密度门和 OOXML 文件检查，不允许把整页降级成不可编辑图片。
- 生成阶段必须保存版本化 checkpoint；失败保留最佳 plan、质量报告、阻断原因和重试入口。

主要代码：

- `report/entry-pdf-service.js`
- `presentation/index.js`
- `report/pptx/entry-presentation-service.js`
- `report/pptx/entry-presentation-worker-service.js`
- `storage/presentation/presentation-artifact-store.js`
- `frontend/markdown-document-renderer.js`

## 13. 配置分区

模型配置：

- 控制 DeepSeek/OpenAI/Anthropic/Google/Bocha 等 provider。
- OpenDR 会复用主模型配置并转发给 OpenDR 服务。

搜索配置：

- 控制普通 crawler/search provider。
- 影响公司入库、融资雷达、OpenDR `search_api=wiki` 内部搜索。

OpenDR 配置：

- `OPEN_DEEP_RESEARCH_API_URL`
- `OPEN_DEEP_RESEARCH_ASSISTANT_ID`
- `OPEN_DEEP_RESEARCH_TIMEOUT_MS`
- `OPEN_DEEP_RESEARCH_SEARCH_API`
- `OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT`
- `OPEN_DEEP_RESEARCH_SEARCH_TOKEN`
- `OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS`

后台任务配置：

- `WIKI_LINT_WORKER_ENABLED`
- `WIKI_LINT_WORKER_INTERVAL_MS`
- `FINANCING_RADAR_WORKER_ENABLED`
- `FINANCING_RADAR_INTERVAL_MS`
- `FINANCING_RADAR_MAINTENANCE_POLL_MS`：候选恢复、补证和自动入库维护轮询间隔；默认 10 分钟，与 1 分钟的轻量调度轮询分离。
- `WIKI_SUBSCRIBED_INDUSTRIES`

## 14. 容易混淆的边界

- `crawl4ai` 是网页正文读取，不是 OpenDR 本身。
- OpenDR 默认 `search_api=wiki` 时会回调 Wiki 内部搜索，因此会间接复用 crawler。
- Wiki 自动清洗是 lint worker，不是融资雷达，也不是 OpenDR。
- 公司入库是结构化字段流程，不应直接用长 Markdown 覆盖。
- 行业研究是长 Markdown 报告流程，不应拆成公司字段展示。
- 搜索摘要不是正式事实来源，只能作为待核验线索。
- AI cleaner 负责理解和结构化，程序负责 schema、校验、去重、引用和发布策略。
