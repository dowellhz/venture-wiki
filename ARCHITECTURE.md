# Enterprise Wiki 架构说明

本文描述截至 2026-07-30 的实际架构。系统已经从早期 MVP 的 `state.json` 单文件存储迁移到 Postgres 主存储；`data/state.json` 现在只作为兼容快照和降级视图使用，新增持久化能力应优先落到 Postgres store、Repository 或专用存储边界。

## 总体结构

```text
浏览器
  index.html
  frontend/*.js
    |
    | HTTP /api/*
    v
server.mjs
  轻量 HTTP 入口
    |
    +-- server/bootstrap.mjs
    |     +-- server/server-bootstrap-runtime.js
    |     +-- server/server-*-services.js
    |
    +-- server/router.js / server/static-files.js / server/startup.js
    |
    +-- routes/api-router.js
    |     +-- routes/*-routes.js
    |
    +-- storage/postgres/postgres-wiki-store.js
    |     +-- PostgreSQL core tables
    |     +-- US company tables
    |     +-- lint/radar/job/app-state tables
    |
    +-- storage/postgres/postgres-vector-store.js
    |     +-- PostgreSQL + pgvector
    |
    +-- storage/state/state-store.js
    |     +-- data/state.json compatibility snapshot
    |
    +-- storage/source/source-content-store.js
    |     +-- data/objects/sources/... large source bodies
    |
    +-- storage/jobs/job-result-store.js
          +-- data/objects/jobs/... large job results

start.sh / systemd
  主服务与独立 worker 的进程监督、错峰启动和维护锁
```

## 运行层

- `server.mjs` 是轻量 HTTP 入口，默认监听 `PORT=1234`；依赖装配位于 `server/bootstrap.mjs` 和 `server/server-bootstrap-runtime.js`，HTTP 路由、静态资源和监听职责分别位于 `server/router.js`、`server/static-files.js` 和 `server/startup.js`。
- `start.sh` 负责在生产环境监督主服务及行业文档、Wiki Lint、融资雷达、周报、US 雷达、入库和人物去重等独立 worker。主服务不直接承载这些常驻 worker。
- `routes/api-router.js` 汇总 `/api/*` 路由，具体业务路由拆到 `routes/*-routes.js`。
- `shared/runtime-config.js` 是运行配置集中读取层。业务模块不应直接读取 `process.env`。
- `shared/feature-flags.js` 控制运行时能力开关，其中 `postgres-storage` 由 `postgresWikiStore.isEnabled()` 决定。
- `storage/postgres/postgres-backed-state-access.js` 负责在 Postgres 主路径和文件兼容路径之间切换。

## 后端模块职责

| 模块 | 当前职责 | 路径类型 |
| --- | --- | --- |
| `server.mjs`、`server/` | HTTP 入口、组合根、依赖装配、路由、静态资源和生命周期 | 启动层 |
| `start.sh`、`scripts/*-worker.mjs` | 独立 worker 的进程监督、错峰启动和维护锁 | 运行层 |
| `routes/` | API 路由分组和请求分发 | 主力路径 |
| `storage/postgres/` | entries、drafts、sources、jobs、app state、audit、lint、radar、US company 和版本数据的主存储 | 主力路径 |
| `storage/state/` | `data/state.json` 兼容快照、外置内容引用、历史状态降级 | 兼容路径 |
| `storage/source/` | 大型 source 正文外置存储和 hydrate | 主力路径 |
| `storage/jobs/` | job 状态和大型 job result 外置存储 | 主力路径 |
| `repositories/` | 领域化数据访问边界，避免服务直接操作完整 state | 主力路径 |
| `entry/` | 草稿审核、发布、版本、编辑、PDF、来源引用、再生成 | 主力路径 |
| `ingest/` 与 `ingest-pipeline/` | 入库协议、材料准备、公开资料补全、AI 分析、归档和向量索引 | 主力路径 |
| `company/` | 中文公司模型、证据、质量门禁、格式化和研究计划 | 主力路径 |
| `person/` | 人物资料、CEO 联动、事实模型、去重和补全 | 主力路径 |
| `us-company/` | US 公司独立档案、雷达候选、英文搜索、自动归档/发布、状态标签和 PDF | 主力路径 |
| `radar-company/` | 中文融资雷达候选、自动入库、飞书通知和状态协调 | 主力路径 |
| `weekly-financing/` | 中美融资周报、Deep Research、邮件渲染和发送 | 主力路径 |
| `qa/` | 条目问答和内部研究搜索 | 主力路径 |
| `crawler/` | 搜索 provider、网页抓取、正文抽取和 URL 处理 | 主力路径 |
| `ai/` | 模型 JSON 调用、提示词、Open Deep Research、token 统计和语言服务 | 主力路径 |
| `frontend/` | 浏览器端 MVVM、控制器、视图和 API client | 主力路径 |
| `connectors/` | 飞书 webhook、长连接、意图路由和企业问答 | 主力路径 |
| `shared/` | Result、Retry、Cache、Logger、runtime config、特性开关等跨域抽象 | 主力路径 |

## Postgres 主存储

Postgres 是线上主存储。`storage/postgres/postgres-wiki-store.js` 在 `DATABASE_URL` 可用时初始化连接池；普通业务启动只检查 migration registry 是否已到当前 head，不隐式执行 DDL。结构变更必须通过 `sql/migrations/` 和 migration runner 前向应用：

- `npm run postgres:migrate`：只读显示 migration 计划。
- `npm run postgres:migrate:apply`：获取 advisory lock 后事务化应用待执行 migration。
- `npm run postgres:migrate:verify`：只读验证数据库已到 registry head。
- `sql/postgres-wiki-core.sql`、`sql/postgres-us-company.sql`、`sql/postgres-vector-index.sql` 和 `sql/postgres-legal-document.sql` 是冻结 baseline；已经登记的 schema 变更不得回写 baseline。

新功能选择持久化方式时按以下顺序：

1. 已有领域 store 或 repository 能表达需求时，复用该边界。
2. 需要新表时，在 `sql/migrations/` 增加有序、前向 migration，并在 `storage/postgres/` 下增加专用 store。
3. 大文本、报告正文、网页正文和大型 job result 不内联到 app state，写入 `data/objects/...` 后在 Postgres 中保存引用和摘要。
4. 不新增依赖 `data/state.json` 的主路径。文件状态只用于兼容、快照、启动 bootstrap 或 Postgres 不可用时的受控降级。

## `state.json` 兼容边界

`data/state.json` 不是新功能的主存储。当前保留它的原因是：

- 本地开发或 Postgres 不可用时可以启动有限降级。
- Postgres 主状态可定期快照到文件，便于调试和灾备。
- 部分历史路径仍接受完整 state 读写，但正在逐步迁移到按实体读取。

对新人和新代码的规则：

- 不要为新业务字段直接扩展 `state.json` schema。
- 不要为了一个 entry、source、job 或 config 读取完整 state。
- 优先使用 `postgresWikiStore.readEntryById()`、`readSourcesByIds()`、`readClientStateCore()`、`readAppStateValue()`、专用 route 或 repository 方法。
- 如果必须保留 full-state fallback，需要写清楚审计事件和迁移理由。

## 核心数据流

### 客户端启动

```text
GET /api/bootstrap
  -> routes/basic-api-routes.js
  -> postgresWikiStore.readClientStateCore()
  -> 返回认证状态、目录摘要、运行配置和必要 UI 状态
```

### 入库与发布

```text
POST /api/ingest-materials
  -> routes/ingest-routes.js
  -> ingest/ingest-service.js
  -> ingest-pipeline/*
  -> company/person/industry/US 领域服务
  -> storage/postgres/postgres-wiki-store.js
  -> entries / drafts / sources / jobs / audit / versions
```

自动批准和人工确认复用 `entry/entry-workflow-service.js` 及显式 approval pipeline。发布时会更新 entry、draft、source 使用关系、版本记录、审计事件，并触发发布后 hook，例如 CEO 人物联动、研究图谱更新或通知。正文完整、发布质量门通过且没有仍生效的 critical/high 事实阻断时默认自动批准；人工确认只处理无法安全自动消除的异常。

### 搜索和问答

```text
用户查询
  -> routes/query-routes.js 或 routes/internal-research-search-routes.js
  -> qa/ 或 crawler/
  -> Postgres 文本查询、pgvector 检索或受控外部搜索
  -> entry/source 按需 hydrate
```

US 雷达搜索走独立英文 Bing 直连配置，不使用中文企业搜索的 Chromium Search 路径。

### 周报和后台任务

```text
scripts/weekly-financing-digest.mjs 或 API 触发
  -> weekly-financing/*
  -> CN radar + US radar + published entries
  -> digest/report/email
  -> Postgres job/app state + data/objects/jobs
```

长期任务由 `storage/jobs/` 和 Postgres job 表保存状态。大型结果写外置对象，只在 job 记录中保留摘要和引用。

## 前端架构

前端不再是单一 `app.js`。当前结构是 framework-free MVVM：

- `frontend/*-view-model.js` 保存页面状态和派生数据。
- `frontend/*-view.js` 生成 HTML 或局部片段。
- `frontend/*-controller.js` 处理用户动作、API 调用和渲染调度。
- `frontend/api-client.js`、`frontend/state-client.js`、`frontend/ingest-client.js` 封装后端请求和浏览器本地状态。
- `frontend/us-company/` 保存 US 公司和 US 雷达的前端模块边界。

新前端代码应优先放入对应 controller/view-model/view 文件，不继续扩大 `frontend/app.js`。

## API 边界

`routes/api-router.js` 是 API 组合入口。活跃路由分组包括：

- 系统、认证、运行配置：`basic-api-routes.js`、`auth-routes.js`、`runtime-config-routes.js`、`system-status-routes.js`。
- 入库、任务、文件：`ingest-routes.js`、`batch-ingest-routes.js`、`job-routes.js`、`file-routes.js`。
- 条目读写和版本：`entry-read-routes.js`、`entry-write-routes.js`、`entry-version-routes.js`。
- 查询和研究图谱：`query-routes.js`、`internal-research-search-routes.js`、`research-graph-routes.js`。
- 雷达和周报：`financing-radar-routes.js`、`us-company-radar-routes.js`、`weekly-financing-routes.js`。
- 管理和质量：`wiki-lint-routes.js`、`state-routes.js`、`token-usage-routes.js`。

路由层负责 HTTP 参数、权限、响应形状和错误映射；业务逻辑应留在 domain service 或 store 中。

## 领域模块

### 公司和入库

中文公司入库以 `ingest/` 为编排入口，`company/` 负责公司结构化字段、证据、融资数据、质量门禁和格式化。材料归档和向量索引在 `ingest/material/` 和 `storage/postgres/postgres-vector-store.js` 中完成。

### 人物

`person/` 维护人物资料、事实模型、公开资料补全、CEO 联动和重复合并。公司发布后的 CEO 相关副作用通过发布后 hook 隔离，避免普通公司发布逻辑直接内嵌人物存储细节。

### US 公司和 US 雷达

`us-company/` 是 US 公司独立业务模块，拥有独立存储、详情结构、版本、PDF、前端视图和雷达服务。英文融资发现、候选补全、自动归档、现有公司匹配和发布到 US 公司目录都在这个模块内实现；旧的 `us-company-radar/` 目录不再承载主实现。

US/海外雷达允许明显抓错、非公司、非目标融资主体、实体混淆或证据不足的候选自动归档；高置信度确认为中国公司的候选也直接归档，但不自动转交中文企业流程。欧洲、以色列、新加坡等其他海外公司不因总部或注册地不在美国而被拦截。这条规则只适用于 US/海外模块，不适用于中文企业入库或主站归档流程。

### 行业和研究报告

行业 Deep Research 的产品和流程规则见 `docs/industry-column.md`、`docs/wiki-operational-flows.md` 和 `docs/architecture/company-deep-research.md`。行业 Markdown 报告正文通常外置存储，Postgres 保存元数据、入口关系和检索所需字段。

### 周融资摘要

`weekly-financing/` 聚合中文融资雷达、US 雷达和已发布条目，生成周报、Deep Research prompt/report 和邮件内容。CN 和 US 数据源、搜索规则、归档规则保持独立。

## 配置和密钥

- `.env` 和运行时配置通过 `shared/runtime-config.js` 读取。
- 前端只能看到经过掩码或白名单筛选的运行配置。
- `DATABASE_URL` 控制 Postgres 主存储是否可用。
- Postgres 连接池参数通过 `POSTGRES_POOL_MAX`、`POSTGRES_POOL_IDLE_TIMEOUT_MS`、`POSTGRES_POOL_CONNECTION_TIMEOUT_MS` 等环境变量控制。
- 模型、搜索、飞书、邮件和 Open Deep Research 配置均通过 runtime config 分区管理。

## 当前架构风险

- `server.mjs`、`ingest/ingest-service.js`、`entry/entry-workflow-service.js` 和 `connectors/feishu-connector.js` 已完成入口瘦身；风险转移到多个 400–450 行的编排、抓取、报告和 Postgres 组合模块，接近 500 行硬上限，需要继续只减不增。
- `weekly-financing/` 仍有两个超过 300 行的文件，后续拆分应围绕服务、渲染和投递边界，不再回填到单一入口。
- 部分 Postgres store 仍复制事务和 CRUD 样板，后续应继续收敛到统一事务与 repository 边界。
- full-state fallback 虽已退出普通主路径，仍需通过审计和架构 baseline 持续证明不会回流。
- 行业报告先经过报告专用 publication decision，再绕过通用 Entry 内容门；两层契约必须保持单一决策来源，不能把“绕过通用门”写成“绕过质量检查”。

## 相关文档

- `docs/README.md`：文档入口和状态索引。
- `docs/ewip/ewip-0-ewip.md`：超过 1 天或跨模块改动的提案流程。
- `docs/system-design-overview.md`：系统设计思路。
- `docs/wiki-operational-flows.md`：运营和自动化流程。
- `docs/ingest-programs-overview.md`：公司入库相关程序族。
- `docs/architecture/README.md`：专项架构文档索引。
- `sql/`：Postgres schema。
