---
Status: Reference
Updated: 2026-12-23
---

# 架构边界守卫

`tests/architecture-boundaries.test.js` 用于阻止新的架构债务进入仓库，同时允许现有债务通过持续重构逐步清理。

## 检查范围

架构边界守卫会检查：

- `vendor/` 之外、由 Git 跟踪的 JS/MJS 源文件（包括 `tests/`）不得超过 `maxSourceLines`，当前上限为 500 行；
- 超长测试必须按行为场景拆分，并复用稳定 fixture；不得通过测试目录豁免或扩大 baseline 绕过限制；
- 已记录在 `tests/architecture-boundaries.baseline.json` 中的大文件不得继续增长；
- 业务模块不得直接读取 `process.env`；
- 直接使用 `readState`/`writeState` 降级路径的业务 Service 必须位于明确的 baseline 中；专用 Store/Repository 是允许的数据边界，不按业务调用方处理；
- 直接创建 Postgres Store 的业务模块必须位于明确的 baseline 中；
- 业务模块直接读取 `process.env` 必须为零；已有的 `shared/runtime-config.js` 集中配置消费者必须与 `tests/dependency-boundaries.baseline.json` 完全一致，新增消费者会失败，迁移为组合根注入后必须同步缩减 baseline；
- 业务模块到具体 `storage/postgres/` 实现的依赖必须为零；领域 service 只依赖注入的 repository/store port，Postgres adapter 由 server 或 worker 组合根创建；
- `docs/architecture/domain-boundaries.json` 声明物理目录到十个逻辑领域的归属、允许依赖方向、公开入口、Shared Kernel 和临时例外；
- `tests/domain-boundary-imports.baseline.json` 逐边记录当前跨领域内部文件依赖；`npm run deps:check` 禁止新增旁路，并要求已删除的边同步缩小 baseline；
- `npm run architecture:domains` 输出跨领域总边、公开入口覆盖率、内部旁路和双向领域依赖；JSON 报告可通过 `npm run architecture:domains -- --json` 获取；
- 公司、雷达、Crawler 与报告中的来源 URL 身份必须委托 `shared/source-url-identity.js`；搜索跳转解包可以保留在搜索适配层，但不得重新实现追踪参数、query、fragment、大小写或尾斜杠规则；
- 超过 250 行或圈复杂度达到 50 的函数，不得新增债务，也不得扩大 `tests/code-complexity.baseline.json` 中已有记录。

## 入库 worker 的任务边界

新增或排查任务时，按下面的顺序定位。持久化任务类型一旦改名，队列里的旧任务就可能无人领取。

| 需要判断的问题 | 维护位置 | 验收方式 |
| --- | --- | --- |
| 任务写进队列时叫什么 | `core/contracts/ingest-worker-job-types.js` 维护内置类型，领域生产者沿用原导出 | 旧队列字符串保持兼容 |
| 哪个进程可以领取 | `core/production-runtime-units.js` 声明生产归属，`scripts/ingest-worker-runtime-unit.js` 筛选可选能力 | 内容与维护 worker 的领取范围互斥，旧 worker 不自动领取新增任务 |
| 什么时候可以领取 | `ingest/ingest-worker-job-scheduling-config.js` 维护优先级、空闲限制、等待上限、执行超时和权重 | 保留旧任务顺序。等待上限与执行超时分别测试，后台抓取在队列状态未知时让行 |
| 谁执行 | `ingest/ingest-worker-job-runtime.js` 的处理函数表同时决定支持范围与分发目标 | 缺少 payload 时不领取，未知类型不能落到材料入库。可选能力仍由独立 runner 处理 |
| 业务依赖从哪里来 | `scripts/ingest-worker-service-composition.js` 装配服务，网页抓取和知识缺口研究由 `scripts/ingest-worker-maintenance-jobs.js` 绑定 | 用注入的替身验证参数、取消信号、失败结果与草稿引用 |

调度层只处理队列信息。单独加载调度服务时应能查看规则，无需初始化公司、条目、质检、报告或问答服务。回归测试检查模块依赖关系，避免把模块总数固定成脆弱的阈值。

知识缺口研究通过 `entryRegenerationPort` 定向补充目标字段，沿用最多两次再生成尝试和现有发布质量门。正文完整、质量门通过且没有有效的 critical/high 事实阻断时自动发布，有已发布条目 ID 才标记缺口已解决。不能自动通过时保留草稿和证据，记录待补证状态与下一步。审计不可用或高风险冲突无法自动隔离时由条目流程转人工，普通 warning 不增加审批。worker 不自行修改发布状态或绕过质量门。

可运行 `node --test tests/ingest-worker*.test.js tests/runtime-unit.test.js tests/knowledge-gap-research-job.test.js` 验证这些约束。

## 模型、向量与公司身份边界

[EWIP-7](ewip/ewip-7-worker-and-domain-contracts.md) 记录了 2026-12-23 的迁移。依赖检查按清单中的物理目录统计跨域引用。初始有 97 条内部引用，整理 worker 后有 88 条，本批迁移 26 条后剩余 62 条。组合根与共享契约不在这一统计范围内。

| 调用方需求 | 入口 | 约束 |
| --- | --- | --- |
| 模型请求、JSON 解析、预算与结果恢复 | `ai/model-execution-public.js` | 与 `ai/public.js` 使用同一组函数。预算必须沿用任务身份，重启不刷新已消耗额度 |
| 结构化生成、文本生成、研究和失败恢复 | `ai/public.js` | 研究执行和恢复复用同一套传输错误分类。保留原有持久化 checkpoint 和取消信号 |
| 材料和条目索引、问答及全文检索中的向量键 | `shared-ai/embedding-identity.js` | 优先使用产出向量的那次调用返回的身份。模型或端点修订变化时分隔索引，密钥轮换不改变键。保留旧键格式 |
| 别名候选、精确查找和并列处理 | `shared-company/company-alias-utils.js` | 精确查询优先匹配标题。多个主体同分时不按数据库顺序选取，已发布记录歧义时飞书不回退到草稿 |

`npm run deps:check` 在受检查业务目录中记录到 3 个直接引入 `shared/runtime-config.js` 的文件，原有 49 个。组合根负责向服务注入配置读取函数或明确的资源上限。下游服务继续透传读取函数，调用时需要刷新配置的地方不提前缓存。测试使用独立配置和模拟请求验证隔离。

以下 3 个读取点仍在原有基线内。模型请求与响应追踪、条目审核与再生成追踪都涉及多条调用链，后续应分别验证开关、截断和标题筛选在所有入口的一致性。公司质量门还用于雷达补救与发布复审，迁移前应对同一份草稿比较各入口的阻断与自动通过结果。禁止为清零指标删掉配置回退或改变审核标准。

## 更新 baseline

当文件被拆分到阈值以内，或状态访问被迁移到 Store/Repository 边界后，应优先缩减 `architecture-boundaries.baseline.json`。

普通功能开发不能扩大 baseline。确实需要临时例外时，对应 PR 或 issue 必须说明：

- 为什么当前无法使用依赖注入或 Repository 边界；
- 负责处理该债务的责任人或后续 issue；
- 明确的到期清理计划，包括移除该例外所需满足的条件。

Baseline 是例外清单，不是设计目标，其规模应当持续下降。除非变更关联了一份有明确期限和验收条件的清理计划，否则不能扩大 baseline。

领域依赖 baseline 还要求：

- 新目录必须先在 domain boundary manifest 中声明 owner；
- 跨领域调用只能进入目标领域声明的 `public.js`、`module.js` 或 `contracts/`；
- 临时例外必须精确到单条静态边，并包含 owner、原因、退出条件和复核日期；
- 例外到期后门禁自动失败，不能通过修改系统日期或删除扫描目录继续保留；
- Shared Kernel 必须逐目录获批，不能把 `shared/`、`core/` 或组合根整体当作跨域旁路。

复杂度 baseline 遵循相同的只减不增原则。当前函数复杂度 baseline 已清零；后续任何新增记录都必须关联有期限的 EWIP 和退出计划。

后续结构清理顺序是：

1. 将内容关系路由分发与请求解析拆开；
2. 拆分内容关系查询、断言持久化和投影持久化 Repository；
3. 抽取爬虫编排步骤；
4. 拆分条目版本命令和 US 雷达前端操作。
