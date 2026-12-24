---
Status: Reference
---

# 行业栏目文档

> 整理日期：2026-06-28  
> 范围：行业栏目、行业 Deep Research 入库、Markdown 报告展示、来源规则、质量检查和运维排查。

## 1. 栏目定位

行业栏目用于沉淀行业、技术方向、商业前景和投资价值类研究报告。它和公司栏目不同：

- 公司栏目是结构化百科条目，按“公司简介、CEO、融资历史、财务与经营数据”等字段抽取。
- 行业栏目以 Markdown 研究报告为主，保留报告标题、正文、引用来源和研究模板信息。
- 行业报告发布后可下载 Markdown / PDF，并可进入研究图谱，生成主题、公司、技术、标准、指标等关系节点。
- 行业条目详情页对 Markdown 报告按只读报告处理，不再套用公司固定栏目编辑器。

行业栏目适合以下内容：

- 单一行业全貌研究，例如“具身智能”“AI 存储”“低空经济”。
- 技术路线研究，例如“世界模型”“High Bandwidth Flash”。
- 商业化前景研究，例如“AI 视频生成商业化”。
- 投资判断研究，例如“机器人灵巧手投资价值”。

## 2. 研究模板

行业 Deep Research 支持常规行业研究模板和论文解读模板，定义在 `report/industry-research-templates.js`。

| 模板 key | 展示名 | 适用场景 | 必备一级标题 |
| --- | --- | --- | --- |
| `industry_overview` | 行业概览 | 行业全貌、市场规模、产业链、竞争格局、趋势、政策、机会和风险 | 摘要、行业定义、行业规模、产业链结构、主要玩家、市场趋势、技术变化、政策环境、投资机会、风险因素、参考来源 |
| `technical` | 技术研究 | 技术概念、原理、路线、论文项目、成熟度、瓶颈和演进 | 摘要、技术定义、问题背景、核心原理、技术路线、代表论文与项目、成熟度评估、技术瓶颈、应用场景、未来演进、参考来源 |
| `commercial` | 商业前景 | 客户需求、市场空间、商业模式、竞争格局、增长驱动和商业化难点 | 摘要、市场定义、用户需求、市场规模、商业模式、产业链结构、竞争格局、增长驱动、商业化难点、未来趋势、参考来源 |
| `investment` | 投资价值 | 投资结论、关键标的、融资估值、催化剂和风险 | 摘要、投资结论、核心投资逻辑、市场空间、增长驱动、竞争格局、关键公司、融资与估值、催化剂、风险因素、参考来源 |
| `paper_analysis` | 论文解读 | 面向非技术人员解释论文内容、行业价值、商业化距离和引用影响；技术分析栏目按技术人员阅读要求展开 | 这篇论文讲了什么、技术分析与实现讲解、技术创新、局限和可信度、行业价值与商业化距离、影响力与引用情况、受益方、冲击方与风险、结论与跟踪建议、参考来源 |
| `prospectus_analysis` | 招股书解读 | 港股 IPO 申请版本或正式招股书的基本面、反证、风险和估值前提分析 | 30秒结论、公司定位/团队、产品/收入、客户/供应商、行业竞争、技术壁垒、财务质量、现金流/债务、股权/估值、IPO 安排、风险治理、展望/待核验、参考来源 |

默认模板是 `industry_overview`。无法识别的模板 key 会回退为行业概览。

## 3. 报告格式规范

Open Deep Research 生成报告时，系统会构造中文 Markdown prompt，并强制要求：

- 输出只包含报告正文，不包含过程说明。
- 必须包含 `# 摘要` 和模板对应的标准一级标题。
- 优先包含 `# 参考来源`；如果没有可公开核验 URL，必须包含 `# 待核验参考`。
- 关键事实必须带来源引用。
- 行业规模、市场规模等数字必须说明口径、地区、年份和来源。
- `# 参考来源` 只能列出带 URL 的来源；没有 URL 的论文、报告、数据库或访谈只能放入 `# 待核验参考`。
- 无法公开确认的信息标记为“待核验”。

行业报告正文应优先使用一级标题组织，不要混入公司栏目编号格式，例如：

```markdown
# 摘要

# 行业定义

# 行业规模

# 产业链结构

# 主要玩家

# 市场趋势

# 技术变化

# 政策环境

# 投资机会

# 风险因素

# 参考来源
1. 来源标题 - https://example.com/report
```

## 4. 入库链路

用户在入库页选择 `entryType = "行业"` 后，后端通过 `/api/ingest-materials` 进入行业报告流程。

核心链路：

```text
前端提交行业条目名和 researchTemplate
  -> ingest-service 识别 entryType = 行业
  -> industryResearchService.researchIndustry()
  -> Open Deep Research 生成 Markdown 报告和 sources
  -> normalizeIndustryReport()
  -> inspectIndustryReportQuality()
  -> 必要时 appendIndustryReferenceSectionFromSources()
  -> ingestMarkdownEntry() 按 Markdown 条目写入
  -> 默认按 type = 行业、renderMode = markdown 发布
  -> 研究图谱可基于报告重建关系节点
```

最终是否发布仍以入库配置、审批流程和质量门禁结果为准。质量门禁未通过时，报告会被拒绝并记录审计事件。

最小请求示例：

```json
{
  "entryType": "行业",
  "companyName": "具身智能",
  "researchTemplate": "industry_overview",
  "researchRequirements": "重点关注中国和美国市场；市场规模必须给出年份和来源 URL",
  "autoApprove": true
}
```

示例字段用于说明行业报告入库意图；实际字段名和兼容别名以 `/api/ingest-materials`、`prepare-materials.js` 和前端入库控制器当前约定为准。

主要代码入口：

| 功能 | 文件 |
| --- | --- |
| 行业模板、prompt、报告质量检查 | `report/industry-research-service.js` |
| 入库总编排和 Markdown 条目入库 | `ingest-service.js` |
| 入库 API 路由 | `routes/api-router.js` |
| 前端入库动作和模板选择 | `frontend/ingest-action-controller.js`、`frontend/ingest-view-model.js`、`app.js` |
| 详情页只读报告展示 | `frontend/entry-detail-controller.js`、`entry/entry-detail-model.js` |
| Markdown / PDF 下载 | `routes/api-router.js`、`report/entry-pdf-service.js` |
| 行业研究图谱 | `report/research-graph-service.js`、`frontend/research-graph-renderer.js` |

## 5. 数据落点

已发布行业报告通常具备以下字段：

- `type = "行业"`。
- `renderMode = "markdown"`。
- `companyIntro` 或正文文本保存完整 Markdown 报告。
- `researchTemplate` 保存模板 key。
- `researchPlan.template` / `researchPlan.templateLabel` 保存研究模板元数据。
- `researchPlan.sections` 保存模板标准标题。
- `researchPlan.quality` 保存质量检查结果。
- `sourceType = "Open Deep Research"`。
- `channel = "行业 Deep Research"`。
- `publicPages` 保存 Open Deep Research 返回的结构化来源。
- `path = open-deep-research://industry/{template}/{encodedTitle}`。
- `originalPath = open-deep-research-thread://{threadId}`，当 Deep Research 返回 threadId 时存在。

Postgres 路径下，行业报告元数据会进入 `wiki_entries`。行业报告索引、`wiki_industry_reports` 或研究图谱相关表是否写入，取决于当前 schema、索引任务和图谱重建流程；排查时先确认 `wiki_entries` 中的已发布条目，再检查报告索引和图谱数据。

## 5.1 论文解读

行业页在「增加行业」右侧提供「论文解读」入口。用户可以上传 PDF，或提交公开 PDF URL、arXiv URL、以及能明确发现 PDF 链接的论文 HTML 页面。论文解读不走普通 `/api/ingest-materials`，而是使用独立 API：

```text
POST /api/industry-papers
GET  /api/industry-papers/:id
POST /api/industry-papers/:id/retry
```

后端链路：

```text
提交 PDF/URL
  -> 安全校验 URL、下载或归档 PDF
  -> 解析正文、页码和基础元数据
  -> 用 OpenAlex / Crossref 补 DOI、venue、引用数和外部链接
  -> 本地 Open Deep Research 生成论文解读
  -> 质量门禁检查 10 个固定栏目、来源、页码证据和引用数缺失说明
  -> 写入审核区草稿
  -> 人工编辑并通过现有草稿发布流程发布
```

论文任务状态保存在 `industry_papers`，来源和解析文本引用保存在 `industry_paper_sources`。常见状态包括 `submitted`、`fetching`、`fetched`、`parsing`、`parsed`、`analyzing`、`draft`、`published` 和 `failed`。分析完成后先生成审核区草稿；草稿发布事务会回写 `industry_papers.final_entry_id` 并把状态标记为 `published`。

论文解读草稿和发布条目使用：

- `type = "行业"`。
- `renderMode = "markdown"`。
- `researchTemplate = "paper_analysis"`。
- `sourceType = "Open Deep Research"`。
- `channel = "论文解读"`。

列表里论文解读和其他行业报告混排，但显示「论文解读」模板标签。详情页正文顶部包含论文标题、作者、年份、DOI/arXiv、引用数和来源；引用数拿不到时必须显示「暂未获取」。

## 5.2 招股书解读

行业页提供独立的「招股书解读」入口。MVP 只处理港股 IPO，接受 PDF 上传或公开 PDF URL，并使用独立 API：

```text
POST /api/industry-prospectuses
GET  /api/industry-prospectuses/:id
POST /api/industry-prospectuses/:id/retry
```

系统会先归档 PDF，由 PDF.js 与 PDFium 并行读取文本层并逐页择优，再检查全书中文覆盖和真实页码映射。只有真正短缺/损坏页及数字密度最高的最多 48 个财务、股权表格候选页交给 Docling，每 12 页一批、最多 2 批并行；不得仅凭单页中文比例低触发 OCR。长文档最后的无文本封底或装饰页会在前一页可读且没有财务、表格信号时直接跳过，首页和正文内部无文本页仍按缺损页处理。每批结果都写入以 PDF 内容哈希标识的检查点，失败重试时不会重复 OCR 已完成页面。解析结果还保存文档结构索引和表格候选页。整体质量不合格时不会调用 ODR。通过后，ODR 先规划外部逆向核验，再由搜索服务补充竞争格局、客户和供应商、技术原创性、诉讼合规、历史融资估值及递表后变化，最后生成固定结构报告。

报告的基本面判断必须从「明确看好、条件性看好、中性观察、谨慎、回避」中选择，并写明核心矛盾、判断置信度、反向证据和观点失效条件。申请版本未披露发行价、募资额或基石投资者时只能标记尚未披露。招股书事实引用 `Page N`，外部资料附 URL 和日期，系统推断明确标注为「系统判断」。

任务状态保存在 `industry_prospectuses`，来源和解析质量保存在 `industry_prospectus_sources`。分析完成只生成审核区草稿；人工批准后，发布事务才回写最终条目 ID 并将任务标记为 `published`。

## 6. 质量检查

行业报告质量检查由 `inspectIndustryReportQuality(report, researchTemplate)` 执行。当前检查规则：

- 正文长度必须不少于 800 字符；这是最低技术拦截线，不代表研究深度已经合格。
- 模板标准章节至少命中 6 个，或命中模板章节总数中的较小值。
- 必须存在 `# 参考来源` 或 `# 待核验参考`。
- 如果存在正式 `# 参考来源`，该章节必须包含 URL。
- 报告结尾不能明显被截断，例如停在半句话、列表序号、未闭合表格行或中文连接词后。

自动修复逻辑：

- 如果缺少参考来源章节，系统会从 Open Deep Research 返回的 `sources` 或报告正文 URL 中补 `# 参考来源`。
- 如果正式参考来源没有 URL，但结构化 sources 有 URL，会追加带 URL 的来源。
- 如果只有无 URL 来源，会把正式参考来源降级为 `# 待核验参考`。

质量不通过时会记录审计事件 `industry.research.rejected`，并抛出错误阻断写入。

## 7. 来源规则

正式参考来源必须可点击、可复核：

- 允许：官方网页、监管公告、上市公司公告、研究机构页面、媒体报道页面、论文页面、开源项目页、公开数据库页面。
- 不允许放入正式参考来源：只有标题没有 URL 的研报、访谈、数据库、白皮书、论文名。
- 无 URL 资料可以放入 `# 待核验参考`，等待人工补链。
- 单家公司融资新闻不能单独作为行业规模证据。
- 市场规模、融资估值、政策变化、技术基准等高风险事实必须标明来源。

URL 清洗会去除尾部标点，并在去重时忽略常见 UTM 参数和 hash。

## 8. 前端展示规则

行业报告在详情页的展示和公司条目不同：

- `entry.type === "行业"` 且 `renderMode === "markdown"` 时，详情页显示模板标签，如“技术研究”，而不是普通“行业”标签。
- Markdown 行业报告按只读报告展示，避免进入公司栏目编辑器后被拆成公司字段。
- 行业报告支持研究图谱入口，可按主题、公司、技术、标准、指标等节点浏览。
- Markdown 下载仅对 `renderMode = "markdown"` 且 `type = "行业"` 的条目开放。
- PDF 渲染会跳过重复 sections，优先使用完整 Markdown 报告正文。

## 9. 运维检查

新增或修改行业栏目能力后，至少运行：

```bash
node --test tests/industry-research-service.test.js
node --test tests/entry-detail-controller-core.test.js tests/entry-detail-controller-graph.test.js tests/entry-pdf-service.test.js
npm run check:syntax
```

如果只改文档，不需要跑 JS 语法检查；检查链接、路径、术语和代码文件名一致即可。

如果只改行业模板、prompt 或质量门禁，至少运行：

```bash
node --test tests/industry-research-service.test.js
```

如果改详情页、下载或 PDF 渲染，再运行：

```bash
node --test tests/entry-detail-controller-core.test.js tests/entry-detail-controller-graph.test.js tests/entry-pdf-service.test.js
```

如果改动涉及入库总流程、API 或研究图谱，再补充：

```bash
node --test tests/ingest-industry-report.test.js tests/api-directory-routes.test.js tests/api-entry-routes.test.js tests/api-research-routes.test.js tests/api-router.test.js tests/research-graph-service.test.js
```

如果改动涉及论文解读，再运行：

```bash
node --test tests/industry-paper-service.test.js tests/industry-paper-routes.test.js tests/wiki-directory-view-industry.test.js
```

如果改了任何 JavaScript 文件，最后运行：

```bash
npm run check:syntax
```

常用排查点：

| 现象 | 检查方向 |
| --- | --- |
| 提示 Open Deep Research 未启用 | 检查 Open Deep Research 客户端配置和 `OPEN_DEEP_RESEARCH_ASSISTANT_ID` 等环境变量 |
| 报告被拒绝：标准章节不足 | 确认模板 key 是否正确、报告标题是否使用标准一级标题 |
| 报告被拒绝：正式参考来源缺少 URL | 检查 `# 参考来源` 是否只有报告名，没有 URL；必要时移到 `# 待核验参考` |
| 报告被拒绝：疑似被截断 | 检查 Open Deep Research 输出是否中途停止或末尾是否为半句话 |
| 论文解读停在 failed | 通过 `GET /api/industry-papers/:id` 查看 `failureReason` 和来源记录，再用 retry API 或前端重新提交 |
| 论文解读草稿无法发布 | 检查草稿是否有 `sourceIds`，对应 source 是否保存 `parsedText`，以及报告是否保留 `researchTemplate = paper_analysis` |
| 详情页像公司条目一样被拆栏 | 检查条目是否保留 `type = "行业"` 和 `renderMode = "markdown"` |
| Markdown 下载失败 | 检查 API 是否拿到已发布行业 Markdown 条目 |
| 研究图谱为空 | 检查条目是否是行业 Markdown 报告，以及图谱重建接口是否执行成功 |

## 10. 修改边界

维护行业栏目时需注意：

- 不要把行业报告套进公司固定栏目模板；行业报告正文应保持 Markdown。
- 调整 `# 参考来源` 规则时，必须同步 `appendIndustryReferenceSectionFromSources()` 和相关单测。
- 允许行业报告自动发布，但质量门禁必须先通过；不要绕过参考来源 URL 检查。
- 研究图谱依赖报告正文和模板元数据，改字段名时要同步 `report/research-graph-service.js`。
- 论文解读必须先生成可编辑草稿，再通过现有草稿发布链路发布；不要在论文 workflow 中直接写已发布 entry。

新增或调整研究模板时，按以下 checklist 检查：

- 更新 `report/industry-research-service.js` 的 `INDUSTRY_RESEARCH_TEMPLATES`。
- 同步 prompt 要求、标准标题和模板专属质量检查测试。
- 更新前端模板选项和 label。
- 更新详情页模板 label。
- 确认 Markdown / PDF 下载仍按行业 Markdown 报告处理。
- 检查 `report/research-graph-service.js` 是否需要识别新模板或调整图谱标签。
- 更新本文第 2 节模板表格。
