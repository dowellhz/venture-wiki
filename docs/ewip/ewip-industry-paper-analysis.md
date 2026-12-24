---
Author: "@codex"
Created: 2026-07-10
Updated: 2026-07-10
Status: Reference
---

# EWIP: 行业论文解读

## 动机

行业栏目当前已经支持行业 Deep Research 报告，适合沉淀行业全貌、技术研究、商业前景和投资价值类内容。新的需求是在行业里增加面向非技术人员的论文解读能力：用户可以上传论文 PDF 或填写论文网址，系统获取论文后生成结构化解读，并把产出和行业其他报告放在一起展示。

这个能力不能只做成普通行业报告模板，因为论文解读多了 PDF/URL 获取、论文解析、论文元数据、引用数、页码证据、可信度判断和本地 open deep research 分析等独立流程。最终产出应复用行业报告展示、草稿、发布、搜索和列表体系，但采集、解析和分析 workflow 需要独立设计。

## 需求范围

第一版支持：

- 行业页现有「+ 增加行业」按钮右边增加「+ 论文解读」按钮。
- 用户通过上传 PDF 或填写论文 URL 提交论文。
- URL 支持公开可访问的直接 PDF URL、arXiv URL，以及普通 HTML 页面中能明确发现 PDF 链接的论文页。
- 系统保存原始 PDF，解析正文、页码和论文基础元数据。
- 系统尝试通过 OpenAlex、Crossref 等公开数据源补充 DOI、venue、引用数和外部论文链接。
- 使用本地 open deep research 做论文深度分析。
- 生成「论文解读」类型的行业报告草稿，发布后和行业其他报告混排展示。
- 引用数拿不到时不阻塞解读，但必须显示「暂未获取」并记录来源状态。

第一版不支持：

- 付费墙论文下载。
- 需要登录、cookie 或机构权限的网站。
- Google Scholar 抓取。
- 绕过反爬、验证码或下载限制。
- 让 open deep research 直接接管 URL 抓取、PDF 归档和业务状态流转。

## 产品流程

### 1. 行业页入口

在现有「+ 增加行业」右边增加：

```text
+ 论文解读
```

点击后打开论文解读提交表单。论文标题允许用户手动填写；不填写时系统从论文 PDF 或论文页面元数据中自动读取。

### 2. 提交论文

表单字段：

```text
论文标题（可选，不填则自动读取）
提交方式：上传 PDF / 论文 URL
PDF 文件 / URL *
关注角度（可选）
是否深度分析（默认开启）
```

没有上传 PDF 或没有填写 URL 时，前端给出明确提示。

### 3. 获取论文 PDF

系统负责把用户提交内容归档成一份可追踪 PDF：

- 上传 PDF：校验文件类型、大小和基本 PDF 格式。
- 直接 PDF URL：下载并校验 MIME、文件头、大小和重定向。
- arXiv URL：从 abstract/pdf URL 解析并下载 PDF。
- 普通论文页：只从页面中明确发现的 PDF 链接下载。

URL 获取必须有安全限制：

- 只允许 `http` 和 `https`。
- 禁止访问 localhost、内网 IP、metadata 地址和非公网地址。
- 限制重定向次数、响应大小和请求超时。
- 失败时返回明确原因，例如 URL 未发现 PDF、需要登录、文件过大、下载超时或 MIME 不匹配。

### 4. 解析论文

系统解析 PDF，并输出可供分析的结构化材料：

- 论文标题。
- 作者。
- 机构。
- 年份。
- 摘要。
- DOI / arXiv ID。
- 正文文本。
- 页码映射。
- 参考文献候选。

长论文需要分段处理。解析失败时任务停在 failed 状态，不进入分析阶段。

### 5. 补充外部信息

系统使用确定性公开数据源补充论文影响力，不把引用数交给 open deep research 自由判断。

优先数据源：

- OpenAlex。
- Crossref。

补充字段：

- DOI。
- 发表 venue。
- 引用数。
- 作者/机构信息。
- 外部论文链接。

引用数、DOI、venue 等字段必须记录来源；获取失败不阻塞解读。

### 6. 本地 open deep research 分析

本地 open deep research 只作为论文深度分析引擎。输入由系统构造：

- 论文 PDF 解析内容。
- 页码片段。
- 论文元数据。
- 引用数据。
- 用户填写或自动读取的论文标题。
- 用户关注角度。
- 外部资料搜索要求。

输出固定为 7 个核心栏目；整体面向非技术人员，但技术分析栏目按技术人员阅读要求展开：

```text
# 这篇论文讲了什么
# 技术分析与实现讲解
# 技术创新、局限和可信度
# 行业价值与商业化距离
# 影响力与引用情况
# 受益方、冲击方与风险
# 结论与跟踪建议
# 参考来源
```

分析必须明确区分：

- 论文原文明确说明的事实。
- 外部资料补充的信息。
- 系统基于论文和外部资料做出的行业推断。

关键结论尽量绑定 PDF 页码、原文片段或外部 URL。

### 7. 生成行业报告草稿

分析完成后生成一条行业内容记录：

```text
type = "行业"
renderMode = "markdown"
researchTemplate = "paper_analysis"
sourceType = "Open Deep Research"
channel = "论文解读"
```

列表和行业其他报告混排，但要显示类型标识：

```text
[论文解读] xxx 论文对 xxx 行业的影响
[行业概览] xxx 行业研究报告
[技术研究] xxx 技术路线分析
```

详情页继续走 Markdown 报告渲染，同时在顶部展示论文元信息：

- 论文标题。
- 作者/机构/年份。
- DOI/arXiv。
- 引用数。
- 商业化阶段。
- 跟踪建议。

### 8. 状态、失败和重试

论文解读是长任务，必须有明确状态：

```text
submitted
fetching
fetched
parsing
parsed
analyzing
draft
published
failed
```

失败原因示例：

- URL 未发现 PDF。
- PDF 文件过大。
- PDF 无法解析正文。
- 引用数据获取失败。
- open deep research 分析失败。
- 质量检查未通过。

失败任务不进入公开行业报告列表，但后台或草稿区可以看到失败原因，并支持重试。

## 架构方案

新增论文解读领域目录：

```text
industry-paper/
  paper-workflow-service.js
  paper-acquisition-service.js
  paper-pdf-parser-service.js
  paper-metadata-service.js
  paper-analysis-service.js
  paper-analysis-report-builder.js
  paper-quality-gate-service.js
```

服务通过 `deps` 注入依赖，不在业务函数内部硬创建外部服务。open deep research 以 provider 方式接入：

```text
paper-analysis-service
  -> localOpenDeepResearchProvider
  -> fallbackStandardModelProvider
```

主流程：

```text
提交 PDF/URL
-> 系统抓取并归档 PDF
-> PDF 解析、页码切分、元数据提取
-> OpenAlex/Crossref 补引用和 DOI 信息
-> 本地 open deep research 深度分析
-> 生成结构化 Markdown 草稿
-> 质量门禁
-> 写入行业报告体系
-> 人工编辑/发布
```

## 数据模型

建议新增独立论文任务表，最终报告仍写入现有 `wiki_entries` 和 `wiki_industry_reports`。

建议新增：

```text
industry_papers
industry_paper_sources
```

`industry_papers` 保存：

- id。
- industry_entry_id / industry_id。
- final_entry_id。
- title。
- authors。
- institutions。
- publication_year。
- doi。
- arxiv_id。
- venue。
- citation_count。
- citation_source。
- status。
- failure_reason。
- data。
- created_at / updated_at。

`industry_paper_sources` 保存：

- id。
- paper_id。
- source_type: upload / url / arxiv / discovered_pdf。
- original_url。
- pdf_ref。
- parsed_text_ref。
- file_bytes。
- page_count。
- data。
- created_at / updated_at。

## API

新增 API，不建议把论文解读强行塞进普通 `/api/ingest-materials`：

```text
POST /api/industry-papers
GET  /api/industry-papers/:id
POST /api/industry-papers/:id/retry
```

成功生成报告后返回最终 `entryId`，前端跳到行业报告草稿或详情。

## 质量门禁

论文解读需要独立质量门禁，不直接复用现有行业报告章节规则。

检查项：

- 10 个核心栏目足够完整。
- 存在 `# 参考来源` 或 `# 待核验参考`。
- 关键结论有 PDF 页码/原文片段或外部 URL。
- 论文事实、外部资料和系统推断有明显区分。
- 报告没有明显截断。
- 引用数缺失时明确显示「暂未获取」。

## 影响范围

- `frontend/`：行业页按钮、论文提交表单、任务状态、列表类型标识、详情顶部元信息。
- `routes/`：新增论文解读 API 路由。
- `industry-paper/`：新增论文 workflow、采集、解析、元数据、分析和质量门禁服务。
- `report/`：新增或扩展 `paper_analysis` 报告模板、Markdown 构造和展示元信息。
- `storage/postgres/`：新增论文任务和来源 repository。
- `sql/`：新增 schema。
- `tests/`：新增领域服务、路由、前端渲染和质量门禁测试。
- `docs/industry-column.md`：实现后补充论文解读说明。

## 验收标准

- [x] 行业页「+ 增加行业」右边出现「+ 论文解读」按钮。
- [x] 用户可以上传 PDF 并创建论文解读任务。
- [x] 用户可以提交公开 PDF URL 或 arXiv URL 并创建论文解读任务。
- [x] 系统安全获取并归档 PDF，失败时给出明确原因。
- [x] 系统解析 PDF 文本、页码和基础论文元数据。
- [x] 系统尝试补充 DOI、venue、引用数和外部链接。
- [x] 本地 open deep research 输出固定 10 个栏目。
- [x] 论文事实、外部资料和系统推断在报告中明确区分。
- [x] 生成的论文解读以「论文解读」标签进入行业报告列表。
- [x] 论文解读可草稿、可编辑、可发布。
- [x] 发布后和行业其他报告混排展示，并可搜索。
- [x] 失败任务不进入公开行业报告列表，并支持查看失败原因和重试。
- [x] 新增单元测试覆盖采集、解析、元数据、分析、质量门禁、路由和前端展示。
- [x] 提交前通过 `npm run check:syntax`、`npm run lint`、`npm test`。

## 开发步骤

1. 完成 EWIP review，确认第一版范围和不支持项。
2. 新增 schema 和 Postgres repository。
3. 实现 PDF/URL 获取与安全校验。
4. 实现 PDF 解析和页码切分。
5. 实现 OpenAlex/Crossref 元数据补充。
6. 封装本地 open deep research 论文分析 provider。
7. 实现论文解读 Markdown 构造和质量门禁。
8. 新增 API 路由和后台任务状态。
9. 新增前端「+ 论文解读」入口、提交表单和状态展示。
10. 将论文解读草稿写入现有行业报告体系并完成混排展示。
11. 补齐测试和文档。

## Review 意见

- @codex: 已实现第一版论文解读能力，保留不支持项边界；最终验证通过 `npm run check:syntax`、`npm run lint`、`npm test`。
