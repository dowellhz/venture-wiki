---
Author: "@codex"
Created: 2026-07-11
Updated: 2026-07-11
Status: Reference
---

# EWIP: 报告与论文解读链路重构路线图

## 动机

论文解读和行业报告已经完成第一轮功能闭环，但最近线上问题暴露出同一类规则被分散实现：

- Markdown 公式、参考来源换行和报告正文截取同时出现在报告工具、论文 builder、Postgres store、后台修复脚本和前端渲染器里。
- 论文 workflow 把 PDF 获取、解析、元数据、引用数、AI 分析、质量修复、草稿写入、自动发布和失败状态串在一个长函数里，后续排队、重试、超时和观测会越来越难维护。
- 后台确定性修复会被发布质量门禁挡住，导致只修格式时也可能因为旧报告缺 URL、疑似截断等内容问题失败。
- 前端静态资源版本需要手动同步，导致线上修复可能被缓存或 bundle 版本遗漏影响。
- Postgres wiki store 暴露面较宽，论文链路依赖完整 store，不利于单元测试和领域边界收敛。
- `styles.css` 已经非常大，报告、目录、Markdown 和数学公式样式继续堆进去会增加回归风险。

这次重构目标不是重写系统，而是把已经反复出问题的边界收敛成权威模块、显式 pipeline 和可验证的运维流程。

## 总体原则

- 保持现有用户入口、数据结构和线上报告兼容，不做一次性大迁移。
- 每个阶段都必须能独立测试、独立部署、独立回滚。
- 先收敛确定性格式和流程边界，再调整存储端口和前端工程化。
- 不用更多 prompt 或零散正则掩盖领域边界问题；语义判断继续交给 AI/结构化质量门，确定性格式修复才用规则。

## 开发步骤

### 阶段 0：基线盘点与保护测试

目标：先锁住当前行为，避免重构过程中把已修好的线上问题带回去。

任务：

- 建立报告样例 fixture：Absolute Zero、STaR、NVIDIA Cosmos、普通无公式行业报告、参考来源压缩在一行的报告。
- 增加 DOM 级 Markdown 渲染回归，验证最终 HTML 不出现裸露 `$$`、`\[`、`\(`、`\theta`、`\frac` 等公式源码。
- 增加后台标准化回归，验证公式块、行内公式、参考来源列表、待核验参考不会互相破坏。
- 为论文 workflow 记录当前状态流转快照测试，作为拆 pipeline 前的保护网。

验收：

- `tests/markdown-math-renderer.test.js`、`tests/formatters-markdown-document.test.js`、`tests/industry-research-references.test.js`、`tests/industry-paper-service.test.js` 覆盖上述样例。
- `npm run check:syntax`、`npm run lint`、`npm test` 通过。

### 阶段 1：报告 Markdown 规范化权威模块

目标：解决公式和参考来源反复修、反复出现的问题。

新增模块：

```text
report/markdown-report-normalization-service.js
report/markdown-report-normalization-cases.js
```

职责：

- `selectFinalReportBody(text)`：统一选择最终报告正文。
- `normalizeReportForStorage(text, options)`：入库前标准化。
- `normalizeReportForRepair(text, options)`：后台确定性修复标准化。
- `normalizeReferenceSection(text)`：参考来源和待核验参考换行、编号和 URL 清洗。
- `normalizeMathBlocks(text)`：公式块独立成段。
- `inspectMarkdownMath(text)`：用于测试和线上 smoke 的公式扫描。

迁移：

- `report/industry-research-report-utils.js` 只保留行业报告语义工具和兼容导出。
- `industry-paper/paper-analysis-report-builder.js` 不再直接拼散落的 Markdown 修复规则。
- `storage/postgres/postgres-industry-report-store.js` 只调用 `normalizeReportForStorage`。
- `scripts/repair-markdown-report-layout.mjs` 只调用 `normalizeReportForRepair`。
- 前端 `markdown-math-renderer` 只负责渲染，不承担后端正文标准化职责。

验收：

- 所有报告入口调用同一套 normalizer。
- Absolute Zero、STaR、NVIDIA Cosmos 三类报告在后端标准化和前端渲染测试里都通过。
- 新增或更新测试能防止再次把公式块压回普通段落。

### 阶段 2：论文解读 workflow 拆成显式 Pipeline

目标：让超时、重试、排队、状态监控和失败重跑有清晰落点。

新增结构：

```text
industry-paper/paper-workflow-pipeline.js
industry-paper/steps/paper-submit-step.js
industry-paper/steps/paper-fetch-step.js
industry-paper/steps/paper-parse-step.js
industry-paper/steps/paper-metadata-step.js
industry-paper/steps/paper-analysis-step.js
industry-paper/steps/paper-quality-step.js
industry-paper/steps/paper-persist-step.js
industry-paper/steps/paper-publish-step.js
industry-paper/paper-workflow-context.js
```

迁移：

- `paper-workflow-service.js` 变成薄 facade，只负责创建 pipeline、暴露 `createPaperAnalysis`、`retryPaperAnalysis`、`readPaper`。
- 每个 step 输入输出明确，失败统一返回 `Result.fail`，不可吞异常。
- 每个 step 写入 progress、timing 和 audit，便于线上监控。
- 可重试动作集中使用 `withRetry`，避免手写 retry loop。

验收：

- 每个 step 有独立单元测试，mock store/provider/config，不依赖真实网络和数据库。
- `retryPaperAnalysis` 能复用历史 PDF/source，也能明确覆盖用户新传入 URL/PDF。
- 失败状态包含失败 step、错误原因、是否可重试。
- 原有论文解读路由和前端行为不变。

### 阶段 3：质量门禁 Profile 与后台修复策略

目标：区分“发布质量判断”和“确定性格式修复”，避免后台修公式被旧内容质量问题阻断。

新增模块：

```text
report/report-quality-policy.js
report/report-quality-result.js
```

Profile：

- `industry_publish`：行业报告正式发布，严格检查章节、引用、截断。
- `paper_publish`：论文解读正式发布，检查固定栏目、技术分析深度、参考来源。
- `layout_repair`：只允许确定性 Markdown 布局修复，不因缺 URL 或内容截断阻断写入，但必须记录 legacy warning。
- `legacy_hydration`：读取旧数据时只做兼容标记，不改变内容。

迁移：

- `inspectIndustryReportQuality` 返回结构化 code/severity/profile，不再只返回字符串 reason。
- `prepareEntryForStorage` 根据调用场景选择 profile。
- repair script 写入时使用 `layout_repair`，并把内容质量问题写入 audit，不混同为写入失败。

验收：

- 后台布局修复不会因为正式参考来源缺 URL 而失败。
- 正常发布仍然会阻止缺少正式参考来源的报告。
- 线上现存失败的 3 篇报告能被分类：布局可修复、内容需补源、疑似截断需重跑。

### 阶段 4：前端资源版本与 Bundle 工程化

目标：解决修复已上线但浏览器仍拿旧 bundle 或旧 vendor 的问题。

任务：

- 让 `scripts/build-frontend-shell-bundle.mjs` 统一生成 manifest、bundle meta 和必要资源 hash。
- `index.html` 不再手改 `styles.css?v=...`、`frontend-shell-bundle.js?v=...`。
- 建立静态资源一致性测试：manifest 引用、bundle 内容、HTML 版本必须同源。
- 数学公式渲染依赖保持本地打包，不用 CDN。

验收：

- 修改 `frontend/markdown-document-renderer.js` 或 `frontend/markdown-math-renderer.js` 后，构建脚本自动更新相关版本信息。
- `tests/frontend-shell-bundle.test.js` 和 `tests/static-shell.test.js` 能发现版本遗漏。
- 线上部署 smoke 能确认 HTML 引用的版本和 bundle 内容一致。

### 阶段 5：论文链路 Store Port 收窄

目标：让论文 workflow 不依赖完整 `postgresWikiStore`。

新增端口：

```text
industry-paper/paper-store-port.js
entry/entry-draft-store-port.js
entry/entry-publish-port.js
```

迁移：

- `paperStore` 只包含 `upsertPaper`、`readPaperById`、`upsertPaperSource`、`listPaperSources`、`findReusablePaperSourceByUrl`。
- `draftStore` 只包含提交论文报告草稿所需的写 source/draft/pipeline 能力。
- `publishPort` 只包含自动发布草稿能力。
- `routes/api-route-registry.js` 负责从 postgres store 适配成窄端口。

验收：

- `industry-paper` 测试不需要构造完整 wiki store mock。
- `paper-workflow-service.js` 不再直接判断 `wikiStore?.commitIngestResultState`、`wikiStore?.writeSourceRecord`、`wikiStore?.writeDraftRecord`。

### 阶段 6：报告样式模块化

目标：避免继续把报告、目录和 Markdown 样式堆进单个 `styles.css`。

任务：

- 新增 CSS 源目录：

```text
frontend/styles/base.css
frontend/styles/directory.css
frontend/styles/report-markdown.css
frontend/styles/math.css
frontend/styles/paper-analysis.css
```

- 构建脚本合并成线上 `styles.css`，保持现有部署方式。
- 新增样式体积和关键 selector 测试，避免漏打包。

验收：

- 线上仍只加载 `styles.css`。
- 源码样式按领域拆分，报告样式变更不需要编辑 8000 行文件。
- Markdown 公式、参考来源、表格、目录 loading 状态都有截图或 DOM 回归。

### 阶段 7：线上修复与观测闭环

目标：重构完成后把历史数据和线上行为收口。

任务：

- 扩展 `scripts/repair-markdown-report-layout.mjs` 为统一报告维护 runner，支持 dry-run/apply/json/entry-id/limit/profile。
- 增加线上 smoke：
  - 扫描所有 Markdown 报告公式渲染。
  - 扫描参考来源连续编号是否被压在同一行。
  - 扫描 paper tasks 最近失败原因和可重试状态。
- 把历史内容质量问题输出成待处理清单，而不是在布局修复中混为失败。

验收：

- 线上 dry-run changed=0 或只剩内容质量类 warning。
- 最近论文解读任务状态、失败 step、耗时、retry 次数可查。
- `npm run deploy:remote` 后有固定 smoke checklist。

## 影响范围

- `report/`
- `industry-paper/`
- `storage/postgres/`
- `entry/`
- `routes/api-route-registry.js`
- `frontend/`
- `vendor/`
- `scripts/`
- `tests/`
- `docs/ewip/ewip-industry-paper-analysis.md`
- `docs/ewip/ewip-paper-rich-markdown-rendering.md`

## 不做事项

- 不重写整套入库系统。
- 不改变用户提交论文的入口和字段。
- 不删除已发布报告。
- 不用 OpenAI open deep research；仍使用本地 open deep research。
- 不绕过论文下载权限、付费墙、登录或验证码。
- 不把语义质量判断改成正则修补。

## 验收标准

- [x] Markdown 报告规范化只有一个权威服务，生成、入库、修复脚本都调用它。
- [x] 论文 workflow 拆成显式 pipeline，每个 step 有独立测试和进度/audit。
- [x] 质量门禁支持 profile，布局修复和正式发布不会互相阻断。
- [x] 前端静态资源版本由构建脚本维护，不再手动同步多个版本号。
- [x] 论文链路使用窄 store port，测试 mock 简化。
- [x] 报告相关 CSS 从 `styles.css` 源码层面拆出，构建后仍兼容当前部署。
- [x] 历史 Markdown 报告 repair dry-run/apply 有稳定 JSON 输出和失败分类。
- [x] `npm run check:syntax`、`npm run lint`、`npm test` 通过。
- [ ] 线上部署后完成报告渲染 smoke 和论文任务状态 smoke。

## 实施记录

- 新增 `report/markdown-report-normalization-service.js` 作为 Markdown 报告正文、公式和参考来源标准化权威入口。
- 新增 `industry-paper/paper-workflow-pipeline.js`、`industry-paper/paper-workflow-actions.js` 和 `industry-paper/steps/*`，`paper-workflow-service.js` 已降为薄 facade。
- 新增 `report/report-quality-policy.js` 与 `report/report-quality-result.js`，正式发布和布局修复使用不同 profile。
- `scripts/build-frontend-shell-bundle.mjs` 生成资源 hash 并同步 `index.html`，`scripts/build-styles.mjs` 从 `frontend/styles/` 合并生成线上 `styles.css`。
- 新增论文 store/draft/publish 窄端口，route registry 负责从 postgres store 适配。
- `scripts/repair-markdown-report-layout.mjs` 支持 dry-run/apply/json/entry-id/limit/profile，并输出公式扫描 warning。

## 建议实施顺序

1. 阶段 0 和阶段 1：先防止公式和参考来源问题反复。
2. 阶段 2：拆论文 workflow，为后续重试、超时和监控打基础。
3. 阶段 3：修正质量门禁 profile，处理历史修复和发布判断混用。
4. 阶段 4：解决前端资源版本一致性。
5. 阶段 5：收窄 store port。
6. 阶段 6：样式模块化。
7. 阶段 7：线上历史修复和观测闭环。

## Review 意见

- @codex: 该重构范围超过一天，必须按 EWIP 执行。每个阶段完成后单独提交、测试和部署，避免一次性大改造成线上不可控风险。
