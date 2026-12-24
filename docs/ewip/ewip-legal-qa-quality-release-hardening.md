---
Author: "@codex"
Created: 2026-07-11
Updated: 2026-07-11
Status: Reference
---

# EWIP: Legal QA Quality and Release Hardening

## 动机

法律问答已经具备资料库、上传、检索、回答、引用、预览和 PDF 导出能力，但当前质量风险集中在五个方面：

- 问答效果缺少可重复评估。检索命中、rerank、引用选择和模型回答之间没有形成可回放的质量闭环，线上问题只能靠临时 smoke 或人工截图定位。
- 法律领域服务已经接近继续扩展的临界点。`legal-document-service.js`、`legal-answer-service.js`、`legal-retrieval-service.js` 都在 400 行以上，后续继续补 prompt、检索策略或导出能力会增加回归风险。
- 静态资源版本号仍需人工 bump。Cloudflare 对 `vendor/frontend-shell-bundle.js?v=...` 采用长期缓存，漏 bump 会导致域名入口继续加载旧前端。
- smoke 覆盖没有成为部署门禁。现有 smoke 能检查 IP 入口和局部布局，但没有强制验证生产站点 `/?view=legal` 的真实域名、资源版本和关键交互。
- 法律 UI 经多轮补丁演进，当前能用但样式职责分散，回答区、预览区、输入区、引用区和下载操作还缺少明确的组件状态边界。

本项目目标是把法律问答从“功能可用”提升到“质量可测、发布可靠、结构可继续演进”。

## 方案

### 1. 法律问答评测与观测

新增一套离线评测和线上追踪结构，先覆盖已知高频问题，不直接依赖真实模型或外部网络。

- 新增 `legal-document/legal-qa-evaluation-service.js`，负责运行固定问题集、收集检索结果、引用覆盖、回答结构和失败原因。
- 新增 `tests/fixtures/legal-qa-eval-cases.json`，保存最小评测集：
  - CFIUS/31 CFR Part 850 通知义务。
  - 美元基金投资中国 AI 公司的限制。
  - 增加常识模式下本地材料 + 模型常识的组合回答。
  - 无材料命中时的拒答/降级回答。
- 新增 `scripts/evaluate-legal-qa.mjs`，输出 JSON summary 和失败样例。
- 评测 summary 增加状态分布、平均引用数、平均命中数、平均候选 chunk 数和失败 case id。
- `scripts/evaluate-legal-qa.mjs --failures-out <path>` 可导出失败样例，便于复现具体问答链路。
- 已落地 `legal-document/legal-retrieval-observation-service.js`，将文件 chunk 覆盖、候选摘要、最终命中文件写入 `retrievalTrace`。
- 为每次问答保存更完整的 `retrievalTrace`：
  - 原始问题。
  - 改写问题。
  - answerMode。
  - chunk 候选数量、向量命中、关键词命中、rerank 后命中。
  - 每个 citation 对应的 chunk id、file id、score、rank、reason。
  - 模型引用和最终展示引用的映射差异。

不做的事：

- 不把评测变成依赖线上真实 OpenAI/DeepSeek 的测试。
- 不用继续堆 prompt 作为质量改进的主要手段。

### 2. 检索、rerank、引用选择拆分

将 `legal-retrieval-service.js` 拆成明确步骤，避免一个模块同时处理 token、关键词、向量、邻近 chunk、rerank 和 trace。

已落地文件：

- `legal-document/legal-retrieval-scoring-service.js`
  - 问题 token 化、法律条款识别、投资方向识别、关键词/意图/方向评分。
- `legal-document/legal-retrieval-observation-service.js`
  - 统一生成可观测 trace，供 UI、PDF 和评测使用。
- `legal-document/legal-retrieval-service.js`
  - 保留关键词/向量召回、候选合并、rerank 编排和邻近 chunk 扩展。

后续保留项：

- 如继续扩展 rerank 或 evidence selection，再拆 `legal-candidate-retrieval-service.js`、`legal-rerank-service.js` 和 `legal-evidence-selection-service.js`。

接口原则：

- 每一步输入输出结构化对象，不返回混杂字符串。
- 评分原因必须可序列化，便于 smoke 和评测断言。
- 引用 id 只在最终 evidence selection 后生成，避免出现不存在的 `L13` 类引用。

### 3. 法律服务拆分

将 `legal-document-service.js` 的编排职责继续下沉，保持每个 service 单一职责。

已落地文件：

- `legal-document/legal-file-indexing-service.js`
  - 上传原文保存、文本抽取、chunk 构建、向量索引、索引状态。
- `legal-document/legal-vector-maintenance-service.js`
  - 旧 chunk 缺失 embedding 时的懒向量化维护。
- `legal-document/legal-answer-instructions.js`
  - 法律回答、增加常识、联网增强三类回答提示词。
- `legal-document/legal-local-answer-builder.js`
  - 本地兜底回答和本地分析文本生成。

`legal-document-service.js` 保留 facade 角色，只组装上层 API 所需方法；session 继续沿用既有 `legal-session-message-service.js`。

### 4. 静态资源版本自动化

去掉手工维护 `styles.css?v=...` 和 `frontend-shell-bundle.js?v=...` 的发布风险。

已落地：

- `scripts/build-frontend-shell-bundle.mjs` 生成 `vendor/frontend-shell-bundle.meta.json` 时包含 CSS 和 bundle 内容 hash。
- `npm run build:shell` 自动更新 `index.html` 中 `styles.css?v=...` 与 `frontend-shell-bundle.js?v=...`。
- `tests/static-shell.test.js` 从 meta 文件断言版本，避免人工维护固定版本号。

验收重点：

- 修改前端 bundle 后，不手工编辑 `index.html` 也能使域名加载新资源。
- smoke 能验证生产站点 HTML 中资源版本与本地 meta/hash 一致。

### 5. 域名 smoke 部署门禁

把部署后检查从源站 IP 扩展到公网域名，覆盖 Cloudflare 和浏览器真实加载路径。

已落地：

- `scripts/smoke-legal-document-domain.mjs`
  - 检查配置站点的 `/?view=legal`；`--asset-only` 无需登录，只验证域名 HTML 与静态资源版本。
  - 完整模式登录后打开生产站点的 `/?view=legal`。
  - 验证法律页可见。
  - 验证 HTML 引用最新 `styles.css?v=...` 与 `frontend-shell-bundle.js?v=...`。
  - 验证 PDF 图标按钮存在、可见、可点击触发 PDF 请求。
  - 记录 `cf-cache-status`、`cache-control`、`last-modified` 等响应头；版本不一致才失败，避免新版本已 HIT 时误报。
  - 输出截图和 JSON summary。
- `scripts/deploy-remote.sh` 在基础健康检查后运行轻量域名 smoke，失败时部署标记失败。
- `scripts/deploy-remote.sh` 支持从本地 `.env.smoke.local` 或 `--smoke-env-file` 读取 `WIKI_SMOKE_USERNAME`/`WIKI_SMOKE_PASSWORD`，用于部署后完整 UI smoke；该文件被 git 和 rsync 排除，不进入仓库或远端代码目录。

### 6. 法律 UI CSS 整理

在不重做产品交互的前提下，把法律栏目样式按组件边界整理。

已落地：

- 新增 `frontend/styles/legal-document-layout.css` 和 `frontend/styles/legal-document-qa.css`，主法律样式从 `frontend/styles/base.css` 拆出并按布局/问答边界拆分。
- `frontend/styles/base.css` 进一步拆为 `frontend/styles/base/*.css`，所有前端样式源文件保持在 500 行以内。
- `frontend/styles/manifest.js` 将法律 CSS 纳入统一构建。
- `tests/frontend-styles-build.test.js` 防止主法律样式重新堆回 base，并约束样式源文件行数。
- 统一法律区字体大小使用系统正文 token，不再局部放大。
- 明确滚动容器：
  - 页面不滚动问答内容。
  - 问答历史区滚动。
  - 预览区独立滚动。
  - 输入区固定。
- 图标按钮统一尺寸、tooltip、focus-visible。

## 影响范围

- `legal-document/`
  - 检索、回答、文件入库、session、trace、PDF 导出。
- `frontend/legal-document/`
  - 法律问答视图、消息渲染、控制器、客户端。
- `styles.css`
  - 法律栏目样式治理，后续可逐步拆到专用 CSS。
- `scripts/`
  - 评测脚本、域名 smoke、静态资源版本注入、部署脚本。
- `tests/`
  - 法律检索、法律回答、法律 UI、静态 shell、smoke 脚本测试。
- `index.html`
  - 静态资源版本号从人工维护改为自动维护。
- 部署环境
  - 生产域名入口和 Cloudflare 缓存行为会进入验收范围。

## 里程碑

### M1: 发布可靠性先行

- [x] 自动静态资源版本注入。
- [x] 域名 smoke 验证生产站点的 `/?view=legal`。
- [x] 部署脚本纳入域名入口检查。

优先级最高，因为它直接避免“本地/IP 正常但用户域名看到旧页面”。

### M2: 法律问答可观测

- [x] 完整 `retrievalTrace` 结构。
- [x] UI/PDF/日志共享 trace 摘要。
- [x] 固定评测集和评测脚本。
- [x] 评测 summary 输出聚合指标，并支持失败样例导出。

### M3: 检索链路拆分

- [x] query intent/评分和 retrieval observation 分层。
- [x] 引用 id 继续由 citation service 集中校验。
- [x] 回归测试覆盖不存在引用、chunk 限制、向量优先排序。
- [ ] 更细的 candidate retrieval、rerank、evidence selection 文件拆分留给下一轮质量优化。

### M4: 法律服务拆分

- [x] `legal-document-service.js` 降为 facade。
- [x] 文件入库、向量维护、回答提示词、本地兜底回答拆到独立 service。
- [x] 保持 API 行为不变。
- [ ] QA session 和提问主流程如继续扩展，再拆到独立 service。

### M5: 法律 UI 整理

- [x] 法律样式区块治理。
- [x] base CSS 拆分到 500 行以内的有序源模块。
- [x] 统一图标按钮、滚动容器和字体。
- [x] Playwright/domain smoke 覆盖桌面视口和域名入口。

## 验收标准

- [x] `npm run check` 通过。
- [x] `npm run lint` 通过。
- [x] 新增 `npm run smoke:legal-domain` 或等价脚本，能检查生产站点的 `/?view=legal`。
- [x] 部署后 smoke 明确验证：
  - [x] HTML 加载最新 CSS 和 bundle 版本。
  - [x] 记录 Cloudflare 缓存头并按版本号防旧资源。
  - [x] 法律问答历史区可滚动。
  - [x] PDF 图标按钮可见；完整模式可进一步检查 PDF 请求。
- [x] 法律评测脚本能输出每个 case 的：
  - [x] 检索命中。
  - [x] rerank/candidate top evidence。
  - [x] 最终引用。
  - [x] 回答结构检查。
- [x] 不再出现模型回答引用不存在的 `Lxx`。
- [x] `legal-answer-service.js` 与 `legal-retrieval-service.js` 均低于 350 行；`legal-document-service.js` 为 facade，当前 400 行以内，后续再拆 QA 主流程。
- [x] 静态资源版本号不再需要手工 bump。
- [x] 法律 UI 的主要滚动容器和 PDF 图标按钮有 smoke 覆盖。
- [x] 完整 UI smoke 凭据从本地忽略文件加载，不提交账号密码。

## 风险与取舍

- 评测集不能替代真实法律判断，只能验证系统是否按材料检索、引用和组织回答。
- 检索重构必须保持现有线上数据兼容，不能要求重新上传历史文件。
- 部署脚本加入域名 smoke 会增加部署耗时，但能显著降低 Cloudflare/反代类事故。
- UI 整理不应扩大到全站设计重做，先限制在法律栏目。

## 落地记录

- 2026-07-11: 已落地 M1-M5 的最小可发布范围。上线前域名 smoke 会因线上尚未部署新 `styles.css` hash 而失败；部署后该 smoke 应作为门禁确认生产站点入口已经加载新版本。
