---
Status: Reference
Updated: 2026-07-19
---

# State 架构问题基线

记录当前状态存储、内存占用和全量读写模型中的架构问题，作为后续改造讨论基线。本文件只记录问题和方向，不代表已经确定实施方案。

详细重新设计见 [state-architecture-redesign.md](state-architecture-redesign.md)。

## 背景

系统历史上以 `data/state.json` 作为主状态源，包含 `entries`、`drafts`、`sources`、`pipeline`、`jobs`、配置、lint、融资雷达等集合。后续引入了 Postgres、pgvector、材料归档和对象外置，但很多业务路径仍沿用“读取完整 state -> 修改数组 -> 写回完整 state”的模型。

当前本地数据规模观察：

- `data/state.json` 约 5.3MB。
- `data/` 总量约 404MB。
- `data/objects` 约 136MB。
- `data/materials` 约 90MB。
- `state.json` 内：entries 28、drafts 24、sources 52、pipeline 52。

规模目前还不算极端，但读写、hash、序列化、回放同步都是线性增长，继续增长后会明显放大内存和并发风险。

## 已确认问题

### 1. 单文件主状态仍然是核心抽象

`state-store.js` 的 `readState()` 每次读取并解析完整 `state.json`，`writeState()` 每次规范化、外置部分字段后整文件 `JSON.stringify` 写入。

影响：

- Node 进程需要频繁构造完整状态对象。
- 大对象 parse/stringify 会增加内存峰值和 GC 压力。
- 任意小变更都可能触发整库写入。
- 文件损坏、schema 不兼容或误覆盖会影响全局数据。

### 2. Postgres 目前更多是全量镜像，不是真正的领域存储模型

启用 Postgres 后，`postgres-backed-state-access.js` 的 `readState()` 仍返回完整 wiki state；`writeState()` 仍把完整 state 交给 `postgresWikiStore.syncState()`。

影响：

- 数据库没有消除业务层的全量内存模型。
- 长任务仍持有旧 state 快照。
- 写入时仍可能发生 stale write 拒绝和重放。
- 数据库只是承接持久化，不是业务操作边界。

### 3. Postgres 同步是全量重放

`postgres-wiki-store.js` 的 `syncStateNow()` 遍历全部 entries、drafts、sources、pipeline，计算 hash、序列化 JSON，再同步到各表。

影响：

- 单条记录变更也要扫描多个集合。
- 数据越多，同步成本越高。
- 并发写入时容易互相覆盖或触发 stale 检测。
- `syncCollection()` 会按当前 state 删除不在列表中的记录，依赖调用方提供完整且正确的集合。

### 4. 表结构仍以大 JSONB 为主体

`wiki_entries`、`wiki_drafts`、`wiki_sources_core`、`wiki_pipeline_items` 只有少量索引列，主体数据仍放在 `data JSONB`。

影响：

- 高频字段不能可靠按列查询和局部更新。
- 业务逻辑仍需要取出完整 JSONB。
- 索引能力有限，很多搜索退化为 JSON 文本扫描。
- schema 约束弱，数据质量更多依赖应用代码。

### 5. 业务层仍大量依赖 `readState()` 全量读取

虽然详情页、PDF、QA 等部分路径已经有局部读取优化，但不少服务仍直接 `readState()`，再在数组里查找、修改、写回。

高风险路径包括：

- 入库和自动入库。
- 草稿修复、发布、退回、重新生成。
- lint 扫描和修复。
- 融资雷达 worker。
- 批量入库和版本记录。
- 用户、配置、app state 的部分 fallback 路径。

影响：

- 后端内存压力集中在 Node/worker。
- 长任务更容易和短操作冲突。
- 很难保证局部事务一致性。

### 6. 前端整库状态写入入口已删除

`POST /api/state`、`GET /api/state`、前端延迟全量写回及 internal worker 特例均已删除。浏览器在连接后端时只通过领域 Command/API 写入；无后端的本地模式仍可写 localStorage。启动与后台任务刷新统一使用 `/api/state/core` 紧凑投影，灾难恢复继续使用独立受控工具。

影响：

- 客户端不再序列化、发送并误报“成功”一个服务端永久忽略的整库请求。
- 生产 API 已没有从浏览器或 internal token 恢复整库覆盖的隐式入口。
- compact client response 与 Wiki 目录缺失轻量 reader 时已 fail closed，不再读取完整 state。剩余风险集中在少量带审计的本地适配器和受控灾备路径，仍需继续按 owner Port 收窄。

### 7. 内容外置不彻底

系统已有 `sourceContentStore`、`entryContentStore`、`jobResultStore`，但 state 中仍保留不少预览、结构化正文、public pages 摘要和 large JSON 字段。

影响：

- `state.json` 已经降到可控大小，但 entries/drafts/sources 单条仍可达到数十 KB 到上百 KB。
- 全量读取时仍会把很多非当前请求需要的内容带入内存。
- 外置对象、materials、vector index、state 之间存在多份内容副本。

## 相似隐患

### QA 检索仍可能全库扫描

QA 在无 entry scope 或 fallback 情况下，会扫描已发布 entries 和相关 sources 构造上下文。虽然有向量检索和 scoped entry 优化，但 state fallback 路径仍可能把全库内容加载进内存。

### Lint 指纹和扫描成本随数据线性增长

lint 会基于 entries/sources 计算整体 fingerprint，并扫描 source publicPages/rawText/rawMarkdown 等字段。数据增长后，lint 本身会成为高内存任务。

### Job/progress/result 仍有大对象风险

已有 `jobResultStore` 外置结果，也有 progress trimming，但 job payload、progressEvents、result、batch item result 仍需持续检查，避免大结果重新进入 state 或 JSONB app state。

### 文件镜像和数据库主存储职责混杂

Postgres enabled 时仍会定期 snapshot/mirror 到 `state.json`。这有恢复价值，但也让“谁是主数据源”不够纯粹，并带来额外全量读写。

### 并发控制是补丁式 stale fingerprint

当前通过 state content fingerprint 检测 stale write，可以防止部分覆盖，但不是领域事务。正确方向应是按实体和操作做事务提交，而不是长期持有完整 state 后再比较全局 fingerprint。

## 初步改造方向

### 第一阶段：收敛全量 state 使用

- 明确 `readState/writeState` 只作为 legacy fallback 和快照接口。
- 为高频路径补 repository 方法：按 id 读写 entry、draft、source、job、appState。
- 禁止新增业务代码直接 `readState -> mutate arrays -> writeState`。
- 客户端状态只允许通过 `/api/state/core` 紧凑 view model 读取；完整快照只留给独立受控灾备工具。

### 第二阶段：把写入改成局部事务

- 入库：新增 source、draft、pipeline item 使用局部 insert/upsert。
- 审核发布：以 draftId 为事务边界，读 draft、相关 source、目标 entry，提交 entry/source/pipeline/draft 删除。
- 重新生成：以 entryId 为事务边界，读 entry 和关联 sources，提交新 draft/pipeline。
- lint、融资雷达、批量入库避免写回完整 state。

### 第三阶段：拆分数据模型

- 从 `data JSONB` 中拆出高频字段和索引字段。
- sources 的正文、网页正文、抽取 markdown 只保存 ref、hash、bytes、preview。
- entries/drafts 的大正文和结构化报告分离成内容表或 object store。
- app state 按领域拆分，不再把多个无关集合放在同一 JSON value。

### 第四阶段：内存和数据增长治理

- 给 sources、drafts、jobs、lint findings、audit、materials 建立 retention/archival 策略。
- 对 QA/lint/search 建立分页、limit、streaming 或 DB-side retrieval。
- 增加状态大小、对象大小、请求内存峰值的观测指标。
- 定期检查 `state.json`、JSONB 行大小、objects/materials 占用和重复内容。

## 后续讨论问题

- 是否确定 Postgres 为唯一主存储，`state.json` 只做快照和灾备？
- `data/materials`、`data/objects`、Postgres JSONB、pgvector 之间的内容权威源如何定义？
- 哪些业务 API 必须先改成局部 repository，才能解决当前内存不足？
- 历史 `state.json` 是否需要一次性迁移和瘦身？
- 是否需要引入数据库 migration discipline，避免继续依赖宽松 JSONB schema？
