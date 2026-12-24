---
Status: Reference
Updated: 2026-07-19
EWIP: ../ewip/ewip-content-relation-layer.md
---

# 统一内容关系层架构契约

本文是已经投入运行的统一内容关系层技术契约。EWIP 记录动机、实施阶段和验收历史；本文固定当前领域模型、存储、数据流、API、前端和迁移边界。

## 领域模型

### RelationNode

`RelationNode` 是关系查询使用的身份目录，不复制完整业务实体：

```js
{
  id,
  displayType,
  canonicalRefType,
  canonicalRefId,
  label,
  normalizedKey,
  resolutionStatus,
  lifecycleStatus,
  data,
  updatedAt
}
```

首批 `displayType`：

- `company`
- `person`
- `industry`
- `report`
- `paper`
- `funding_event`
- `investor`
- `technology`
- `standard`
- `product`
- `customer_segment`
- `topic`
- `pending_reference`
- `external_entity`

同一 canonical ref 只能有一个节点。概念型节点按类型和规范化 key 唯一，但允许多个 alias 指向同一节点。

### RelationNodeAlias

别名单独存储，避免把实体匹配塞进 JSONB：

```js
{
  nodeId,
  alias,
  normalizedAlias,
  locale,
  aliasType,
  sourceKind
}
```

规范化别名不是全局唯一，因为相同名称可能对应不同实体。解析必须结合目标类型和上下文，禁止只按名称命中第一条。

### RelationAssertion

```js
{
  id,
  subjectNodeId,
  predicate,
  objectNodeId,
  ownerType,
  ownerId,
  projectorKey,
  sourceRevision,
  trustTier,
  acceptanceMode,
  lifecycleStatus,
  confidence,
  validFrom,
  validTo,
  scopeKey,
  extractorVersion,
  data,
  createdAt,
  updatedAt
}
```

- `ownerType/ownerId` 表示谁拥有该投影，例如 Entry、Person、US company 或 funding event。
- `projectorKey/sourceRevision` 用于幂等替换和失效。
- `acceptanceMode`：`auto_accepted`、`manual_confirmed`。
- `lifecycleStatus`：`active`、`stale`、`retracted`。
- `scopeKey` 区分时间、地区、产品或事件范围。
- 权威投影和允许自动接受的低风险抽取使用 `auto_accepted`；人工确认后使用 `manual_confirmed`。

待审核和拒绝结果不写入正式 assertion。它们保存在 `RelationCandidate` 和审计记录中，确认后才创建 assertion，避免 assertion 与 candidate 各自维护一套审核状态。

唯一身份稳定派生自：

```text
ownerType + ownerId + projectorKey
+ subjectNodeId + predicate + objectNodeId + scopeKey
```

不同 owner 的独立断言不得互相覆盖。

### RelationEvidence

一条断言可绑定多个证据：

```js
{
  id,
  assertionId,
  evidenceType,
  sourceId,
  entryId,
  section,
  url,
  quote,
  startOffset,
  endOffset,
  contentHash,
  sourceStrength,
  data
}
```

首批 `evidenceType`：

- `source_page`
- `entry_section`
- `person_fact`
- `funding_claim`
- `paper_page`
- `domain_record`
- `manual_review`

正式关系必须能解释来源。仅模型生成的总结不能冒充原始来源。

### RelationCandidate

候选是显式审核对象：

```js
{
  id,
  candidateType,
  proposedAssertion,
  resolutionCandidates,
  status,
  reason,
  createdBy,
  reviewedBy,
  reviewedAt
}
```

候选状态通过领域状态机变更：

```text
pending -> confirmed
pending -> rejected
pending -> superseded
confirmed -> revoked
```

确认、拒绝、撤销都写统一审计。路由和前端不得直接修改状态。

AI extractor 处理报告中的主题、公司、技术和标准，以及中文公司条目中的技术、产品、明确竞品、具名客户和客户群。模型返回的 `section` 必须存在，`quote` 必须能在该 section 规范化空白后逐字找到，否则丢弃该输出。公司实体只允许通过现有中文公司 Entry 的 title/alias 精确唯一解析；多匹配或无匹配结果保存在候选中，但 `proposedAssertion` 为空，服务端拒绝直接确认，后续必须经过独立实体核验流程。这些 AI 关系均先进入人工审核，不自动成为正式断言。

候选确认事务依次锁定 candidate 和 owner Entry，比较生成候选时保存的 `ownerUpdatedAt`，再写 node、assertion、evidence 和候选状态。Entry 已更新、候选已被其他审核者处理或 proposed assertion 未通过 predicate registry 校验时，确认失败。新 source revision 会 supersede 旧 pending candidate，并撤回旧 revision 已确认的 extracted assertion。

行业图节点筛选必须通过 `findReportEntriesByConcept` 查询已生效断言。查询使用节点类型、规范化 key 和注册谓词精确匹配，再把稳定 Entry ID 交给目录分页 Store；目录 Store 不读取关系表结构，文件状态与浏览器本地回退也不得重新使用正文包含匹配。关系服务不可用、节点类型不受支持或查询失败时筛选结果为空。

## 关系类型注册表

关系谓词由代码中的单一注册表维护，每个谓词声明主体和客体类型、正反向展示名、是否对称、最低可信层级、AI 生成权限、自动接受策略、查询分组和排序权重。

首批关系：

| Predicate | 主体 -> 客体 | 来源 |
| --- | --- | --- |
| `person_current_role_at_company` | 人物 -> 公司 | authoritative |
| `person_past_role_at_company` | 人物 -> 公司 | authoritative |
| `person_founded_company` | 人物 -> 公司 | authoritative/extracted |
| `company_classified_as_industry` | 公司 -> 行业 | authoritative |
| `report_discusses_topic` | 报告 -> 主题 | extracted |
| `report_mentions_company` | 报告 -> 公司 | extracted |
| `report_mentions_technology` | 报告 -> 技术 | extracted |
| `report_mentions_standard` | 报告 -> 标准 | extracted |
| `report_analyzes_paper` | 报告 -> 论文 | authoritative |
| `paper_belongs_to_industry` | 论文 -> 行业 | authoritative/curated |
| `company_uses_technology` | 公司 -> 技术 | extracted |
| `company_offers_product` | 公司 -> 产品 | extracted |
| `company_competes_with_company` | 公司 -> 公司 | extracted |
| `company_has_customer` | 公司 -> 具名客户公司 | extracted/curated |
| `company_targets_customer_segment` | 公司 -> 客户群 | extracted |
| `company_raised_funding` | 公司 -> 融资事件 | authoritative |
| `funding_event_has_investor` | 融资事件 -> 投资方 | authoritative |
| `concept_contains_concept` | 概念 -> 概念 | curated |
| `concept_related_to_concept` | 概念 -> 概念 | curated |

新增谓词必须对应明确查询或 UI，不允许为单篇报告临时增加类型。“报告相关报告”“公司相关公司”属于派生排序，不进入注册表。

### 相似公司不是事实关系

“相似公司”由独立的 `company-similarity/` 领域在查询时动态计算，不写入
`content_relation_assertions`，也不显示在“关联内容”分组中。首版评分维度为：

- 行业与细分领域：50%
- 产品与技术文本特征：25%
- 商业模式文本特征：15%
- 公司阶段：10%

候选采用质量门禁：

- 共享同一细分领域时可以进入评分；
- 仅共享一级行业时，必须同时重合至少两个有效产品/技术词；
- 双方都有分类但一级行业不同，禁止仅凭通用文本词或相同公司阶段推荐；
- 分类缺失时，只有产品/技术和商业模式同时达到强重合才允许兜底推荐。

目标公司的结构化资料不足时返回 `insufficient_data` 和待补字段；资料充足但没有
达到阈值的公司时返回 `no_matches`，两者不得在 UI 中混为“暂无结果”。每项必须
返回各维度分数和可展示原因。来源、雷达候选、未发布条目和目标公司自身不得进入
候选集。

内部 `score` 仅用于候选排序和阈值判断，不直接作为页面百分比。页面展示
`matchPercent`：按照共同细分领域、有效产品词、商业模式证据和公司阶段重新校准，
并按 5% 取整，避免把启发式排序分伪装成统计概率。同时返回 `matchLevel`：
`high`、`strong`、`medium`、`exploratory`。普通详情页只展示
`matchPercent >= 60` 的候选，并采用仅含公司名称的紧凑列表；原因、等级和百分比
保留在 API 数据中，不占用详情页空间。

## 存储设计

新增 Postgres 表：

```text
content_relation_nodes
content_relation_node_aliases
content_relation_assertions
content_relation_evidence
content_relation_candidates
content_relation_projection_runs
content_relation_projection_tasks
```

关键约束和索引：

- nodes：唯一 `(canonical_ref_type, canonical_ref_id)`；canonical ref 为空时唯一 `(display_type, normalized_key)`。
- aliases：索引 `(normalized_alias, node_id)`。
- assertions：唯一 owner/projector/逻辑关系身份；索引 subject、object、predicate、owner、acceptance/lifecycle。
- evidence：索引 assertion、source、entry。
- candidates：索引 status、candidate type、updated time。
- projection runs：唯一 `(owner_type, owner_id, projector_key, source_revision)`。
- projection tasks：唯一 active `(owner_type, owner_id, projector_key, source_revision)`，索引 status 和 next attempt time。

Store 只负责 SQL。事务通过 `withTransaction`；服务通过 `deps` 接收 repository、AI、logger、audit、event bus 和 config。

长证据和完整模型 trace 不放入节点 JSONB；继续引用 Source、Entry content 或 job result object。

## 投影与更新流程

### 确定性领域投影

建议模块：

```text
content-relation/
  model/
    relation-node-model.js
    relation-assertion-model.js
    relation-predicate-registry.js
  projectors/
    person-company-relation-projector.js
    company-industry-relation-projector.js
    industry-paper-relation-projector.js
    us-funding-relation-projector.js
  extraction/
  resolution/
  review/
  query/
  migration/
routes/content-relation-routes.js
storage/postgres/content-relation/
frontend/content-relation-*
```

每个 projector 是纯映射或注入依赖的单职责服务：

```text
读取 owner 当前 revision
-> 构建 canonical nodes
-> 构建 assertions/evidence
-> schema 与 predicate 校验
-> 事务替换该 owner + projector 的旧投影
-> 写 projection run
```

替换边界只能是相同 `owner + projector`，不能删除其他来源的断言。

### 可靠触发

发布、更新、删除和融资 canonical bundle 变更后：

1. 在领域写事务中写入 `content_relation_projection_tasks`。
2. 事务完成后通过 EventBus 唤醒 worker。
3. worker 从持久化任务读取 owner revision 并执行 projector。
4. reconciliation 扫描 owner revision 与 projection run，补偿漏发、失败和重启。

投影任务使用显式状态机 `pending -> running -> completed/failed/dead_letter`，失败通过统一 retry policy 设置 `next_attempt_at`，同一 owner 和 projector 只保留一个任务。reconciliation 只恢复缺失或早于 owner 更新时间的投影；同一源修订的 dead-letter 不会被定时扫描无限复活。不能只在 HTTP 路由里同步重建，也不把关系投影状态混入通用长任务结果。

投影失败不回滚已经发布的 Entry，但必须记录任务失败、日志和审计，并支持重试。

### AI 证据抽取

AI 抽取 Pipeline：

```text
准备材料
-> 选择允许的 relation schema
-> 结构化模型抽取
-> schema normalizer
-> 实体解析
-> 证据校验
-> 关系质量策略
-> auto accepted assertion 或 pending candidate
```

模型只输出注册表允许的对象。外部 API 和模型调用使用统一 `withRetry`；失败返回 `Result`。

## 查询与聚合

`relation-query-service` 提供：

- 按 canonical ref 读取直接出边和入边。
- 按谓词、可信层级、审核状态和时间过滤。
- 返回聚合证据摘要和“被哪些内容提及”。
- 为研究报告图谱生成最多两跳的图 payload。
- 实体关系单页最多 100 条；图查询最多 100 个节点、200 条边，二跳扩展最多 20 个一跳 canonical 节点。
- 记录 entity、graph 和 report match 查询的有界延迟样本，通过管理员 metrics API 返回 P50/P95/P99。

聚合规则：

1. `authoritative` 优先于 `curated`，后者优先于 `extracted`。
2. `retracted/stale` assertion 和 `rejected` candidate 不进入默认结果。
3. 多个 auto accepted/manual confirmed 断言增加来源覆盖，不互相覆盖。
4. 有有效时间冲突时标记 `conflicted`，不静默选择最新文本。

## API

新增 `/api/content-relations`：

```text
GET  /api/content-relations/entity
GET  /api/content-relations/report-matches
GET  /api/content-relations/metrics
GET  /api/content-relations/quality
GET  /api/content-relations/candidates
POST /api/content-relations/candidates/review
POST /api/content-relations/rebuild
POST /api/content-relations/sources/status
POST /api/content-relations/extract
```

实体通过 `refType/refId` 或 node ID 查询；不允许只用模糊名称写入。列表必须分页；普通详情只允许一跳，图查询最多两跳。

旧 `/api/research-graph/*` 在迁移期由 adapter 读取新服务，完成切换后删除。

`/api/research-graph/report` 已优先使用统一关系层的一跳/二跳局部图；新关系为空时迁移期仍回退旧图谱。`npm run content-relations:audit-migration` 输出旧新节点、边、报告覆盖、证据覆盖、canonical 重复和旧表最近写入；只有 `--assert-ready` 全部门禁通过后才能停止旧写入。审计和回填 dry-run 不执行 schema 变更，schema 只由部署阶段创建。

生产回填必须在远端已部署版本上运行，并显式传入当时的完整 `origin/main` commit：

```bash
npm run content-relations:backfill -- --execute --expected-commit <40位origin/main提交>
```

脚本会核对 `.deployment-version.json` 的 `ref=main` 且 `commit` 精确匹配；否则拒绝写入投影任务。

## 前端契约

关联面板只展示直接出边和入边，以及管理员审核入口。公司特征推荐统一由 `company-similarity/` 展示，不进入事实关联面板，也不计入关系数量。每条事实关系返回目标内容、方向、可信层级、证据计数、关系原因和审核状态。

普通条目详情只展示关系列表，不渲染局部关系图。独立图查询继续供行业主页和研究报告等图谱场景使用；Cytoscape renderer 只负责布局和交互，不解析 Entry sections，也不决定关系可信度。

审核台展示原始证据、实体解析候选、模型理由、版本及冲突。确认操作只提交 candidate ID 和当前 revision，服务端重新读取 snapshot。

外部网页、上传材料和 Source 记录只进入 `content_relation_evidence`，不创建关系节点或“共同来源”关联。中文/US 融资雷达候选只属于发现工作流；候选正式发布成 canonical Entry/US Company 后，才能以正式实体进入关系层。predicate registry、仓储查询和 schema cleanup 会共同拒绝或清理 `source`、`radar_candidate`、`financing_radar_candidate`、`us_radar_candidate`。

## 迁移

迁移不长期双写两套权威模型：

1. 创建新表、registry、repository 和 query service。
2. 投影 Entry—Source、人物—公司、公司—行业、论文—报告和 US funding。
3. 用新 extractor 回填行业报告并做实体对齐。
4. 将 `config/research-graph-knowledge.json` 导入 curated assertions，后续审核写 Postgres。
5. 建立旧 API adapter，对比节点数、解析率、重复率、证据覆盖和详情结果。
6. 将行业详情、目录和公司详情切到统一 API。
7. 停止写入 `research_graph_*`，保留只读观察期。
8. 观察通过后归档旧 extractor、配置写入和旧表。

旧 metric 节点只迁移为历史 mention。后续 `MetricObservation` 至少包含指标名、值、单位、日期、地区、口径和来源。

## 质量、权限和失效

观测 canonical 对齐率、未解析比例、重复率、证据覆盖、候选处理时长、stale projection、projector 失败率、API P50/P95 及各谓词确认/拒绝/冲突率。生产流量积累足够样本后执行：

```bash
npm run content-relations:audit-performance -- --assert-ready --minimum-samples 30 --maximum-p95-ms 1000
```

验收默认覆盖 `entity`、`graph`、`report_matches`，同时要求失败率不超过 2%；内部 worker token 只获得该只读 metrics 接口权限，不获得关系重建和候选审核权限。

普通用户只读 auto accepted/manual confirmed assertion 和脱敏证据计数；管理员可查看完整关系证据、pending/rejected candidate、stale assertion 与模型 trace。Source 权限高于关系展示：在独立 Source ACL 建立前，关系查询默认闭合，非管理员响应不返回 `sourceId`、Entry 证据定位、URL、原文引用、section 或扩展 data，只返回 `evidenceCount` 和 `evidenceRedacted`。后续引入来源级权限时，只能在这一策略边界内按来源逐条放行，不能由前端参数决定。

- Entry 删除后 canonical node 标记 inactive，owner assertions 设为 retracted。
- 其他来源对该 Entry 的提及保留，但目标显示已归档或删除。
- Entry 恢复时按 canonical ref 复用节点。
- owner revision 改变时只替换相同 projector 的输出。
- extractor 升级通过显式回填重建，不静默改写历史关系。
- 来源删除或权限变化会使 evidence 失效并触发 assertion 重评估。

来源 evidence 使用独立 lifecycle；最后一条有效证据失效时 assertion 标记为由来源失效撤回，来源恢复时只恢复带该标记且重新拥有有效证据的 assertion，不会复活人工撤销关系。extractor version 是 source revision 和 reconciliation 条件的一部分。

日志使用注入 logger，缓存使用统一 `Cache`，审计使用 audited service/decorator。`content-relation/` 不写 SQL，`server.mjs` 只做装配。
