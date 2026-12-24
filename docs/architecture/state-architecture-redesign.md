---
Status: InProgress
Updated: 2026-07-19
---

# State 架构重新设计

本文记录针对全量 `state.json`、内存压力、Postgres 镜像化和业务并发脆弱问题的重新设计。目标是把 `state` 从主写模型降级为只读视图/导出产物，改成以 Postgres 领域表、对象存储和局部事务为中心的架构。

本设计先用于讨论，不要求一次性落地。实施时应分阶段迁移，避免在业务高频路径上继续扩大 `readState -> mutate -> writeState` 模式。

执行任务拆分见 [state-architecture-task-breakdown.md](state-architecture-task-breakdown.md)。

## 设计原则

1. Postgres 是唯一主存储。
2. `state.json` 只作为 legacy import、debug snapshot、灾备导出，不再参与业务写入。
3. 业务操作以领域实体和事务为边界，不再读写完整系统状态。
4. 大正文、大模型结果、网页全文、文档抽取正文、job result 不进入主记录。
5. API 返回页面需要的 view model，不暴露完整 state。
6. JSONB 只承载低频扩展字段，不能继续作为主要查询和更新模型。
7. 新代码禁止新增 `readState -> mutate arrays -> writeState` 依赖。

## 新架构分层

```text
Browser
  |
  | page-specific API
  v
API Routes
  |
  +-- ViewQueryService       只读页面模型，分页/限量/按需 hydration
  +-- Workflow Services      入库、审核、QA、lint、融资雷达等业务编排
        |
        +-- WikiRepository   领域实体读写和事务
        +-- ContentStore     大文本/报告/模型结果对象存储
        +-- VectorStore      文档切块、embedding、检索
        +-- AuditStore       append-only 审计
        +-- JobStore         任务状态、checkpoint、progress
```

### API Routes

路由层只负责鉴权、参数解析、调用服务、返回 JSON，不直接读写 state。

保留的接口形态：

- `GET /api/state/core`：目录页紧凑 view model。
- `GET /api/entries/detail?entryId=...`：条目详情 view model。
- `GET /api/drafts?status=...&limit=...`：审核列表分页。
- `GET /api/sources?entryId=...&limit=...`：来源列表分页。
- `GET /api/jobs/:id`：任务状态。
- `GET /api/admin/state-snapshot`：管理员调试导出，不作为前端业务数据源。

已废弃：

- `POST /api/state` 与完整 `GET /api/state`：生产路由均已删除。
- 返回完整 `entries/drafts/sources/pipeline` 的通用接口：不再作为前端业务数据源；灾备导入/导出使用独立受控工具。

### ViewQueryService

专门服务前端页面，不承担写入逻辑。

职责：

- 目录页：返回 entry/draft 的紧凑字段和计数。
- 条目详情页：返回一个 entry、关联 sources 摘要、版本摘要、必要内容引用。
- 审核页：分页返回 drafts 和 source 摘要。
- 来源页：分页返回 sources，正文按需读取。
- 管理页：返回配置、健康状态、数据规模统计。

关键约束：

- 所有列表必须分页或限量。
- 默认不 hydrate 大正文。
- 只在详情/预览 API 中按 ref 读取内容。

### WikiRepository

新的核心读写边界。所有业务写入应走 repository 方法或明确的事务方法。

建议接口：

```js
entries.listCompact({ type, status, query, limit, cursor })
entries.getById(entryId, { includeContent })
entries.findCompanyByNameOrAlias(name)
entries.upsert(entry, tx)
entries.updateFields(entryId, patch, tx)
entries.delete(entryId, tx)

drafts.create(draft, tx)
drafts.getById(draftId, { includeContent })
drafts.list({ status, limit, cursor })
drafts.markApproved(draftId, tx)
drafts.reject(draftId, reason, tx)

sources.create(source, tx)
sources.getById(sourceId, { includeContent })
sources.list({ entryId, draftId, limit, cursor })
sources.linkToEntry(entryId, sourceId, tx)
sources.unlinkFromEntry(entryId, sourceId, tx)

jobs.enqueue(job, tx)
jobs.updateProgress(jobId, progress, tx)
jobs.complete(jobId, resultRef, tx)
jobs.fail(jobId, error, tx)

appState.get(key)
appState.set(key, value)
withTransaction(callback)
```

重要原则：

- repository 返回的对象是业务实体，不是完整 state。
- 事务方法内部负责一致性，不把“多个数组同步”交给调用方。
- 删除、发布、退回、重新生成等跨实体操作必须在 transaction 中完成。

### ContentStore

承载所有大内容。

内容类型：

- uploaded original text/markdown。
- parsed text。
- extracted markdown。
- public page raw text/markdown。
- entry long body。
- industry report。
- model request/response summary 或完整结果。
- job result。

主记录只保存：

```js
{
  ref,
  hash,
  bytes,
  preview,
  contentType,
  createdAt
}
```

实现选择：

- 短期：继续使用 `data/objects/*` 文件对象。
- 中期：抽象为 `ContentStore` 接口，文件系统和 Postgres large content table 可替换。
- 长期：对象存储可以迁移到 S3/MinIO/OSS，数据库只存 ref 和 metadata。

### VectorStore

VectorStore 不应依赖完整 state。它只关心 document、chunk、embedding 和 source/entry 关联。

输入：

- `sourceId`
- `entryId`
- `companyName`
- `contentRef`
- `markdown`
- metadata

输出：

- top chunks。
- source/entry refs。
- snippets。

删除：

- 按 sourceId 删除。
- 按 entryId 查询关联 sourceIds 后删除。

### AuditStore

审计是 append-only，不进入 state。

要求：

- 所有关键领域操作写 audit event。
- audit event detail 控制大小，大对象写 content ref。
- 支持按 type、actor、entryId、sourceId、时间范围查询。

### JobStore

任务状态和结果分离。

Job 表只保存：

- id/type/status。
- small payload。
- checkpoint summary。
- progress current。
- progress recent events。
- resultRef/resultBytes。
- error summary。

大结果写 `ContentStore` 或 `JobResultStore`。

## 建议数据模型

### entries

```sql
wiki_entries (
  id text primary key,
  title text not null,
  entry_type text not null,
  status text not null,
  summary text not null default '',
  owner text not null default '',
  watch boolean not null default false,
  render_mode text not null default '',
  research_template text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null,
  ingested_at timestamptz,
  current_version_id text,
  metadata jsonb not null default '{}'::jsonb
)
```

### entry content

```sql
wiki_entry_contents (
  id text primary key,
  entry_id text not null references wiki_entries(id) on delete cascade,
  content_kind text not null,
  content_ref text not null,
  preview text not null default '',
  bytes integer not null default 0,
  content_hash text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
)
```

### entry sections

```sql
wiki_entry_sections (
  entry_id text not null references wiki_entries(id) on delete cascade,
  section_key text not null,
  value_text text not null default '',
  value_ref text not null default '',
  value_hash text not null default '',
  updated_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  primary key (entry_id, section_key)
)
```

### drafts

```sql
wiki_drafts (
  id text primary key,
  title text not null,
  draft_type text not null,
  status text not null,
  review_status text not null default '',
  target_entry_id text,
  summary text not null default '',
  quality_status text not null default '',
  quality_score integer,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  metadata jsonb not null default '{}'::jsonb
)
```

### draft content

```sql
wiki_draft_contents (
  id text primary key,
  draft_id text not null references wiki_drafts(id) on delete cascade,
  content_kind text not null,
  content_ref text not null,
  preview text not null default '',
  bytes integer not null default 0,
  content_hash text not null default '',
  metadata jsonb not null default '{}'::jsonb
)
```

### sources

```sql
wiki_sources (
  id text primary key,
  title text not null,
  source_type text not null default '',
  uploader text not null default '',
  channel text not null default '',
  url text not null default '',
  archive_path text not null default '',
  verified text not null default '',
  ignored_for_ingest boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz,
  metadata jsonb not null default '{}'::jsonb
)
```

### source content

```sql
wiki_source_contents (
  id text primary key,
  source_id text not null references wiki_sources(id) on delete cascade,
  content_kind text not null,
  content_ref text not null,
  preview text not null default '',
  bytes integer not null default 0,
  content_hash text not null default '',
  page_url text not null default '',
  page_title text not null default '',
  metadata jsonb not null default '{}'::jsonb
)
```

### relationships

```sql
wiki_entry_sources (
  entry_id text not null references wiki_entries(id) on delete cascade,
  source_id text not null references wiki_sources(id) on delete cascade,
  relation text not null default 'evidence',
  verified text not null default '',
  created_at timestamptz not null default now(),
  primary key (entry_id, source_id)
)

wiki_draft_sources (
  draft_id text not null references wiki_drafts(id) on delete cascade,
  source_id text not null references wiki_sources(id) on delete cascade,
  relation text not null default 'input',
  created_at timestamptz not null default now(),
  primary key (draft_id, source_id)
)
```

这两个关系表替代当前 `entry.sourceIds` 和 `source.usedBy` 双向数组，避免关系不一致。

## 关键业务流程

### 入库

```text
1. 解析上传/粘贴/公开网页，写 ContentStore。
2. insert source。
3. insert source_contents。
4. 根据材料生成 draft。
5. insert draft。
6. insert draft_sources。
7. insert pipeline item。
8. 写 vector documents/chunks。
9. append audit。
10. commit。
```

特点：

- 不读取全量 entries/sources。
- 查重只查询候选 source fingerprint/company/title/url。
- auto approve 时进入审核发布事务，不复用完整 state。

### 审核发布

```text
1. load draft by id。
2. load draft_sources and sources。
3. find target entry by title/alias/type。
4. validate quality gate。
5. upsert entry。
6. upsert entry_contents and sections。
7. insert/update entry_sources。
8. mark sources verified/used。
9. delete or mark draft approved。
10. update pipeline item。
11. record entry version。
12. append audit。
13. commit。
```

特点：

- draftId 是事务边界。
- 不需要构造完整 state。
- 发布时所有关系由数据库约束维护。

### 退回草稿

```text
1. load draft。
2. update draft status/review_status。
3. update related sources verified label。
4. update pipeline item。
5. append audit。
6. commit。
```

可选策略：

- 保留 draft 作为 rejected。
- 或 soft delete 到 draft history。

### 重新生成

```text
1. load entry by id。
2. load linked sources。
3. load selected source content refs。
4. create regeneration draft。
5. link draft_sources。
6. insert pipeline item。
7. append audit。
8. commit。
```

### QA

```text
1. resolve scoped entry if possible。
2. vector search by question。
3. keyword/section/source search only against scoped or top candidates。
4. hydrate only selected content refs。
5. build prompt context。
6. call model。
7. append small audit/token usage。
```

默认不再读取全量 state。无 scope 时也应先使用 indexed search 找 top entries/sources，再 hydrate。

### Lint

```text
1. page entries/sources in batches。
2. compute finding per entity or per source。
3. write lint findings incrementally。
4. write lint run summary。
```

不再对全量 entries/sources 做整体 fingerprint。fingerprint 应该是按 entry/source/content hash 计算。

### 融资雷达

```text
1. radar run 生成 candidate rows。
2. 每个 candidate 单独状态机。
3. auto ingest 创建 job row。
4. job 完成后局部写 source/draft/entry。
5. radar status 从 runs/candidates/jobs 聚合。
```

避免把 radar runs、candidates、auto ingest jobs 作为大 JSON 放进 app state。

## 迁移路线

### 路线 A：大胆重构，直接切主存储

做法：

- 新建 v2 schema 和 repository。
- 写 legacy state import，一次性导入现有 `state.json` 和 Postgres JSONB。
- 业务高频路径直接改用 v2 repository。
- `/api/state` 写入口废弃。

优点：

- 最快摆脱全量 state。
- 新旧边界清楚。
- 长期维护成本最低。

风险：

- 初期改动大。
- 需要迁移脚本和回滚方案。
- 测试覆盖要求高。

适合条件：

- 当前内存问题已经影响使用。
- 可以接受一段时间集中改造。
- 愿意把 `state.json` 定位为 legacy。

### 路线 B：渐进重构，先抽 repository

做法：

- 保留现有表和 JSONB。
- 先定义 `WikiRepository` 接口。
- 让 repository 内部优先调用现有局部方法，不足时 fallback 到 state。
- 按路径逐步替换：入库、审核、融资雷达、QA、lint。
- 最后再拆 schema。

优点：

- 风险较低。
- 可以边跑边替换。
- 更容易利用现有测试。

风险：

- 过渡期双模型并存。
- 如果纪律不强，容易继续新增 state 依赖。
- schema 拆分收益较晚。

适合条件：

- 业务不能停。
- 希望每一步都可回滚。
- 先解决最严重内存和并发路径。

### 路线 C：保守止血，限制全量 state

做法：

- 继续保留当前架构。
- 对 `readState()` 加强监控、大小限制和调用审计。
- 把最重字段继续 externalize。
- 增加更多 compact client state。
- 优化 lint/QA/worker 的 limit。

优点：

- 改动最小。
- 快速降低部分内存峰值。

风险：

- 不解决根因。
- state 继续增长后问题会复发。
- Postgres 仍是镜像，不是主领域模型。

适合条件：

- 只能短期救火。
- 暂时没有时间做架构迁移。

## 推荐路线

推荐采用路线 B，但目标按路线 A 设计。

具体策略：

1. 立即冻结新 state 依赖。
2. 新增 repository 接口和事务能力。
3. 先替换入库、审核发布、融资雷达 worker 三条高风险路径。
4. 再替换 QA 和 lint 的全量扫描。
5. 最后迁移 schema，把 JSONB 主体拆成领域表。

这样既能避免一次性推倒重来，又不会在旧模型上继续补洞。

## 第一批落地任务建议

### 任务 1：建立架构护栏

- 文档规定禁止新增 `readState -> mutate -> writeState`。
- 给 `readState()` 增加调用日志或 debug counter。
- 标记 legacy state access。
- 新增 repository skeleton。

### 任务 2：抽象 repository v1

- `WikiRepository` 先包现有 `postgresWikiStore` 局部方法。
- 缺失的方法先只补最关键路径。
- repository 返回实体对象，不返回完整 state。

### 任务 3：改审核发布路径

优先原因：

- 事务边界清晰。
- 已经有 `readDraftApprovalState` 和 `commitApprovedDraftState` 雏形。
- 能减少发布时全量 state 读取和写回。

### 任务 4：改入库持久化路径

优先原因：

- 入库会产生 source/draft/pipeline/vector，是当前数据增长主入口。
- 这里改成局部写入后，后续规模增长压力会明显下降。

### 任务 5：改融资雷达 worker

优先原因：

- worker 长时间运行，容易持有旧 state。
- 自动入库和候选记录增长会放大写入冲突。

### 任务 6：改 QA/lint 查询

优先原因：

- 两者容易扫描全量 entries/sources。
- 查询侧改造可以显著降低内存峰值。

## 兼容和回滚

短期保留：

- `exportStateSnapshot()`：从 repository 组装 legacy state，仅供导出。
- `importLegacyStateOnce()`：从 `state.json` 导入 v2 表。
- `writeDebugSnapshotIfDue()`：定期写只读 snapshot。

不保留：

- 前端或 worker 对 `/api/state` 的整库覆盖能力。
- 业务服务直接依赖完整 state 的新增路径。

回滚策略：

- 每个迁移阶段保留旧路径 feature flag。
- 关键写操作先双写 audit，不双写 state。
- migration 前生成一次完整 snapshot。
- repository 写入失败时返回明确错误，不静默 fallback 到整库覆盖。

## 待决策问题

1. 是否确认 Postgres 为唯一主存储？
2. `data/objects` 是否继续作为本地 ContentStore，还是准备迁移对象存储？
3. `state.json` 快照是否默认开启？频率是多少？
4. ~~legacy `/api/state` 写入口何时彻底移除？~~ 已完成：完整 GET/POST 均已删除，客户端只读取 `/api/state/core`。
5. v2 schema 是在现有表上演进，还是新建表后迁移？
6. 哪三条业务路径作为第一阶段必须完成？
