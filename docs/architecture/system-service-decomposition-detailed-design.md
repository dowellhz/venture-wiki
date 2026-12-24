---
Status: Draft
Updated: 2026-10-05
Owner: Architecture
Related-EWIP: ../ewip/ewip-system-service-boundary-evolution.md
---

# 全系统服务边界与运行架构详细设计

## 1. 设计结论

Enterprise Wiki 采用“领域模块化单体 + 六个可独立部署运行单元 + 持久化异步协作”的目标架构。这里的“服务”首先表示业务所有权和公开契约，不默认表示一个 HTTP 进程。

本阶段不把十个逻辑领域拆成十个网络微服务。原因是当前主要复杂度来自写入所有权、状态机、恢复语义和重复编排，而不是单机吞吐不足。先固定领域边界和持久化契约，再把资源特征不同的任务分进程；只有运行数据证明有独立扩缩容、权限或发布需求时，才把同一 Port 换成远程 Adapter。

目标分三层：

| 层级 | 数量 | 作用 | 当前决策 |
| --- | ---: | --- | --- |
| 逻辑领域 | 10 | 拥有业务规则、状态和数据写权限 | 同仓、窄 Port、可同进程调用 |
| 运行单元 | 6 | 隔离故障、资源、并发和生命周期 | 独立 Node 进程，使用同一 release |
| 网络服务 | 按证据决定 | 独立地址、认证和发布 | 暂不全面拆分 |

这套设计覆盖主站入库、人物、行业材料、法律资料、会议、中文雷达、海外雷达、问答、维护任务和融资报告，不只覆盖当前雷达改造。

## 2. 总体拓扑

```text
Browser / Feishu / MCP / Admin CLI
                |
                v
        +----------------+
        |    wiki-api    |  认证、Query、轻量 Command、enqueue
        +-------+--------+
                |
       Command / Query contracts
                |
     +----------+------------------------------------------+
     |                                                     |
     v                                                     v
+------------------+       PostgreSQL       +---------------------------+
| domain modules   |<---------------------->| jobs/checkpoints/outbox   |
| Entry / Identity |                        | inbox/audit/owner tables  |
| Research/Quality |                        +-------------+-------------+
+------------------+                                      |
                                                          v
 +----------------+ +----------------+ +------------------------+
 | content-worker | | radar-cn      | | radar-overseas         |
 | generation     | | Chromium CN   | | direct English Bing    |
 +----------------+ +----------------+ +------------------------+
             +--------------------------+-------------------+
             |                                              |
             v                                              v
 +---------------------------+               +------------------------+
 | knowledge-maintenance     |               | report-delivery        |
 | projection/lint/repair    |               | freeze/render/deliver  |
 +---------------------------+               +------------------------+
```

所有进程使用同一 Git commit 和 contract registry。PostgreSQL 第一阶段仍为一个物理实例，但每张表只有一个业务写 owner。共享数据库不是共享写权限。

当前组合根已把生产 HTTP API 与飞书的 QA/Entry 调用收敛到版本化 Contract Adapter；行业文档、行业论文和行业研究复审运行时只获得 Knowledge Entry 的窄发布 Port，QA 知识缺口研究只获得窄再生成 Port，不再持有完整 Entry Workflow。具体领域服务仍可存在于 owner 组合根内部，但不得作为跨领域依赖注入。

ingest/content worker 与 Server 现共用 Retrieval/QA 和 Entity Identity 的 Application Module 定义及版本化契约。Worker 组合根只把具体 QA engine 与 Identity repository 作为 owner capability 注入 Catalog；Entry 获得的是 QA Contract Adapter 和创建前 Identity Command，不直接持有这两个领域的具体服务。

## 3. 十个逻辑领域

| 领域 | 拥有的业务状态 | 对外能力 | 明确不负责 |
| --- | --- | --- | --- |
| Control Plane | 请求身份、权限、API 审计、配置视图 | Command 路由、聚合 Query、操作入口 | 长时间抓取和生成、跨表 patch |
| Entity Identity | identity、alias、外部标识、redirect、权威关系 | 创建前解析、注册、合并/拆分、关系命令 | Wiki 正文生成和发布 |
| Knowledge Entry | entry、draft、version、source link、发布状态 | 草稿、发布、退回、归档、再生成命令 | 搜索抓取、质量结论生成 |
| Research and Evidence | source、corpus、evidence bundle、artifact metadata | 搜索、抓取、证据包和 Artifact Reference | 发布决策、从正文猜事实 |
| Content Generation | pipeline stage、生成产物、prompt/model/design revision | 结构化抽取、正文生成、局部再生成 | 直接发布和永久身份合并 |
| Quality Decision | decision、finding、repair plan、policy version | 审计、质量建议和定点修复计划 | 直接修改 Entry 状态 |
| Workflow Runtime | job、lease、attempt、checkpoint、outbox/inbox | enqueue、claim、heartbeat、恢复、事件投递 | 解释领域事实是否正确 |
| Automation Family | 雷达候选、行业/人物/维护工作项 | 候选策略、流程定义、领域 disposition | 自建模型、Crawler 或 retry runtime |
| Retrieval and QA | 搜索文档、chunk、vector、关系投影、法律资料库与问答会话 | 检索、RAG、带引用问答、Legal Workspace | 成为权威 Entry/事实存储 |
| Reporting and Delivery | report manifest、render artifact、delivery attempt | 冻结、渲染、邮件/飞书/webhook 投递 | 因通知失败回滚已发布内容 |

领域之间只能导入 `public.js`、Port 或版本化 Contract；不能导入对方的 PostgreSQL 实现和内部 service 文件。现有聚合 Wiki Store 只允许保留在 composition root，新增领域代码不得接收它。

## 4. 六个运行单元

### 4.1 `wiki-api`

- 处理 HTTP、Feishu webhook、MCP 和管理查询；
- 执行 5 秒内可完成的原子 Command；
- 长任务只写入持久 Job 并返回 `202 + operationId`；
- 不 claim 后台 Job，不启动周期扫描器；
- 延迟敏感，连接池和并发预算与 worker 分离。

### 4.2 `content-worker`

- 负责材料入库、Entry 再生成、会议、论文、招股书、行业研究和演示生成；
- 装配 Research、Generation、Quality 和 Entry Command Port；
- 高成本步骤必须 checkpoint，模型、搜索和解析分别限流；
- 批量入库队列的目标 owner 也是本运行单元。

### 4.3 `radar-cn-worker`

- 只拥有中文融资发现、候选策略和自动入库触发；
- 固定使用独立 Chromium Search；
- 候选确认后调用 Identity/Research/Entry 契约，不复制入库实现；
- 与海外雷达分别配置频率、并发、配额和熔断。

### 4.4 `radar-overseas-worker`

- 只拥有海外英文发现、候选处置和 14 栏 profile 流程；
- 固定使用英文 Bing 直连 `ensearch=1`；
- 欧洲、以色列、新加坡等非美国主体仍可进入海外库；
- 高置信中国公司只归档海外候选，不自动转中文库；实体关联进入人工核验。

### 4.5 `knowledge-maintenance-worker`

- 负责 Outbox dispatcher、索引、Lint、关系投影、推荐、人物补全和过期草稿归档；
- 维护动作通过目标 owner 的 Command 执行，不直接 patch Entry；
- 同一进程内可启用 outbox、持久 Job consumer 和 scheduler 三种 capability；
- scheduler 是该 worker 的组合模块，不新增第七个生产运行单元。

### 4.6 `report-delivery-worker`

- 负责周报/月报/半年报的 manifest、冻结、渲染和外部投递；
- 邮件、飞书、webhook 使用独立 delivery job 和稳定幂等键；
- 生成、渲染、投递分别重试，投递失败不回滚报告或 Entry；
- 后续以持久 Report Manifest 替换本地文件调度状态。

## 5. 同步接口、异步接口与选择规则

### 5.1 Query

Query 是只读、有限返回的场景 DTO，例如 `entry.detail.v1`、`identity.metrics.v1` 和 `workflow.operation-status.v1`。列表必须分页，大正文只返回 Artifact Reference 或通过显式 `includeContent` 加载。Query 不产生审计以外的业务写入。

### 5.2 Command

Command 用于一个 owner 内可原子完成的业务动作。统一 envelope 包含：

```js
{
  commandId,
  commandType,
  aggregateId,
  expectedRevision,
  idempotencyKey,
  actor,
  correlationId,
  causationId,
  deadlineAt,
  payload
}
```

结果只使用 `completed`、`accepted`、`skipped`、`conflict`、`retryable_failure` 和 `manual_review_required`。同步 Command 超过 API deadline 时必须转为持久 Job，不允许请求线程继续跑完整研究链路。

### 5.3 Domain Event

Event 只描述已经提交的事实，例如 `entry.published.v1`。生产者在同一领域事务中写 Outbox；消费者以 `(consumer, eventId, effectKey)` 写 Inbox 去重。交付语义是 at-least-once，业务 effect 必须 exactly-once-like。

### 5.4 调用选择

| 场景 | 机制 |
| --- | --- |
| 页面读取和状态查询 | 同进程 Query Port；未来可换 HTTP Adapter |
| 单领域、短时、原子写入 | 同步 Command |
| 高成本、多步骤、可恢复工作 | 持久 Job + Pipeline Definition |
| 已提交事实触发多个下游 | Outbox Event + Inbox |
| 大正文、网页全文、OCR、模型原始输出 | Artifact Reference |
| 跨领域长事务 | Process Manager/Saga，不使用分布式事务 |

## 6. 数据与事务边界

完整表级 owner 以[领域服务所有权与迁移台账](service-boundary-ownership-inventory.md)为准。本设计固定以下规则：

1. 一个 aggregate 只有一个领域能够解释和改变其状态；
2. Repository 只暴露领域动作需要的窄方法，不暴露任意 patch；
3. 领域状态、revision、audit 和 outbox 在同一 PostgreSQL 事务提交；
4. lease 只代表执行权，提交时仍须验证 aggregate revision；
5. 终态不可被旧任务、迟到模型结果或失租 worker 回退；
6. 读取其他领域数据优先通过 Query DTO；批量投影可读取稳定只读 View；
7. Artifact 数据内容寻址，数据库保留 hash、bytes、schema、owner 和 lifecycle；
8. 不跨领域使用数据库外键级联删除业务数据，删除通过显式命令和审计完成。

典型发布事务必须原子完成：锁定 Draft、校验 revision、校验 Quality Decision、写 Entry 和 Version、更新 Source Link、推进 Draft 状态、追加 Audit、写 `entry.published.v1` Outbox。任何一步失败全部回滚，但已存在的可见草稿不被删除。

当前 `commitApprovedDraftState` 是这一发布事务的唯一 PostgreSQL owner：调用方只能通过 `publicationEvent.versionReason/versionSource` 提供版本语义，不能在发布成功后另行补写版本。事务先生成最终发布快照的 Entry Version，将其 ID/序号写入 Entry 当前版本指针，再提交 Quality Decision、Audit 与 Outbox；版本写失败必须使草稿删除和全部发布副作用回滚。公司自动修复、行业研究复审、周报/月报等调用方共享该边界。

## 7. 通用 Job 与 Pipeline 状态机

```text
queued -> running -> succeeded
   |         |          ^
   |         +-> retry_wait --+
   |         +-> manual_review
   |         +-> failed_retained
   +-> cancelled
```

- `queued`：已持久化，尚未领取；
- `running`：持有有期限 lease，必须 heartbeat；
- `retry_wait`：仅重试失败阶段，保留前序 checkpoint；
- `manual_review`：只有实体歧义、关键证据冲突、不可隔离高风险或服务预算耗尽才进入；
- `failed_retained`：停止自动消耗，保存最佳产物、来源、finding 和重试入口；
- `succeeded/cancelled`：终态不可回退。

每个 Pipeline Definition 必须声明 owner、版本、input revision version、有序阶段、每阶段 artifact、failure policy、外部副作用幂等键、预算和 terminal stage。输入或实现版本变化只失效受影响阶段及其下游。

## 8. 四条关键业务时序

### 8.1 通用内容入库

```text
API enqueue
 -> Content worker claim
 -> material artifact
 -> Identity resolve
 -> Research Evidence Bundle
 -> structured facts
 -> visible Draft
 -> Quality Decision
 -> targeted repair（如需要且预算允许）
 -> Entry publish transaction
 -> entry.published.v1
 -> index / relation / notification / delivery consumers
```

自动发布条件是正文完整、decision 与 revision 匹配、无有效 critical/high 阻断且身份满足要求。medium/low warning 随 Entry 保留但不阻止发布。

### 8.2 中文与海外雷达

两条雷达只共享 Contract 和 Runtime，不共享发现 Provider 与地区政策：

```text
CN: Chromium discover -> CN candidate policy -> Identity -> content job -> Entry
OS: English Bing discover -> overseas policy -> Identity -> 14-field profile -> publish
```

候选明显抓错、非公司、非目标主体或证据不足可以自动归档。海外候选若高置信为中国公司，只完成海外候选归档，不创建中文记录。

### 8.3 发布后投影与投递

```text
Entry transaction
 -> Outbox
 -> Knowledge Maintenance dispatcher
 -> Inbox dedupe
 -> index/identity/relation jobs
 -> optional report delivery job
 -> provider idempotency key
 -> receipt / retry / dead-letter
```

下游失败不回滚 Entry。消费者重试预算耗尽后进入可观测 dead-letter，并保留人工重放入口。

### 8.4 维护任务

维护 worker 先选择 work item，再通过 owner Query 获取 revision，最后发送窄 Command。Lint、人物补全、关系修复和分类不得直接更新 `wiki_entries`。冲突时重新读取并重新评估，不覆盖新版本。

## 9. 自动化、安全与降级规则

| 情况 | 系统动作 | 内容策略 |
| --- | --- | --- |
| 可选来源失败 | 降级继续，记录 warning/gap | 保留并继续生成 |
| medium/low finding | 可定点修复但不阻塞发布 | warning 随版本保存 |
| critical/high 可定位 | 在预算内只修复相关阶段 | 每次修复生成新 revision |
| 身份歧义或关键证据冲突 | 停止不可逆副作用，进入人工核验 | 保留候选、草稿和来源 |
| 模型/搜索暂时失败 | 统一 Retry Policy，阶段级重试 | 复用 checkpoint，不重跑成功阶段 |
| 预算耗尽 | `failed_retained` 或 `manual_review` | 保存当前最佳产物 |
| 投递失败 | 重试 delivery job | 不撤销发布和报告 |
| 进程退出/部署 | 停止 claim、保存 checkpoint、lease 接管 | 不删除 Job/Artifact |

所有外部输入限制大小和类型；密钥只在 composition root 注入；日志不记录完整正文、prompt 和 token；合并、拆分、删除、人工绕过和投递目标变更必须审计。

## 10. 代码组织与依赖方向

建议每个成熟领域逐步收敛为：

```text
<domain>/
  domain/          aggregate、value object、state machine
  application/     command/query handler、process manager
  ports/           repository、provider、clock、artifact port
  adapters/        可选；或放统一 adapters/storage 目录
  contracts/       DTO/schema/version
  module.js        唯一公开装配入口
  public.js        允许跨领域导入的 API
```

允许的依赖方向为 `composition -> adapter -> application -> domain`，application 只依赖 Port。`server.mjs`、worker 和 CLI 只能是 composition root，不承载业务规则。现有目录不做一次性搬迁；新纵切先遵守该边界，旧代码用 Strangler 逐入口替换。

## 11. 健康、指标与运维契约

每个运行单元必须报告：

- `commit`、runtime unit、capability graph 和 contract versions；
- liveness/readiness、数据库和必要 Provider 可用性；
- 每种 Job 的 queue age、running、retry、dead-letter 和最老 heartbeat；
- 当前并发、限流、预算耗尽和 graceful-shutdown 状态；
- Outbox/Inbox lag、重复投递和消费失败；
- 草稿保存率、自动发布率、人工介入率和 checkpoint 复用率。

初始强约束：非空产物保存率 100%，重复外部 effect 为 0，终态回退为 0，有效 lease 下同一 aggregate owner 为 1，critical/high 阻断自动绕过为 0。告警按运行单元和 Provider 分开，不能用总体平均掩盖中文或海外单侧故障。

## 12. 发布、扩容与回滚

- 所有单元只能部署干净 `origin/main` 的同一精确 commit；
- 数据库 migration 先 additive，旧程序必须能忽略新字段和事件；
- worker 按 Job type 扩容，不按整个进程无限加副本；
- 切 owner 时先停止旧 owner 领取，等待完成或 lease 过期，再启用新 owner；
- 回滚只切回 claim owner，不删除新表、Job、checkpoint、草稿或 Artifact；
- API 与 worker contract 不兼容时发布新 major contract，不能改写已持久化消息含义；
- 中文与海外雷达拥有独立并发和 Provider breaker，任何一侧故障不停止另一侧。

## 13. 迁移计划

| 批次 | 目标 | 完成定义 |
| --- | --- | --- |
| A | 冻结 owner 与 Contract Kernel | 所有表、Job、schedule、Command/Event 有唯一 owner，新增旁路被测试拒绝 |
| B | 统一 Runtime 与 Entry 原子边界 | Job/checkpoint/outbox/inbox 可恢复；发布/归档具备 revision 和幂等测试 |
| C | 身份与高成本 Pipeline | 创建前统一解析；主要生成流使用 Evidence Bundle 和 Pipeline Definition |
| D | 六运行单元灰度 | API 不领后台任务；Content/Maintenance 白名单互斥；独立健康和退出 |
| E | 报告 Manifest 与兼容进程整合 | 报告调度持久化；行业、演示、Lint、人物兼容入口并入目标组合根 |
| F | 删除 legacy 写路径 | 聚合 Store、跨域 SQL、full-state patch、自建 retry/runtime 的基线归零 |
| G | 网络服务评估 | 仅对有量化收益的 Research Gateway/模型网关等引入远程 Adapter |

当前代码已完成 A/B 的主要能力，C 有多个纵切，D 已具备可灰度开关但尚未进行生产 owner 切换。E 中报告调度 Manifest、lease 和目标 worker 组合已经落地；演示生成、行业论文与招股书分析可并入 Content 的统一 Job 领取循环；人物重复判断、Wiki Lint 及关系/推荐/过期草稿 scheduler 已通过 Automation Module 的窄生命周期 Port 统一由 Maintenance 组合根启停，Outbox Dispatcher 仍独立归 Workflow Runtime。人物运行记录与人工核验 work item 已从通用 app state 迁到 Person Repository；Lint 的 Entry/Source 通用写旁路已替换为带 revision fence、Entry Version、Outbox、审计和 lint state 的原子窄 Command，生产 API 的 Lint 状态/命令和 Entry 事件触发的缓存失效也已改走 Automation 契约。Research and Evidence 已以独立 CN/overseas Search Port 和版本化 contract 接入内部研究、ODR 搜索与法律网页补证入口，Catalog 拒绝把两个地区误装成同一 Provider；严格主体搜索通过契约 mode 保留，API 不再选择 CN Chromium 或海外英文 Bing 的具体实现。Content Generation 已把批量入库提交/查询、单项材料入库、公司研究、行业论文/招股书的准备/创建/重试/读取、会前研究指令解析/生成/读取/公司历史、会议纪要生成/按报告读取/按请求恢复读取/版本/PDF、Entry 演示生成/失效/状态/下载，以及 Content worker 队列生命周期接入独立版本化契约。生产 API、飞书和 Entry 发布/更新/删除事件不再获得相应具体 Ingest、会前研究模型/流程、行业文档、会议纪要或演示任务实现；飞书会议纪要生成、结果读取、按稳定 request ID 的崩溃恢复和 PDF 渲染也统一经由同一 Contract Adapter。具体实现仍只有一个，并通过组合根延迟 Port 被 owner 模块调用；Content worker 内部 Runner 作为 owner 内部调用可继续直接装配领域实现。Workflow Runtime 同一 module factory 已按运行角色分离：Maintenance 只装配 Outbox Dispatcher，API 只装配持久 Job 的 enqueue/status/cancel/cleanup 契约，Job 管理、统一 Operation 及首批高成本内容提交入口不再直接绑定 Job Manager；Control Plane 已用只读 `control-plane.system-status.v1` Query 接管公共系统状态入口，且没有获得领域写能力；Automation Family 已以版本化 Query/Command 接入中文雷达管理入口，并让中文雷达 worker 共用相同模块 factory，继续与海外 `us-company` 模块及其英文 Bing 政策分离；Knowledge Entry 已补齐详情、发布、归档、定点修复、再生成、删除、来源操作、人工创建/编辑和版本查询/恢复等版本化契约，生产 API、飞书及 API 的 Entry Version 兼容依赖均不再直接选择具体实现，具体版本服务只作为模块惰性 Port 保留；生产 API 也不再为旧 Entry fallback 注入 Evidence、Model 或 EventBus 具体依赖。Quality Decision 已有只读/纯构造 Application Module；Retrieval and QA 除 HTTP、飞书和 Entry 再生成证据提取统一走 `qa.answer.v1` 外，关系投影/查询、研究图谱、内容推荐、中外公司相似查询与反馈、Wiki 全局搜索、未引用 Source 索引清理，以及 Entry 事件触发的关系入队/撤回、推荐失效和搜索索引失效也已收敛为版本化契约；生产 API、MCP 和跨域事件订阅器不再选择这些具体服务，Maintenance owner 内部仍可直接调用唯一实现。Legal Workspace 也通过 19 个 Retrieval/QA 契约覆盖资料库、文件、索引、问答、会话、引用和 PDF，生产 API 不再持有其 Store、Embedding 或 Reranker；法律专用检索策略保持独立，用户身份放在瞬时 execution context 中。同步法律问答仍需按真实耗时评估迁入 Workflow Runtime。Reporting and Delivery 则通过独立模块将周报与月报 Adapter 接入同一 worker。其他控制面操作入口和兼容整合仍待完成。F 仍是主要工程量。生产切换必须在工作树合并到干净 `main`、全量验证和部署版本核对后单独执行。

Reporting 的月报/半年报执行已进一步从脚本实现抽为注入式领域 Runner：12 个权威阶段、阶段 checkpoint、预算、最佳产物保留与取消语义由 `financing-trends/` 持有，目标 `report-delivery-worker` 直接注入共享 Store、结构化模型、ODR 和 Audit。周报 schedule 也已改为进程内 Runner：复用现有生成/研究服务，Publication Service 从冻结文件构建 Entry 和可见 Draft，再经单一 Reporting Command 原子发布；durable delivery 模式保留 `queued` 状态并由独立 Job 投递，兼容模式调用既有 Email Service。三类目标 schedule 均不再 spawn CLI；旧 CLI Executor 只保留给兼容 scheduler 回滚，待生产 canary 后删除。

招股书后台分析已声明完整的 submit、fetch、parse/OCR、analysis、quality、persist、publish 七阶段 Pipeline Definition。持久 Job lease 提供唯一执行权，统一 checkpoint 只保存带 hash 的内容寻址 Artifact Reference；解析正文、研究 dossier、报告、质量决策和最佳草稿保留在受控 Artifact/领域 Store。每一阶段都有明确预算、失败保留策略和副作用幂等身份，输入 revision 变化时按 stage revision 复用兼容前缀，例如研究关注点变化不会重新下载 PDF 或重做 OCR。同步调用没有稳定 Job context 时保持显式非持久模式，不制造“已可恢复”的假象。

该 workflow 的本地 Artifact retention 已接入 `jobs:cleanup`。清理服务从仍存在的招股书 Job 记录递归提取所有 `prospectus-workflow-artifact` 路径，以此形成保留集合；只有根目录内、命名满足内容寻址格式、超过独立保留期且不在集合中的普通 JSON 文件才进入候选。预览和执行共用同一筛选规则，执行另受文件数和总字节数限制，任何引用查询失败都不降级为“无引用”。这消除了 Job 已清理而大产物无限保留的问题，同时保证运行中、失败待重试和仍在保留窗口内的最佳产物不被回收。

中文融资雷达也已落实同仓 Port/Adapter 边界。`radar-company/` 的发现、主体核验与补证服务只调用窄 `searchPort`，不再知道 Crawler、Chromium Page Runtime、模型客户端或 runtime config；`crawler/cn-financing-radar-search-port.js` 在 worker 组合根中绑定 CN Chromium Provider，并复用同一结构化模型、取消/超时策略和 Web Corpus Store。该 Port 不暴露给海外雷达，海外仍由 `us-company` 的英文 Bing 流程独立拥有。候选何时补证、归档或等待下一次尝试仍是中文雷达 Aggregate 的领域政策，不应误删为基础设施 retry。

中文融资雷达的本地持久化也按 Aggregate/target 明确边界。`financingRadar` 写入会重读最新 snapshot 后只替换雷达 projection；retained Draft 修复只按稳定 Draft ID 替换已存在目标，不覆盖同期新增 Draft 或其他领域状态。两条路径使用领域审计而非通用 full-state write fallback，目标 Draft 消失时返回显式失败。生产仍优先使用专用 PostgreSQL 雷达 Store 与 Draft Store；文件镜像仅在显式兼容开关开启时执行，不改变中文 Chromium 与海外英文 Bing 的 owner 隔离。

同一个本地 Adapter 的读取面也已按 Repository 查询形状收窄。Radar runtime 只取得 `financingRadar` 与公司 Entry 引用；通知、草稿恢复和来源溯源分别调用按 ID/标题/ID 集合筛选的查询，不能获得无关 Draft、Source、用户或其他领域 projection。每个查询记录 `financing.radar.local_projection_read`；物理 snapshot 读取只存在于 local storage Adapter 内，生产 PostgreSQL 仍走专用 Radar、Entry、Draft 与 Source reader。

管理读取也遵循最小投影：中文融资雷达本地状态 Reader 只返回状态页需要的 `financingRadar` 与 Entry 引用，海外公司本地目录 Reader 只返回 `usCompanyEntries`。即使底层仍是单文件 snapshot，调用方也不能取得 Draft、Source、用户或另一区域雷达状态；审计改为各自的 local projection read。原生 PostgreSQL reader 可用时仍优先使用，文件投影只是本地模式 Adapter。

海外档案的 Source Refresh 也采用相同边界原则但不共用 Provider：领域服务只执行查询规划后的调用、来源身份判定、错误来源裁剪和证据合并；英文 Bing Direct、Page Runtime、模型及 profile 专用预算由 `crawler/us-company-profile-refresh-search-port.js` 适配。Server Catalog、HTTP 组合根和重建 CLI 显式注入该 Port，领域侧不再提供会偷偷创建第二套 Crawler 的默认 fallback。这一步先完成 Profile Refresh 子链路，再由下一段继续收敛 worker 主搜索运行时。

海外雷达 worker 的 discovery/enrichment 搜索基础设施随后也迁入 `crawler/us-company-radar-search-port.js`。Adapter 惰性创建英文 Bing Provider、Page Runtime 与结构化模型，持有 Web Corpus、统一取消/超时和 readiness 审计；worker 只维护动态 Radar 配置闭包并提供组合依赖，不再拥有搜索实现。领域 discovery、管理搜索测试、主 enrichment、canonical-name 补搜和 correction 补搜现统一依赖 `searchPort.search(subject, queries, context)`；Application Module 用独立的 `us-company.radar.search` capability 装配它。旧 `crawlerService.fetchConfiguredSearchInfo` 只存在于 crawler Adapter 内部对既有基础设施的映射，人工 URL 补证所需的 `fetchPublicPage` 仍由单独页面抓取能力提供，两种契约不再混成一个领域依赖。

阶段 F 已关闭客户端整库状态旁路。前端不再通过 `POST /api/state` 发送完整状态，服务端也不再为普通登录用户或 internal worker 保留“接受但忽略”的假成功分支；在线写入只能命中领域 API/Command。后台任务完成或丢失后的刷新与启动 hydration 共用 `/api/state/core`，旧完整 `GET /api/state` 及无调用方 hydration 方法已删除。本地无后端模式仍可写 localStorage，紧凑只读投影与独立灾备工具继续保留，因此该纵切不会把质量门失败等同于无产出，也不会改变已有草稿、版本或 checkpoint 的持久化策略。

API 内部 compact state 与 Wiki 目录读取也不再通过通用 full-state reader 降级：轻量 reader 未装配时立即 fail closed。融资雷达 admission 在 Postgres 不可用的本地模式仍需兼容 Job snapshot，但该能力已收窄成只返回 `jobs` 的 local storage Adapter；它以 `radar.ingest_jobs.local_projection_read` 和 `source=local_state_snapshot` 记录实现来源，而不再把该窄查询归类为领域 full-state fallback。Radar Domain 不能指定任意 scope、fallback 或访问 Entry/Source 数据。

Wiki Lint 本地 Adapter 不再把扫描或应用后携带的旧完整 state 原样写回。它在每次提交前重读最新 snapshot：实体修复只替换声明的 Entry/Source，Lint run/config/finding/execution/health 只合并对应投影；目标不存在或类型不受支持时拒绝写入。这样保留无 Postgres 本地模式，同时避免覆盖雷达 claim、其他 Entry/Source 与跨领域 app state。生产仍使用 revision-fenced `commitLintRepairTargets`，不能借本地 Adapter 绕过事务 owner。

该 Adapter 的本地读取也只构造 Lint 工作集：Entry、Source、Lint config/state，以及分页扫描时的 `lintScanPage`。扫描规则、AI review、remediation prepare/apply 的字段依赖已核对为该集合；Draft、Job、Radar、用户等其他 projection 不会进入 Lint。读取记录 `wiki.lint.local_work_state_read` 与实际字段；PostgreSQL scan/apply reader 可用时仍覆盖这条本地兼容路径。

人物手工补全与 CEO 补全的本地 Adapter 同样不再写回调用方持有的完整 snapshot。Adapter 在读取时复制人物工作集以消除内存对象别名，在提交时重读最新 snapshot、校验目标人物仍等于读取基线、只替换该人物，并在最新公司对象上重算人物链接；同一人物已被并发修改或删除时 fail closed。PostgreSQL 模式仍通过 `commitPersonEnrichmentMutation` 在 revision fence 下原子写版本、人物、受影响公司、Audit 与 Outbox，本地 target merge 只是离线兼容边界，不能替代生产事务保证。

该人物工作集现在也有明确的读取契约：两个本地 Adapter 共用 `person-enrichment-state-projection`，只复制 `entries`，并记录 scope 化的 `person.enrichment.local_entries_projection_read`；长任务不能再持有 Draft、Source、Radar 或用户状态。提交 helper 仍直接重读底层最新 snapshot，以便在保留其他领域并发变化的同时执行人物基线校验。没有任何调用方的旧 Ingest Research 整库 Reader 已删除，而不是通过改审计名保留死兼容代码。

本地入库是最后一个显式业务整库写 fallback，现也改为基线差分提交。Adapter 对 Entry、Draft、Source、Pipeline 按稳定 ID 计算增删改，对其他实际变化的顶层 projection 单独建 target；提交前重读最新 snapshot，并要求每个目标仍等于读取基线或已经等于幂等结果。冲突使用既有 stale 错误触发 `ingest-result-persistence-service` 在最新状态上重放生成记录、自动批准和发布内容不变量，非空草稿与来源不会因冲突被丢弃。只有底层文件 Store 最终原子替换 snapshot，业务层不再拥有“把工作副本整库覆盖回去”的语义；PostgreSQL 生产路径继续使用 `ingest.commitResults` 与 Draft approval 原子命令。

本地入库读取现也只构造可恢复工作集：Entry、Draft、Source、Pipeline、公司分类 taxonomy 与 draft count。Radar、Lint、用户、Job 等其他 projection 不进入长任务，提交时只从最新底层 snapshot 原样保留。写侧 projection 白名单固定为 `companyTaxonomy/draftCount`，其余变化会 fail closed；四类记录仍按稳定 ID、读取基线和最新值执行 target merge。读取审计为 `materials.ingest.local_work_state_read`，不再把受限工作集误报为调用方 full-state fallback。

飞书会前研究的 PDF 渲染也已纳入 `content-generation.meeting-prep.render-pdf.v1` Query；Connector 的解析、生成、恢复读取、历史读取和 PDF 渲染共用一个 Contract Adapter，不再单独获得具体 PDF Service。该变更只收敛调用边界，不改变 PDF 内容、持久 Job、checkpoint 或投递幂等语义。

Feishu 在无原生 Repository 的本地模式也不再持有完整 state。Connector State Reader 对 17 个现存 scope 使用显式注册表：公司查找/入库归属只投影 Entry 与 Draft，报告/发布结果/广播只投影 Entry，来源查看与删除才额外投影 Source；未知 scope 立即失败，新增调用必须先声明最小字段。该 Reader 仍可从文件 snapshot 构造投影，但 Feishu 调用方不能访问用户、Radar、Job 或其他跨域状态；生产已有 Knowledge Entry、Content Generation、Research 和 Reporting 契约继续优先使用。

Reporting and Delivery 模块现按运行角色提供原有周报/月报 Delivery Runner、API/飞书共用的 `reporting.entry-pdf.render.v1`、周融资状态/生成/研究/发送/订阅管理，以及 Entity Watch 列表、变更 Feed、订阅、退订和已读五个版本化 Query/Command。Entry PDF Renderer、API 周融资读写 Port、worker 周融资生成 Port 均由各自组合根创建，Entity Watch 则以唯一 Repository Port 由 Reporting API role 持有；生产 API 不再现场组合 PostgreSQL、完整状态、ODR、模型或 Entity Watch 具体服务。API Port 只暴露状态、已有报告发送和订阅管理，生成 Port 只提供 generate/research，模型与 ODR 仅在 `report-delivery-worker` 装配。Entity Watch 覆盖 Wiki Entry 与海外公司两种引用，但只统一用户订阅/变更投递语义，不合并两个内容领域。周融资生成与研究 Command 现只提交 `weekly-financing-generate` 或 `weekly-financing-research` 持久 Job，并立即返回 `202 + operationId + statusUrl`；`report-delivery-worker` 是两个类型的唯一目标 owner，复用统一 lease、失败重试预算、取消信号与 Job checkpoint。ODR 阶段同时保留报告文件 checkpoint 和持久 Job checkpoint，跨进程恢复优先使用与 input revision 匹配的持久 checkpoint；质量门失败会保留报告产物并使 Job 正确进入 failed，不会伪装成 completed。各变体默认写入独立的“variant + date window”目录，避免中文、海外、医疗和对比周报覆盖。

目标报告 scheduler 也已退出自有长任务 lease：到期周报、月报和半年报只派发由 schedule key 派生稳定 ID 的 `financing-report-scheduled-run`，再由同一个 Reporting worker 的持久 Job Runtime 领取。queued/running/completed 会阻止重复派发；失败只按统一队列预算重试，耗尽后保留 `retry_exhausted`、错误、checkpoint 和已有报告文件，不进行无限周期重跑。Reporting Module 声明对应 worker contract 并通过 Scheduled Report Executor Port 调用唯一实现。目标 Executor 的三类报告均调用进程内 Runner；周报生成与发布 CLI 也已收窄为相同领域服务的组合入口，不再维护第二套业务编排。兼容 `financing-report-worker` 及 schedule Manifest 仍通过 CLI Executor 作为生产切换回滚路径，因此旧入口尚未删除。

Research and Evidence 模块除地区隔离的搜索 Query 外，现提供 `research.page.fetch.v1` 与 `research.document.extract.v1`。飞书链接材料获取和会前研究附件抽取只接收 Research Contract Adapter，不再获得通用 Crawler 或具体 Document Extraction Service。页面抓取固定绑定 CN Chromium Port，不复用 overseas Bing；附件抽取的 signal 和进度回调只存在于 execution context，版本化 message 只含可序列化文件输入。

Knowledge Entry 模块现以 `entry.lookup.get/find-by-names/search.v1` 提供飞书所需的最小只读查询面。飞书不再获得 `wikiRepositoryV2`；兼容 Adapter 仅保留 `entries.getById/findByNames/searchText` 形状，契约不可用时抛出并触发现有 Connector 状态回退。Entry Repository 的写方法、版本方法和其他投影读取没有暴露给 Connector。

生产 HTTP 的草稿详情和目录读取也已纳入 Knowledge Entry 查询边界：`entry.draft-detail.v1` 组合精确 Draft、关联 Source 与 Quality Decision，`entry.directory.summary/page/company-root.v1` 只暴露目录投影所需的摘要、分页和根页。状态/bootstrap、Wiki 目录及 Entry 草稿详情通过同一个 Contract Adapter 调用；宽泛 Postgres Reader 只保留为不启用 Catalog 的独立装配 fallback，不能由生产组合选择。

Control Plane 已以 `control-plane.operation-runs.list/get/cancel.v1` 接管统一运行记录，以 `control-plane.maintenance-evidence.list.v1` 接管 Entry 维度维护证据查询，以 `control-plane.review-inbox.list.v1` 接管草稿与人物重复核验的统一待办投影，并以 `control-plane.token-usage.summary.v1` 接管令牌用量只读投影。模型配置、可编辑运行时配置、一致性检查、配置更新、连接诊断、Chromium 状态与受控探测也已拆成版本化 Query/Command；配置写入后的 Chromium/飞书刷新和审计由 Control Plane Command Service 统一编排。六类运行来源分别通过 Workflow Runtime、Automation、US Company、Content Generation 和 Retrieval/QA 的版本化契约读取；维护证据和 Token Usage 的 Postgres 投影作为 Control Plane 窄 Port 装配。生产 API 不再拼装具体 Job/Lint/雷达/批量/关系 Reader，不再现场创建维护证据、Review Inbox 或 Token Usage 投影，也不再持有配置副作用服务；这些治理 HTTP Adapter 已删除具体实现 fallback，能力缺失时统一 fail closed。Review Inbox 的草稿来源通过 `entry.review-drafts.list.v1` 读取，人物人工核验来源与处理动作通过独立 Person Module 的 `person.duplicate-review.pending/resolve.v1` 执行；Control Plane 不再读取 core state 或引用人物具体状态服务，生产 API 的 bootstrap 与核验写入口也共用 Person Contract Adapter。Entity Watch 是独立写领域，未被混入该只读 Query。关系反馈的读取/记录也已归入 `retrieval.relation.feedback.list/record.v1`，关系路由不再现场创建 Feedback Service、Recommendation Runtime 或读取 Postgres Store，推荐/相似度能力缺失时同样 fail closed。Wiki Lint 补检索只提交 `workflow.job.enqueue.v1` 的持久 `wiki-lint-research` Job，由 Maintenance owner 恢复执行，不允许旧客户端通过同步参数绕回 API 进程。海外雷达仍与中文雷达保持搜索、候选政策和 worker owner 隔离。

生产 HTTP API 的文件抽取也复用 Research Contract Adapter；批量入库提交、状态和最近任务读取则通过已有 `content-generation.batch.*.v1` 契约，而不再注入具体 Batch Queue。Content Generation Adapter 只补齐既有契约映射，真实队列、worker lifecycle、checkpoint 与 owner 没有复制或迁移。

人物重复判断的历史 app-state 已通过 additive migration 导入 Person Domain 专表：旧 worker run、pending queue 与 resolved decision 分别进入 `wiki_person_duplicate_review_runs/items`，冲突时保留专表记录，旧 key 暂留作回滚核对。目标/兼容 scheduler、审核 API 与人工合并 CLI 均只读写专用 Repository；PostgreSQL 即使专表为空也不再回退旧值，专用 reader/writer 漏装配时 fail closed。无数据库模式仍由显式本地 Adapter 维护文件状态。

海外雷达状态采用同一退出模式但保持独立领域规则：目标 Server 的动态英文 Bing 配置、worker 配置读取、管理 API 和本地兼容服务共用 Overseas Radar 唯一 Repository Adapter。`wiki_us_company_config`、候选和运行表完全为空时才读取旧 `wiki_app_state.usCompanyRadar`；专用表一旦有状态就不再合并旧快照，生产组合缺少专用 reader/writer 时 fail closed。该收口不触碰中文 Chromium Radar 的 Provider、候选政策或状态 owner。

中文雷达的配置与调度元数据已迁到 `wiki_financing_radar_state`，并与候选、运行和通知 claim 专表共同归属 CN Radar。additive migration 只在目标记录缺失时从旧 `wiki_app_state.financingRadar` 及历史候选/运行数组导入，既有专表数据不被覆盖，旧 key 暂留作回滚核对；运行时代码不再读取或清空这些旧 key。业务 Service、Admin、scheduler 和 Entry 删除联动只能调用 `read/writeFinancingRadarState` Port，兼容 full/client state 也从专用 owner 构造投影。聚合 `WikiRepositoryV2` 已删除通用 app-state facade，防止 Entry 或其他领域重新获得任意 key 写能力。PostgreSQL 模式缺失该 Port 时 fail closed，本地模式继续使用显式 Local Adapter；中文 Chromium 与海外英文 Bing 的 Provider、候选政策和 worker owner 不受影响。

海外雷达也已完成旧状态导入而不再运行时回退：additive migration 将 `wiki_app_state.usCompanyRadar` 的元数据、候选和运行分别补入 `wiki_us_company_config`、`wiki_us_company_radar_candidates/runs`，已有专表记录不覆盖，旧 key 暂留用于回滚核对。PostgreSQL Adapter 在专表为空时返回空权威状态，不再调用任意 app-state reader；本地文件模式继续通过显式 Adapter 保存 projection。该迁移只改变状态 owner，不合并海外英文 Bing 与中文 Chromium 的搜索、候选政策或执行进程。

Wiki Lint 的 `lintConfig` 与 `lintHealth` 已迁到 revisioned `wiki_lint_state`，由独立 PostgresLintStateStore 通过窄 Port 管理。配置更新只写 `lint_config`，扫描聚合只写 `lint_health`，两者分别递增 revision，避免扫描结果覆盖并发配置修改；findings、executions、runs 只读写既有专表。additive migration 会导入旧 app-state 紧凑状态和数组但保留旧 key 作回滚核对，运行时不再回退读取。配置写入与 findings/runs 的表写入职责仍分开，避免为改一个开关替换整份 Lint 状态。PostgreSQL 组合缺少窄配置 Port 时 fail closed；本地模式仍由明确的文件 Adapter 持有配置，并只镜像该字段。

Company Directory 的 `companyTaxonomy` 已迁到 `wiki_company_directory_taxonomy`，不再由通用 app-state 承载。Research Graph、入库上下文、分类审计与 compatibility view 只调用 `readCompanyDirectoryTaxonomy`；分类增量命令调用 `commitCompanyDirectoryTaxonomy`，先取得事务 advisory lock，再以 expected taxonomy 作为并发栅栏，递增配置 revision、重建 `wiki_entry_directory_categories` 并追加审计。并发更新会串行读取最新值，旧 expected taxonomy 明确失败，不覆盖新配置。additive migration 仅在专表无记录时导入旧 key 并保留旧值作回滚核对。通用 `syncState` 默认既不写分类，也不清空或替换 Lint 状态；仅文件首次 bootstrap 与显式迁移可开启 owner-scoped migration flag，且写入仍委托 Directory/Lint Store。这样保留灾备导入能力，同时阻止普通旧 snapshot 重新成为第二写 owner。

Knowledge Maintenance 的 Corpus Frontier 游标不再是通用 app-state key。`wiki_corpus_frontier_cursors` 保存稳定的 `(changed_at, change_type, change_id, entry_id)` tuple；Repository 的 upsert 只有在新 tuple 更大时才推进，因此迟到 scheduler 不会回退进度。迁移从旧 key 一次性 seed 且 `ON CONFLICT DO NOTHING`，旧值暂时保留用于回滚核对；运行时不再读取或写回旧 key。批次中 Job 仍先以确定性 ID 幂等入队，全部成功后才推进游标，失败则保留原游标并重试。

Retrieval/QA 的 Research Graph Knowledge 也不再由通用 app-state 承担写 owner。`wiki_research_graph_knowledge_state` 保存标准化知识库、revision 与更新时间；Repository 读取 snapshot，写入必须携带 expected revision。确认或忽略候选若遇到并发冲突，不复用旧决策直接覆盖，而是重新读取最新知识库、重新生成并验证当前候选，最多重试 3 次；候选已消失时返回可见失败，不追加误导审计。首次部署的 additive migration 只在专表为空时从 `researchGraphKnowledge` seed，并保留旧 key 供回滚核对；PostgreSQL 已启用但专用 Port 缺失时 fail closed，本地文件模式只作为显式无数据库 Adapter 保留。

Control Plane 的 Auth 状态采用专用 `wiki_auth_state` Aggregate，而不再由 `wiki_app_state.users/authSessions` 分别写入。用户和会话必须在同一 revision 下提交，避免创建/删除用户与会话撤销之间出现部分成功；生产 mutation Port 在 CAS 冲突后重新读取最新 snapshot、重新应用业务变更并最多重试 3 次。删除用户与撤销其全部会话是一次提交，登录只有在会话持久化成功后才返回 cookie，持久化失败会清除进程内临时会话。additive migration 同时 seed 两个旧 key，旧值暂留供回滚核对；专用状态为空时可读取文件快照完成首次迁移，但 PostgreSQL 已启用且专用 Port 漏装时必须 fail closed。兼容 full-state 导出从新 owner 读取 Auth，不得让旧 key 再次成为运行时真相。

## 14. 是否继续拆成网络微服务

一个领域只有同时满足以下条件才允许网络化：

1. 写 owner 唯一，调用方已不直写其表；
2. Port 已被至少两个调用方通过 contract test 使用并稳定一个发布周期；
3. 有独立扩缩容、权限隔离、发布频率或故障隔离的生产数据；
4. 已定义认证、deadline、重试、幂等、限流、熔断、降级和版本兼容；
5. 网络不可用不会丢失非空内容、绕过质量门或制造重复副作用；
6. 运维能够独立监控 SLO、容量和回滚。

优先候选是 Research Gateway 或模型执行网关，因为其资源和故障特征最独立。Entry、Identity 和 Workflow Runtime 在数据所有权完全稳定前不拆数据库、不优先网络化。

### 14.1 分拆决策矩阵

| 能力 | 当前形态 | 下一步 | 暂不网络化的原因 | 允许网络化的触发证据 |
| --- | --- | --- | --- | --- |
| Knowledge Entry | 同进程领域模块、唯一事务 owner | 清除剩余 legacy 写旁路 | 发布、版本、来源和 Outbox 必须原子提交 | owner 稳定且能在单库事务外保持同等一致性 |
| Entity Identity | 同进程领域模块、独立 schema/contract | 完成回填和创建入口收敛 | 错误拆分会放大重复实体与合并风险 | 多调用方稳定使用、合并率和冲突率可观测 |
| Quality Decision | 同进程纯计算/持久决策模块 | 扩大 revision-bound 覆盖 | 计算轻，网络故障不应成为新的发布阻断 | 有独立模型资源隔离或合规审计需求 |
| Workflow Runtime | 共享基础设施模块、按进程角色装配 | 完成 Job owner 生产切换 | lease/checkpoint/outbox 是一致性底座，不宜先远程化 | 远程队列具备 fencing、幂等与恢复等价性证明 |
| Content Generation | 独立 `content-worker`，版本化契约 | 按 Job 类型灰度接管 | 已获得资源隔离，暂无独立发布收益 | 模型容量或发布节奏要求独立扩缩容/发布 |
| 中文雷达 | 独立 worker 与 Chromium Provider | 保持独立 owner canary | 已实现所需故障和配额隔离 | 只有跨团队发布或安全边界要求时再网络化 |
| 海外雷达 | 独立 worker 与直连英文 Bing | 保持独立 owner canary | 地区策略独立，但仍复用身份/入库契约 | 独立吞吐、合规或区域部署数据成立 |
| Maintenance | 独立 worker，Outbox/Automation 组合 | 迁移兼容 scheduler | 异步消息已隔离 API，网络 API 无额外价值 | 消费规模需要独立分片且 Inbox 语义保持一致 |
| Reporting/Delivery | 独立 worker 与持久 Manifest | 切换 durable schedule owner | 投递失败已与内容发布隔离 | 多渠道吞吐或凭据隔离需要独立部署 |
| Research/模型网关 | Port 后的共享能力 | 第一网络化候选 | 当前先稳定 Evidence/Artifact 契约 | Provider 并发、GPU/浏览器资源或故障数据要求独立扩缩容 |

因此，“模块通过接口连接”立即执行在代码边界上；“每个模块成为独立网络服务”则是后续按证据批准的部署选择。两者使用同一版本化契约和 parity test，未来换远程 Adapter 不应改变领域模型、状态机、调用语义或数据 owner。

## 15. 验收清单

- [ ] 任一业务状态能回答唯一 owner、唯一写入口和 revision 规则；
- [ ] API 重启不会执行或丢失后台任务；
- [ ] 六运行单元可独立启停、限流、健康检查和优雅退出；
- [ ] 中文与海外雷达的 Provider、政策、配额和指标保持分离；
- [ ] 高成本流程具备阶段 checkpoint、预算、版本失效和最佳产物保留；
- [ ] 重复 Command/Event、迟到结果和失租 worker 不产生第二次副作用；
- [ ] 质量失败只影响自动发布，不影响非空产物可见和可恢复；
- [ ] 所有维护动作通过领域 Command，不新增跨域 SQL/full-state patch；
- [ ] 架构、契约、并发、恢复、journey 和生产 canary 测试通过；
- [ ] 生产各单元报告同一 `origin/main` commit，且具备明确回滚 owner。

## 16. 关联文档

- [模块化与服务拆分实施详细设计](system-service-decomposition-implementation-design.md)
- [领域边界主 EWIP](../ewip/ewip-system-service-boundary-evolution.md)
- [实施与验收附录](../ewip/ewip-system-service-boundary-evolution-implementation.md)
- [领域服务所有权与迁移台账](service-boundary-ownership-inventory.md)
- [Research/Generation Pipeline 台账](research-generation-pipeline-inventory.md)
- [六运行单元与 Owner 切换设计](runtime-unit-deployment-manifest.md)
- [ADR-006：先领域边界、后网络服务](../adr/adr-006-domain-service-boundaries-before-network-services.md)
