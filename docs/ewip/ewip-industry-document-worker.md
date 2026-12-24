---
Author: "@codex"
Created: 2026-07-23
Updated: 2026-07-23
Status: InProgress
---

# 行业文档独立 Worker 与可恢复队列

> 当前状态：第一版 Worker 已部署；第二版队列领取、fail-closed、健康诊断和纵向测试已完成开发与验证。生产是否已生效以线上 `.deployment-version.json` 为准；Momenta 任务不做手工状态修改，由正式部署后的 Worker 自动领取。

## 动机

Momenta 招股书任务已经成功写入 `wiki_jobs`，数据库判定可领取，但长期停留在 `queued`。第一版改造前，行业论文和招股书只有主服务内的定时 drain 消费：

- 普通入库 Worker 不支持行业文档任务。
- 主服务内存中的 active 状态与 Postgres 权威状态无法独立观测。
- drain 读取异常会被兼容层收敛为空队列，缺少专门的 worker 健康状态和排队超时告警。
- 上传 PDF 的 Base64 被写入 `wiki_jobs.payload`，使每次轮询和状态读取携带数 MB 无关数据。

本提案把长时间行业文档分析迁出 HTTP 主服务，建立单独、可恢复、可监控的 Worker。

## 2026-07-23 线上核查结论

### 已确认的事实

- 线上部署版本为 `main@6341f6ba0bf71c879e142bba1639de16954a9d1b`，`enterprise-wiki.service` 和 `scripts/industry-document-worker.mjs` 均在运行。
- Worker 每 5 秒成功读取一次队列。健康快照显示 `queuedJobs=1`、`overdueJobs=1`、`activeJobs=0`，没有队列读取错误。
- Momenta 任务 `job_ingest_mrx7m23z_u64f2` 仍为 `industry-prospectus-analysis / queued / version=0`，`lease_id` 为空，旧 lease 已过期，所有 Postgres 原子 claim 条件均成立。
- Momenta payload 完整保存了 `2026062900058_c.pdf`、`prospectusId` 和约 663 万字符的旧 Base64 数据。当前阻塞发生在 PDF acquisition、解析和 OCR 判断之前，因此本次故障与 PDF 是否可直接抽取、是否需要 OCR 无关。
- 新任务的 PDF 引用化、旧 Base64 payload 兼容、稳定 `prospectusId`、独立 Worker 进程和健康文件均已存在；当前失败点只在持久化队列的领取边界。

### 精确根因

真实调用链如下：

```text
Postgres wiki_jobs
  → createPostgresJobStore.readRunnableJobs       成功，Worker 看见 queued
  → createPostgresWikiStoreApi                    漏出 claimJob/requeueJob
  → createPersistentJobStore.claimJob
       Postgres 已启用但 claimJob 不可见
       错误回退到本地 state job store
  → 本地队列无法领取 Postgres 中的 Momenta 任务
  → resumePersistedJobs 返回 resumed=[]
  → Worker 把 lastClaimError 清空
  → 页面表现为“服务正常、任务一直排队”
```

底层 `createPostgresJobStore` 已实现并导出 `claimJob`、`requeueJob`，但 `createPostgresWikiStoreApi` 只暴露了读取、写入和终态方法，遗漏上述两个 lease 方法。这不是 Postgres SQL、版本冲突、PDF 或模型故障，而是依赖装配边界不完整。

### 为什么此前测试没有发现

现有测试覆盖了链路两端，但没有覆盖真实组合：

- Worker 测试用 mock lifecycle 直接返回 `resumed`，没有经过 Wiki Store API。
- Postgres Job Store 测试直接调用底层 `claimJob`，证明了 SQL 正确，但没有经过 API 装配。
- Persistent Job Store 测试验证了 Postgres 的读取和 cleanup 委托，没有验证 claim/requeue 委托。
- Wiki Store API 没有 Job Store 公共能力契约测试。
- Postgres 启用时缺少 claim 能力仍静默回退本地文件，而不是失败关闭。
- `claimJob` 返回 `null` 时没有结构化原因，Worker 又把 `lastClaimError` 写为空，监控隐藏了故障。

因此，“模块测试通过”并不等于“线上调用链通过”。后续验收必须增加跨层纵向测试和真实队列状态转换。

## 2026-07-23 实施结果

以下修改已完成开发与本地验证：

1. 在 `storage/postgres/wiki-store/postgres-wiki-store-api.js` 暴露 `jobs.claimJob` 和 `jobs.requeueJob`。
2. 新增权威 Job Store 公共能力契约，覆盖读取、写入、取消、清理、claim 和 requeue。
3. 启动层显式选择 `postgres/state` 后端；Postgres 模式缺少能力时以 `JOB_STORE_CAPABILITY_MISSING` fail-closed，禁止文件队列 fallback。
4. `resumePersistedJobs` 返回候选、领取、冲突、不支持、对账和 stale 摘要；claim 返回空时重新读取权威状态，未发生任何状态/version 变化则抛出 `JOB_CLAIM_NO_TRANSITION`。
5. Worker 健康快照增加 backend、claimable jobs、远端有效 lease、claim attempt/outcome 和冲突任务列表；正常多 Worker 竞争不降级。
6. 招股书发布基础设施失败改为 `failed/publish_failed`，保留草稿、错误和重试信息，不再伪装成 `draft_blocked`。
7. 新增跨层纵向测试，覆盖 legacy Base64 Momenta 任务的稳定身份、归档、claim、version、lease、handler 单次执行和最终发布。
8. `npm run check:syntax`、`npm run lint`、`npm test` 全部通过；全量测试为 4344 通过、1 跳过、0 失败。

Momenta 任务不做手工修改。以下结果只有合并到 `main` 并按生产部署规则发布后才会生效，实际部署版本以线上 `.deployment-version.json` 为准。

## 方案

### 1. 独立行业文档 Worker

新增独立进程，仅消费：

- `industry-paper-analysis`
- `industry-prospectus-analysis`

Worker 通过现有 Postgres 原子 claim、版本和 lease 领取任务。HTTP 服务只负责校验、归档上传材料和入队，不再运行行业文档 drain。论文与招股书共用 Worker 生命周期，但继续使用各自领域 Workflow。

### 2. PDF 载荷引用化

后台任务入队前把上传 PDF 归档到受控目录，任务 payload 只保存 `stagedPath/pdfRef`、文件名、大小和哈希，不保存 Base64。旧任务仍允许携带 Base64，Worker 首次执行时沿用现有 acquisition 流程完成归档，保证 Momenta 当前任务无需人工重传。

### 3. Lease 与心跳

claim 后生成 `consumerId/leaseId`；任务进度和模型等待心跳继续刷新 `heartbeatAt` 与 `leaseExpiresAt`。Worker 退出时把其 active job 标为可恢复，过期 lease 由下一实例原子接管。终态仍遵守 `completed/failed/cancelled` 单向状态机。

### 4. 可观测性

Worker 将健康快照原子写入运行目录，并通过公开健康接口展示：

- `status`
- `consumerId`
- `lastPollAt`
- `lastClaimAt`
- `lastClaimError`
- `activeJobs`
- `queuedJobs`
- `oldestQueueAgeMs`
- `overdueJobs`

队列读取失败必须写错误日志和健康快照；任务排队超过阈值必须告警，不能再静默表现为“仍在处理”。

## 影响范围

- `industry-document/`
- `scripts/industry-document-worker.mjs`
- 论文和招股书 runtime factory
- 行业论文、招股书 HTTP 路由
- `start.sh`、远端验收和健康接口
- job payload、lease 和 worker 专项测试

## 实施记录

阶段 A 至 D 已在本地完成；阶段 E、F 等待正式合并和部署。

### 阶段 A：队列存储契约闭环（已完成）

目标是消除 Postgres 与本地 state 双写/错读的可能性，让能力缺失立即暴露。

1. 定义 Job Store 的权威公共能力清单，至少包含：
   - `readJobs`
   - `readJobSummaries`
   - `readRunnableJobs`
   - `readIngestJobSummaries`
   - `cancelJobsByIds`
   - `writeJobs`
   - `findJob`
   - `upsertJob`
   - `finalizeJob`
   - `claimJob`
   - `requeueJob`
   - `cleanupJobs`
2. `createPostgresWikiStoreApi` 完整透传上述能力，避免每次新增底层方法后手工遗漏。
3. `createPersistentJobStore` 在 Postgres 已启用时使用单一权威后端：
   - 读写、claim、requeue、finalize 不得跨后端 fallback。
   - 能力未装配时抛出带稳定错误码的配置错误。
   - 只有 Postgres 明确未启用时才允许使用本地 state store。
4. 保持 claim 的版本和 lease 条件不变，不手工修改 Momenta 状态，不绕过状态机。

阶段 A 验收：

- API 契约测试能在删除任一 Job Store 方法时稳定失败。
- Postgres 模式下 claim 只调用 Postgres mock，本地 state mock 必须零调用。
- Postgres 能力缺失时 Worker 进入 `degraded`，错误信息可从 `/api/health` 和日志读取。

### 阶段 B：领取结果与健康监控闭环（已完成）

目标是区分“没有任务”“竞争失败”“装配错误”和“已经领取”。

1. `resumePersistedJobs` 返回结构化领取摘要：
   - `candidateJobIds`
   - `resumed`
   - `claimConflicts`
   - `unsupportedJobs`
   - `reconciled`
   - `staleJobs`
2. claim 返回空后重新读取该 job：
   - 已被其他有效 lease 领取：记为正常竞争。
   - 仍为 queued 且版本未变化：记为异常 claim，Worker 降级。
   - 已进入终态：记为对账结果，不再重复运行。
3. 健康快照增加：
   - `backend`
   - `claimableJobs`
   - `lastClaimAttemptAt`
   - `lastClaimOutcome`
   - `claimConflictJobIds`
   - `lastClaimedJobIds`
4. 告警基于权威 claimable 状态、领取结果和远端有效 lease；不得以本进程 `activeJobs=0` 单独判定阻塞。

阶段 B 验收：

- 可从一个健康快照判断任务停在 read、filter、claim 还是 handler 启动。
- 正常多 Worker 抢占不会误报警；持续 queued 且无法 claim 必须报警。
- 监控不得用空字符串覆盖上一条尚未恢复的 claim 错误。

### 阶段 C：跨层纵向测试（已完成）

新增不依赖真实数据库、网络或 PDF 文件的组合测试，使用注入 mock 串起真实服务：

```text
createPostgresWikiStoreApi
  → createPersistentJobStore
  → createJobManager/createIngestJobLifecycleService
  → createIndustryDocumentWorkerService
  → prospectusWorkflowService.resumeProspectusAnalysis
```

核心用例：

1. Momenta 旧 Base64 job 从 queued 原子 claim 为 running，并使用稳定 `prospectusId`。
2. claim 后 `version` 增加、`leaseId` 非空、handler 只运行一次。
3. Postgres API 缺少 lease 方法时测试必须失败，不允许落到 file store。
4. Worker 重启时，未过期 lease 不重复领取；过期 lease 可恢复领取。
5. 已有 `result.json` 时只完成终态对账，不重新执行报告生成。
6. 新上传 PDF 入队后 payload 只保留 `stagedPath/pdfRef`；旧 Base64 job 仍能在 acquisition 阶段归档。
7. handler 返回发布、阻断草稿、发布失败或执行失败时，job 都进入对应终态和 outcome，不留在 running。

### 阶段 D：静态检查与提交前复核（已完成）

按以下顺序执行：

1. 定向队列、lease、Worker、招股书 workflow 测试。
2. `npm run check:syntax`。
3. `npm run lint`。
4. `npm test`。
5. 检查 Job Store 实现方法与 Wiki Store API 暴露方法的集合差异必须为空。
6. `git diff --check`，人工复核只包含计划内文件。

不得只以单元测试数量或服务启动成功作为通过依据。

### 阶段 E：部署与 Momenta 真实验收

1. 仅从干净且与 `origin/main` 完全一致的 main 提交部署。
2. 核对线上 `.deployment-version.json` 的 `ref=main`、`commit=origin/main`。
3. 运行远端 acceptance，确认 HTTP、schema、worker 进程和健康接口。
4. 不进行手工 SQL 状态修改，等待 Worker 自动领取现有 Momenta job。
5. 两个 poll 周期内确认：
   - `queued → running`
   - `version: 0 → 1+`
   - `lease_id` 非空
   - `activeJobs=1`
   - `lastClaimedJobIds` 包含 Momenta job
6. 生成过程中确认 `heartbeat_at` 和 `lease_expires_at` 持续更新，并观察阶段依次进入 acquisition、parse、analysis、quality、persist、publish。
7. 最终确认：
   - job 为 `completed` 或带明确失败步骤的 `failed`，不得静默留在 queued/running；
   - 招股书记录、草稿/已发布条目和 job result 可相互对账；
   - 若仅有 medium/low warning，按自动系统规则发布；只有仍生效的 critical/high 事实阻断或项目约定的人工介入条件才保留阻断草稿；
   - 页面“行业 → 招股书解读”能看到最终文章。

### 阶段 F：发布后观察

- 连续观察至少一个完整 Momenta 任务和一个新上传任务。
- 聚合 `queue_wait_ms`、`claim_latency_ms`、`stage_duration_ms`、`repair_count`、`publish_outcome`。
- 若 PDF acquisition 之后才出现文本质量问题，再单独评估直接文本抽取与 OCR；不得把领取故障再次归因于 OCR。
- 若任一验收项失败，保留任务现场和结构化错误，停止继续叠加 prompt、正则或人工改状态。

## 不在本轮范围

- 不调整招股书分析 prompt、质量分级或报告篇幅。
- 不更换 PDF 解析库，不强制 OCR。
- 不手工把 Momenta job 改为 running/completed。
- 不通过关闭质量门或人工审核掩盖队列问题。
- 不让 HTTP 主服务重新承担行业文档长任务。

## 验收标准

- [ ] 当前 Momenta queued 任务在部署后由独立 Worker 自动领取，无需重新上传。
- [x] 主服务不再消费行业论文或招股书持久化任务。
- [x] 新上传 PDF 的 `wiki_jobs.payload` 不包含 `dataBase64`。
- [x] 旧 Base64 任务仍可执行并在 acquisition 阶段归档。
- [x] Worker claim 后持续刷新 heartbeat/lease，重启后可接管。
- [x] `/api/health` 可观察 Worker 最近轮询、领取、错误和排队时长。
- [x] 队列读取失败和排队超时均产生明确日志。
- [x] 专项测试、语法、lint 和全量测试通过。
- [x] Postgres Wiki Store API 完整暴露 claim/requeue，且有公共能力契约测试。
- [x] Postgres 模式下禁止持久化任务操作静默回退本地 state store。
- [x] claim 返回空时健康状态给出结构化原因，不再误报正常。
- [x] 跨层纵向测试覆盖真实 API 装配和 Momenta legacy payload。
- [x] 发布失败与事实阻断使用不同 outcome，且失败后保留草稿和重试信息。
- [ ] Momenta 在线上自动完成 queued → running → 终态，并能在行业目录看到结果。

## Review 意见

- 2026-07-23：用户确认采用独立行业文档 Worker，不把长任务并入企业入库 Worker。
- 2026-07-23：第一版部署后确认 Worker 可读队列但无法 claim；定位为 Postgres Wiki Store API 漏暴露 lease 方法，且 fallback 与健康监控共同隐藏故障。
- 2026-07-23：用户要求停止开发，先完成系统核查和开发计划；本次仅更新文档，所有已定位的待开发代码均未提交、未部署。
- 2026-07-23：用户确认开始开发；阶段 A-D 已在本地完成并通过全量检查，尚未提交、合并或部署，线上任务现场保持不变。
