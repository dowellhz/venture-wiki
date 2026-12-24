---
Author: "@codex"
Created: 2026-10-05
Updated: 2026-10-21
Status: Reference
---

# 六类生产运行单元与 Job Owner 切换设计

## 1. 结论

六类运行单元是目标部署边界，不等于当前已有六个物理进程。当前 `start.sh` 会启动 API 和八个 worker；其中 `ingest-worker` 与 `server.mjs` 仍承担跨目标单元的后台任务。第一步必须冻结唯一目标 owner，再按 Job 类型逐项切换领取权，不能先合并进程或改名。

权威机器可读清单位于 `core/production-runtime-units.js`，通用校验规则位于 `core/runtime-unit.js`。清单只表达目标所有权，不会自动启用新 worker，也不会改变生产调度。

## 2. 目标拓扑

| 运行单元 | 当前兼容入口 | 目标职责 |
| --- | --- | --- |
| `wiki-api` | `server.mjs` | HTTP、Query、轻量原子 Command；不领取后台 Job |
| `content-worker` | `ingest-worker`、`industry-document-worker`、`entry-presentation-worker` | 入库、会议、行业材料、报告正文与演示生成 |
| `radar-cn-worker` | `financing-radar-worker` | 中文融资雷达；独立 Chromium Search 配额 |
| `radar-overseas-worker` | `us-company-radar-worker` | 海外雷达与 14 栏 profile；英文 Bing 直连配额 |
| `knowledge-maintenance-worker` | 同名 worker、`wiki-lint-worker`、人物去重 worker | Outbox、索引、Lint、补全、关系和知识修复 |
| `report-delivery-worker` | `report-delivery-worker`、`financing-report-worker` | 报告冻结、定时生成、渲染与外部投递 |

`primary` 表示入口已经与目标名字一致；`compatibility` 表示仍需迁移或合并。兼容入口存在不代表可以与新入口同时领取相同 Job。

中文雷达兼容入口已先完成组合方式收敛：`scripts/financing-radar-worker.mjs` 与 API 共用 `createAutomationModule()`，但 worker 只注入 Runner Port，API 只注入 Admin Port。定时和人工扫描均通过 `automation.cn-radar-pass` worker capability 执行；这不改变当前进程名、owner 开关、Chromium Provider 或生产启用状态。

Content worker 的批量入库 drain 也已改由 `createContentGenerationModule()` 提供 `content-generation.batch-ingest` worker contribution。API 与 worker 复用相同提交/状态契约，但只有注入真实 lifecycle Queue 的 Content 组合根能启停消费者；disabled、legacy 或 API 组合不会因加载模块而取得 claim owner。

## 3. 当前主要错位

### 3.1 `ingest-worker` 是混合消费者

它当前同时领取内容生成、人物补全、索引清理、Lint、公司维护、知识缺口和网页语料任务。目标状态中入库和行业研究复审归 `content-worker`，其余归 `knowledge-maintenance-worker`。切换前必须让两个进程使用互斥的 `types` 白名单。

### 3.2 `server.mjs` 仍恢复长任务

`server/server-lifecycle.js` 的兼容默认仍恢复 `entry-regenerate`、`meeting-prep`、`meeting-sum` 和 `wiki-lint-research`。前三类已由 Content worker 通过共享 Job Port 执行，Lint Research 由 Maintenance worker 执行；会议恢复只组合研究、持久化、附件下载和稳定 UUID Delivery Port，不复制完整 API/飞书消息路由。API recovery mode 可逐域释放旧 owner，完整切换后设为 `disabled`，API 只负责持久化 Command/Job 和查询状态。

### 3.3 报告调度已具备持久 owner 切换路径

周报发布后的邮件外发已经拆成持久任务：发布事务写 `entry.published.v1`，单一 Outbox dispatcher 以 Inbox effect 去重后只负责创建 `weekly-financing-email-delivery` Job，`report-delivery-worker` 独占领取并发送。人工/API 周融资生成与研究也分别提交 `weekly-financing-generate`、`weekly-financing-research` 持久 Job，由同一目标 worker 独占领取；API 只返回 operation ID，不执行模型或 ODR。目标 scheduler 现在只按 schedule key 创建稳定 ID 的 `financing-report-scheduled-run` Job，不再持有报告生成的第二套 lease；`report-delivery-worker` 通过统一 Job Runtime 领取，复用 heartbeat、cancel、checkpoint、终态 fencing 和失败重试预算。queued/running 状态抑制重复派发，失败达到预算后保留 `retry_exhausted` 与当前产物，等待显式重试。

兼容 `financing-report-worker` 与目标 `report-delivery-worker` 仍复用同一 schedule 计算 Runtime，但执行所有权已经分开：兼容入口继续使用文件状态或 `wiki_financing_report_schedule_manifests` 并直接调用 CLI executor；目标入口只派发统一持久 Job。目标 Job 的周报、月报和半年报现均直接调用注入式 Reporting Runner，复用 worker 已装配的 Store、模型、ODR、审计、文件存储和取消信号，不再启动报告 CLI 子进程。周报 Runner 按 variant 复用既有生成/研究服务，再经窄 Publication Service 原子保留 Draft 并发布；同步邮件关闭时由 Outbox/Delivery Job 接管，开启兼容同步投递时才调用领域 Email Service。旧三段 CLI 仅存在于兼容 worker 的回滚 Executor 中；彻底删除该入口仍须等待生产 canary。

## 4. Owner 切换协议

每个 Job 类型独立切换，顺序固定：

1. 在目标清单登记唯一 owner，并通过重复 owner 校验；
2. 新 owner 以 disabled 模式部署，只验证 capability graph、契约版本和健康检查；
3. 旧 owner 停止领取该 Job 类型，但继续 heartbeat 已持有 lease；
4. 等待旧任务完成，或在 checkpoint 已持久化后让 lease 自然过期；
5. 核对没有 active lease、没有未保存的非空产物；
6. 启用新 owner，并以一个 Job 类型、低并发 canary；
7. 验证重复副作用为零、checkpoint 复用、queue age 和失败保留；
8. 完成观察周期后删除旧 owner 的该类型 handler。

任何阶段失败都先停止新领取，不删除 Job、checkpoint、草稿、Artifact 或 Outbox。回滚只把领取权交还旧 owner，不回退 schema 和持久化契约。

## 5. Manifest 不变量

- 恰好六个目标运行单元；
- 每个已部署入口只属于一个目标运行单元；
- 每个 Job 类型和定时任务只有一个目标 owner；
- API 不拥有后台 Job 类型；
- 每个运行单元明确声明 health、graceful shutdown 和独立并发控制；
- `start.sh` 新增 worker 时必须先进入清单；
- 当前混合 `ingest-worker` 和 API recovery 中的每个 Job 类型必须能解析到目标 owner；
- 清单不得合并中文 Chromium Search 与海外英文 Bing 的配置或资源配额。

## 6. 最小落地批次

### 批次 A：只冻结所有权

本批次已经实现机器可读清单、唯一 owner 校验、真实入口存在检查，以及 `start.sh` 和混合 worker Job 覆盖测试。Job ownership policy 可以把旧的混合类型列表分成 `owned`、`foreign` 和 `unregistered`；`ingest-worker` 调度与 API recovery 也已支持注入收窄后的类型白名单。默认值仍保持原行为，因此本批次不会自行切换生产 owner。

### 批次 B：剥离 API 长任务

先把会议、Entry 再生成和 Lint Research 的 runner 装配到对应 worker；API 只 enqueue。以 feature flag 切换每种 Job 的 claim owner。

### 批次 C：拆分 `ingest-worker` 白名单

Content 与 Maintenance 已能通过 `scripts/content-worker.mjs` 和 `scripts/knowledge-maintenance-job-worker.mjs` 接收互斥 Job 白名单，并复用原 `ingest-worker` Runtime 和 handler，不复制业务实现。对应 scheduler 也按 owner 收窄，Maintenance 模式不会启动内部 Research Search 端口，避免双进程端口冲突。

启动层默认仍为兼容模式。灰度组合如下：

| 场景 | `INGEST_WORKER_ENABLED` | `INGEST_WORKER_RUNTIME_UNIT` | `CONTENT_WORKER_ENABLED` | `KNOWLEDGE_MAINTENANCE_JOB_WORKER_ENABLED` | `SERVER_PERSISTED_JOB_RECOVERY_MODE` |
| --- | --- | --- | --- | --- | --- |
| 当前兼容模式 | `1` | `legacy` | `0` | `0` | `legacy` |
| 只切 Content | `1` | `knowledge-maintenance-worker` | `1` | `0` | `without-content` |
| 只切 Maintenance | `1` | `content-worker` | `0` | `1` | `without-maintenance` |
| 完整拆分 | `0` | `legacy` | `1` | `1` | `disabled` |

`start.sh` 在启动 API 前校验以上组合；任何重复 claim owner 都会直接拒绝启动。新入口默认关闭，配置缺失不会改变现网行为。`meeting-only` 仅保留为迁移中间态，不能与 Content worker 同时启用。

拆分后的两个 Job worker 使用独立资源预算：`CONTENT_WORKER_CONCURRENCY` / `CONTENT_WORKER_POLL_MS` 与 `KNOWLEDGE_MAINTENANCE_JOB_WORKER_CONCURRENCY` / `KNOWLEDGE_MAINTENANCE_JOB_WORKER_POLL_MS`。未设置独立并发时两个进程都默认为 `1`，不会继承兼容入口较高的 `INGEST_WORKER_CONCURRENCY`；轮询间隔仍可继承 `INGEST_WORKER_POLL_MS`。海外雷达另以 `US_COMPANY_RADAR_START_DELAY_MS`（默认 60 秒）错开部署后的首次后台处理。

API 内剩余周期执行器使用两组独立 owner 开关迁移：

| 职责 | API 兼容 owner | 目标 owner |
| --- | --- | --- |
| 批量入库消费 | `SERVER_BATCH_INGEST_QUEUE_ENABLED=1` | `CONTENT_BATCH_INGEST_QUEUE_ENABLED=1`，且 Content worker 必须启动 |
| 关系投影、推荐、过期草稿归档 | `SERVER_MAINTENANCE_SCHEDULERS_ENABLED=1` | `KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED=1` |

每组最多只能有一个 owner，`start.sh` 会在 API 启动前拒绝双开。完整拆分时 API 两项均设为 `0`，目标 worker 两项均设为 `1`。Maintenance scheduler 组合根复用权威 Relation、Recommendation 和 Draft Archival 服务，并在 SIGTERM 时取消全部 timer；Content worker 的批量队列复用现有 Postgres queue、Ingest、Entry Version 与 Vector Cleanup 服务。

### 批次 D：整合兼容进程

在任务 owner 已稳定后，再把行业文档、演示、Lint、人物维护等兼容入口装配进目标组合根。此时进程数量减少只是结果，不是前置目标。

演示生成与行业文档分析已经具备兼容进程归并纵切。默认仍由各自兼容 worker 领取；切换时使用以下互斥组合：

| 场景 | `ENTRY_PRESENTATION_WORKER_ENABLED` | `CONTENT_WORKER_ENABLED` 或 content 模式 ingest worker | `CONTENT_ENTRY_PRESENTATION_ENABLED` |
| --- | --- | --- | --- |
| 当前兼容 owner | `1` | 按其他 Content 工作需要 | `0` |
| 切到 `content-worker` | `0` | 必须启用 | `1` |

目标模式不启动第二个轮询器。PPT Runner 注入 Content 的统一持久 Job 领取循环，共享 lease、并发预算、重启恢复和 graceful shutdown；定时 reconciliation 作为同一组合根的 capability 执行。`start.sh` 会拒绝双 owner，也会拒绝没有 active Content worker 时启用目标 capability。

行业论文与招股书使用同样的切换协议：兼容模式为 `INDUSTRY_DOCUMENT_WORKER_ENABLED=1`、`CONTENT_INDUSTRY_DOCUMENT_ENABLED=0`；目标模式将前者设为 `0`、后者设为 `1`，并要求 active Content worker。目标组合根扩展已经存在的 Content Runtime，不会重复创建连接池、Crawler 或模型服务；两个行业 Job Runner 进入统一领取循环，论文 stale-analysis reconciliation 保持原有独立频率。

招股书 worker 的 `data/industry-prospectuses/` 必须位于与归档 PDF 相同的持久数据卷：`ocr-checkpoints/` 保存分页 OCR，`workflow-artifacts/` 保存七阶段 Runtime 的内容寻址产物。Job checkpoint 只保存路径、hash 和字节数；部署若丢失该数据卷，会安全地从缺失阶段重跑而不是信任失效引用，但会降低恢复复用率。统一 `jobs:cleanup` 先从仍保留的 `industry-prospectus-analysis` Job checkpoint/result/data 收集 Artifact 引用，再按独立年龄、文件数和字节预算删除过期且无引用的内容寻址 JSON；dry-run 只报告，引用查询失败会 fail closed，非规范文件和根目录外路径永不删除。生产 owner 切换前仍需验证目录可写、重启后 hash 校验可读，并观察清理预览与实际删除指标；该纵切只闭合招股书 workflow Artifact，不代表其他领域 Artifact GC 已全部统一。

人物重复判断 scheduler 也可以迁入 `knowledge-maintenance-worker`：兼容模式为 `PERSON_DUPLICATE_JUDGE_WORKER_ENABLED=1`、`KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED=0`；目标模式反转两项。目标 scheduler 共用 Maintenance 的 Postgres Store、模型配置、审计和关闭生命周期，关闭会等待正在执行的判断完成；启动门禁拒绝双 owner。运行记录与 pair work item 已分别写入 `wiki_person_duplicate_review_runs` 和 `wiki_person_duplicate_review_items`；新表为空时，由 Person Domain 唯一迁移 Adapter 兼容读取旧 app state，第一次新运行会迁移历史人工决议。目标 worker、兼容 worker、人工合并 CLI 和人物审核 API 均复用该 Adapter；PostgreSQL 已启用但专用 reader/writer 未装配时 fail closed，不得静默恢复为通用 app-state 写入。

Wiki Lint scheduler 已具备同样的迁移纵切：兼容模式为 `WIKI_LINT_WORKER_ENABLED=1`、`KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED=0`；目标模式反转两项。两个入口复用 `quality/wiki-lint-scheduler-runtime.js`，目标入口复用 Maintenance 的 Postgres Store、审计与关闭生命周期，不再创建第二个连接池。`start.sh` 会拒绝双 owner。迁移前的通用 `writeEntryRecord` / `writeSourceRecord` 注入已删除；自动修复通过 `commitLintRepairTargets` 在一个事务内完成 revision 锁定、Entry Version、Entry 更新事件、Source 更新、审计和 lint run state。任一目标发生版本冲突时整批回滚，后续周期重新读取并评估。

| 场景 | `WIKI_LINT_WORKER_ENABLED` | `KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED` |
| --- | --- | --- |
| 当前兼容 owner | `1` | `0` |
| 切到 Maintenance | `0` | `1` |

上述开关默认保持兼容模式；这里只完成可灰度迁移能力，未授权或执行生产 owner 切换。

### 批次 E：报告投递

周报与月报邮件已形成以下可靠链路：

```text
Entry 发布事务
  -> entry.published.v1 Outbox
  -> knowledge-maintenance-worker（稳定 Inbox effect）
  -> weekly-financing-email-delivery / monthly-financing-email-delivery 持久 Job
  -> report-delivery-worker
  -> 邮件 Provider（稳定 idempotency key）
```

`report/module.js` 是该运行单元的领域装配入口，声明周报/月报邮件投递、周融资生成/研究及定时报告执行五个版本化 worker contract，并统一拥有 Job 类型到领域 Runner 的分派。实际 worker 通过 Application Module Catalog 注入两个发送 Port、一个 Weekly Financing Port 和受控的 Scheduled Report Executor Port；组合根不再复制任务类型分支。

只有事件携带显式 `deliveryKinds` 才入对应外发队列。周报使用 `weekly-financing-email`，月报使用 `monthly-financing-email`；两类 Job ID 都由 Entry ID 与 revision 确定。月报 worker 直接按 `(entry_id, version_no)` 读取精确冻结版本，不扫描有限分页，也不允许回退到可变的当前 Entry。单次领取内最多三次指数退避，进程退出时 running Job 标记可恢复。发布成功后 Digest 记录 `publication.status=published` 与 `email.status=queued`，旧文件调度器会把它视为“生成已完成、投递待处理”，不会为了等待邮件再次运行研究。邮件失败不会回滚已冻结报告或已发布 Entry，当前最佳 Digest、PDF 和邮件状态继续保留。

邮件投递的生产默认仍使用旧同步直发；这与 API 生成/研究已经只提交持久 Job 是两条独立切换轴。启用持久邮件投递必须同时设置：

| 配置 | 值 | 作用 |
| --- | --- | --- |
| `WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED` | `1` | 报告调度不再同步发信，发布事件声明邮件路由 |
| `MONTHLY_FINANCING_DURABLE_DELIVERY_ENABLED` | `1` | 月报发布事件声明独立邮件路由；默认关闭 |
| `ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED` | `1` | 启动唯一 Outbox dispatcher |
| `REPORT_DELIVERY_WORKER_ENABLED` | `1` | 启动邮件 Job 唯一 owner |

`start.sh` 会在 API 启动前拒绝任一持久投递开关缺少后两项的组合。月报当前复用融资报告订阅者集合与现有邮件 Provider 配置，但拥有独立路由、Job 类型和幂等键；后续如产品要求不同受众，只替换 Recipient Port，不改变发布事件和任务契约。回滚时先关闭对应 durable delivery 开关；等待已入队任务清空后再关闭新 worker，禁止同步直发与持久投递同时处理同一报告 revision。

周报、月报、半年报调度的持久化切换组合如下：

| 场景 | `FINANCING_REPORT_WORKER_ENABLED` | `FINANCING_REPORT_DURABLE_SCHEDULE_ENABLED` | `REPORT_DELIVERY_WORKER_ENABLED` | `REPORT_DELIVERY_SCHEDULER_ENABLED` |
| --- | --- | --- | --- | --- |
| 当前兼容文件状态 | `1` | `0` | 按投递需要 | `0` |
| 兼容入口先启用持久 Manifest | `1` | `1` | 按投递需要 | `0` |
| 切到目标运行单元 | `0` | `1` | `1` | `1` |

`start.sh` 会拒绝两个 scheduler 同时启用，也会拒绝目标 scheduler 未启用 durable 配置或未启动目标 worker。目标 worker 继续读取一次旧文件完成态用于平滑过渡，但不再写文件或 claim schedule Manifest；新的调度执行状态由 PostgreSQL 持久 Job 记录权威保存。兼容入口的 Manifest 和 CLI Executor 仍作为回滚路径保留。三类 schedule 的目标执行均已使用注入式 Runner；剩余工作是在生产 canary、回滚演练和观察窗口完成后删除兼容入口与旧 Manifest owner。

## 7. 验收

以下 As-built 表由 `core/production-runtime-units.js` 生成并由 `npm run architecture:runtime` 校验；表中只展示配置名称与 secret 属性，不读取或展示配置值。

<!-- runtime-unit-as-built:start -->
| 运行单元 | contract/capability | 必需配置 | readiness 检查 | 冲突 owner | 回滚 owner |
| --- | --- | --- | --- | --- | --- |
| content-worker | 1/1 | DATABASE_URL(secret)<br>INTERNAL_API_TOKEN(secret) | postgres:postgres-readiness<br>job-queue:job-claim | legacy-content-job-owner | legacy-content-job-owner |
| knowledge-maintenance-worker | 1/1 | DATABASE_URL(secret)<br>INTERNAL_API_TOKEN(secret) | postgres:postgres-readiness<br>job-queue:job-claim | legacy-maintenance-job-owner | legacy-maintenance-job-owner |
| radar-cn-worker | 1/1 | DATABASE_URL(secret)<br>INTERNAL_API_TOKEN(secret) | postgres:postgres-readiness<br>cn-search:chromium-search | legacy-cn-radar-owner | legacy-cn-radar-owner |
| radar-overseas-worker | 1/1 | DATABASE_URL(secret)<br>INTERNAL_API_TOKEN(secret) | postgres:postgres-readiness<br>overseas-search:bing-direct | legacy-overseas-radar-owner | legacy-overseas-radar-owner |
| report-delivery-worker | 1/1 | DATABASE_URL(secret)<br>INTERNAL_API_TOKEN(secret) | postgres:postgres-readiness<br>delivery:delivery-outbox | legacy-report-delivery-owner | legacy-report-delivery-owner |
| wiki-api | 1/1 | DATABASE_URL(secret)<br>INTERNAL_API_TOKEN(secret) | postgres:postgres-readiness | legacy-api-job-owner | legacy-api-job-owner |
<!-- runtime-unit-as-built:end -->

- 目录测试拒绝重复 Job、schedule 或 entrypoint owner；
- 每个目标 worker 可以独立停止、启动、限流和报告健康；
- API 重启不会执行或丢失后台 Job；
- 切换时新旧 owner 不会同时 claim 同一 Job 类型；
- 已完成 checkpoint 不重跑，非空产物在失败与回滚后可见；
- 部署版本仍必须是干净的 `origin/main` 精确提交，且所有运行单元报告同一 commit。
