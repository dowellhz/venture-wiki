---
Author: "@codex"
Created: 2026-10-05
Updated: 2026-10-05
Status: Draft
---

# 全系统领域服务边界与运行单元演进

## 1. 决策摘要

Enterprise Wiki 应从当前模块化单体继续演进为“领域服务化、运行单元分离、按证据选择网络服务”，但不立即全面微服务化。

本设计区分三种边界：

1. **领域服务边界**：谁拥有业务规则、状态机和数据写权限；
2. **运行单元边界**：哪些能力在独立进程中运行，以隔离资源、故障和并发；
3. **网络服务边界**：只有出现独立扩容、独立权限或独立发布需求时，才把稳定领域接口升级为 HTTP/RPC 服务。

第一目标态包含十个逻辑领域服务、六类生产运行单元、一个 PostgreSQL 主存储和一个可替换 Artifact Store。跨进程写操作使用持久化 Command/Job，已发生事实使用 transactional outbox 事件，页面查询使用面向场景的 Query API。第一阶段不引入 Kafka、不拆多仓库、不拆多数据库、不允许多个服务共享写同一领域表。

本 EWIP 是以下既有设计的上位演进总纲，不替代其领域细节：

- [可插拔模块化单体架构](ewip-pluggable-module-architecture.md)；
- [雷达工作流内核与可观测闭环](ewip-4-radar-workflow-kernel.md)；
- [运行恢复与资源边界修复](ewip-5-runtime-recovery-boundaries.md)；
- [State 架构重新设计](../architecture/state-architecture-redesign.md)；
- [架构技术债闭环](ewip-architecture-debt-closure-2026-08.md)。

## 2. 动机

现有代码已经具备 Service 依赖注入、Repository、持久化 Job、checkpoint、EventBus、部分 Application Module 和独立 worker，但系统边界仍主要由目录和装配习惯决定：

- 只有 US 公司、行业文档等少数领域拥有正式 `module.js`；
- Server、worker 和 CLI 仍存在不同的依赖图与装配入口；
- 多个应用服务可以 patch 同一候选、草稿、条目或任务状态；
- `createPostgresWikiStore` 仍作为跨领域能力集合暴露给大量调用方；
- 当前 EventBus 是进程内通知，不能覆盖事务提交后的跨进程可靠投递；
- Job、领域状态、checkpoint、通知状态和前端投影有时分别推断终态；
- 搜索、抓取、生成、质量、发布和通知在部分流程中仍由一个编排函数连续调用；
- 不同高成本流程虽然都有恢复能力，但 checkpoint、预算和取消语义尚未完全统一。

Tabby 海外路由暴露了典型问题：路由服务先归档候选，候选 work coordinator 随后尝试释放租约，但通用执行 guard 已拒绝终态候选写入。业务结论正确，所有权清理却失败。增加进程数量无法自动解决这种问题；必须先把“谁有权以哪个原子命令完成哪些状态变化”固定下来。

如果继续按功能增加局部 Service，复杂度会表现为：

- 同一事实有多个写入口；
- 调用链跨越多个领域但没有明确事务边界；
- 进程重启后由不同模块分别恢复状态；
- 为修复一个流程而放宽全局 Store 或状态 guard；
- 拆成网络服务后形成共享数据库、分布式事务和重复事件的新问题。

## 3. 目标与非目标

### 3.1 目标

- 每类主数据、工作状态和发布决策只有一个权威写入方；
- 每个领域通过稳定、版本化的 Command、Query 和 Event 契约对外提供能力；
- Server、worker、CLI 和测试复用同一领域模块及 Port；
- 高成本流程默认支持持久化 checkpoint、租约、幂等、取消和预算；
- 跨领域副作用通过 outbox/inbox 或持久化 Job 连接，不依赖内存回调；
- 大正文、网页全文和模型结果通过 Artifact Reference 传递；
- 允许按资源和故障特征拆分进程，但保持同仓库、同版本发布和可回滚迁移；
- 自动发布、定点修复、异常人工介入和内容保留规则在所有内容流程中一致。

### 3.2 非目标

- 不把每个目录或每个现有 Service 变成独立网络服务；
- 不进行一次性重写或一次性移动所有文件；
- 不允许服务拆分后继续跨领域直接写表；
- 不为追求“事件驱动”把简单同步查询异步化；
- 不承诺 exactly-once delivery，只保证 at-least-once delivery 与幂等 effect；
- 不在第一阶段引入 Kafka、服务网格、Kubernetes 或多数据库；
- 不改变中文与海外搜索 Provider、海外公司核心栏目和现有自动发布安全标准。

## 4. 术语和分层

### 4.1 领域服务

领域服务是代码、业务规则、状态机和数据所有权边界。第一阶段可以与其他领域运行在同一进程内。

### 4.2 运行单元

运行单元是操作系统进程或容器边界，负责资源配额、并发、故障隔离、生命周期和健康检查。一个运行单元可以装配多个逻辑领域服务。

### 4.3 网络服务

网络服务是具有独立地址、认证、发布和兼容策略的运行单元。只有接口稳定且拆分收益有生产数据支持时才采用。

### 4.4 Port 与 Adapter

- Port：领域声明需要或提供的稳定能力；
- Adapter：PostgreSQL、模型、搜索、HTTP、文件、邮件等具体实现；
- Composition Root：选择 Adapter、装配模块并启动贡献项；
- Public API：其他领域唯一允许导入的入口。

依赖方向保持：

```text
composition -> adapters -> application -> domain
application -> ports
domain A -> domain B public contract（仅在同步语义必要时）
```

## 5. 全局不变量

1. 一个状态只允许一个领域服务拥有最终解释权。
2. 一个数据库表只允许一个领域服务拥有业务写权限；跨领域事务由显式应用命令协调。
3. 所有写命令必须包含 `commandId`、目标 aggregate ID 和期望 revision 或幂等键。
4. 领域终态不能被旧任务、迟到结果或兼容投影回退。
5. 租约只授予执行权，不代替业务 revision；提交副作用必须同时验证二者。
6. 已生成的非空且未严重截断内容必须先持久化，再进行质量和发布决策。
7. warning 与 blocking finding 分离；medium/low warning 不得阻止自动发布。
8. 跨进程事件必须先随领域事务写入 outbox，再异步投递。
9. 消费者必须以 `eventId` 或业务 effect key 去重。
10. API 和事件不传递任意数据库 JSON；只传版本化 DTO 与 Artifact Reference。
11. Runtime config 只在启动层读取，领域模块接收不可变配置。
12. 同一 release 中的 API 与 worker 默认运行相同 Git commit 和契约版本。

## 6. 目标领域服务

### 6.1 Control Plane Service

拥有管理入口而不拥有领域数据：

- HTTP API、认证、权限和请求审计；
- 管理控制台、运行状态与聚合查询；
- 人工命令入口：重试、取消、归档、发布、补证；
- Command/Query 到领域能力的路由；
- 配置展示，但不把运行默认值伪装成已配置 env。

它不得执行长时间抓取、生成或修复，不得直接 patch 候选、草稿和条目表。

### 6.2 Entity Identity Service

拥有跨内容流程的实体身份：

- 公司、人物、别名、规范名称和外部标识；
- 同名人物隔离、公司实体匹配和重复候选；
- 国内/海外主体归属证据与人工核验；
- 实体合并、拆分和重定向历史；
- 公司与人物、职位、投资机构之间的权威身份关系。

该服务只判断“是谁”，不生成最终 Wiki 正文。已发布实体合并属于高风险人工命令。海外雷达高置信中国公司只在海外候选域归档，不自动创建中文公司实体。

### 6.3 Knowledge Entry Service

拥有知识库正式内容生命周期：

- entry、draft、source link、version；
- 草稿创建、更新、退回、归档；
- 自动批准、人工发布和发布回执；
- Markdown/PDF/PPT 等正式产物元数据；
- 发布事务和发布后领域事件。

公司、人物、行业和报告模块提供内容投影器，但不能直接修改 Entry 状态。发布命令必须在一个事务内完成 Entry、Version、Source Link、Draft 状态、Audit 和 Outbox。

### 6.4 Research and Evidence Service

拥有资料发现与证据包：

- 查询计划与 Search Provider 路由；
- Chromium Search、英文 Bing 和其他搜索适配器；
- 网页抓取、正文提取、去重、语料缓存和域健康；
- 来源身份、实体相关性与来源强度；
- Evidence Bundle、引用片段与 Artifact Reference；
- 抓取预算、截止时间、失败冷却和 checkpoint。

中文与海外搜索策略保持独立配置，但通过同一 Port 契约提供能力。该服务不决定发布，也不从正文正则推断 CEO、融资轮次等语义事实。

### 6.5 Content Generation Service

拥有高成本内容生成工作流：

- 材料准备、研究计划、RAG 上下文；
- 结构化字段生成、正文装配和局部再生成；
- prompt/model/design version；
- 阶段产物、输入 revision 和 token/时间预算；
- 公司、人物、行业、法律、会议和报告的 Pipeline Definition。

领域模板是可插拔 workflow definition，不各自实现一套任务、租约和重试循环。生成服务只提交草稿或候选产物，不直接发布。

### 6.6 Quality Decision Service

拥有可解释的质量与发布建议：

- 结构完整性、证据覆盖和事实一致性检查；
- 融资顺序、实体冲突、字段证据和污染检查；
- 结构化 `finding`、`decision` 和 `repairPlan`；
- AI 定点事实审计与确定性格式清理；
- Quality Policy 的版本和适用 profile。

统一返回：

```js
{
  decision: "publish" | "repair" | "manual_review",
  policyVersion,
  contentRevision,
  blockingFindings: [],
  warnings: [],
  repairPlan: null | { stages: [], budget: {} }
}
```

Quality Service 提供建议；Knowledge Entry Service 在提交时重新验证 decision 与内容 revision 后执行发布。

### 6.7 Workflow Runtime Service

拥有通用执行机制而不拥有领域结论：

- Job、lease、heartbeat、checkpoint、attempt 和 cancellation；
- deadline、资源预算、幂等执行和完成态；
- transactional outbox、consumer inbox 和 dead-letter observation；
- worker claim、公平调度、优先级和背压；
- 运行控制台所需的统一执行投影。

领域服务定义 Job 类型与步骤；Runtime 不解析“融资轮次是否冲突”等业务语义。候选自己的 workflow 状态仍归候选领域拥有，Job 状态不能替代领域状态。

### 6.8 Automation Service Family

这是多个逻辑子域共享一个运行模式，不共享业务政策：

- 中文融资雷达：发现、候选、补证、入库触发、处置；
- 海外雷达：英文发现、候选、来源补强、海外档案发布；
- 人物补全：CEO 派生、人物事实补全、重复判断；
- 行业文档：论文、招股书和研究任务；
- 运营维护：Lint、目录分类、关系补链和知识缺口。

每个子域拥有自己的 Aggregate、Command 和表，但复用 Workflow Runtime、Research、Generation、Quality 与 Entry Port。中文雷达与海外雷达不得合并地区政策或 Search Provider。

### 6.9 Retrieval and QA Service

拥有只读派生检索能力：

- 全文索引、向量索引和搜索文档；
- 页面级 Search Query；
- RAG 检索和引用解释；
- 企业问答、法律问答和内部研究搜索；
- 索引 revision、重建和迟到更新保护。

索引是可重建投影，不是 Entry、Source 或事实主存储。问答不能把模型输出直接写回权威事实；知识学习必须产生待审计的建议或领域命令。

### 6.10 Reporting and Delivery Service

拥有报告冻结和外部投递：

- 周报、月报、趋势、主题 Manifest；
- 飞书、邮件、webhook 和订阅；
- delivery outbox、重试、去重和回执；
- 报告版本、渲染产物和投递审计。

通知失败不能回滚已经成功的发布。报告生成可以调用 Research/Generation/Quality，但报告 Manifest 冻结后由本服务拥有。

## 7. 数据所有权

第一阶段仍共用 PostgreSQL，但按表建立唯一写入 owner：

| 数据组 | 唯一写入方 | 其他领域访问方式 |
| --- | --- | --- |
| entity、alias、merge、identity review | Entity Identity | Entity Query/Command |
| `wiki_entries`、`wiki_drafts`、`wiki_entry_versions`、Entry-Source 关系 | Knowledge Entry | Entry Query/Command |
| source core、web corpus、evidence bundle、artifact metadata | Research and Evidence | Evidence Query/Reference |
| quality decision、finding、repair plan | Quality Decision | Decision Query/Event |
| `wiki_jobs`、pipeline checkpoint、lease、outbox/inbox | Workflow Runtime | Runtime Port |
| 中文融资候选与 run | CN Radar | Radar Query/Command |
| 海外候选、海外公司档案与 run | Overseas Radar/Profile | Overseas Query/Command |
| 人物事实、重复核验工作项 | Person Domain | Person Query/Command |
| search documents、chunks、vector index metadata | Retrieval and QA | Search Query |
| financing/report manifests、subscription、delivery attempt | Reporting and Delivery | Report Query/Command |
| audit events | Audit Platform（append-only） | Audit Query |

现有 `createPostgresWikiStore` 暂时保留为组合根 façade，但领域模块只能接收窄 Repository Port。架构测试应阻止业务层新增对聚合 Store 和其他领域 Repository 实现的依赖。

## 8. 接口模型

### 8.1 Command

Command 表达请求执行一个可能改变状态的业务动作：

```js
{
  commandId: "cmd_...",
  commandType: "radar.candidate.archive-overseas.v1",
  aggregateId: "financing_candidate_...",
  expectedRevision: 12,
  idempotencyKey: "...",
  actor: { type: "worker", id: "radar-cn-1" },
  correlationId: "run_...",
  causationId: "event_...",
  deadlineAt: "...",
  payload: {
    retainedDraftId: "draft_...",
    evidenceDecisionId: "decision_..."
  }
}
```

Command Handler 必须返回稳定 Result，区分 `completed`、`accepted`、`skipped`、`conflict`、`retryable_failure` 和 `manual_review_required`。

### 8.2 Query

Query 不改变状态，返回面向调用场景的 DTO：

- `EntryDetailViewV1`
- `RadarCandidateStatusV1`
- `OperationRunViewV1`
- `EntityResolutionViewV1`

禁止通过通用 Query 暴露完整数据库记录或全量 state。列表必须分页或有上限，大正文按 ref 或显式 include 参数读取。

### 8.3 Domain Event

Event 只描述已经提交的事实：

```js
{
  eventId: "evt_...",
  eventType: "entry.published.v1",
  aggregateType: "entry",
  aggregateId: "entry_...",
  aggregateRevision: 7,
  occurredAt: "...",
  correlationId: "...",
  causationId: "...",
  producer: "knowledge-entry",
  payload: { entryId: "...", versionId: "...", sourceIds: [] }
}
```

Event schema 只允许向后兼容增加可选字段；不兼容变化发布新 major event type。Event payload 不携带网页全文、完整模型响应或任意内部 metadata。

### 8.4 Artifact Reference

大内容统一通过引用传递：

```js
{
  artifactId: "artifact_...",
  kind: "research-evidence-bundle",
  revision: 3,
  contentHash: "sha256:...",
  bytes: 12345,
  contentType: "application/json",
  schemaVersion: 1
}
```

Artifact Store 初期继续支持本地对象目录；接口必须允许以后替换为 S3、MinIO 或 OSS。数据库保存引用、hash、大小、生命周期和 owner，不保存无界大对象。

## 9. 一致性与事务

### 9.1 领域内事务

同一领域的 Aggregate、revision、audit 和 outbox 必须在一个 PostgreSQL 事务中提交。例如海外候选归档命令原子完成：

1. 锁定候选并验证 lease owner 与 revision；
2. 验证 Evidence Decision 仍适用于当前来源 revision；
3. 归档候选并记录保留草稿引用；
4. 完成 candidate checkpoint 并释放租约；
5. 写 audit；
6. 写 `RadarCandidateArchived` outbox event；
7. commit。

不得再使用“先归档，再通过另一个通用 guard 释放租约”的分步写法。

### 9.2 跨领域流程

跨领域长流程使用 Process Manager/Saga，不使用分布式事务：

```text
RadarCandidateConfirmed
  -> ResolveEntity command
  -> ResearchRequested command
  -> DraftGenerationRequested command
  -> QualityAuditRequested command
  -> PublishEntry command
  -> RadarCandidateCompleted command
  -> DeliveryRequested event
```

每一步持久化当前状态和下一个动作。补偿不是删除已生成内容，而是停止后续副作用、保留草稿和记录阻断原因。

### 9.3 Outbox/Inbox

- 领域事务写 `wiki_events` 或新的标准 outbox 表；
- dispatcher 领取未投递事件并按订阅创建 Job；
- consumer inbox 记录 `(consumer, eventId, effectKey)`；
- 重复投递返回 `skipped/already_applied`；
- 事件达到重试预算后进入可观测 dead-letter 状态，不删除；
- 当前进程内 EventBus 只用于同进程、非权威的即时通知，不能承担可靠业务副作用。

## 10. 自动闭环与失败策略

### 10.1 自动通过

同时满足以下条件必须自动批准并发布：

- 正文非空且未严重截断；
- 当前 Quality Policy 与内容 revision 匹配；
- 结构化质量门通过；
- 不存在仍生效的 critical/high 事实阻断；
- Entity Resolution 已达到该流程要求的置信度；
- 所有提交满足 revision、lease 和幂等约束。

### 10.2 自动修复

- Quality Decision 生成可定位 repair plan；
- 只重跑受影响字段或阶段及其下游；
- 优先复用来源、Evidence Bundle、已有正文和 checkpoint；
- 每个阶段有次数、时间和 token 预算；
- medium/low、文风、重复或可选来源缺口不触发整链重跑。

### 10.3 人工介入

只允许以下条件进入人工流程：

- 实体身份无法可靠确定；
- 关键证据互相矛盾；
- 高风险事实无法定位或安全隔离；
- 审计、存储或模型服务持续不可用且恢复预算耗尽；
- 已发布实体合并、删除等不可逆高风险动作。

### 10.4 内容保留

- 每个可复用阶段完成后原子保存 checkpoint 和 artifact ref；
- 门禁失败不删除非空草稿；
- 超过预算保存当前最佳版本、来源、warning、finding 和重试入口；
- 部署、崩溃或租约过期后从最近兼容 checkpoint 恢复；
- 输入或实现版本变化只失效受影响阶段。

## 11. 生产运行单元

第一目标态采用六类进程，全部来自同一仓库和同一 release：

| 运行单元 | 装配的主要领域能力 | 资源特征 |
| --- | --- | --- |
| `wiki-api` | Control、Query、轻量 Entry Command | 低延迟、有限并发 |
| `content-worker` | Research、Generation、Quality、Entry Command | 高 token、网络和 CPU |
| `radar-cn-worker` | CN Radar workflow definition | 中文 Chromium Search、单独限流 |
| `radar-overseas-worker` | Overseas Radar/Profile workflow definition | 英文 Bing、独立限流 |
| `knowledge-maintenance-worker` | Lint、索引、关系、人物补全、目录分类 | 批处理、低优先级 |
| `report-delivery-worker` | 周报/月报、渲染、飞书、邮件、webhook | 定时任务、外部副作用 |

每个进程必须暴露：

- build commit、module/capability graph 和 contract versions；
- liveness、readiness、当前 lease、队列年龄和背压；
- graceful shutdown：停止领取、续租进行中任务、保存 checkpoint、在截止时间内退出；
- 按 Job 类型和外部依赖区分的并发配额。

## 12. 网络拆分准入条件

某逻辑领域只有同时满足以下条件才可成为独立网络服务：

- 接口至少经过两个调用方的 contract test 验证并稳定一个发布周期；
- 数据写 owner 已唯一，调用方不再直写其表；
- 有独立扩容、权限、部署频率或故障隔离的生产证据；
- 超时、重试、幂等、认证、版本兼容和降级策略已定义；
- 网络故障不会导致内容丢失或绕过质量门；
- 运维团队能够监控其 SLO、容量、告警和回滚。

第一批可能独立网络化的是 Research Gateway 或模型执行网关；Entry、Identity 和 Workflow Runtime 在数据边界完全稳定前不优先拆库或拆服务。

## 13. 实施与验收附录

可观测性、安全、测试、分阶段迁移、发布和总体验收详见[实施与验收附录](ewip-system-service-boundary-evolution-implementation.md)。主 EWIP 决定“拆什么边界和使用什么契约”，附录决定“按什么顺序、安全门槛和证据实施”。

面向开发、评审与运维的统一落地蓝图见[全系统服务边界与运行架构详细设计](../architecture/system-service-decomposition-detailed-design.md)。该文档收敛逻辑领域、运行拓扑、接口选择、关键时序、故障策略和迁移批次，但不替代表级 owner 与 Pipeline 台账。

## 14. 待 Review 决策

1. 是否确认十个逻辑领域的粒度，尤其是 Entity 与 Company Profile 是否保持分离？
2. `wiki_events` 是演进为统一 outbox，还是新增独立 outbox/inbox 表后保留其现有语义？
3. Artifact Store 中期目标是继续本地文件，还是把 S3/MinIO/OSS 纳入第二阶段？
4. 第一条完整纵向切片选择“Entry 发布后索引/通知”，还是“海外候选归档”？
5. 六类运行单元是否与现有 systemd/部署资源约束匹配？
6. Entity Identity 的新表是先建立独立模型，还是从现有 Entry/US company alias 投影开始？

## Review 意见

- @codex: 建议先批准领域与数据所有权，再批准运行单元；不以“拆进程”替代原子状态命令、outbox 和窄 Repository。
