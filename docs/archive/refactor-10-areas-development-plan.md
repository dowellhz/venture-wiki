---
Status: Superseded
Archived: 2026-07-03
SupersededBy: GitHub issue backlog
ArchiveReason: Broad refactor plan is superseded by explicit GitHub issues with acceptance criteria.
---

# 十个高风险模块重构开发计划

目标：逐步解决当前代码中 10 个职责过重的模块，降低入库、发布、清洗、搜索、人物、PDF 和前端渲染互相影响的风险。每一步都必须可测试、可单独提交、可回滚，不做一次性大重写。

## 总体原则

- 每个阶段只处理一个主要边界。
- 不改变用户可见行为，除非阶段目标明确要求。
- 先抽接口和路由边界，再移动实现。
- 数据写入路径优先保持原事务语义。
- 每个阶段至少补或保留对应测试。
- 遇到线上数据结构变更，必须先补 migration 或兼容读写策略。

## 阶段 0：基线和保护

目标：

- 固定当前行为，避免后续拆分时不知道是否改变结果。

任务：

- 为 `/api/ingest-materials`、`/api/wiki-lint/run`、`/api/drafts/approve`、`/api/financing-radar/status`、人物重复合并接口补充 smoke/contract 测试。
- 为 `postgres-wiki-store` 当前主要读写方法列清单，标记调用方。
- 增加一份重构 checklist，记录每次迁移前后 `git diff --stat`、目标测试和线上验证项。

验收：

- `npm test` 通过。
- 关键接口测试覆盖路由返回结构。

建议提交：

- `Add refactor safety baseline tests`

## 阶段 1：拆分 api-router

对应问题：

- `routes/api-router.js` 过大，路由分发和业务适配混在一起。

状态：已完成。`routes/api-router.js` 已降到 500 行以内，并保留子路由组合 facade。

目标：

- `api-router.js` 只负责组合子路由和共享依赖注入。

拆分模块：

- `routes/runtime-config-routes.js`
- `routes/ingest-routes.js`
- `routes/wiki-lint-routes.js`
- `routes/person-routes.js`
- `routes/research-graph-routes.js`
- `routes/financing-radar-routes.js`
- `routes/entry-routes.js`

步骤：

1. 先抽只读/低风险路由：health、runtime-config、model-test、open-deep-research-test。
2. 再抽 admin/status 类路由：financing radar status、wiki lint status、research graph read。
3. 最后抽写路径：ingest、draft approve/reject、person duplicate merge、entry update/delete。

验收：

- `routes/api-router.js` 行数降到 500 行以内。
- 现有 `tests/api-router.test.js` 通过。
- 每个子路由只暴露 `createXRoutes(deps).handle(req,res,url,currentUser)`。

建议提交：

- `Split API router by domain`

## 阶段 2：拆分 Postgres store

对应问题：

- `storage/postgres/postgres-wiki-store.js` 混合 entries、sources、drafts、jobs、lint、radar、snapshot。

状态：已完成。已拆出 audit、jobs、app state、entry version、source、entry read/write/commit、draft、lint table/read、radar table/read、state read/sync、lint utils、entry merge utils、industry report store；`postgres-wiki-store.js` 已降到 500 行以内，并保留原 API facade。

目标：

- 把大 store 拆成领域 store，`createPostgresWikiStore` 只做 facade。

拆分模块：

- `storage/postgres/postgres-entry-read-store.js`
- `storage/postgres/postgres-entry-write-store.js`
- `storage/postgres/postgres-entry-commit-store.js`
- `storage/postgres/postgres-source-store.js`
- `storage/postgres/postgres-draft-store.js`
- `storage/postgres/postgres-job-store.js`
- `storage/postgres/postgres-lint-store.js`
- `storage/postgres/postgres-radar-store.js`
- `storage/postgres/postgres-state-snapshot-store.js`
- `storage/postgres/postgres-state-read-store.js`
- `storage/postgres/postgres-state-sync-store.js`
- `storage/postgres/postgres-industry-report-store.js`
- `storage/postgres/postgres-entry-merge-utils.js`
- `storage/postgres/postgres-lint-utils.js`

步骤：

1. 已移动低风险单表和工具边界：audit、jobs、app state、entry version、source、industry report、entry read/write/commit、draft、lint table/read、radar table/read、state read/sync、lint utils、entry merge utils。
2. 保留 `postgres-wiki-store.js` facade 导出原 API，调用方暂不大改。
3. 下一阶段进入 `entry/entry-workflow-service.js` 职责拆分。

验收：

- facade 原方法名保持兼容。
- `postgres-wiki-store.js` 行数降到 500 行以内。
- 状态快照、jobs、lint、radar 测试通过。

建议提交：

- `Split Postgres wiki store into domain stores`

## 阶段 3：拆分 entry workflow

对应问题：

- `entry/entry-workflow-service.js` 同时负责草稿审批、合并、版本、字段保护、质量门禁。

目标：

- 审批、合并、版本、质量策略分离。

拆分模块：

- `entry/draft-approval-service.js`
- `entry/entry-merge-service.js`
- `entry/entry-version-write-service.js`
- `entry/entry-quality-policy-service.js`
- `entry/entry-field-protection-service.js`

步骤：

1. 抽 quality/publish decision，不改审批行为。
2. 抽 entry merge，把新旧条目合并逻辑独立测试。
3. 抽 version 写入逻辑。
4. 抽 field protection，避免公司清洗覆盖人工字段。

当前进度：

- 已先抽出 workflow 仓库能力判断、auto-fix draft、entry delete、entry source-ref/remove-warning、reject draft 等外围动作服务，保持旧文件态和新 repository 态双路径兼容。
- 已继续抽出公司摘要/简介保护、再生成字段补搜、再生成证据、再生成草稿构建、审批 trace、再生成进度辅助、draft evidence guard、source hydration 等服务。
- `entry/entry-workflow-service.js` 已从 2297 行降到 995 行，剩余主要是审批发布核心和再生成编排持久化。
- 每个拆分提交均已通过 `node --test tests/entry-workflow-service.test.js tests/api-router.test.js` 和 `npm run check:syntax`。

验收：

- `entry-workflow-service.js` 行数降到 800 行以内。
- `tests/entry-workflow-service.test.js` 通过。
- 草稿发布、更新现有条目、版本回滚、字段保护均有测试。

建议提交：

- `Split entry workflow responsibilities`

## 阶段 4：继续拆 frontend/app.js

对应问题：

- `frontend/app.js` 仍是前端总中枢，包含装配、状态、渲染调度、admin hydrate、路由协调。

目标：

- `app.js` 只做启动和依赖装配。

拆分模块：

- `frontend/app-bootstrap.js`
- `frontend/app-state-orchestrator.js`
- `frontend/app-render-orchestrator.js`
- `frontend/admin-page-controller.js`
- `frontend/entry-page-controller.js`

步骤：

1. 移动启动/初始化代码到 `app-bootstrap`。
2. 移动 render defer/flush 到 `app-render-orchestrator`。
3. 移动 admin config/lint hydrate 到 `admin-page-controller`。
4. 移动 entry detail route 协调到 `entry-page-controller`。

验收：

- `frontend/app.js` 行数降到 1200 行以内。
- 前端现有测试通过。
- 页面切换、详情页刷新、后台配置、Wiki lint 面板行为一致。

建议提交：

- `Reduce frontend app orchestration`

## 阶段 5：拆 model-analysis-service

对应问题：

- `ai/model-analysis-service.js` 混合公司结构化、字段抽取、翻译、CEO、JSON 调用和 fallback。

目标：

- 通用模型调用、公司分析、翻译、CEO 抽取分离。

拆分模块：

- `ai/model-json-call-service.js` 已存在，继续收敛通用 JSON 调用。
- `ai/company-analysis-service.js`
- `ai/company-field-extraction-service.js`
- `ai/translation-service.js`
- `ai/ceo-name-extraction-service.js`

步骤：

1. 先把 translation 相关逻辑抽出去。
2. 再抽 CEO/name extraction。
3. 把公司字段 progressive extraction 独立。
4. `model-analysis-service` 保持 facade，供 ingest 调用。

验收：

- `model-analysis-service.js` 行数降到 700 行以内。
- `tests/model-analysis-service.test.js` 通过。
- 英文来源翻译后处理、公司字段清洗、CEO 抽取均有独立测试。

建议提交：

- `Split model analysis services`

## 阶段 6：拆 crawler-service

对应问题：

- `crawler/crawler-service.js` 混合搜索、候选 URL、hydrate、公司匹配、创业媒体站内搜索和摘要材料构造。

目标：

- 搜索编排、页面 hydrate、公司匹配、摘要材料分离。

拆分模块：

- `crawler/company-search-orchestrator.js`
- `crawler/page-hydration-service.js`
- `crawler/search-summary-material-builder.js`
- `crawler/startup-site-search-service.js`
- `crawler/company-public-info-service.js`

步骤：

1. 抽 `fetchPublicPage` 到 page hydration。
2. 抽 startup site search。
3. 抽 buildSearchSummaryMaterialText。
4. 抽 fetchCompanyPublicInfo 编排。

验收：

- `crawler-service.js` 行数降到 600 行以内。
- 网页读取 crawl4ai fallback 测试通过。
- 公司公开资料搜索结果和原逻辑一致。

建议提交：

- `Split crawler service pipeline`

## 阶段 7：拆 wiki-lint-service

对应问题：

- `quality/wiki-lint-service.js` 混合扫描、finding、apply、health、execution。

目标：

- Lint 扫描和修复执行解耦。

拆分模块：

- `quality/wiki-lint-scan-service.js`
- `quality/wiki-lint-apply-service.js`
- `quality/wiki-lint-health-service.js`
- `quality/wiki-lint-finding-model.js`
- `quality/wiki-lint-execution-service.js`

步骤：

1. 抽 finding model 和 candidate model。
2. 抽 health/update 逻辑。
3. 抽 applyCandidate。
4. 抽 computeLintFindings。

验收：

- `wiki-lint-service.js` 行数降到 500 行以内。
- `tests/wiki-lint-service.test.js` 通过。
- worker 自动清洗、手动 apply、previewOnly 行为一致。

建议提交：

- `Split wiki lint scan and apply services`

## 阶段 8：拆 entry-pdf-service

对应问题：

- `report/entry-pdf-service.js` 混合字体探测、Markdown 渲染、公司结构化渲染和 PDF layout。

目标：

- PDF 字体、布局、不同条目类型 renderer 分离。

拆分模块：

- `report/pdf-font-service.js`
- `report/pdf-layout-service.js`
- `report/markdown-pdf-renderer.js`
- `report/company-entry-pdf-renderer.js`
- `report/entry-pdf-service.js` 作为 facade

步骤：

1. 抽字体探测和注册。
2. 抽 Markdown PDF 渲染。
3. 抽公司条目 PDF 渲染。
4. facade 根据 `renderMode` 和 `entry.type` 选择 renderer。

验收：

- 行业 OpenDR 报告 PDF 不重复追加 sections。
- 公司 PDF 结构不变。
- 中文字体缺失错误仍清晰。

建议提交：

- `Split entry PDF renderers`

## 阶段 9：拆 wiki-text-normalizer

对应问题：

- `text/wiki-text-normalizer.js` 同时处理公司介绍、sections、融资、正文清洗。

目标：

- 将 normalizer 变成组合 facade。

拆分模块：

- `text/wiki-base-text-normalizer.js`
- `company/normalizers/company-intro-text-normalizer.js`
- `company/normalizers/company-section-normalizer.js`
- `company/normalizers/company-financing-text-normalizer.js`
- `text/document-section-normalizer.js`

步骤：

1. 抽通用 `normalizeWikiText/cleanText`。
2. 抽公司介绍相关函数。
3. 抽公司 section normalizer。
4. 抽文档/行业/人物 markdown section normalizer。

验收：

- `wiki-text-normalizer.js` 行数降到 300 行以内。
- `tests/wiki-text-normalizer.test.js` 通过。
- 公司介绍、融资历史、教育/工作经历不互相污染。

建议提交：

- `Split wiki text normalizers`

## 阶段 10：拆 person-fact-model

对应问题：

- `person/model/person-fact-model.js` 同时负责 schema、归一化、渲染、校验。

目标：

- 人物事实 schema、normalizer、renderer 分离，降低人物清洗相互污染风险。

拆分模块：

- `person/model/person-fact-schema.js`
- `person/model/person-fact-normalizer.js`
- `person/model/person-fact-renderer.js`
- `person/model/person-fact-validator.js`
- `person/model/person-profile-normalizer.js`

步骤：

1. 抽 schema 和字段定义。
2. 抽 education/work/history 独立 normalizer。
3. 抽 sections 渲染。
4. 抽 validator 和 evidence 校验。

验收：

- 教育经历、工作经历、新闻、观点独立字段测试通过。
- 人物详情页渲染不依赖展示文本反向拆解。
- 人物 enrichment 和重复合并测试通过。

建议提交：

- `Split person fact model`

## 推荐执行顺序

1. 阶段 0：基线测试。
2. 阶段 1：API Router。
3. 阶段 2：Postgres Store。
4. 阶段 3：Entry Workflow。
5. 阶段 4：Frontend app。
6. 阶段 5：Model Analysis。
7. 阶段 6：Crawler。
8. 阶段 7：Wiki Lint。
9. 阶段 8：PDF。
10. 阶段 9：Text Normalizer。
11. 阶段 10：Person Fact Model。

这个顺序先收敛边界，再拆领域逻辑。API、存储、发布流程稳定后，再拆 AI、crawler、normalizer，能减少线上行为漂移。

## 每阶段通用验收命令

```bash
node --check server.mjs
npm test
```

按阶段补充定向测试：

```bash
node --test tests/api-router.test.js
node --test tests/ingest-service.test.js
node --test tests/entry-workflow-service.test.js
node --test tests/model-analysis-service.test.js
node --test tests/wiki-lint-service.test.js
node --test tests/wiki-text-normalizer.test.js
```

## 风险控制

- 不在同一个提交里同时移动文件和改行为。
- 先保留 facade，再逐步切调用方。
- 大文件拆分时先移动纯函数，再移动有副作用的写入函数。
- 所有跨表写入保持原事务边界。
- 所有自动覆盖正式条目的路径必须保留质量门禁和审计。
- 所有 AI 清洗路径必须保留 schema 校验和 fallback。
