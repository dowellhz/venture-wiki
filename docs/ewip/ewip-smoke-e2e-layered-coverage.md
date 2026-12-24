---
Author: "@codex"
Created: 2026-07-08
Updated: 2026-07-30
Status: InProgress
---

# EWIP: 分层 smoke/e2e 覆盖计划

## 动机

当前线上 smoke 已覆盖认证、目录、公司详情、财务表格和报告完整性，但它们仍是散落的脚本集合。继续扩展到“所有功能都测一遍”时，如果没有分层边界，会把发布门禁、浏览器级用户路径、夜间回归和外部集成混在一起，导致执行时间不可控、失败定位困难，也不利于判断哪些覆盖必须阻断上线。

## 方案

引入三层 smoke/e2e 计划，并先落成一个可执行矩阵：

- P0 发布门禁：短、稳定、必须阻断上线。覆盖登录、知识库目录、公司详情、关键栏目、财务表格、报告完整性。
- P1 浏览器级核心工作流：覆盖主要用户路径和高价值写操作，例如搜索到详情、条目编辑/版本、问答命中、lint 修复预览、PDF 下载。失败应阻断发布候选，但不一定进入每次本地快速检查。
- P2 夜间/专项回归：覆盖长链路和外部依赖，例如入库、融资雷达、周报邮件、飞书 webhook、后台 worker。默认不进入发布热路径，按计划或专项执行。
- 隔离 CI 使用 OpenAI-compatible 模型 stub 和独立 Postgres fixture，执行全部 P1/P2 gate；QA 在 CI 验证 `qa` 角色配置和模型协议，浏览器检索问答留给真实 nightly。雷达和周报要求非空 fixture，入库使用 focused 集成链路，不冒充真实外部验证。
- External Nightly 仅由定时或手动触发，对已部署服务运行真实模型和外部集成 smoke，避免普通 push 消耗外部配额或产生副作用。

矩阵与 focused gate 已完成。剩余阶段引入可清理的 E2E fixture 生命周期：

- 统一声明 smoke 项、所属层级、命令和验收意图。
- 支持列出矩阵、按层级选择、只看已实现项、执行已实现项。
- P0 绑定现有 smoke 脚本，保持现有 `test:e2e` 覆盖面。
- 写操作 smoke 使用带唯一 `smokeRunId` 的临时条目，结束时在 `finally` 中删除。
- 浏览器认证、API 登录、Playwright 生命周期和候选选择使用统一 harness。
- fast profile 运行 focused gate；nightly/release profile 只运行声明了 `e2eCommand` 的真实 HTTP/浏览器脚本。
- 本地 runner 可以启动服务并等待健康检查；隔离模式使用专用数据目录和数据库配置，禁止复用生产数据。

## 影响范围

- `package.json`：新增 smoke 矩阵入口，并让 `test:e2e` 走 P0 runner。
- `scripts/`：新增 smoke 分层矩阵和 runner。
- `tests/`：新增矩阵选择、严格模式和执行顺序的单元测试。
- `docs/ewip/`：记录超过一天的分层覆盖计划和验收边界。

## 验收标准

- [x] `npm run smoke:matrix` 能列出 P0/P1/P2 的覆盖状态。
- [x] `npm run smoke:p0` 执行现有 P0 smoke，行为等价于原 `test:e2e` 链。
- [x] P1/P2 未实现项在非严格模式下显示为 planned，不误判为已覆盖。
- [x] 严格模式选择到未实现项时失败，避免把 planned 项当成上线保障。
- [x] `node --test tests/smoke-suite-matrix.test.js` 通过。
- [x] `npm run check:syntax`、`npm run lint`、`npm test` 通过。
- [x] 编辑/版本、条目 QA、lint remediation、飞书 webhook 均有真实 E2E 命令。
- [x] 写操作 E2E 即使失败也能回收 fixture，不污染现有条目。
- [x] smoke 脚本不再重复实现登录和 Playwright 生命周期。
- [ ] External Nightly 使用独立凭据完成真实飞书消息和外部模型链路验收。

## 实施记录

- 2026-07-12：修复 release readiness 选择 P1/P2 时误跑 focused gate 的问题，新增显式 `fast|e2e|ci` 模式和 `npm run check:smoke:extended`。
- 2026-07-12：线上 P1 编辑/版本、条目问答、Wiki Lint、PDF 下载和研究图像 5 条链路均通过；PDF Smoke 的导航等待改为 `commit` 后按详情就绪条件验收。
- 2026-07-12：线上 P2 融资雷达与周融资摘要只读链路通过。飞书 webhook 命令和无真实消息的 test route 已具备，但外部 Nightly 仍等待配置 `WIKI_SMOKE_FEISHU_VERIFICATION_TOKEN` 后完成实跑。

## Review 意见

- @codex: 采用双命令模型，focused 与 E2E 不互相冒充；线上写操作只允许临时 fixture。
- @codex: 生产 P1/P2 验证必须区分只读检查与写入旅程。编辑和 Wiki Lint 使用唯一 fixture 并在 `finally` 清理；融资雷达默认只读验证 worker 状态，触发扫描必须显式授权；飞书链路使用专用 verification token 和 smoke 消息标记，禁止向真实群聊发送测试消息。
