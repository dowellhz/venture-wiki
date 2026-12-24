# Codex Project Notes

以下规则对 AI Agent 是硬约束；违反任一条都会在 Code Review 中被要求修改。

## Quick commands

- `npm start` — 启动本地 HTTP 服务，默认 `http://127.0.0.1:1234`。
- `npm run check:syntax` — 检查仓库 JS/MJS 语法。
- `npm run lint` — 检查 tracked 源文件尾随空白、冲突标记和 CRLF。
- `npm test` — 运行全部 `tests/*.test.js`。
- `npm run check` — 语法检查 + 全量测试。
- `npm run deploy:remote` — 执行远端部署脚本。

## Project overview

Enterprise Wiki 是一个本地优先、默认自动闭环的企业知识库和入库系统：把上传材料、公开网页、AI 分析、自动质量审计、必要时人工审核、Postgres 存储、飞书问答和中美融资雷达连接成一条可追踪的工作流。

第一入口是 `server.mjs`，它装配配置、存储、AI、爬虫、路由和后台任务。前端在 `frontend/`，后端按领域拆到 `entry/`、`ingest/`、`company/`、`us-company/`、`radar-company/`、`weekly-financing/`、`storage/` 等目录。

## Tech stack

- Runtime: Node.js CommonJS/ESM 混合，入口 `server.mjs`。
- Web/API: 原生 HTTP 服务 + `routes/api-router.js`。
- Database: PostgreSQL via `pg` `^8.21.0`，核心 schema 在 `sql/`。
- AI/Agents: OpenAI-compatible/DeepSeek-style model calls, `@langchain/core` `^1.2.0`, `@langchain/langgraph` `^1.4.4`。
- Frontend: browser JS MVVM, `jsdom` `^29.1.1` for tests, `cytoscape` `^3.34.0` for graphs.
- Rich text/rendering: TipTap `^3.26.1`, `markdown-it` `^14.2.0`, `pdfkit` `^0.19.1`, `dompurify` `^3.4.11`。
- Integrations: Feishu SDK `@larksuiteoapi/node-sdk` `^1.67.0`, Playwright `^1.61.1` for browser-oriented tooling.

## Architecture overview

- `server.mjs` — 启动 HTTP 服务、读取启动层 env、装配依赖、注册路由和后台 worker。
- `shared/runtime-config.js` — runtime 配置唯一集中读取层，业务模块不得直接读 `process.env`。
- `routes/api-router.js` — 汇总 `/api/*` 路由，分发到各 domain service。
- `ingest/ingest-service.js` — 编排入库主流程：材料准备、公开资料丰富、AI 分析、草稿/发布。
- `entry/entry-workflow-service.js` — 草稿审核、发布、退回、再生成、版本和条目动作。
- `company/` — 中文公司领域模型、证据、质量门禁、格式化和研究计划。
- `us-company/` 与 `radar-company/` — US 公司档案、雷达候选、融资发现、自动归档/发布。
- `crawler/` — 搜索 provider、网页抓取、正文抽取；US 雷达走英文 Bing 直连。
- `storage/postgres/` — Postgres store/repository，业务服务通过 store/repo 边界访问数据。
- `frontend/` — MVVM 前端模块：model、view-model、view、controller 分层。
- `connectors/feishu-*` — 飞书 webhook、长连接、消息路由和企业问答。
- `weekly-financing/` 与 `financing-trends/` — 周报/月报、融资趋势和邮件发送。

## Repo map

```text
ai/                  模型调用、JSON 输出、语言/提示词/追踪服务
company/             中文公司领域模型、证据、质量和格式化
connectors/          飞书等外部连接器
crawler/             搜索 provider、网页抓取和内容抽取
docs/                架构、设计、运行和治理文档
entry/               条目工作流、版本、来源、编辑和 PDF
frontend/            浏览器端 MVVM UI
ingest/              入库主链路、材料解析和归档
person/              人物入库、去重、事实清洗和关系
qa/                  问答和内部研究搜索
radar-company/       中文融资雷达
routes/              HTTP API 路由
scripts/             worker、迁移、部署、检查和运维脚本
shared/              配置、通用服务、常量和跨域工具
sql/                 Postgres schema
storage/             Postgres、state、job、source 等存储边界
tests/               Node test runner 测试
us-company/          US 公司档案、雷达、搜索和发布
weekly-financing/    周融资摘要、报告和邮件
```

## 0. 项目特例

- 本系统定位为尽可能无人值守的自动化知识生产系统，所有生成、入库、修复、审计和发布流程默认应自动闭环，人工审核是异常兜底而不是固定必经步骤。系统应优先使用结构化质量检查、事实审计、AI 定点修复、确定性清理和定向复审解决问题；只要正文完整、发布质量门通过且不存在仍生效的 critical/high 事实阻断，就必须自动批准并发布，不得仅因内容由 AI 生成、结论带有警示、缺少可选外部测评、存在 medium/low 提示或传统流程习惯而停在“待审核”。非阻断 warning 必须随条目保留并可观测，但不得阻止自动发布。只有审计服务不可用、正文为空或严重截断、无法定位或安全隔离的高风险事实冲突、关键证据互相矛盾、实体身份无法可靠判定，或操作本身具有不可逆高风险时，才进入人工审核；此时也必须保留可见草稿、阻断原因和可重试入口，禁止因审核未通过而丢弃已生成内容。设计和改造工作流时必须同时说明自动通过条件、自动修复路径、人工介入条件和失败后的内容保留策略，禁止新增无明确风险依据的强制人工审批节点。
- 所有内容生产流程必须坚持“可见产出优先”：质量门禁只决定能否自动发布，不得决定生成结果是否保存、是否可见。只要已经产生非空且未严重截断的正文，就必须先持久化为可查看的草稿或版本，并同时保存来源、质检轨迹、warning、阻断依据和重试入口，供人工直接检查数据与判断门禁误差；禁止把门禁失败、非阻断质量提示或修复未完成等同于“无产出”。自动修复、搜索补充和复审必须设置明确的次数、时间与 token/资源预算，优先复用已生成正文、来源和 checkpoint 做定点修复；不得因 medium/low、文风、重复、可选来源缺口或不确定分析而反复重跑整条高成本研究链路。达到预算仍未自动通过时，应立即停止继续消耗资源，保留当前最佳草稿并转入可观测的自动重试或人工审核；后续门禁阈值应依据真实产出、误报率和人工反馈逐步收紧，而不是在缺少样本时预先设置大量强阻断。
- 所有高成本或多步骤生成流程必须默认支持持久化 checkpoint，不得只把进度保存在进程内存中。每完成一个可独立复用的阶段（例如材料解析、检索、来源筛选、结构化抽取、研究提纲、正文生成、事实审计、定点修复、渲染）就应原子记录稳定任务 ID、输入/内容版本、prompt/模型/设计版本、已完成步骤、阶段产物或其持久化引用、来源引用、重试次数与预算、失败原因、下一可执行步骤和更新时间。进程重启、服务部署、worker 崩溃或租约过期后必须从最近一个版本兼容且完整的 checkpoint 幂等恢复；已经成功的抓取、研究和生成步骤不得无条件重跑。输入或实现版本变化时只失效受影响的阶段及其下游依赖，禁止把局部变化升级为整条链路从头执行。失败 checkpoint 必须连同当前最佳草稿和可观测错误一起保留，并提供自动续跑与人工重试入口；超过明确的次数、时间或资源预算后停止自动消耗，转为等待重试或人工审核。checkpoint 还必须有并发租约、重复执行防护、完成态不可回退规则和可配置保留/清理策略，防止多个 worker 重复生成或历史状态无限占用磁盘。
- US/海外雷达候选如果自动判定为明显抓错、非公司、非目标融资主体、实体混淆，或因材料/证据不足无法入库，可以自动归档；US/海外模块不要求每个候选都必须入库。系统基于结构化 AI 判断和可核验来源，能够高置信度确认目标主体是中国公司时，不得进入 US 公司库，必须直接归档该 US 候选；禁止自动转交中文企业候选流程，禁止据此创建或更新中文企业记录，避免英文名与既有中文名无法可靠对齐而产生同一企业的重复记录。如需处理实体关联，只能进入人工实体核验、合并或去重流程。不得仅凭公司名含中文、单一来源、注册地/总部的弱信号或正则规则判定为中国公司。除中国公司外，不要因为公司不是美国总部、不是美国注册，或来源显示为欧洲、以色列、新加坡等其他海外地区就拦截，英文/海外雷达仍不要求目标必须是美国公司。不要把这条规则套用到中文企业入库或主站归档流程。
- US 雷达搜索走独立的直连英文 Bing 流程（`ensearch=1`）；中文企业搜索固定使用独立 Chromium Search 服务，二者配置互不影响。

## 0.1 Agent 工作方式

- Agent 必须先做独立技术判断，再响应用户方案；不能因为用户提出某个实现方向就默认附和或直接执行。
- 当用户方案和现有架构、数据质量、可测试性或长期维护目标冲突时，必须明确指出问题，并给出更稳妥的替代方案和取舍。
- 讨论设计时，Agent 应该主动收敛到自己认为最合理的方案：说明为什么这样做、为什么不采用其他方案、最小可落地范围是什么。
- 实施时优先做能被测试和观测验证的架构改进；不要靠继续堆 prompt、正则或临时补丁掩盖领域模型、数据流或质量门设计缺陷。
- 如果用户要求“按这个方式做”，Agent 仍需先检查该方式是否合理；合理则执行，不合理则先提出修正后的执行方案。

## 1. 模块组织（#3 #10 #11 #12）

- 单文件超过 500 行必须拆分；一个文件只承担一个职责。新代码放到领域目录，不散落顶层。共享逻辑放共享模块，不复制 `company/` 到 `us-company/`。
- 禁：在 `server.mjs` 或 `ingest-service.js` 里继续堆业务编排、正则清洗、存储逻辑。
- 用：拆到 `entry/`、`ingest/`、`company/`、`us-company/`、`shared/` 下的单职责文件。

## 2. 依赖管理（#13 #14 #26）

- 服务通过 `deps` 接收依赖；业务函数内部不 `require()` 外部服务、不 `createXxx()` 硬创建依赖。`process.env` 只在 `shared/runtime-config.js` 和启动层读取。
- 设置页和 runtime config 的“可编辑配置值”必须严格反映当前 env/.env；禁止用示例值、运行默认值或 placeholder 伪装成已配置值。非密钥字段没有 env 值就显示空；只有密码、Token、API Key 等密钥字段可以显示掩码占位，而且前提是真实 env 已有值。运行默认值可以在业务执行层使用，但不得在配置输入框里当作 env 值展示或保存。
- 禁：`function run(){ const store = createPostgresWikiStore(); const key = process.env.API_KEY; }`
- 用：`createService({ store, config })`，测试传 mock，启动层传真实依赖。

## 3. 错误处理（#27 #31）

- 新的可失败流程使用统一 Result/Retry 抽象；不要散落 `{ ok: false, error }`、手写 retry loop 或吞掉异常。
- 禁：`try { ... } catch { return { ok:false, error:"失败" }; }`
- 用：`return Result.fail(error)`，外部 API 用 `withRetry(policy, fn)` 包装。

## 4. 状态管理（#28）

- Entry/Draft 状态变更必须集中到显式状态机或领域函数；禁止到处直接写 `status` 和复制 `if/else` 状态判断。
- 禁：`if (draft.status === "pending") draft.status = "published";`
- 用：`EntryStateMachine.transition(draft, "publish")` 或等价领域方法。

## 5. 横切关注点（#29 #30 #33）

- 审计、日志、缓存必须用统一抽象；不要在业务代码里散落 `appendAuditEvent()`、`console.log()`、裸 `new Map()` 缓存。
- 禁：`console.log(error); cache = new Map(); await appendAuditEvent(...)`
- 用：`logger.error(error)`、`new Cache({ ttlMs, maxSize })`、`createAuditedService(...)`。

## 6. 数据库操作（#5 #32）

- Postgres Store 只放 SQL 和持久化细节；事务用统一 Unit of Work/withTransaction；业务 Service 不写 SQL、不手写 `BEGIN/COMMIT/ROLLBACK`。
- 通过 SSH 或 `sh -c` 包裹远端 Node/psql 查询时，Postgres 参数占位符 `$1`、`$2` 会被外层 shell 展开；必须用单引号包住远端脚本，或把占位符转义为 `\$1`，避免线上只读诊断时把 SQL 变成 `WHERE title ILIKE  OR ...`。
- 禁：在 `entry` service 里拼 SQL 或 `await client.query("BEGIN")`。
- 用：Store/Repository 暴露方法，事务边界集中到 `withTransaction(client, fn)`。

## 7. 管道和流程（#6 #8 #9）

- 多步骤流程用 Pipeline/Step/Builder/Command/EventBus 等显式结构；不要平铺长串 `await step1(); await step2();` 并跨模块直接调用。
- 禁：一个函数内完成抓取、清洗、入库、审计、通知。
- 用：`Pipeline([fetchStep, normalizeStep, persistStep])`，复杂对象用 Builder，跨模块用事件。

## 8. 领域概念（#4 #7 #25）

- 领域概念必须只有一个权威实现。公司名规范化、搜索 Provider、Entry 操作等不得各写一套。
- 禁：新增 `normalizeCompanyName()`、硬编码 Bocha/Bing API、创建零散 entry action。
- 用：`shared/company-name-normalizer.js`、`SearchProvider` 适配器、`EntryCommand`。

## 8.1 内容修正与抽取

- 公司、人物、融资、财务、经营进展、风险与问题等语义字段的修正和补全，优先使用 AI/结构化模型基于来源材料判断；不要把正则当作主要语义抽取或修复手段。
- 正则只允许用于低风险格式化、去空白、URL/日期/金额等确定性清洗、输入校验和防御性兜底；涉及“谁是 CEO”“是否为创始人”“融资轮次是否成立”“风险是否存在”等语义判断必须交给 AI 或已有领域模型。
- US 公司详情优化不得缩减既有 14 个核心栏目：公司简介、投资领域、CEO、创始团队、核心业务、商业模式、本轮融资、融资历史、财务与经营数据、风险与问题、观点、公司定位、产品与服务、经营进展。优化 prompt、搜索、质量门禁或渲染时，只能补强这些栏目内容和证据；确实缺少证据时允许栏目内容为空或标记待补，但不得从模板、保存逻辑或前端展示中移除栏目。
- 禁：用一组正则从正文里拼出 CEO、创始团队、融资历史、风险结论并直接入库。
- 用：先收集来源材料和候选证据，调用 AI 输出结构化字段，再用 schema/normalizer 做格式校验和污染清理。

## 9. 测试与 Hook（#14 #22 #24）

- 新模块必须有对应 `tests/*.test.js`。单元测试用注入 mock，不依赖真实数据库、网络或文件系统。提交前通过 hooks。
- 禁：测试里连真实 Postgres、调真实搜索 API、直接改 `process.env.X`。
- 用：mock store/provider/config；`pre-commit` 对暂存文件跑 `npm run check:staged`，`pre-push` 跑完整的 `npm run check:ci` 并按 Git tree 记录可复用验收凭证。

## 10. 工程流程（#20 #22）

- Commit 使用 Conventional Commits：`<type>(<scope>): <subject>`；超过 1 天的功能先写 EWIP（见 `docs/ewip/ewip-0-ewip.md`）。
- 线上生产环境只允许部署 GitHub `origin/main` 的精确提交。禁止从 `agent/*`、功能分支、PR 分支、游离提交或脏工作区部署生产。部署前必须确认工作区干净且 `git rev-parse HEAD` 与 `git rev-parse origin/main` 完全一致；部署后必须确认线上 `.deployment-version.json` 的 `ref` 为 `main`，且 `commit` 与当时的 `origin/main` 完全一致。任一项不一致都视为部署失败，必须立即停止后续数据操作并从最新 `main` 重新部署。
- 仅修改 `AGENTS.md` 时，默认保留在当前工作分支，不要求合并到 `main`、同步线上、更新版本或执行部署；只有用户明确要求相应操作时才提交、合并或部署。
- 禁：`git commit -m "update"`、直接 bump patch、无设计文档开大重构。
- 用：`fix(entry): 修复草稿发布后 sourceIds 丢失`；发布 `0.1.0 -> 0.2.0`；EWIP 包含动机、方案、影响范围、验收标准。

## Conventions

- 文件命名使用领域名 + 职责名，例如 `entry-version-service.js`、`company-quality-gate-service.js`。
- 新 service 暴露 `createXxxService(deps)`，依赖通过参数注入，测试传 mock。
- 只有复杂公共 API 或非显然规则需要 JSDoc；普通函数靠清晰命名和测试说明。
- 文档状态、版本策略、发布记录分别维护在 `docs/`、`AGENTS.md` 和 `CHANGELOG.md`。

## 发布检查

1. 工作区干净，目标分支同步远端。
2. 运行 `npm run check:syntax`、`npm run lint`、`npm test`。
3. `git push` 后执行 `npm run deploy:remote`。
4. 部署完成后核对线上 `.deployment-version.json`：`ref=main`，且 `commit` 等于部署时的 `origin/main`；不一致不得宣告部署完成。
