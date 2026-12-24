---
Author: "@codex"
Created: 2026-08-12
Updated: 2026-08-18
Status: InProgress
---

# 架构债务闭环：身份、状态、管道、任务、依赖与存储边界

## 动机

当前代码已经满足生产文件不超过 500 行、业务模块不直接读取 `process.env`、SQL 集中在存储层等基础约束，但仍有八类跨领域架构债务：

1. 来源 URL 身份存在多套不兼容的归一化实现；
2. US/海外候选状态虽有领域函数，管理动作仍分散拼接状态并写入雷达快照；
3. 月度融资报告仍由顶层脚本承担高成本多阶段编排；
4. 海外公司来源补充没有阶段级持久化 checkpoint；
5. 中文融资雷达手动扫描通过 detached 子进程启动，没有统一持久化 Job；
6. 部分业务模块仍在内部创建外部服务或读取运行配置；
7. 业务服务依赖覆盖所有领域的 Postgres 聚合 Store；
8. 部分新旧流程仍混用自定义 `{ ok: false }` 和手写重试。

这些问题已经造成可观测生产缺陷：同一融资事件因 URL 表达差异形成重复候选，查询覆盖元数据在去重后丢失，候选状态需要部署恢复时二次 reconciliation。继续增加局部补丁会让状态、身份和恢复规则进一步分叉。

本项目与以下既有 EWIP 协同，不重复改变其业务目标：

- `ewip-pluggable-module-architecture.md`：继续收缩业务层到 runtime/Postgres 的依赖；
- `ewip-us-company-radar-discovery-v2.md`：保留事件发现、实体归一和自动发布语义；
- `ewip-shared-company-funding-participant-governance.md`：不复制融资事实与参与方领域模型；
- `ewip-industry-research-durable-checkpoints.md`：复用持久化 checkpoint 的版本、租约和恢复原则。

## 设计原则

- 采用 Strangler 迁移：先建立权威契约和兼容适配器，再逐个调用方切流，最后删除旧实现。
- 每一阶段都必须可独立测试、可观测和回滚，不做跨八个边界的一次性重写。
- 不改变中文与海外雷达的地区规则、搜索 provider、14 个海外公司栏目和自动发布质量门。
- 已生成非空内容优先保存；质量门失败不丢弃正文、来源、审计和重试入口。
- 高成本步骤完成后原子保存 checkpoint；版本变化只失效受影响阶段及其下游。
- 自动修复和重试必须有次数、时间和资源预算；超过预算后保留最佳草稿并停止消耗。
- 人工介入只处理实体歧义、关键证据冲突、安全隔离或不可逆高风险操作。

## 方案

### 阶段 1：共享来源 URL 身份契约

新增 `shared/source-url-identity.js`，定义三个不可混用的接口：

- `canonicalizeSourceUrl(value)`：持久化和跨领域来源身份；只移除 fragment 与明确追踪参数，保留具有内容语义的 query 参数，不改变大小写敏感 path；
- `sourceUrlComparisonKey(value)`：精确去重键；统一 scheme/host、默认端口、尾斜杠与追踪参数；
- `normalizeSourceUrlForDisplay(value)`：用户可见链接，不承担身份判断。

`shared/search-result-url.js` 保留搜索跳转解包职责，并委托共享来源身份契约。迁移 US 公司来源、融资事件、周报证据、Crawler corpus 和 Postgres source reader。迁移期增加架构测试，禁止新增局部 `normalizeUrl*` 身份实现。

### 阶段 2：US 候选 Aggregate 与 Command

新增 US 候选领域 Aggregate，集中处理：

- discover、start/complete/fail enrichment；
- hold evidence、retry、exhaust；
- link existing、publish、archive、restore；
- China-company archive review；
- 合并同一实体/融资事件并保持完成态不可回退。

应用层通过 `CandidateCommandService` 执行命令，Repository 使用候选 revision 做乐观并发更新。管理动作、worker reconciliation 和自动化统一调用命令，不再直接拼接 `status` 后写整份雷达状态。兼容期继续投影旧 `status`、`enrichmentStatus` 和发布字段供前端读取。

### 阶段 3：海外来源补充 Pipeline

把当前单体来源补充服务拆为：

1. request validation；
2. fetch/hydrate；
3. source identity and relevance assessment；
4. structured AI patch；
5. profile completion/rebuild；
6. atomic persist/version/audit。

每阶段写入稳定 task ID、company revision、prompt/model/design version、来源正文引用、预算、失败原因和下一步骤。抓取完成后即保存可复用材料；后续 AI 或档案重建失败不得重新抓取已成功页面。

### 阶段 4：融资雷达持久化扫描 Job

管理端 `scan` 动作只创建幂等 `financing-radar-scan` Job；worker 通过现有 Job Store 租约领取。删除业务服务中的 `pgrep`、`ps` 和 detached `spawn`。扫描状态、取消、重试和运行控制台统一读取 Job/Operation Run 投影。

### 阶段 5：月度融资报告 Pipeline

把 `scripts/financing-trend-report.mjs` 缩为参数解析和 composition root，新增显式 Pipeline：

`collect -> classify -> digest -> company-context -> themes -> charts -> research -> audit -> render -> persist -> publish`

每阶段包含输入 revision、实现版本、产物引用和预算。Pipeline 支持租约、幂等恢复、完成态不可回退、局部失效和保留失败草稿。发布只有在质量门通过且没有生效的 critical/high 事实阻断时自动执行；否则保存可见草稿和阻断详情。

### 阶段 6：依赖注入与组合根收口

- 领域 Service 不再默认创建模型、Crawler、Postgres、浏览器、邮件和进程客户端；
- Server、Worker、CLI 使用同一 module capability graph 创建适配器；
- 纯领域 helper 可保留无状态默认实现，但必须显式区分于外部服务；
- runtime config 由 composition root 读取并以不可变 config 注入。

依赖 baseline 只减不增；每迁移一个例外就同步缩减架构基线。

### 阶段 7：Postgres capability ports

保留 `createPostgresWikiStore` 作为启动兼容 façade，但业务服务只接收窄接口：

- `UsCompanyRepository`
- `UsCompanyCandidateRepository`
- `DiscoveryTelemetryRepository`
- `RadarStateRepository`
- `EntryRepository`
- `JobRepository`
- `AuditRepository`

所有跨 repository 原子操作由明确 Unit of Work/事务应用服务承担，业务层不感知 client 或 SQL。

### 阶段 8：Result 与 Retry 统一

- 新的可失败应用服务统一返回 `Result`；
- 外部调用统一通过 `withRetry(policy, operation)`；
- 错误包含稳定 `category`、`retryable`、`cause`、`attempts` 和 `nextRetryAt`；
- API/CLI/Worker 在边界映射 Result，不在领域内部拼 HTTP 或 UI 错误结构；
- `skipped` 是成功的显式 disposition，不再与失败混在 `{ ok: false, skipped: true }` 中。

## 数据与兼容策略

- 默认不新增破坏性 schema；需要新表或列时使用 additive migration。
- 旧雷达快照继续可读；首次 Command 写入时补齐 revision/workflow，不批量覆盖未知字段。
- URL 身份迁移先影子计算冲突报告，再以共享 comparison key 合并候选；不自动删除已发布公司。
- 重复已发布实体只进入人工实体核验/合并流程。
- API 路径和前端字段在迁移期保持兼容，新增字段先作为可选投影。

## 自动通过、修复与人工介入

### 自动通过

- 内容非空且未严重截断；
- 结构、来源、实体和事实质量门通过；
- 没有仍生效的 critical/high 事实阻断；
- 所有写入满足 revision 与幂等约束。

### 自动修复

- 只失效受影响阶段和下游；
- 优先复用正文、来源与 checkpoint；
- 对来源缺口、字段冲突和格式问题做定点搜索/修复；
- 达到预算后停止自动消耗并保留当前最佳产物。

### 人工介入

- 无法可靠判定实体身份；
- 高风险事实冲突无法自动定位或隔离；
- 关键证据互相矛盾；
- 需要合并已发布实体或执行不可逆操作；
- 审计/存储服务持续不可用，自动恢复预算已经耗尽。

### 失败内容保留

- 所有非空产物先保存为草稿、版本或 checkpoint；
- 同步保存来源、质量轨迹、warning、阻断原因、预算和重试入口；
- worker 崩溃、部署或租约过期后从最近兼容 checkpoint 继续。

## 影响范围

- `shared/`：来源 URL 身份、Result、Retry、Pipeline/Step 契约；
- `us-company/`：候选 Aggregate、Command、来源补充、状态投影和 Repository port；
- `radar-company/`：扫描 Job、管理动作、进程控制移除；
- `weekly-financing/`、`financing-trends/`：报告 Pipeline 与 checkpoint；
- `scripts/`：CLI composition root、worker 入口和迁移/影子检查；
- `storage/postgres/`、`sql/`：窄 repository、revision/checkpoint/job 持久化；
- `routes/`、`frontend/`：兼容投影、运行状态和重试入口；
- `tests/`：领域契约、状态迁移、并发、恢复、架构依赖和端到端回归。

## 验收标准

- [ ] 全仓来源身份调用迁移到共享契约，架构测试禁止新增重复实现。
- [ ] 同 URL 的追踪参数/尾斜杠变体归一为一个身份，具有内容语义的 query 不被误合并。
- [ ] US 候选所有状态变化经 Aggregate/Command，完成态不可回退且并发写有 revision 防护。
- [ ] 海外来源补充在抓取、AI、重建任一阶段失败后均能从 checkpoint 恢复且不重复抓取成功页面。
- [ ] 融资雷达手动扫描通过持久化 Job 执行，无 detached 子进程和业务层进程探测。
- [x] 月度融资报告每个高成本阶段有持久化 checkpoint、版本、租约和恢复测试。
- [x] 非阻断 warning 不阻止自动发布；阻断时保留可见草稿、证据和重试入口。
- [ ] 领域 Service 不创建外部服务、不读取 runtime config；依赖 baseline 只减不增。
- [ ] 已迁移业务只依赖窄 capability port，不直接依赖 Postgres God Store。
- [ ] 目标流程统一使用 Result/Retry，错误分类、预算和 next action 可观测。
- [ ] API、数据库 schema 和 14 个海外公司栏目保持兼容。
- [ ] 每阶段具备单元、契约、并发、恢复和回归测试。
- [ ] `npm run check:syntax`、`npm run lint`、`npm test`、架构检查和部署 smoke 通过。

## 实施记录

- 2026-08-12：用户确认将代码审查发现的 1-8 项作为完整项目开发；采用分阶段兼容迁移，不进行大爆炸式重写。
- 2026-08-12：新增权威来源 URL 身份契约，迁移公司、US 公司、雷达、Crawler、QA 与周报的 20 个关键调用方，并增加架构防回退测试。
- 2026-08-12：新增 US 候选 Aggregate、Command、workflow revision 与 Postgres 乐观并发提交；管理端归档、China-company 复核、已有公司链接和发布动作已切流，其余 worker 写点待继续迁移。
- 2026-08-12：海外来源补充拆为编排、artifact 和 checkpoint 服务，抓取、AI 评估、档案重建与持久化阶段写入通用 Postgres checkpoint。
- 2026-08-12：中文融资雷达手动扫描从 detached 子进程切换为持久化 `financing-radar-scan` Job，支持 active 去重、worker lease、完成与失败落盘。
- 2026-08-18：月度融资报告改为 `collect -> classify -> digest -> themes -> company-context -> charts -> research -> audit -> render -> persist -> publish` 显式 Pipeline；新增 Postgres checkpoint lease/revision、稳定输入与模型版本、两次自动尝试预算、完成态复用和失败草稿保留。
- 2026-08-18：US 雷达管理热路径不再内部创建 Discovery、Enrichment、Profile、来源补充和人工证据服务，统一由 routes/module 组合根注入，并新增架构防回退测试。
- 2026-08-18：条目读取与 US 公司 API 使用统一 Result 到 HTTP 状态映射；融资雷达健康检查改用共享 Retry 并记录实际尝试次数。

## Review 意见

- @codex: 状态直接进入 InProgress，因为用户已明确要求按 1-8 开发。每个阶段必须独立验收，不以“文件变小”替代身份、状态、恢复和依赖边界的真实收敛。
