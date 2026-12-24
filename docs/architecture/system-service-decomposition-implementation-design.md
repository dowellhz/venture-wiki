---
Status: Draft
Updated: 2026-10-05
Owner: Architecture
Related-Design: system-service-decomposition-detailed-design.md
Related-EWIP: ../ewip/ewip-system-service-boundary-evolution.md
---

# 全系统模块化与服务拆分实施详细设计

## 1. 结论与适用范围

本设计覆盖 Enterprise Wiki 全系统，不只覆盖中文/海外雷达。目标不是立即把仓库拆成大量 HTTP 微服务，而是先形成以下稳定边界：

1. 十个逻辑领域各自拥有业务规则、状态解释权和唯一写入口；
2. 六个运行单元按延迟、资源、故障和扩缩容特征独立运行；
3. 领域之间只通过版本化 Command、Query、Event 和 Artifact Reference 协作；
4. PostgreSQL 可以暂时共用物理实例，但不能共享业务写权限；
5. 远程调用只是 Port 的一种 Adapter，是否网络化必须由生产数据证明。

推荐路线是“模块化单体先行，运行单元分离，最后按证据选择网络服务”。这能直接降低 `server.mjs`、聚合 Store、跨模块调用和重复后台编排的复杂度，同时避免过早引入服务发现、网络重试、分布式追踪和跨服务一致性。

## 2. 设计目标与不可妥协约束

### 2.1 目标

- 修改一个领域时，不需要理解整个系统的存储和后台任务；
- 任一表、状态字段、Job、Schedule 和外部副作用均能找到唯一 owner；
- API 重启不执行、不丢失也不重复后台任务；
- 高成本流程能够从最近兼容 checkpoint 恢复；
- 非空内容在质量阻断、模型失败、部署和 worker 崩溃后仍然可见；
- 中文雷达与海外雷达独立限流、独立降级、独立观测；
- 同一领域可以在不改调用方业务语义的前提下，从进程内 Adapter 迁移到远程 Adapter。

### 2.2 不可妥协约束

- `server.mjs`、routes、worker 脚本和 CLI 只做组合与协议适配，不放业务规则；
- 领域 application 层不得读取 `process.env`，不得创建真实 Store、模型或搜索客户端；
- 不允许跨领域直接 SQL、任意 JSON patch 或聚合 Store 写入；
- 一个外部副作用必须有稳定幂等键；
- 一个 Job 类型或 Schedule 在任一时刻最多有一个 claim owner；
- 质量门只决定是否自动发布，不决定是否保存生成结果；
- 终态不可被迟到结果、失租 worker 或旧 revision 回退；
- 海外雷达继续使用英文 Bing 直连，中文雷达继续使用独立 Chromium Search。

## 3. 目标分层与依赖方向

```text
HTTP / Feishu / MCP / CLI / Scheduler
                  |
                  v
          Composition Roots
                  |
                  v
       Application Module Catalog
       Command / Query / Worker dispatch
                  |
        +---------+---------+
        |                   |
        v                   v
 Domain Application     Process Manager
        |                   |
        +---------+---------+
                  v
             Domain Model
                  |
                  v
          Port interfaces only
                  |
                  v
 Postgres / Search / Model / Artifact / Delivery adapters
```

允许的编译期依赖方向是 `composition -> adapters -> application -> domain`。跨领域依赖只能指向目标领域的 `public.js`、contract schema 或 Catalog dispatch API，不得导入其内部 service、Postgres Store 或状态实现。

运行期调用不等于编译期依赖。调用方依赖的是 Port；同进程部署时 Port 由 Catalog Adapter 实现，未来确有必要时可替换为 HTTP/RPC Adapter。

## 4. 领域边界与公开能力

下表定义目标职责。代码中的 contract registry 是具体版本的权威来源；表内名称表示必须保持的公共能力，不授权绕过 Catalog 新建第二套实现。

| 领域 | 唯一拥有的状态 | 当前/目标公开能力 | 主要消费者 | 失败时保留物 |
| --- | --- | --- | --- | --- |
| Control Plane | 请求身份、权限、API 审计、配置视图 | system status、operation runs list/get/cancel、maintenance evidence、token usage、runtime config Query/Command、连接诊断 | UI、Feishu、MCP、运维 | 请求审计、稳定错误码、刷新失败结果 |
| Entity Identity | identity、alias、external identifier、redirect、relationship | resolve/register/merge/split/relationship Commands；candidate/metrics Queries | Entry、Person、两类雷达 | resolution decision、候选与人工核验项 |
| Knowledge Entry | draft、entry、version、source link、发布状态 | create/update/publish/archive/regenerate/delete/source/version Commands；entry/draft detail、version、directory Queries | Control、Automation、Reporting | 可见 Draft、Version、warning、重试入口 |
| Research & Evidence | source、document、evidence bundle、artifact metadata | CN/overseas Search Query、fetch、bundle build、artifact read | Generation、Quality、QA | 来源快照、抓取错误、Evidence Bundle |
| Content Generation | pipeline stage、结构化结果、正文、设计版本 | batch submit/status、pipeline execution、targeted regeneration | Entry、Automation | 阶段 checkpoint、当前最佳正文 |
| Quality Decision | decision、finding、repair plan、policy version | audit/evaluate、latest decision、repair plan | Entry、Generation、Control | finding、decision、阻断依据 |
| Workflow Runtime | job、attempt、lease、budget、checkpoint、outbox/inbox | enqueue/status/cancel/cleanup、claim/heartbeat/commit、dispatch | 全部领域和 worker | Job、checkpoint、dead-letter |
| Automation Family | 雷达候选、维护 work item、领域 disposition | CN radar 管理、overseas candidate、scheduler/worker definitions | Control、Content、Entry | Candidate、disposition、运行记录 |
| Retrieval & QA | chunk、vector、检索和关系投影 | `qa.answer.v1`、search、projection rebuild | UI、Feishu、报告 | 引用、查询轨迹、降级答案 |
| Reporting & Delivery | report manifest、render artifact、delivery attempt/receipt | freeze/render/deliver workers、subscription Queries/Commands | Scheduler、Control | 冻结报告、PDF、投递回执 |

### 4.1 领域依赖矩阵

`Q` 表示 Query，`C` 表示同步 Command，`J` 表示持久 Job，`E` 表示 Event。空白表示禁止直接依赖。

| 调用方 \ 被调用方 | Identity | Entry | Research | Generation | Quality | Runtime | QA | Reporting |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Control Plane | Q/C | Q/C | Q | J | Q | Q/C | Q | Q/C |
| Entry | Q/C | — |  |  | Q | E |  | E |
| Generation | Q | C | Q | — | Q/C | J/C |  |  |
| Quality | Q | Q | Q | C | — | J |  |  |
| Automation | Q/C | Q/C | Q | J | Q | J |  | E |
| QA | Q | Q | Q |  |  |  | — |  |
| Reporting | Q | Q |  | J | Q | J |  | — |

矩阵只允许表达业务协作，不表示被调用方必须成为网络服务。例如 Entry 调用 Identity 的进程内 Command Adapter 与未来 HTTP Adapter 必须通过同一 contract parity test。

## 5. 六个运行单元的装配设计

### 5.1 `wiki-api`

装配 Control、Entry、Identity、Quality、QA、Workflow Job Control 和各领域只读 Query。只执行有严格 deadline 的轻量原子 Command；预计超过 5 秒的操作必须 enqueue 后返回 `202 + operationId`。API 不 claim Job，不启动内容、维护或雷达 scheduler。

### 5.2 `content-worker`

装配 Workflow Consumer、Research、Generation、Quality 和 Entry Command Adapter。按 Job type 设置独立并发池，至少分为模型、搜索/抓取、解析/OCR 和渲染四种资源预算。批量入库、会议、Entry 再生成、行业材料和演示生成共享 Runtime，不共享业务 handler。

### 5.3 `radar-cn-worker`

只装配中文候选发现、中文候选政策、Chromium Search Port、Identity Port 和持久任务提交 Port。发现与内容生成解耦：雷达只确认候选和提交后续 Job，不在 scheduler 回调里执行完整入库。

### 5.4 `radar-overseas-worker`

只装配海外候选、英文 Bing Direct Search、海外公司档案和 14 栏生成流程。高置信中国公司只归档海外候选；实体关联不自动创建中文企业。非美国总部不能作为自动拒绝条件。

### 5.5 `knowledge-maintenance-worker`

装配 Outbox Dispatcher、索引/关系投影、Lint、人物补全、推荐、知识缺口和过期草稿归档。维护逻辑只能向 owner 发送带 `expectedRevision` 的 Command，不能直接更新 Entry、Identity 或 Research 表。

### 5.6 `report-delivery-worker`

装配 schedule dispatcher、统一持久 Job Runner、冻结读取、渲染和 Delivery Adapter。目标 scheduler 只创建稳定 `financing-report-scheduled-run` Job，生成执行由该 worker 的统一 lease、heartbeat、cancel 与 checkpoint Runtime 拥有；生成、渲染、邮件/飞书/webhook 各用独立阶段和幂等键。投递失败不得撤销报告 Entry 或触发整份报告重新研究。周报、月报和半年报均通过注入式 Reporting Runner 在 owner 进程内执行；周报按生成、原子发布、投递三个领域阶段恢复，CLI Executor 只保留给兼容 worker，不能重新成为目标 scheduler 的长任务 Runtime。

### 5.7 部署约束

六个单元使用同一个 release commit 和 contract registry。每个单元必须暴露：

- `runtimeUnit`、`commit`、contract/capability versions；
- liveness、readiness 和 graceful shutdown 状态；
- 自己拥有的 Job types、Schedules 和当前 claim 开关；
- 当前并发、queue age、lease age、checkpoint reuse 和 provider breaker；
- 不属于自己的 handler 必须在启动时缺席，而不是仅靠运行时 `if` 跳过。

## 6. 接口协议

### 6.1 Command Envelope

```js
{
  commandId,
  commandType,
  contractVersion,
  aggregateId,
  expectedRevision,
  idempotencyKey,
  actor: { type, id },
  correlationId,
  causationId,
  deadlineAt,
  payload
}
```

结果 disposition 只允许：`completed`、`accepted`、`skipped`、`conflict`、`retryable_failure`、`manual_review_required`。业务错误使用稳定 code；Adapter 异常不得泄漏 SQL、密钥或完整模型输入。

### 6.2 Query Envelope

Query 必须只读、分页和有返回大小上限。大正文默认返回 `ArtifactReference`；只有显式 `includeContent` 且通过权限和大小检查时才内联。Query 不能隐式触发索引、修复或补抓取。

### 6.3 Event Envelope

```js
{
  eventId,
  eventType,
  contractVersion,
  aggregateId,
  aggregateRevision,
  occurredAt,
  correlationId,
  causationId,
  producer,
  payload
}
```

Event 只描述已提交事实。Producer 在领域事务内写 Outbox；Consumer 用 `(consumer, eventId, effectKey)` 写 Inbox。消息至少一次投递，业务 effect 通过 Inbox 与 Provider idempotency key 实现 exactly-once-like。

### 6.4 Artifact Reference

Artifact Reference 至少包括 `artifactId`、`owner`、`contentHash`、`mediaType`、`bytes`、`schemaVersion`、`createdAt` 和 lifecycle。Job/Event 不嵌入网页全文、OCR、模型原始输出或大正文，只保存引用和摘要。

### 6.5 版本兼容

- 已持久化的 v1 消息语义不可原地修改；
- 兼容新增字段必须可缺省，消费者忽略未知字段；
- 删除、改名、类型收窄或语义变化发布 v2；
- Producer 升级前先部署可读取新旧版本的 Consumer；
- Contract test 同时验证进程内和远程 Adapter。

## 7. 数据所有权与事务设计

### 7.1 单领域写事务

所有状态修改遵循相同结构：

```text
lock aggregate
 -> verify expected revision / terminal state
 -> apply domain transition
 -> write state + version
 -> append audit
 -> append outbox event
 -> commit
```

任何一步失败必须整体回滚。非空 Draft、已有 Artifact 和已完成 checkpoint 不得作为回滚清理对象。

### 7.2 Entry 发布事务

Entry owner 在单一事务中完成 Draft 锁定与 revision 校验、Quality Decision 校验、最终 Entry Version、当前版本指针、Source Link、Entry 状态、Audit、Outbox 和 Draft 终态。发布后补写版本、审计或事件均属于禁止的拆分提交。

### 7.3 跨领域流程

跨领域不使用分布式事务，采用 Process Manager：

```text
Identity resolve
 -> Evidence Bundle
 -> Generated Draft
 -> Quality Decision
 -> Entry publish
 -> published Event
 -> projections / report / delivery
```

每一步只提交本领域事实和下一步意图。补偿不是删除内容，而是停止后续副作用、保留当前最佳产物并提供重试或人工核验入口。

### 7.4 数据库权限演进

第一阶段以 Repository Port、owner baseline 和架构测试限制写入；第二阶段按运行单元使用不同数据库 role；第三阶段若领域网络化，再评估 schema 或实例隔离。禁止把“拆库”作为建立业务边界的第一步。

## 8. Workflow Runtime 与恢复语义

### 8.1 Job 状态机

```text
queued -> running -> succeeded
             |          ^
             +-> retry_wait --+
             +-> manual_review
             +-> failed_retained
queued/running/retry_wait -> cancelled
```

`succeeded`、`cancelled` 和其他明确终态不可回退。`failed_retained` 表示停止自动消耗但保留产物，不等于没有结果。

### 8.2 Claim 与 lease

- claim 必须原子写 owner、leaseId、leaseUntil 和 attempt；
- heartbeat 只延长当前 leaseId；
- stage commit 同时校验 lease、input revision 和 pipeline definition version；
- 失租 worker 可以保存隔离 Artifact，但不能推进权威状态；
- graceful shutdown 先停止 claim，再取消可中断外部调用，最后保存 checkpoint 和释放/等待 lease。

### 8.3 Checkpoint

每个可复用阶段记录 input hash、implementation/prompt/model/design version、状态、attempt、budget、artifact refs、source refs、warning、failure、next step 和更新时间。版本变化只失效直接受影响阶段及其下游。

### 8.4 预算

预算同时限制次数、墙钟时间、模型 token、搜索/抓取次数和并发。预算是 Job 的持久状态，进程重启不能重置。耗尽后进入 `failed_retained` 或有明确风险依据的 `manual_review`。

## 9. 三条关键时序

### 9.1 普通内容入库

```text
Client -> API: submit
API -> Runtime: enqueue content job
Worker -> Research: build evidence bundle
Worker -> Generation: extract + generate
Worker -> Entry: save visible draft
Worker -> Quality: evaluate draft revision
Worker -> Generation: targeted repair (bounded, optional)
Worker -> Entry: publish(expectedRevision, decisionRevision)
Entry -> Outbox: entry.published.v1
Maintenance -> QA/Identity: update projections
```

正文非空后必须先保存 Draft，再做质量审计。medium/low warning 不阻断发布；critical/high 只有仍有效且不可在预算内安全修复时才阻断。

### 9.2 雷达候选到入库

```text
CN Chromium / Overseas Bing
 -> candidate normalization
 -> candidate policy and dedupe
 -> Identity resolve-before-create
 -> archive / manual identity review / enqueue content job
 -> shared content pipeline
 -> Entry or Overseas Profile publication
```

中文与海外只共享 Identity、Runtime、Research/Generation/Quality 契约，不共享搜索 Provider、地区分类规则、配额和 breaker。

### 9.3 发布后投影和投递

```text
Entry transaction -> Outbox
Dispatcher -> Inbox claim
 -> search/vector/relationship projection jobs
 -> optional report delivery job
Delivery worker -> provider(idempotency key)
 -> receipt / retry_wait / dead-letter
```

任何下游失败都不回滚发布。重放从 Outbox/Job 开始，不重新生成 Entry。

## 10. 可观测性与 SLO

统一传播 `traceId`、`correlationId`、`causationId`、`commandId`、`jobId`、`aggregateId`、`revision` 和 `leaseId`。最低指标包括：

- Command 接收延迟、冲突率、稳定错误码和人工介入率；
- 每种 Job 的 queue/execution/heartbeat age、attempt 和 budget；
- checkpoint 复用率、重复外部调用率、迟到提交拒绝数；
- Outbox lag、Inbox duplicate、dead-letter 和重放结果；
- Draft 保存率、自动发布率、阻断类别和修复成功率；
- 中文/海外搜索分别统计 QPS、错误、配额、breaker 和候选转化；
- Artifact 数量、字节数、引用完整性和清理结果。

首期硬 SLO：非空产物保存率 100%；重复外部 effect 为 0；终态回退为 0；有效 lease 下同一 aggregate active owner 为 1；critical/high 有效阻断被自动绕过为 0；已接受 Command 在 5 秒内持久化或返回稳定拒绝。

## 11. 安全和故障隔离

- API 执行用户/应用授权，内部 Command 同时记录 service identity 和 actor；
- 密钥仅注入具体 Adapter，不进入配置 DTO、Job、Event、Audit 或日志；
- Artifact 通过受控 ID 访问，不允许领域模块拼接任意文件路径；
- 合并、拆分、删除、发布、人工绕过和投递目标变更必须审计；
- Search、Model、Delivery 各自有 timeout、限流、熔断和错误分类；
- Provider 故障只降级依赖它的阶段，不能使 API 或另一条雷达停止；
- PostgreSQL 不可用时停止接受需要持久化的 Command，不退回进程内队列。

## 12. 迁移批次与具体完成定义

| 批次 | 工作 | 完成定义 |
| --- | --- | --- |
| 0 基线 | 表/写入口/Job/Schedule/Contract owner 清单 | 新增未登记入口被 CI 拒绝 |
| 1 契约 | Catalog、envelope、schema、Result、contract tests | 调用方不依赖目标内部 service |
| 2 Runtime | Job/lease/checkpoint/budget/outbox/inbox | 崩溃续跑、重复投递、失租提交测试通过 |
| 3 Entry/Quality | 状态机、revision、原子发布、可见 Draft | 发布/归档/修复/再生成无分步终态窗口 |
| 4 Identity | 创建前解析、alias/identifier/redirect/relationship | 所有创建入口经过同一 Identity Port |
| 5 Pipeline | Research/Generation/Quality 显式阶段化 | 成功阶段不因局部失败重跑 |
| 6 运行单元 | API 释放后台 owner，worker 白名单互斥 | 六单元独立启停、健康、限流、恢复 |
| 7 清理 | 删除 full-state、跨域 SQL、重复 retry/provider | legacy baseline 归零 |
| 8 网络评估 | 用生产 SLO/容量/权限数据评估 | 只网络化有量化收益的 Port |

当前代码已经建立十个领域模块、六运行单元清单和大部分 0–5 阶段基础；运行单元 owner 切换仍需干净 `origin/main`、生产灰度和观察周期。这个状态不等于已经完成物理服务拆分。

## 13. 第一轮落地任务

第一轮不移动目录、不拆数据库，按纵切消除真实旁路：

1. 所有 HTTP、Feishu 和 CLI 入口改经 Application Module Catalog；
2. 列出剩余跨域具体 service 注入，逐项换成版本化 Port；
3. 将剩余 Entry/Draft 写入迁到 Entry Command，并删除调用方补写版本/审计；
4. 将后台长任务从 API claim 白名单移除，先灰度给 Content/Maintenance；
5. 对中文、海外、报告分别执行单 Job type canary，观察一个完整业务周期；
6. canary 稳定后删除对应兼容 handler，而不是长期保留双 owner 开关。

每项迁移 PR 必须说明旧入口、目标 owner、事务边界、幂等键、失败保留、回滚开关和测试证据。

## 14. 是否进一步拆成网络服务

只有同时满足以下条件才允许把某个 Port 网络化：

1. 写 owner 已唯一，调用方没有直写表或内部 service 依赖；
2. Contract 已被至少两个消费者稳定使用一个发布周期；
3. 有独立扩缩容、权限、发布频率或故障隔离的量化收益；
4. 已定义认证、deadline、重试、幂等、熔断、限流和兼容策略；
5. 网络不可用不会丢失正文、绕过质量门或重复外部副作用；
6. 团队具备独立部署、监控、值守和回滚能力。

最可能先网络化的是 Research/Search Gateway 或模型执行网关。Entry、Identity 和 Workflow Runtime 在 owner 与事务边界完全稳定前不优先拆库或网络化。

## 15. 验收用例

- 同一 revision 的两个发布 Command 只有一个成功，另一个返回 conflict；
- worker 在抓取、生成、Draft 保存、审计和发布前后分别被强杀，恢复后不重复成功阶段；
- 模型返回非空正文但 Quality 阻断时，页面仍能看到 Draft、来源、finding 和重试入口；
- Outbox 重复投递 10 次，只产生一次索引更新和一次外部通知；
- lease 过期后旧 worker 的迟到结果不能覆盖新 worker 的提交；
- API 重启不会 claim 任一后台 Job；
- 中文 Search 故障不影响海外雷达，海外 Bing 故障不影响中文雷达；
- 高置信中国主体的海外候选只被归档，不创建中文企业；
- 报告邮件失败只重试 delivery stage，不重新研究、渲染或回滚 Entry；
- 六个运行单元报告同一 commit，重复 owner 或 contract major 不兼容时拒绝 readiness；
- 生产回滚保留 Job、checkpoint、Draft、Artifact、Outbox 和已提交 schema。

## 16. 明确不采用的方案

- 不按现有目录一一创建网络服务：目录不是稳定业务边界；
- 不让每个模块拥有独立 retry、模型客户端和任务表：会复制基础设施语义；
- 不通过共享数据库任意读写来“简化”服务通信：这只是隐藏耦合；
- 不用同步 HTTP 串联完整研究链：请求超时不能承担流程生命周期；
- 不以一次性大规模搬目录作为重构起点：优先迁移可测试的纵向业务入口；
- 不以增加人工审批解决不确定性：优先结构化判断、定点修复和失败保留。

## 17. 关联文档

- [全系统服务边界与运行架构详细设计](system-service-decomposition-detailed-design.md)
- [领域服务所有权与迁移台账](service-boundary-ownership-inventory.md)
- [六类生产运行单元与 Job Owner 切换设计](runtime-unit-deployment-manifest.md)
- [Research/Generation Pipeline 台账](research-generation-pipeline-inventory.md)
- [主 EWIP](../ewip/ewip-system-service-boundary-evolution.md)
- [实施与验收附录](../ewip/ewip-system-service-boundary-evolution-implementation.md)
- [ADR-006：先领域边界、后网络服务](../adr/adr-006-domain-service-boundaries-before-network-services.md)

## 18. Migration 验证基线

状态 owner 的 additive migration 必须在真实 PostgreSQL 中同时证明四件事：完整 schema 可应用、migration 可重复执行、旧 payload 可导入、专属 owner 的已有记录不被兼容数据覆盖。当前固定套件已覆盖 Lint、Person 重复审核和海外雷达，并保留旧 app-state key 作为回滚核对证据。

数据库级 extension 创建与 schema 级 migration 并发不是同一隔离范围，因此不同测试文件按顺序运行；单个 schema 内仍保留两个 runner 的并发申请测试。后续新增 owner migration 必须扩展 payload 用例，不能只靠 checksum 或 SQL 文本断言宣称完成。生产完成仍以精确 `origin/main` 部署、migration 后计数/抽样核对、单 owner canary 和回滚演练为准。
