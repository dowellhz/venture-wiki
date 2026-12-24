# <img src="assets/site-icon.png" width="36" height="36" alt="" align="absmiddle"> VentureWiki

**简体中文** · [English](README.en.md) · [快速开始](#快速开始) · [产品界面](#产品界面) · [参与开发](CONTRIBUTING.md) · [安全政策](SECURITY.md) · [MIT 许可证](LICENSE) · [第三方声明](THIRD_PARTY.md)

VentureWiki 是一款本地优先的 AI 投研知识库。你可以从一份材料、一篇报道或一家公司的名字开始，整理公司与行业研究，跟踪中英文融资动态，并从条目回查原始证据和修改历史。

例如，看到一条融资消息后，你可以核对融资主体和轮次，打开引用的报道，再对照历史版本查看这次更新改了哪些内容。新证据与旧记录冲突时，系统会保留草稿、核验结果和重试入口。

## 核心能力

| 领域 | 能力 |
| --- | --- |
| 知识目录 | 管理公司、海外公司、人物、行业研究、论文解读、速递和法律资料 |
| 内容入库 | 接收文件、正文、URL、公司名和批量任务，生成草稿并进入审核或自动发布 |
| 企业研究 | 检索公开资料，结构化提取公司信息，保存字段级证据和引用来源 |
| 内容关系 | 维护公司、人物、行业、报告和论文之间的预计算关系，并推荐同赛道公司 |
| 搜索与问答 | 结合 PostgreSQL 全文检索、pgvector 和来源正文完成内部搜索与问答 |
| 融资雷达 | 独立运行中文融资雷达和 US/海外融资雷达，发现、核验、归档或发布候选 |
| 飞书协作 | 通过长连接或 webhook 接收问题、公司名、链接和附件 |
| 质量治理 | 管理草稿、版本、审计、引用、质量门、Wiki Lint、Token 和后台任务状态 |

中文公司与 US/海外公司使用不同的领域模型和雷达流程。US 模块拥有独立存储、搜索、质量规则和 14 个核心栏目，不与中文公司入库逻辑混写。

## 产品界面

以下截图来自早期版本，保留了当时的品牌标识。全新安装不包含图中的数据。

### 中文公司目录

![中文公司目录，支持阶段与投资领域筛选](docs/images/company-directory.png)

### 海外公司目录

![海外公司目录，展示已生成或已链接的海外公司](docs/images/overseas-directory.png)

### 行业研究目录

![行业研究目录，统一管理研究报告、论文解读与招股书解读](docs/images/industry-directory.png)

## 知识如何产生

```text
文件 / 正文 / URL / 公司名 / 雷达候选
                    │
                    ▼
             材料解析与来源归档
                    │
                    ▼
          公开检索 + 网页正文提取
                    │
                    ▼
             AI 结构化分析
                    │
                    ▼
        Schema 校验 + 规范化 + 质量门
                    │
                    ▼
              草稿审核或发布
                    │
                    ▼
     条目 + 来源 + 证据 + 版本 + 审计 + 关系
```

公司身份、CEO、创始团队、融资轮次、经营情况和风险等语义事实由结构化 AI 或领域模型根据来源材料判断。正则只用于 URL、日期、金额、空白和输入格式等确定性处理，不承担业务事实推断。

## 快速开始

### 本机体验（Docker Compose）

需要 Docker 和 Compose v2 或更新版本。已有源码时，进入项目根目录，跳过前两条命令。

```bash
git clone https://github.com/dowellhz/venture-wiki.git
cd venture-wiki
docker compose up -d --build --wait
docker compose exec wiki cat /var/lib/wiki/initial-admin-password
```

在本机打开 <http://127.0.0.1:1234>，使用 `admin` 和第二条命令显示的随机密码登录。仅在私密终端查看，登录后请更换并保管密码。该文件只保存初始密码，更改密码后不会更新，重启也不会重置账号。建议将新密码保存到密码管理器。

容器会创建独立的 PostgreSQL 16 数据库，应用迁移并校验版本。数据库不映射宿主机端口。Web 只监听宿主机回环地址，端口冲突时在启动命令前加 `WIKI_LOCAL_PORT=8123`。运行 `docker compose down` 停止服务，保留数据卷。不要随意使用 `down -v`，它会移除数据和凭据卷。

体验版启动 Web 和数据库，无需模型密钥。可先登录浏览目录、检查设置。AI 研究、真实检索、飞书和独立后台 worker 需要另行配置。Compose 没有把宿主机的开发或生产配置挂载进容器，容器内设置保存在数据卷中。此配置面向本地体验，生产部署见下文。

### 本机开发环境要求

- Node.js 24
- npm
- PostgreSQL 16 或 17，服务端需要安装[与主版本匹配的 pgvector](https://github.com/pgvector/pgvector#installation)。迁移账号需要有权创建 vector 扩展，或由管理员提前在目标库启用它。

### 从源码安装

```bash
npm ci
```

### 配置

复制 [`.env.example`](.env.example) 为 `.env` 后填入本地配置。服务默认读取根目录的 `.env`，也可以通过 `WIKI_ENV_FILE` 指定其他文件。

在本地 PostgreSQL 服务已启动且当前账号有建库权限的情况下，首次使用时执行以下命令。已有专用空库可以跳过建库步骤。

```bash
cp -n .env.example .env
createdb enterprise_wiki
psql -d enterprise_wiki -c "SELECT name, default_version FROM pg_available_extensions WHERE name = 'vector';"
```

查询应返回一行。未返回时请先安装 pgvector。确保 `.env` 中的连接地址指向该专用库，按需配置用户与密码。服务、迁移和首次初始化读取同一个 `WIKI_ENV_FILE`，已导出的同名环境变量优先。

```dotenv
DATABASE_URL=postgres://localhost:5432/enterprise_wiki
```

需要 AI 入库时，再选择并配置一个模型。例如：

```dotenv
WIKI_ACTIVE_MODEL_ID=deepseek
DEEPSEEK_BASE_URL=https://api.deepseek.com/chat/completions
DEEPSEEK_MODEL=deepseek-v4-flash
DEEPSEEK_API_KEY=replace-with-your-key
```

也可以使用 MiniMax、OpenAI、Ollama、本地 OpenAI 兼容服务或自定义模型配置。搜索、飞书、邮件、Open Deep Research 和后台任务均为按需能力，不是启动本地 Wiki 的前置条件。

所有运行配置应从 [`shared/runtime-config.js`](shared/runtime-config.js) 及其子模块进入系统。不要把 `.env`、`.env.smoke.local`、密码、Token 或 API Key 提交到 Git。

### 启动

请先查看并应用待执行的数据库迁移。

```bash
npm run postgres:migrate
npm run postgres:migrate:apply
npm run postgres:migrate:verify
```

第一条命令只输出计划，不修改数据库；第二条显式执行迁移；第三条只校验数据库与当前代码
registry 完全一致，存在待执行 migration 时返回失败。空数据库不会在普通业务请求或服务
启动时被静默建表。

### 首次创建管理员

在已迁移的空库中运行一次。下面的 Bash 命令会隐藏输入，并通过标准输入传递密码。已有用户或会话时会拒绝初始化。此命令不会添加测试数据。

```bash
bash -c 'read -rs -p "Admin password: " pw && echo && printf "%s\n" "$pw" | npm run admin:init'
npm start
```

用 `admin` 和刚才的密码登录。已有账号时只需运行 `npm start`。

默认地址：

- Web：<http://127.0.0.1:1234>
- Health：<http://127.0.0.1:1234/api/health>

```bash
curl -fsS http://127.0.0.1:1234/api/health
```

没有配置 PostgreSQL 时，系统只提供受控的本地兼容能力。正式开发和生产运行应使用 PostgreSQL 主存储。

### 隔离测试

`npm run smoke:ci:bootstrap` 仅用于专用的本机或 CI 空测试库。它要求显式设置 `WIKI_SMOKE_FIXTURE_MODE=1`、`WIKI_SMOKE_DATABASE_URL` 和一次性的 `WIKI_SMOKE_PASSWORD`。测试库名必须以 `_smoke` 结尾，连接串不接受额外查询参数。先在该测试库中应用迁移。脚本会创建管理员并写入虚构的雷达样例。完整步骤见[隔离测试工作流](.github/workflows/isolated-smoke.yml)。

## 架构概览

```text
浏览器
  frontend/               framework-free MVVM
       │
       │ HTTP /api/*
       ▼
server.mjs                启动与依赖装配
  routes/                 HTTP 边界
       │
       ├── ingest/        入库编排
       ├── entry/         草稿、发布、版本和来源
       ├── company/       中文公司领域
       ├── person/        人物领域
       ├── us-company/    海外公司与海外雷达
       ├── radar-company/ 中文融资雷达
       ├── qa/            搜索与问答
       └── weekly-financing/
               │
               ▼
  storage/ + repositories/
       ├── PostgreSQL
       ├── pgvector
       └── 外置来源与任务正文
```

[`server.mjs`](server.mjs) 是组合根，不是业务逻辑容器。新功能应进入相应领域目录，通过 `deps` 注入依赖，并由路由或启动层装配。

### 主要目录

| 路径 | 职责 |
| --- | --- |
| `ai/` | 模型调用、结构化 JSON、提示词、语言和追踪 |
| `company/` | 中文公司模型、证据、质量门、格式化和研究计划 |
| `company-similarity/` | 公司特征、赛道判断、相似度评分和缓存 |
| `content-relation/` | 内容关系抽取、投影、审核数据和查询 |
| `crawler/` | 搜索 Provider、网页抓取、正文抽取和 URL 处理 |
| `entry/` | 草稿审核、发布、版本、引用、编辑和 PDF |
| `frontend/` | Model、ViewModel、View、Controller 和 API client |
| `ingest/`、`ingest-pipeline/` | 材料准备、公开资料补充、AI 分析和持久化管道 |
| `person/` | 人物资料、事实、CEO 联动、补全和去重 |
| `qa/` | 企业问答和内部研究检索 |
| `radar-company/` | 中文融资发现和候选处理 |
| `routes/` | `/api/*` 路由、参数、权限和错误映射 |
| `shared/` | Runtime config、Result、Retry、Cache、Logger 等共享能力 |
| `storage/`、`repositories/` | PostgreSQL、向量、来源、任务和领域存储边界 |
| `us-company/` | 海外公司档案、来源、版本、PDF、搜索和融资雷达 |
| `weekly-financing/` | 周报、月报、深度报告和邮件 |
| `sql/` | PostgreSQL schema |
| `scripts/` | 构建、迁移、检查、worker、smoke 和部署 |
| `tests/` | Node.js 单元、契约、架构和前端测试 |

完整架构见 [`ARCHITECTURE.md`](ARCHITECTURE.md)。

## 数据与可信度

PostgreSQL 是线上主存储，保存条目、草稿、来源、任务、审计、关系、雷达、版本和领域记录。pgvector 用于来源分块和语义检索；大型网页正文、Markdown 报告和任务结果可以外置保存，通过 repository 按需恢复。

`data/state.json` 只保留兼容快照和受控降级边界。新功能不得把它作为默认主存储，也不应为了读取一个实体而加载完整 state。

系统通过以下对象形成可信链路：

```text
Source ──► Evidence / Claim ──► Draft ──► Entry
   │                                  │
   └──────── Citation                 ├── Version
                                      ├── Audit Event
                                      └── Content Relation
```

相关设计：

- [`docs/storage-fallback-boundaries.md`](docs/storage-fallback-boundaries.md)
- [`docs/architecture/content-relation-layer.md`](docs/architecture/content-relation-layer.md)
- [`docs/architecture-boundary-guards.md`](docs/architecture-boundary-guards.md)

## 搜索、研究与雷达边界

- 中文企业公开检索固定使用独立 Chromium Search 服务。
- US/海外雷达使用独立英文 Bing 直连流程（`ensearch=1`）。
- Open Deep Research 用于行业报告、论文解读和深度研究。
- 搜索摘要只作为线索；可发布事实必须回到可核验来源或明确证据。
- US 候选可以因抓错主体、非公司、实体混淆或证据不足自动归档。
- 高置信度确认是中国公司的 US 候选应归档或进入人工实体核验，不自动转入中文公司库。
- 其他海外地区公司不会仅因总部不在美国而被拦截。

启动独立 Chromium Search：

```bash
npm run chromium-search:start
```

启动 Open Deep Research：

```bash
npm run open-deep-research:start
```

## 后台任务

常用 worker：

```bash
npm run wiki-lint:worker
npm run financing-radar:worker
npm run us-company-radar:worker
```

手动生成周融资摘要：

```bash
npm run weekly-financing:digest
```

生产环境由 systemd 和部署脚本管理服务及 worker。不要在服务管理器之外重复启动进程，否则可能造成重复扫描、入库或通知。

## 开发与测试

日常开发检查：

```bash
npm run check:local
```

分项检查：

```bash
npm run check:syntax
npm run lint
npm test
```

| 命令 | 用途 |
| --- | --- |
| `npm run check:staged` | 检查暂存区源码，供 pre-commit 快速门禁使用 |
| `npm run test:fast` | 快速回归测试 |
| `npm run test:full` | 全量测试 |
| `npm run test:frontend` | 前端测试 |
| `npm run test:contract` | API 和数据契约测试 |
| `npm run test:architecture` | 架构边界测试 |
| `npm run test:coverage` | 核心域高阈值与扩展平台域渐进覆盖率门禁 |
| `npm run test:quality` | 内容质量测试 |
| `npm run check:types` | 共享基础模块渐进式 JSDoc 类型检查 |
| `npm run smoke:p0` | 核心浏览器链路 |
| `npm run smoke:p1` / `npm run smoke:p2` | 扩展业务链路 |
| `npm run check:ci` | 完整发布质量门 |

远端 smoke 的账号和密码必须来自未跟踪的 `.env.smoke.local`、GitHub Secrets 或运行时生成值，不得写入 workflow、脚本、README 或测试 fixture。

## 工程规则

- 单文件不得超过 500 行；一个文件只承担一个职责。
- Service 使用 `createXxxService(deps)`，依赖由组合根注入。
- 业务模块不直接读取 `process.env`，不硬创建外部服务。
- 可失败流程使用统一 Result 和 Retry 抽象。
- Entry、Draft 状态变化通过状态机或领域函数完成。
- SQL 只进入 Store 或 Repository；事务使用统一边界。
- 日志、审计和缓存复用共享抽象。
- 语义字段由 AI 或领域模型基于来源判断，不使用正则拼装事实。
- 新模块必须有对应的 `tests/*.test.js`。
- Commit 使用 Conventional Commits；跨模块或超过一天的改动先写 EWIP。

完整硬约束以 [`AGENTS.md`](AGENTS.md) 为准。

## 部署与回退

生产环境只允许部署 GitHub `origin/main` 的精确提交。部署前必须满足：

1. 工作区干净。
2. `HEAD` 与 `origin/main` 完全一致。
3. 语法、Lint、测试和发布质量门通过。
4. 数据一致性风险检查通过。

```bash
git status --short
git rev-parse HEAD
git rev-parse origin/main
npm run check:ci
npm run deploy:remote
```

运行部署脚本前，在执行部署的环境中设置 `REMOTE_HOST`、`SSH_KEY` 和 `REMOTE_DIR`。法律文件公网验证使用 `LEGAL_DOMAIN_URL`，也可复用 `WIKI_PUBLIC_URL` 或 `MCP_PUBLIC_URL`。

在服务的 `.env` 中用 `WIKI_PUBLIC_URL` 指定 HTTPS 站点地址，以启用对应域名的 HTTPS 跳转和跨子域登录 Cookie。未设置时复用 `MCP_PUBLIC_URL`。研究搜索自动排除该站点，可通过逗号分隔的 `WIKI_INTERNAL_SEARCH_HOSTS` 追加 IP 或别名。

部署脚本会根据变更范围决定是否需要数据备份，随后同步代码、初始化 schema、重启 systemd 服务并执行远端健康与 smoke 验收。部署完成后必须核对线上 `.deployment-version.json`：

```json
{
  "ref": "main",
  "commit": "<origin/main exact commit>"
}
```

`ref` 或 `commit` 不一致时视为部署失败，应停止后续数据操作并从最新 `main` 重新部署。发布记录和版本策略见 [`CHANGELOG.md`](CHANGELOG.md)。

## 文档导航

| 想了解什么 | 从这里开始 |
| --- | --- |
| 当前系统架构 | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| 全部文档索引 | [`docs/README.md`](docs/README.md) |
| 产品与领域设计 | [`docs/system-design-overview.md`](docs/system-design-overview.md) |
| 实际运行流程 | [`docs/wiki-operational-flows.md`](docs/wiki-operational-flows.md) |
| 入库程序族 | [`docs/ingest-programs-overview.md`](docs/ingest-programs-overview.md) |
| 内容关系层 | [`docs/architecture/content-relation-layer.md`](docs/architecture/content-relation-layer.md) |
| 前端 MVVM | [`docs/architecture/mvvm-frontend.md`](docs/architecture/mvvm-frontend.md) |
| US/海外雷达 | [`docs/us-company-radar-design.md`](docs/us-company-radar-design.md) |
| 行业与论文 | [`docs/industry-column.md`](docs/industry-column.md) |
| 测试策略 | [`docs/testing-strategy.md`](docs/testing-strategy.md) |
| 大型改动提案 | [`docs/ewip/ewip-0-ewip.md`](docs/ewip/ewip-0-ewip.md) |

历史计划位于 `docs/archive/`，不能作为当前实现状态的依据。
