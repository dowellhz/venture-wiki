---
Author: "Codex"
Created: 2026-07-27
Updated: 2026-08-04
Status: InProgress
---

# 行业研究持久化 Checkpoint 与重启恢复

## 动机

行业研究已经把 Open Deep Research 的 `threadId`、`runId` 和进度写入
Enterprise Wiki 后台任务，但这只是远端图状态的指针。当前
`scripts/start-open-deep-research.sh` 在每次启动时默认归档
`vendor/open_deep_research/.langgraph_api`，导致真正的 LangGraph
checkpoint 被移走。部署或服务重启后，恢复任务继续查询旧指针时会收到
`404 Thread not found`，已经完成的搜索、压缩和研究单元随之不可恢复。

这类失败不能通过增加业务重试或放宽报告质量门解决：

- 仅重试会从头消耗搜索和模型成本，并可能进入无限生成循环。
- 仅保存 `threadId/runId` 无法替代被删除的图状态。
- 在质量审计阶段兜底无法挽回尚未生成的报告。
- 每次部署无条件重启 ODR，会人为制造可以避免的中断。

目标是让正常部署、主服务重启和 ODR 进程重启后，行业研究能够从最后完成的
LangGraph super-step 继续；远端 checkpoint 确实丢失时，只允许一次有记录的
全新运行，禁止无限循环。

## 技术判断

采用双层恢复模型：

```text
Postgres wiki_jobs.checkpoint
  └─ 保存 threadId/runId、恢复次数、旧运行引用和可观测进度
       ↓
Open Deep Research checkpoint store
  └─ 保存研究图状态、节点输出、待执行节点和最终报告
```

主系统 checkpoint 是恢复索引，ODR checkpoint 是研究内容的权威运行状态。
两者不可互相替代。第一阶段继续使用 `langgraph dev` 的本地持久化目录止血；
第二阶段迁移到使用独立 PostgreSQL/Redis 的生产 Agent Server。

恢复粒度为最后成功写入的图节点边界，不承诺从单次 LLM 请求的中间 token
继续。被中断节点必须允许安全重跑；已经 checkpoint 的研究单元不得重复执行。

## 方案

### 阶段 A：保留本地 ODR 状态

1. `OPEN_DEEP_RESEARCH_RESET_STATE_ON_START` 默认值由 `1` 改为 `0`。
2. `.langgraph_api` 继续排除在 rsync、Git 和部署清理之外。
3. 只有运维显式设置 `OPEN_DEEP_RESEARCH_RESET_STATE_ON_START=1` 时才归档状态；
   不使用不可恢复删除。
4. systemd 保留内存上限、`Restart=on-failure` 和启动频率限制。连续 OOM 时让
   服务停止并暴露故障，不通过清空所有 checkpoint 强行启动。

### 阶段 B：同步 checkpoint 与有界恢复

1. 长研究 run 使用 `durability=sync`，节点成功后等待 checkpoint 写入完成。
2. 客户端恢复已有 `threadId/runId`；成功时继续现有 run，不创建新 thread。
3. 恢复查询返回 404 时执行一次灾难恢复：
   - checkpoint 记录旧 `threadId/runId`、原因、时间和 `recoveryCount`；
   - 创建一个新 thread/run；
   - 后续 checkpoint 保留恢复历史；
   - `recoveryCount >= 1` 时失败关闭，不再创建新 run。
4. 连接错误、超时、模型错误、500 和质量问题不得冒充 checkpoint 丢失，也不得
   触发全新运行。

灾难恢复是安全网，不等同于 checkpoint 续跑。正常路径必须继续使用原 run。

### 阶段 C：部署减少中断

部署在同步代码前读取线上部署提交，并比较以下 ODR runtime 范围：

- `scripts/start-open-deep-research.sh`
- `scripts/open-deep-research-systemd.mjs`
- `vendor/open_deep_research/`

范围无变化时只更新 systemd unit，不重启正在运行的 ODR；范围变化时才执行
`restart-if-active`。主 API 和行业文档 Worker 仍按原部署流程重启和恢复。

ODR 重启依赖同步 checkpoint，不依赖等待整篇研究完成。systemd 的
`TimeoutStopSec` 给当前节点留出退出时间；重启后由原 thread/run 继续。

### 阶段 D：生产持久化

将开发态 in-memory Agent Server 替换为生产形态：

- ODR 使用独立 PostgreSQL 数据库或独立 schema 保存 threads、runs 和
  checkpoints。
- Redis 负责任务队列和运行通知。
- Enterprise Wiki 继续持有业务任务、发布状态和恢复审计，不直接写 ODR 内表。
- 迁移前验证现有 active run 已完成或可从旧本地 checkpoint 恢复。

阶段 D 不与本次止血修改绑定发布，避免一次引入 Docker、数据库和队列三类
基础设施变化。

## 状态与失败策略

### 自动继续条件

- 业务 job 为 `running/queued` 且带有效 `threadId`。
- ODR thread/run 存在并处于 pending、running 或 completed；进程中断的 run 由
  Agent Server 恢复为可继续状态后沿用原 run。
- completed run 直接读取最终状态，继续来源补充、入库和自动发布。

### 自动修复路径

- checkpoint 存在：从原 run 继续。
- 原 run 404 且 `recoveryCount=0`：记录原因并创建一次新 run。
- 来源补充失败：沿用现有非阻断 warning，不影响已生成正文保留。

### 人工介入条件

- 同一业务任务已经执行过一次 checkpoint 丢失恢复。
- 同一 ODR 状态连续触发 OOM，systemd 启动频率保护生效。
- checkpoint 损坏、实体身份冲突或存在无法隔离的 critical/high 事实冲突。

人工介入不等于删除任务。页面必须保留任务、错误、旧 run 引用和重试入口。

### 内容保留

- ODR checkpoint 存在时保留所有已完成节点输出。
- 最终正文已生成时，业务恢复应继续读取同一 run，不重新研究。
- 404 灾难恢复失败时保留业务 job checkpoint 和完整恢复记录。
- 不因 medium/low warning、可选来源不足或审计服务不可用删除正文。

## 影响范围

- `ai/open-deep-research/client.js`
- `ai/open-deep-research/run-runtime.js`
- ODR HTTP 错误与恢复策略模块
- `scripts/start-open-deep-research.sh`
- `scripts/open-deep-research-systemd.mjs`
- `scripts/deploy-remote.sh`
- ODR 客户端、systemd、部署脚本和恢复测试

第一阶段不修改行业报告质量门、自动批准条件、Postgres schema 或前端栏目。

## 可观测性

业务 checkpoint 至少保留：

- 当前 `threadId/runId`
- `status/progress/updatedAt`
- `recoveryCount`
- `recoveryReason`
- `previousThreadId/previousRunId`
- `recoveryStartedAt`

恢复成功结果增加 `recovered=true`；从丢失状态重新创建时增加
`recoveredFromMissingCheckpoint=true`。达到上限时使用稳定错误码
`OPEN_DEEP_RESEARCH_RECOVERY_EXHAUSTED`。

## 验收标准

- [x] ODR 正常启动不移动 `.langgraph_api`。
- [x] 显式 reset 仍把状态归档到受控目录，且不执行 `rm -rf`。
- [x] 新研究 run 请求携带 `durability=sync`。
- [x] 重启后使用原 `threadId/runId` 获取最终报告，不发起 POST。
- [x] 首次 404 会记录恢复信息并只创建一个新 run。
- [x] 已恢复一次的任务再次 404 时失败关闭，不创建第三个 run。
- [x] 非 404 故障不会触发 checkpoint 灾难恢复。
- [x] ODR GET 轮询的瞬时网络错误会有界重试，并记录重试诊断。
- [x] 轮询重试耗尽时不取消仍在远端执行的 run，业务重试继续挂接原 run。
- [x] 最终生成中断时保留可见草稿、研究计划、来源和 run checkpoint。
- [x] 自动复审优先恢复中断的原研究，不把中断占位正文送去“定点修订”。
- [x] 通用任务清理为近期失败的行业研究保留独立 checkpoint 配额。
- [x] ODR runtime 未变化的部署不重启活跃 ODR。
- [x] ODR runtime 变化的部署仍更新 unit 并重启活跃 ODR。
- [x] 定向测试、`npm run check:syntax`、`npm run lint` 和 `npm test` 通过。
- [ ] 线上验收通过“研究运行中重启 ODR，原 run 最终完成并入库”的 smoke。

## 2026-07-27 实施记录

阶段 A 至 C 已完成本地开发：

1. 启动脚本默认保留 `.langgraph_api`，显式 reset 继续使用可恢复归档。
2. ODR 客户端使用 `durability=sync`，恢复已有 run 时不创建新 thread。
3. 新增 HTTP 状态错误和 `Result` 恢复策略；仅 404 允许一次新 run，达到上限
   返回稳定错误码并保留 checkpoint。
4. 恢复开始、恢复耗尽和恢复成功均写入业务 checkpoint 或统一审计。
5. 部署根据 ODR runtime 的 Git 变更决定是否重启活跃服务。
6. ODR client 按 run payload、checkpoint、错误处理和恢复策略拆分，未增加
   大文件豁免。
7. 定向测试 39/39 通过；全量测试 4738 通过、1 跳过、0 失败；语法、lint 和
   文档治理检查通过。

阶段 D 的 PostgreSQL/Redis Agent Server 迁移和线上中断 smoke 尚未执行，因此
EWIP 保持 `InProgress`。

## 2026-08-04 瞬时断连恢复闭环

生产核查发现一次行业研究在 ODR 仍继续工作的情况下，因为本地轮询出现
`fetch failed` 而失败。该时段 ODR `MemoryCurrent` 约 2.4 GiB，原
`MemoryHigh=2300M` 已持续触发内核回收，但没有 OOM；业务客户端仍把单次 GET
断连当作终态并取消 run。通用任务只保留最近 80 个终态任务，失败 checkpoint
随后也很快不可见。

本轮增加以下闭环：

1. GET 轮询使用统一 `withRetry`，只重试网络错误和 408/425/429/5xx；404、鉴权
   错误和主动取消不重试。
2. 每次重试把状态、次数、延迟、URL path 和安全化错误写入 heartbeat checkpoint
   与统一审计；业务层重试从本轮最新 checkpoint 恢复，不使用启动时快照。
3. 轮询重试耗尽时保留远端 run，行业 Pipeline 再挂接同一 `threadId/runId`；禁止
   因连接错误创建并行研究。
4. 仍无法恢复时，生成可见的“待恢复”草稿，保留规划、种子来源和 ODR 指针；
   自动复审识别该状态并恢复原研究，只有拿到正文后才进入来源审计和发布判断。
5. Postgres 和文件后备任务存储都为近期失败行业研究保留 20 个独立终态名额，
   仍受 7 天年龄上限约束。
6. systemd `MemoryHigh` 从 2300M 调到 2800M，`MemoryMax=3000M` 和单任务并发约束
   保持不变；该调整只减少过早回收，不扩大硬上限或掩盖 OOM。

自动通过条件和质量门没有放宽：只有完整正文通过既有发布策略才自动发布。
中断草稿明确不可发布，但不会丢失；网络恢复、来源补充失败和非阻断 warning
均按原自动闭环处理。

## 2026-07-27 阶段 D 前置核查

官方 Standalone Agent Server 契约要求独立 PostgreSQL、Redis、生产 license、
LangSmith API key 和容器镜像。生产只读核查结果：

- 未配置 `LANGGRAPH_CLOUD_LICENSE_KEY` 和 `LANGSMITH_API_KEY`。
- 未配置独立 `OPEN_DEEP_RESEARCH_DATABASE_URI`、`OPEN_DEEP_RESEARCH_REDIS_URI`
  和 `OPEN_DEEP_RESEARCH_STANDALONE_IMAGE`。
- 服务器未安装 Docker 和 Redis。
- 当前剩余磁盘约 5.5 GiB，不适合在未扩容和未制定备份策略前临时拉起完整容器栈。

新增 `npm run open-deep-research:production-readiness`，只输出检查状态，不暴露 URI、
密码或密钥。上述前置项全部满足前，禁止把 runtime mode 切换为 standalone，也不得
复用 Enterprise Wiki 业务数据库作为 ODR Agent Server 数据库。

参考：

- <https://docs.langchain.com/langsmith/deploy-standalone-server>
- <https://docs.langchain.com/langsmith/cli>
- <https://docs.langchain.com/langsmith/local-dev-testing>

## Review 意见

- 当前本地 checkpoint 是第一阶段止血方案，不把 `langgraph dev` 描述为生产级
  持久化。
- 不能以 OOM 风险为由在每次启动时清空所有任务；OOM 必须由单任务恢复上限和
  systemd 启动频率保护隔离。
- 不能把 404 恢复做成通用网络重试；只有明确的远端状态缺失才允许创建新 run。
