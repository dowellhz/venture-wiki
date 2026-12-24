---
Author: "@codex"
Created: 2026-07-31
Updated: 2026-07-31
Status: Draft
---

# EWIP: 内容关联网络与自动补链闭环

## 实施进度

- Phase B 已完成：招股书—公司、融资速递—公司/融资事件、报告—结构化行业分类进入权威投影。
- Phase C 服务端部分已完成：predicate registry 已返回关系类别、查询分组和按关系类型的展示策略。
- Phase D 基础链路已完成：稳定 Entry ID 多通道召回、RRF 融合、受约束 AI Planner、双端引文
  校验、双端 revision 校验、候选自动审核、人工专属矛盾候选、独立持久化任务和目标更新 fan-out。
- Phase D 可靠性链路已完成：Planner 及目标更新 fan-out 只在 Entry 搜索索引成功后入队；
  管理员可用 `mode=connections` 定点重跑；质量快照分别展示 task backlog 和
  `completed/deferred/failed` projection run。
- Phase D 灰度控制面已完成：只读预览仅选择已发布 Markdown 行业报告，近期与内容孤立交叉
  优先；执行批次上限 20 篇，要求精确线上 `main` 提交，并逐篇记录 accepted、no-op、
  rejected、stale、manual-review、deferred 和 failure，单篇失败不终止整批。
- 搜索索引未就绪或召回通道异常时记录 `deferred`，保留已有正式连接，由 reconciliation 补跑。
- Phase C 已补齐每组独立分页、单条已授权证据解释和冲突关系显式标记。
- Phase E 代码已完成：Wiki Lint 读取正式关系、候选和节点生命周期快照，内部关系命令替代
  标题包含、正文关键词和外部检索补链。
- Phase F 代码已完成：中美相似公司、公司相关研究、报告后续阅读和同主题融资速递使用
  版本化 recommendation generation；查询只读当前代，后台原子生成，失败保留上一代。
- 尚未完成：生产 Phase D canary、Phase E 影子结果确认和 Phase F 小批回填。

## 摘要

Enterprise Wiki 已经具备统一事实关系层、公司相似度推荐、行业研究图谱、向量检索和
Wiki Lint，但这些能力尚未形成完整的“内容关联网络”：

- 公司、人物、行业、融资事件等事实关系已经进入 `content-relation`。
- 相似公司有独立推荐服务和按语料版本隔离的 30 分钟进程内缓存，但进程重启、缓存淘汰后仍会
  重新计算；它不是事实关系，也不应写成永不失效的事实边。
- 行业报告之间仍主要按共享主题、技术、标准和来源推导，缺少明确的内容语义。
- 公司与行业文档之间只有部分 AI “提及公司”关系，招股书已有稳定
  `companyEntryId` 却没有确定性投影，周融资速递已有稳定公司链接却没有进入关系层。
- Wiki Lint 的 `missing_xref` 和 `orphan_entry` 仍按正文关键词和标题包含关系判断，
  没有读取实际关系断言。
- 前端统一要求至少两条独立证据，导致一些已经存在的权威关系和单页可证明关系被隐藏。

本提案不新增第三套关系权威存储，也不把所有“看起来相似”的内容写成事实边。最终方案是：

1. 继续以 `content-relation` 作为唯一关系权威读模型。
2. 在同一模型内明确区分“领域事实关系”“编辑性内容连接”“派生推荐”。
3. 优先补齐招股书—公司、融资速递—公司、报告—行业等可确定投影。
4. 对报告—报告、报告—公司等非确定关系使用“候选检索 + AI 内容审计 + 结构化校验”，
   AI 只能从现有稳定 ID 候选中选择，不能创造目标。
5. 用实际关系数据重写孤立条目、缺少交叉引用、断链和过期连接审计。
6. 关系生成失败不阻断正文发布；已发布内容保留，关系任务异步重试。
7. 相似公司、同业报告等推荐由后台增量生成并物化保存；页面刷新只读取结果，不同步重算。

## 决策

### 采用

- 复用现有 `content_relation_nodes`、`content_relation_assertions`、
  `content_relation_evidence`、`content_relation_candidates`、
  `content_relation_projection_tasks` 和 projection run。
- 通过 predicate registry 声明关系类别、类型约束、证据政策、展示政策和生命周期政策。
- 确定性关系由 projector 自动投影。
- 编辑性内容连接由独立 planner 生成，最多选择少量高价值连接。
- 宽泛的同业、相似、共享关键词关系保持推荐语义，不持久化为事实断言；推荐结果允许进入
  可失效、可重建的物化读模型。
- 详情页把“主体关系”“相关内容”“被哪些内容覆盖”“相似公司”分开呈现。

### 不采用

- 不新增 `content_connections` 或另一套图数据库。
- 不把正文中每一次名称出现都当成内容连接。
- 不把共享两个主题、关键词重合或向量相近直接写成正式关系。
- 不要求每个条目必须强行关联至少一个目标。
- 不让 AI 输出任意标题后再按名称模糊解析。
- 不用一个全局证据数量门槛决定所有关系能否展示。
- 不把 Source、上传文件、雷达候选作为知识节点；它们继续作为证据或工作流对象。

## 当前实现审计

### 1. 统一事实关系层已经可复用

当前 `content-relation/` 已实现：

- canonical node 和 concept node 的稳定 ID。
- owner、projector、source revision 维度的幂等 assertion。
- assertion 证据、多 owner 聚合、冲突极性和可信层级。
- 候选状态机、自动审核、人工确认和审计。
- 持久化 projection task、重试、死信和 reconciliation。
- 按 canonical ref 查询出边、入边和两跳图。
- Entry 发布、更新和删除后的异步刷新。

现有存储已经包含新方案需要的大部分字段：

```text
RelationAssertion
├── ownerType / ownerId / projectorKey
├── sourceRevision
├── trustTier / acceptanceMode / lifecycleStatus
├── confidence / validFrom / validTo / scopeKey
└── data JSONB

RelationEvidence
├── sourceId / entryId / section / url / quote
├── contentHash / sourceStrength / lifecycleStatus
└── data JSONB
```

因此正式关系首阶段无需新表。连接理由、目标修订、锚点栏目、planner 版本和候选信号可以先放在
assertion `data` 中，证据继续使用现有 evidence 表。

### 2. 当前事实关系目录

现有 predicate 已覆盖：

| 关系 | 当前来源 | 当前状态 |
| --- | --- | --- |
| 人物现任/曾任/创立/关联公司 | 结构化人物和公司模型 | 已确定性投影 |
| 公司属于行业 | 公司目录结构化分类 | 已确定性投影 |
| 公司采用技术、提供产品 | AI 抽取 | 候选审核 |
| 公司竞争、客户、客户群 | AI 抽取 | 候选审核 |
| 公司完成融资、融资事件投资方 | US canonical funding | 已确定性投影 |
| 报告解读论文 | canonical paper record | 已确定性投影 |
| 报告讨论主题、技术、标准 | AI 抽取 | 候选审核 |
| 报告提及公司 | AI 抽取 + 公司精确唯一解析 | 候选审核 |

这些关系是领域事实或内容中的明确陈述，应该继续保留。

### 3. 相似公司不是事实关系

`company-similarity/` 已按行业、产品技术、商业模式和阶段计算候选，并有行业冲突门禁、
原因解释和展示阈值。它解决的是“还可以看哪家公司”，不是“这两家公司存在什么事实关系”。
当前 `versioned-similarity-cache` 已按 `corpusVersion` 和查询参数复用语料及排序结果，默认
TTL 为 30 分钟；同一进程内的普通页面刷新通常会命中缓存。它仍有两个缺口：

- 进程重启或缓存淘汰后会冷启动重算。
- 语料版本整体变化时，大量主体可能在后续访问时被动重算。

因此：

- `company_competes_with_company` 是有来源支持的事实关系。
- `similar company` 是随语料和算法变化的推荐结果。
- 两者不得合并到同一 predicate，也不得共用同一展示标签。
- 推荐结果应由后台任务提前计算并持久化；持久化解决复用和计算成本问题，不改变其推荐语义。

### 4. 行业文件之间仍有一套旧派生关系

`report/research-graph-industry-service.js` 仍会根据报告共享的主题、技术、标准和来源，
在至少共享两个节点时生成 `report_related_report`。该边只有 `sharedCount`，没有明确说明：

- 是补充、更新、比较还是应用关系；
- 哪一份内容是主页面；
- 为什么用户应该从 A 跳到 B；
- 当两份报告内容变化后关系是否仍成立。

这类结果可以作为候选检索信号或图谱布局信号，但不能直接升级为编辑性内容连接。

### 5. 公司与行业文档的关系不完整

当前缺口分为三类：

1. **已经有稳定 ID，但没有投影**
   - 招股书解读在 `researchPlan.companyEntryId` 和 `data.companyEntryId` 保存目标公司。
   - 周融资速递的 digest event 保存 `entryId`、`publishedUsCompanyId` 等稳定目标。
   - 这些关系不需要 AI，应该确定性投影。

2. **已经抽取，但产品侧可能不可见**
   - `report_mentions_company` 可以精确对齐现有中文公司 Entry。
   - AI 自动审核对非高风险谓词允许一条可核验证据。
   - 前端却统一要求至少两条证据且至少两个来源覆盖维度之一达到 2。
   - 单篇报告中的明确提及通常只有一个 owner 和一个 entry，因此会被隐藏。

3. **只有宽泛同业相关性**
   - 公司和报告可能属于同一行业，但报告未实际讨论该公司。
   - 如果把“同一行业”展开成所有公司—报告边，会产生稠密噪声图。
   - 这类结果应先作为“相关研究”推荐，只有通过内容审计确认报告对该公司具有明确解释价值，
     才升级为少量编辑性连接。

### 6. Wiki Lint 没有读取实际关系

当前：

- `detectRelationGaps()` 通过正文是否出现“行业、赛道、融资、创始人”等词判断缺口。
- `computeOrphanEntryFindings()` 通过其他正文是否包含条目标题判断孤立。
- 两类 finding 默认建议 `web_research`。
- `cross_page_contradiction` 实际判断的是公司条目与来源之间的冲突，并非页面 A 与页面 B
  的跨页矛盾。

因此现有 lint 可能同时产生：

- 已有正式关系但正文没出现关键词的假阳性；
- 正文碰巧出现同名文本但没有正式关系的假阴性；
- 应执行内部补链却触发外部网页研究的错误修复路径。

### 7. 生命周期仍有入边断链风险

Entry 删除时，当前流程会：

- retract 被删除 Entry 作为 owner 的 assertions；
- 将该 Entry 对应 node 标记为 inactive；
- 取消它自己的待执行关系任务。

但其他 owner 指向该 node 的入边不会立即重写或 retract，实体查询也没有默认排除 inactive
subject/object。新方案必须补齐：

- 默认查询不返回 inactive target；
- 生成 `broken_connection` finding；
- Entry 合并或重命名时按 canonical ID 重写或保留 redirect；
- 目标内容更新时检查依赖该目标修订的编辑性连接。

## 目标

- 公司详情能看到真正讨论、分析或覆盖该公司的行业报告、论文解读、招股书解读和融资速递。
- 行业文档能看到明确涉及的公司、人物、行业、技术、论文、融资事件及其他文档。
- 人物能反查任职公司和明确提及该人物的内容。
- 融资速递能反查覆盖的公司和 canonical funding event。
- 报告之间不再只显示无语义的“相关”，而能区分补充、更新、比较、应用和矛盾。
- 新条目发布后自动发现可关联内容，失败后自动重试，不进入固定人工审核。
- Lint 基于真实关系断言和候选判断孤立、缺链、断链和过期。
- 所有关系都能解释来源、生成方式和当前 revision。

## 非目标

- 不在本提案中把 Meeting Sum 报告强制转成 Wiki Entry。
- 不把法律文档、网页语料、上传文件和雷达候选直接变成知识图节点。
- 不在第一阶段实现任意深度图遍历或全局图编辑器。
- 不自动合并实体或删除重复页面。
- 不以“关系覆盖率 100%”为发布门禁。
- 不因关系 planner、向量服务或 AI 服务不可用而阻断正文发布。

## 领域模型

### 1. 三层关系语义

```text
领域主数据 / 已发布内容
          |
          +-------------------------------+
          |                               |
          v                               v
  事实关系 Projector              内容连接 Planner
  canonical / extracted           candidate-limited AI audit
          |                               |
          +---------------+---------------+
                          v
             content_relation_assertions
                          |
          +---------------+----------------+
          |                                |
          v                                v
    事实关系查询                     编辑性内容连接查询

派生推荐（相似公司、同业报告、共享主题）
后台计算并写入版本化物化读模型
页面只读，不写 assertion
```

#### A. 领域事实关系

回答“现实世界或内容中明确发生了什么”：

- 人物创立公司。
- 公司属于某行业。
- 报告明确提及公司。
- 招股书解读分析某公司。
- 速递覆盖某融资事件。

事实关系必须有领域记录或可核验 quote。

#### B. 编辑性内容连接

回答“为什么读完 A 之后值得继续看 B”：

- A 补充 B。
- A 更新 B。
- A 比较 B。
- A 把 B 的技术应用到另一场景。
- A 与 B 存在需要提示的矛盾。

编辑性连接是可重建的内容导航判断，不等于外部世界事实，但仍必须保存选择理由、
来源和 revision。

#### C. 派生推荐

回答“还有哪些内容可能有用”：

- 相似公司。
- 同行业报告。
- 共享技术或产品的公司。
- 向量语义相近文档。

派生推荐只用于候选召回和查询排序，不持久化为 assertion。计算结果可以长期保存在独立的
版本化物化读模型中，页面查询不得触发全量或单主体同步重算。用户反馈可以进入独立反馈表，
触发对应推荐重新生成，但不能改变事实关系。

“不写 assertion”和“不保存结果”是两件事：

- assertion 表达经过证据政策确认的事实或编辑性连接，具有关系权威语义。
- recommendation result 表达某个算法版本在一组内容 revision 上的排序快照，可以复用，
  也必须能在输入变化后失效和重建。
- 旧推荐 generation 可按保留策略用于审计和效果对比，但不能冒充当前结果。

### 2. predicate registry 扩展

每个 predicate 增加以下契约字段：

```js
{
  relationClass: "fact" | "editorial",
  subjectTypes: [],
  objectTypes: [],
  trustTiers: [],
  allowsAiExtraction: false,
  allowsPlannerSelection: false,
  autoAcceptPolicy: "domain_record" | "exact_quote" | "content_audit" | "manual",
  publicVisibilityPolicy: "domain_record" | "single_exact_quote" | "independent_sources",
  queryGroup: "entity_fact" | "related_content" | "incoming_content",
  lifecyclePolicy: "owner_revision" | "owner_and_target_revision",
  symmetric: false,
  label: "",
  inverseLabel: ""
}
```

`relationClass` 和策略以代码注册表为权威，不新增数据库列。repository 查询接收由 service
从注册表生成的 predicate 列表，避免在 SQL 中维护第二份分类。

### 3. assertion data 约定

编辑性连接复用现有 assertion，`data` 固定为：

```js
{
  relationClass: "editorial",
  reason: "为什么 A 与 B 值得连接",
  anchorSection: "A 中最相关的栏目",
  targetAnchorSection: "B 中最相关的栏目",
  sourceEntryRevision: "hash",
  targetEntryRevision: "hash",
  plannerVersion: "content_connection_v1",
  selectionMethod: "deterministic|ai_content_audit",
  candidateSignals: [
    "shared_industry",
    "shared_technology",
    "explicit_entity",
    "vector"
  ]
}
```

事实关系仍保存事实特有 data，不强制使用这组字段。

### 4. 节点类型

沿用现有 canonical node：

| 内容/实体 | displayType | canonicalRef |
| --- | --- | --- |
| 中文公司 | `company` | `wiki_entry:<id>` |
| US/海外公司 | `company` | `us_company:<id>` |
| 人物 | `person` | `wiki_entry:<id>` |
| 普通行业研究、论文解读、招股书解读 | `report` | `wiki_entry:<id>` |
| 投融资速递 | `brief` | `wiki_entry:<id>` |
| 行业分类 | `industry` | concept node |
| 技术、产品、主题、标准 | 现有 concept type | concept node |
| 论文 | `paper` | `industry_paper:<id>` |
| 融资事件 | `funding_event` | canonical funding ref |
| 投资方 | `investor` | canonical investor ref |

报告子类型继续由 Entry `researchTemplate` 和 node data 表达，不为每一种模板创建新的
displayType。

Meeting Sum 当前是独立 report repository，不是 `wiki_entries`，暂不创建 node。如果以后
提供“发布到知识库”命令，必须先形成 canonical Wiki Entry 和稳定公司 ID，再进入同一投影链路。

## 关系目录

### P0：确定性关系

这些关系有稳定结构化 ID，可以自动接受。

| Predicate | 主体 → 客体 | 数据来源 | 说明 |
| --- | --- | --- | --- |
| `report_profiles_company` | 报告 → 公司 | 招股书 `companyEntryId` | 比 `report_mentions_company` 更强 |
| `brief_covers_company` | 速递 → 公司 | digest event `entryId` / `publishedUsCompanyId` | 支持中外公司 |
| `brief_summarizes_funding_event` | 速递 → 融资事件 | canonical event ID | 仅 ID 存在时 |
| `brief_covers_industry` | 速递 → 行业 | digest 行业映射到现有 taxonomy ID | 无法唯一映射时不投影 |
| `report_covers_industry` | 报告 → 行业 | 结构化研究计划中的 taxonomy ID | 需要生成流程先保存分类 |

`report_covers_industry` 不允许从标题正则直接生成。首版输入优先级：

1. 已保存的研究计划结构化行业 ID。
2. 报告生成流程保存的 taxonomy classification。
3. 历史报告由受约束 AI 分类到现有 taxonomy ID，此时按 extracted relation 处理，不伪装成
   确定性领域记录。
4. 无法唯一分类则不生成。

`brief_covers_industry` 同样不能直接把 digest 中任意行业字符串创建成新 concept。只有能唯一
映射到现有 taxonomy ID 的值才进入正式关系；其他值保留在速递数据中等待分类治理。

### P1A：明确内容事实

| Predicate | 主体 → 客体 | 接受条件 |
| --- | --- | --- |
| `report_mentions_company` | 报告 → 公司 | 公司稳定 ID + 原文精确 quote |
| `report_mentions_person` | 报告 → 人物 | 人物稳定 ID + 原文精确 quote |
| `report_analyzes_funding_event` | 报告 → 融资事件 | canonical event ID + 明确分析证据 |
| `report_mentions_technology` | 报告 → 技术 | 现有逻辑 |
| `report_mentions_standard` | 报告 → 标准 | 现有逻辑 |
| `report_discusses_topic` | 报告 → 主题 | 现有逻辑 |

人物、融资和公司都不得只按名称取第一条。无法唯一对齐时保存 unresolved candidate，
不创建正式断言。

公司解析可以指向已发布中文 `wiki_entry` 或 canonical `us_company`，但不能指向任何雷达候选，
也不能因为英文名称相似而在中文库和 US 库之间自动创建、转交或合并实体。

### P1B：编辑性内容连接

| Predicate | 主体 → 客体 | 语义 |
| --- | --- | --- |
| `content_supplements_content` | 内容 → 内容 | B 提供 A 未覆盖的重要补充 |
| `content_updates_content` | 新内容 → 旧内容 | 新内容更新旧内容的时间性信息 |
| `content_compares_with_content` | 内容 → 内容 | A 对 B 的对象、路线或结果做实质比较 |
| `content_applies_content` | 内容 → 内容 | A 把 B 的方法、结论用于具体场景 |
| `content_contradicts_content` | 内容 → 内容 | 两页有明确不可同时成立的主张 |
| `content_explains_content` | 内容 → 内容 | A 为理解 B 提供直接上下文 |
| `report_contextualizes_company` | 报告 → 公司 | 报告虽非公司专文，但对该公司的市场或技术有直接解释价值 |

这些谓词不是宽泛 `related`。每条都必须保存 reason 和两侧 revision。

`content_compares_with_content` 不设置 symmetric。A 明确比较 B，并不表示 B 的正文也比较 A；
反向展示使用“被比较内容”即可。

`content_contradicts_content` 默认只生成高风险候选和 lint finding，不由普通 planner 自动公开
接受。系统可以自动保留冲突证据、安排定向复审，但页面合并、正文修订和公开矛盾标签需要
通过专门的冲突策略。

`report_contextualizes_company` 只有在报告内容实际解释公司的具体市场、技术、产品或事件时才能
成立；“公司属于该行业”本身只够进入推荐候选，不足以写正式连接。

### P2：版本化物化推荐

以下关系不写 assertion：

| 推荐 | 召回信号 | 展示位置 |
| --- | --- | --- |
| 相似公司 | 现有公司相似度服务 | “相似公司” |
| 公司相关行业研究 | 公司行业 + 报告行业 + 技术/产品交集 | “相关研究” |
| 报告候选阅读 | 共享实体、行业、技术、向量相似 | planner 候选或“更多研究” |
| 同融资主题速递 | 时间窗、行业、轮次 | “相关速递” |

公司属于一个行业时，不把该行业全部报告永久连到公司。后台最多物化少量高价值候选，
并明确标记为推荐，而不是已确认关系。

推荐链路采用“变更触发生成，查询只读”：

```text
Entry / canonical record / taxonomy / feedback 发生变化
                         |
                         v
              RecommendationTask（去重）
                         |
                         v
        读取候选语料并计算一个完整 generation
                         |
                         v
       原子激活新 generation，旧 generation 失效
                         |
                         v
             页面/API 只读取当前物化结果
```

以下变化触发定向重建，而不是等待用户刷新：

- 主体 revision、候选 revision 或 active 状态变化。
- 公司行业、产品、技术、阶段等相似度输入变化。
- taxonomy 或候选召回语料版本变化。
- 推荐算法、校准规则或展示阈值版本变化。
- 人工反馈 revision 变化。

大范围语料变化先通过反向索引找受影响主体并分批入队；只有算法大版本切换才允许全量重建。
请求路径发现当前 generation 缺失或过期时，只记录一次去重任务并返回空结果，或在配置的短暂
宽限期内返回明确标记 `stale` 的上一代结果，禁止在 HTTP 请求内同步计算。推荐 worker 失败时
保留上一代结果、失败原因和重试入口，不影响正文发布。

## 不同内容还能如何关联

### 公司

- 现任和历史人物。
- 所属行业。
- 明确使用的技术、产品、客户、竞品。
- canonical 融资事件和投资方。
- 招股书解读。
- 明确提及或分析该公司的行业报告。
- 覆盖该公司的融资速递。
- 后台物化推荐的同行和相关行业研究。

### 人物

- 当前、历史任职和创立公司。
- 明确提及该人物的招股书、公司报告和行业报告。
- 人物参与的融资事件或投资机构只在存在 canonical 身份和明确角色时建立。
- 不从同名、引语署名或单一网页正则生成关系。

### 行业研究

- 覆盖的行业、主题、技术、标准和公司。
- 引用或解读的论文。
- 补充、更新、比较、应用或矛盾的其他报告。
- 对某公司的直接上下文价值。
- 与融资速递的关系只在速递包含同一 canonical 公司/事件且内容审计确认有阅读价值时建立；
  否则仅作为推荐。

### 论文解读

- canonical 论文。
- 论文涉及的技术、标准和主题。
- 明确讨论的公司或产品。
- 后续应用、比较或更新该论文结论的行业报告。
- 不把“引用同一论文”自动等同于两篇解读互相关联。

### 招股书解读

- 被分析公司，使用稳定 `companyEntryId` 自动投影。
- 公司人物、行业、融资事件等关系继续通过报告事实抽取表达。
- 与普通行业研究、技术研究、论文解读之间可以建立补充或解释关系。
- 招股书中的匿名客户/供应商不得因此创建实名实体关系。

### 投融资速递和趋势报告

- 覆盖的公司。
- canonical 融资事件。
- 事件对应投资方。
- 结构化行业分组。
- 后续趋势报告更新前一期报告时建立 `content_updates_content`。
- 正文里链接过公司但没有稳定 ID 的项目不进入正式关系。

### Meeting Sum

当前只保存独立报告和 PDF，不是 Wiki Entry：

- 可以使用公司 Entry 作为研究上下文。
- 会议材料和网页只作为证据。
- 未发布到 Wiki 前不进入内容关系层。
- 后续若增加发布能力，应保存 `companyEntryId`，再投影“会议研究报告 → 公司”。

### Source、网页语料、上传文件和法律文件

- Source 和网页语料只作为 evidence/provenance。
- 法律文档继续使用独立法律检索模型。
- 只有生成并发布为正式 Wiki Entry 的分析报告，才成为内容关系节点。

## 候选召回设计

### 1. 独立候选服务

新增：

```text
content-relation/
  content-connection-candidate-service.js
  content-connection-planner-service.js
  content-connection-normalizer.js
  content-connection-visibility-policy.js
  projectors/
    prospectus-company-relation-projector.js
    weekly-brief-relation-projector.js
    report-industry-relation-projector.js
```

候选服务通过 deps 接收：

- content relation query service；
- Entry repository；
- vector candidate repository；
- taxonomy/category reader；
- logger、audit、config。

不复用面向左侧搜索 UI 的 `wiki-search-service`。当前 UI 搜索会按 company name hydration，
而内容连接必须直接使用 `wiki_chunks.metadata.entryId` 稳定 ID。

### 2. 召回通道

每个新建或更新 Entry 并行召回：

1. 已有 canonical 事实关系相邻节点。
2. 显式共享公司、人物、论文、融资事件。
3. 共享行业、技术、产品和标准。
4. Entry search document 向量相近结果。
5. 同系列和时间相邻内容，例如周报与前一期周报。

每个通道返回：

```js
{
  entryId,
  title,
  type,
  researchTemplate,
  sourceRevision,
  retrievalSignals: [],
  snippets: [],
  structuredOverlap: {}
}
```

使用 RRF 或等价融合只负责把候选收敛到 10–20 个。召回分数不是正式连接门禁。

### 3. 防止候选爆炸

- 排除自己、草稿、删除条目和无权限目标。
- 相同 canonical target 去重。
- 每个通道有上限。
- 同行业只作为弱召回信号，不能单独进入正式连接。
- 通用词、相同写作模板、相同“风险因素”等栏目名不得作为实质关联。
- planner 每个 owner 最多写 5 条编辑性连接。
- 明确事实关系不占编辑性连接上限。

## AI 内容有效性审计

### 1. AI 不是做关键词打分

AI 输入包含：

- 源 Entry 的标题、类型、研究模板、结构化摘要和相关栏目。
- 最多 10–20 个候选，每个候选使用稳定 `entryId`。
- 两侧相关片段和已存在的事实关系。
- 允许的 connection predicate。

向量召回可以使用压缩后的 `searchDocument`，但最终内容审计不能只看摘要或正文开头。长文档按
标题和语义切块，从全文召回相关 chunk，同时固定带入结论、时间范围和来源边界；每个 quote
必须保存 section、offset 或 content hash。相关 chunk 覆盖不足时返回无连接，不能因为后半段
未进入上下文而默认两页没有关系。

AI 必须阅读实际内容，判断：

- 两份内容是否讨论同一具体对象、技术、事件或结论；
- 连接属于补充、更新、比较、应用、矛盾还是解释；
- 用户从 A 跳到 B 能得到什么新增信息；
- 是否只是同领域、相似措辞、模板重合或泛化背景。

输出：

```json
{
  "connections": [
    {
      "targetEntryId": "existing-id-only",
      "predicate": "content_supplements_content",
      "reason": "具体新增信息",
      "anchorSection": "源栏目",
      "targetAnchorSection": "目标栏目",
      "sourceQuote": "源内容逐字片段",
      "targetQuote": "目标内容逐字片段",
      "confidence": 0.93
    }
  ]
}
```

AI 可以返回空数组。不得为了消除 orphan 强行输出错误连接。

### 2. 服务端校验

normalizer 必须验证：

- target ID 出现在候选白名单中；
- target 当前为已发布且 active；
- 不是自链接；
- predicate 允许该 subject/object 类型组合；
- source quote 和 target quote 分别逐字命中当前 revision；
- reason 不是“内容相关”“同属某领域”等空泛文本；
- 两侧 revision 与模型输入一致；
- 没有重复逻辑边；
- 不超过数量上限。

校验失败的单项丢弃并记录 reason，不回退到名称模糊匹配。

planner 输出先保存为现有 `RelationCandidate`，再由自动审核服务执行上述 snapshot 校验并生成
assertion。即使默认自动接受，也保留候选、模型、理由和审核审计链；planner 不直接绕过候选
状态机写正式边。

模型调用复用统一 `callModelJsonWithRetry`/`withRetry` 和 `Result`，不得在 planner 内另写重试
循环或吞掉异常。

### 3. 自动接受与人工介入

自动接受：

- 确定性 projector 产生的 canonical ID 关系。
- AI 从候选白名单选择、两侧 quote 可验证、类型和 revision 校验通过的非破坏性、非矛盾
  内容连接。
- 精确 quote 证明“报告提及实体”的低风险事实。

自动拒绝或跳过：

- 目标不存在、未发布、已删除或 ID 不在候选集。
- 只有宽泛行业相似。
- quote 无法命中。
- 目标实体有多个可能匹配。
- AI 输出无法归入注册 predicate。

人工介入：

- 实体身份无法唯一判定。
- 两页存在事实矛盾，需要决定是否公开标记或修改哪一方。
- 页面合并、删除或 redirect。
- 连接会暴露当前用户无权访问的目标。

人工介入不阻断正文发布；候选、原因和重试入口必须保留。

## 投影与任务编排

### 1. 任务类型

在现有 worker 增加：

```text
authoritative_entry_v1
ai_relation_extraction_v1
content_connection_planner_v1
```

确定性 projector 仍由 `authoritative_entry_v1` 统一运行。内容连接 planner 使用独立任务，
因为它依赖向量索引和 AI，不应延长权威关系事务。

### 2. 发布时序

```text
Entry 发布/更新
    |
    +--> 提交正文与领域主数据
    |
    +--> enqueue authoritative relation projection
    |
    +--> enqueue entry search index
    |
    +--> search index 完成事件
             |
             +--> enqueue content connection planner
```

planner 应等待 source Entry 的 search document/index 就绪。若向量服务不可用，仍可使用结构化
事实召回；如果没有足够候选，记录 no-op 并稍后 reconciliation。

### 3. target revision 失效

编辑性连接依赖两侧内容：

- source 更新：现有 owner revision 替换机制重建该 owner 的连接。
- target 更新：查询 incoming editorial owner，按上限重新 enqueue。
- 定时 reconciliation 比较 assertion `data.targetEntryRevision` 与当前 target revision。
- target 删除：默认查询立即隐藏 inactive target，并生成 `broken_connection`。
- target 合并：高风险 merge 由人工确认，确认后重写 canonical target。

目标更新 fan-out 必须有上限和分页，不能在 HTTP 请求内同步遍历所有入边。

### 4. 失败与内容保留

- relation task 失败不回滚已发布 Entry。
- 继续使用现有 retry policy、dead letter 和 reconciliation。
- dead letter 保留 owner、source revision、错误和 planner version。
- 新 revision 到来时允许重新激活旧 dead-letter owner。
- 非阻断 warning 保留在质量面板，不进入发布阻断。

## 查询与产品展示

### 1. 服务端分组

`getEntityRelations()` 增加注册表派生字段：

```js
{
  relationClass: "fact|editorial",
  queryGroup: "entity_fact|related_content|incoming_content",
  visibilityPolicy: "...",
  sourceSubtype: "prospectus_analysis|paper_analysis|weekly_financing|..."
}
```

API 不依赖前端根据 predicate 字符串猜分组。

### 2. API 兼容

- `GET /api/content-relations/entity` 保留现有 `outgoing`、`incoming` 和分页字段，同时增加
  服务端分组与 `displayEligible`。
- `GET /api/content-relations/recommendations` 单独返回同业报告、相关研究等派生推荐，响应必须
  带 `recommendation: true`、组成原因、`algorithmVersion`、`generationId`、
  `generatedAt` 和 `freshness`，不混入 assertion 总数。
- `POST /api/content-relations/rebuild` 增加明确的 `mode=authoritative|extraction|connections`，
  管理员可以只重跑内容连接，不重复执行所有投影。
- 现有 candidate list/review API 继续承载编辑性连接候选，不新增第二个审核台。
- 普通用户没有关系写 API；自动补链由内部 command 和 worker 执行。

### 3. 详情页

```text
主体关系
├── 人物
├── 行业
├── 技术、产品、客户与竞品
└── 融资事件与投资方

相关内容
├── 招股书/论文/行业研究
├── 补充、更新、比较、应用
└── 覆盖该主体的投融资速递

被哪些内容覆盖
└── 入边内容连接

相似公司
└── 独立推荐服务（读取物化结果）
```

“相似公司”继续保持独立，不混入“主体关系”或“相关内容”。

### 4. 展示策略

替换当前全局 `MIN_DISPLAY_EVIDENCE_COUNT = 2`：

| 关系类型 | 公开展示条件 |
| --- | --- |
| canonical `domain_record` | 1 条有效领域记录 |
| 明确提及 | 1 条逐字 quote + 稳定目标 ID |
| 高风险公司事实 | 按 predicate 要求独立来源 |
| 编辑性内容连接 | 两侧 quote + 两侧 revision 校验 |
| 冲突关系 | 明确显示冲突状态，不伪装为普通支持 |
| 派生推荐 | 只显示当前或宽限期内 stale 的物化结果，并显示“推荐”标识 |

展示政策必须由 predicate registry 决定。前端只消费服务端 `displayEligible` 和
`displayReason`，不再自行维护证据阈值。

### 5. 分页和排序

排序优先级：

1. canonical profile/analyze relation。
2. 人工确认的编辑性连接。
3. 自动接受且 quote 可验证的连接。
4. 时间更新关系。
5. 其他事实提及。

每组独立分页。大量融资速递入边不得挤掉人物或行业事实。

## Wiki Lint 重构

### 1. 新规则

| Finding | 数据依据 | 默认动作 |
| --- | --- | --- |
| `isolated_entity` | 实体没有有效事实关系 | 重新投影/实体解析 |
| `orphan_content` | 内容没有有效事实或编辑性连接 | 运行内部 connection planner |
| `missing_xref` | 有强候选但没有显式连接 | `add_content_connection` |
| `broken_connection` | target inactive/删除/无权限 | retract、redirect 或重选 |
| `stale_connection` | source/target revision 不一致 | 重新规划 |
| `cross_page_overlap` | AI 内容审计确认重复 | 选择 canonical；merge 需人工 |
| `cross_page_contradiction` | 两页明确相反主张 | 保留冲突并定点复核 |

目录页、首页和类型索引不计作有效 incoming connection。

### 2. 移除错误逻辑

- 删除以“行业、赛道、融资、创始人”等正文词是否存在判断 `missing_xref` 的逻辑。
- 删除扫描其他正文是否包含 `entry.title` 判断 orphan 的逻辑。
- 内部补链不再默认触发 `web_research`。
- 外部研究只在连接审计暴露真实事实缺口时运行。

### 3. 修复命令

新增结构化候选：

```js
{
  kind: "add_content_connection",
  payload: {
    ownerEntryId,
    targetEntryId,
    predicate,
    sourceRevision,
    targetRevision,
    reason
  },
  autoApply: true
}
```

apply 时重新读取两侧 snapshot。任一 revision 改变则返回冲突并重新 enqueue planner，
不得把旧候选写入新内容。

### 4. 与 Wikova 的取舍

借鉴 Wikova：

- 偶然正文引用与 curated connection 分离。
- 只允许指向 live target。
- 关系使用结构化字段和结构化修复动作。
- orphan/missing xref 读取实际连接数据。
- rename/merge/delete 必须处理入边。

不照搬：

- Wikova 使用泛化 `related` 边，本系统保留有语义的 predicate。
- Wikova 要求每页至少一条 connection，本系统允许真实孤立状态，不强行错连。
- 本系统已有领域事实关系和证据层，不把所有关系降级为 wikilink 字符串。

## 存储与迁移

### 1. 正式关系首阶段无需新表

现有断言、证据、候选和任务表足够。需要补充：

- predicate registry 策略字段。
- repository 的 editorial predicate 查询。
- query mapper 返回服务端派生的关系类别和展示决策。
- 如生产查询证明需要，再为 editorial predicate 集合增加针对性索引。

没有性能证据前不新增冗余 relation class 列。

### 2. 推荐物化读模型

推荐结果不进入 `content_relation_assertions`，后续阶段新增
`content_recommendation_results` 作为可重建读模型，而不是第三套关系权威。建议字段：

```text
ContentRecommendationResult
├── recommendationType
├── subjectRefType / subjectRefId
├── candidateRefType / candidateRefId
├── algorithmVersion / generationId / feedbackRevision
├── subjectRevision / candidateRevision / corpusVersion
├── rank / score / displayPercent
├── reasons JSONB
├── freshnessStatus
└── generatedAt / expiresAt / invalidatedAt
```

同一 `recommendationType + subject + candidate + generationId` 唯一。一个 generation 必须在
同一事务中完成写入并原子激活，避免页面读到半批结果。Store 只负责 SQL 和持久化；
recommendation service 通过 repository 和统一 Unit of Work 写入，不在业务层拼 SQL。

`expiresAt` 是兜底重算时间，不是每次读取续期的滑动 TTL。正常失效以 revision/version 事件为准：

- 主体或候选删除、合并、转为 inactive 时立即撤销对应当前结果。
- 新 generation 成功后原子替换当前 generation。
- 旧 generation 按明确保留期清理，用于回归、审计和回滚，不永久参与线上查询。
- worker 或数据库不可用时保留已生成内容和上一代推荐；超出宽限期后隐藏推荐，不现场计算。

现有 `versioned-similarity-cache` 在迁移期继续作为 L1 缓存和并发合并层；Postgres 物化结果是
跨进程、跨重启的 L2 读模型。两层都必须使用项目统一缓存/Repository 抽象，禁止业务模块新增
裸 `Map`。

### 3. 回填顺序

#### Phase A：基线审计

- 按内容类型统计已发布 Entry 数。
- 统计 active assertion、公开可见 relation 和被前端隐藏 relation。
- 统计有 `companyEntryId` 的招股书数量和缺失投影数量。
- 统计周报事件中稳定公司 ID、US 公司 ID、融资事件 ID 覆盖。
- 统计孤立条目时同时输出“事实孤立”和“内容孤立”。

#### Phase B：确定性回填

- 招股书 → 公司。
- 周融资速递 → 公司。
- 周融资速递 → canonical funding event。
- 报告 → 行业结构化分类。
- 保留现有论文、人物、公司行业和 US funding 投影。

#### Phase C：展示策略切换

- 服务端按 predicate 返回 `displayEligible`。
- 前端移除全局两证据门槛。
- 对比切换前后公开结果，确认没有把 unresolved candidate 暴露出来。

#### Phase D：编辑性连接回填

- 先对最近和孤立的行业报告运行。
- 使用 `content-relations:canary` 先只读预览；生产执行必须显式传
  `--execute --expected-commit <origin/main 精确提交>`，每批最多 20 篇。
- 当前 content revision 已有 completed Planner run（包括合法 no-op）的条目不重复进入批次。
- 搜索向量索引未就绪的条目计为 deferred，不调用 Planner；其他条目逐篇隔离失败。
- 再处理论文解读、招股书解读和历史研究报告。
- 每批记录 accepted、no-op、rejected、stale 和 failure。
- 旧 `report_related_report` 只作为召回信号，不迁移为正式连接。

#### Phase E：Lint 切换

- 新旧 lint 并行 dry-run。
- 比较假阳性、假阴性和动作类型。
- 新规则稳定后删除标题包含和正文关键词逻辑。

#### Phase F：推荐结果物化

- 已为现有中美公司相似度增加 generation repository 和后台任务。
- 用当前 `corpusVersion + algorithmVersion + feedbackRevision` 回填活跃公司的当前结果。
- API 从“请求内计算”切换为“Postgres 当前 generation + 进程内 L1 缓存”。
- 已复用同一读模型承载公司相关行业研究、报告候选阅读和同融资主题速递。
- 对比切换前后的排序、解释、P95 延迟、计算次数和空结果率，异常时可回退读取旧服务。

## 观测指标

### 关系完整性

- 按 predicate 的 active assertion 数。
- 按内容类型的事实关系覆盖。
- 有稳定 ID 但缺确定性投影的数量。
- active assertion 指向 inactive target 的数量。
- stale target revision 数量。
- evidence-less assertion 数量。

### planner

- candidates recalled。
- AI accepted / no-op / rejected。
- 非候选 ID 输出拦截数。
- quote 校验失败数。
- 平均每条内容编辑性连接数。
- 因同业弱信号被拒绝数。
- task pending、failed、dead letter 和 retry age。
- projection run completed、deferred、failed，并按 projector 展示最近更新时间。

### 产品

- 详情页实际可见关系数。
- 后端有关系但展示策略拒绝的数量及原因。
- 相关内容点击率。
- 相似公司和正式关系的分别点击率。
- orphan content 持续时间。
- 推荐结果 fresh / stale / missing 比例。
- 推荐物化命中率、L1 命中率和页面请求触发任务去重率。

### 性能

- candidate retrieval P50/P95/P99。
- planner 模型延迟和 token。
- entity relation query P50/P95/P99。
- target update fan-out 数量和队列延迟。
- 每个 recommendation generation 的计算耗时、结果数和受影响主体数。
- 页面推荐查询 P50/P95/P99，且单次页面刷新同步推荐计算次数必须为 0。

## 安全和权限

- 候选检索只能读取当前系统允许 planner 使用的已发布内容。
- 普通用户查询不能通过关系边发现无权访问的 target。
- evidence 默认继续脱敏；管理员才读取 source ID、URL 和 quote。
- AI 输入不得包含用户无权访问的内容。
- target 权限变化视为 lifecycle 变化，立即从普通查询隐藏并触发连接复核。

## 实施阶段

### Phase 0：契约和基线

- 扩展 predicate registry 元数据。
- 增加关系可见性 policy service。
- 增加生产只读基线审计脚本。
- 固化事实、编辑性连接和推荐的边界测试。

### Phase 1：确定性公司—文档关系

- 新增招股书—公司 projector。
- 新增速递—公司/融资事件 projector。
- 新增报告—行业结构化 projector。
- 修复 inactive target 默认查询。
- 修复权威关系被全局证据门槛隐藏的问题。

### Phase 2：内容候选与 AI 审计

- 新增稳定 entry ID 向量候选 repository。
- 新增多通道候选融合 service。
- 新增受约束 planner AI service 和 normalizer。
- 接入独立 projection task 和 reconciliation。

### Phase 3：查询和前端

- API 返回 relation class、query group 和 display decision。
- 详情页拆分主体关系、相关内容、入边内容和相似公司。
- 公司页增加明确分析/提及该公司的行业文档和速递。
- 行业报告页增加有类型的其他内容连接。

### Phase 4：Lint 闭环

- 基于 relation snapshot 生成新 findings。
- `add_content_connection` 走结构化 relation command。
- 确定性、精确且非破坏的补链自动应用。
- merge/delete/高风险矛盾保留人工确认。

### Phase 5：回填和旧路径收敛

- 分批回填历史文档。
- 旧 `report_related_report` 降级为候选召回/图布局信号。
- 删除标题包含 orphan 和正文关键词 xref 检查。
- 更新架构契约和运维手册。

## 影响范围

- `content-relation/`
  - predicate registry、projector、candidate、planner、query、quality。
- `storage/postgres/content-relation/`
  - stable entry candidate 查询、incoming editorial owner 查询和质量快照。
- `entry/`
  - search index 完成后的 planner 触发。
- `server/`
  - domain event subscriber 和 worker 依赖装配。
- `industry-prospectus/`
  - 使用已有 `companyEntryId`，不改变招股书事实所有权。
- `weekly-financing/`
  - 使用 digest 中已有 canonical ID，不从 Markdown 反推。
- `report/`
  - 旧共享节点关系降级为召回信号。
- `quality/`
  - relation-aware lint rule 和结构化修复命令。
- `frontend/`
  - 服务端策略驱动的关系分组和展示。
- `scripts/`
  - 基线、回填、对比、性能和生命周期审计。
- `tests/`
  - projector、planner、policy、lint、repository、worker、API 和前端测试。

## 测试策略

### 单元测试

- predicate 类型、关系类别和 visibility policy。
- 招股书有/无/失效 `companyEntryId`。
- 周报中 CN、US、无稳定 ID 和重复事件。
- 报告行业分类只接受结构化 taxonomy ID。
- 候选融合去重、自链接排除、草稿排除和数量限制。
- AI 输出非候选 ID、错误 predicate、空泛 reason、quote 不命中和 revision stale。
- planner 返回空连接是合法成功。
- inactive target 不进入普通查询。
- source/target 更新触发正确重建。

### repository 测试

- stable entry ID 从 vector metadata 读取，不按 company name hydration。
- owner/projector 替换不删除其他 owner assertion。
- incoming editorial owner 分页。
- active predicate 查询和 count 使用同一过滤条件。

### 工作流测试

- 发布正文成功、relation planner 失败时正文仍保留。
- search index 完成后才 enqueue planner。
- retry、dead letter 和新 revision 恢复。
- 确定性关系自动发布，无固定人工节点。
- 高风险冲突和 merge 不自动执行。

### 前端测试

- 一条 domain record 的权威关系可见。
- 一条精确 quote 的 mention 可见。
- 高风险 extracted relation 不满足 predicate policy 时隐藏。
- 事实关系、相关内容、入边和相似公司不混组。
- relation target 删除后不显示死链接。

### Lint 测试

- 正文包含标题但无 assertion 仍是缺链。
- 有 assertion 但正文无关键词不报缺链。
- 首页或目录入边不解除 orphan。
- planner exact candidate 自动补链。
- 无合适候选时保留 finding 和 retry，不强行生成。

## 自动闭环约束

### 自动通过条件

- canonical ID 存在且领域记录有效。
- 或 AI 仅选择白名单 target，predicate、两侧 quote 和 revision 均通过校验。
- 操作只增加或替换可重建 relation assertion，不修改正文事实。

### 自动修复路径

```text
发现缺链
-> 先重跑确定性 projector
-> 再运行内部候选召回
-> AI 内容审计
-> 服务端 snapshot 校验
-> 自动写入非破坏性连接
-> 定向复审
```

### 人工介入条件

- 实体无法唯一解析。
- 高风险事实矛盾无法安全定位。
- merge、delete、跨实体 redirect。
- 权限边界不明确。
- planner 连续失败且没有安全的确定性替代。

### 失败后的内容保留

- 已发布 Entry 不回滚。
- relation finding、候选、失败原因和任务保留。
- dead letter 可由新 revision 或显式重试恢复。
- 非阻断 warning 可观测但不阻止发布。

## 验收标准

- [x] 没有新增第三套关系权威，正式关系继续只写 `content_relation_*`；推荐表只作可重建读模型。
- [ ] 招股书存在有效 `companyEntryId` 时，100% 生成 `report_profiles_company`。
- [ ] 周报事件存在稳定公司 ID 时，100% 生成 `brief_covers_company`。
- [ ] canonical funding event 存在时，速递可投影到该事件。
- [ ] 报告行业关系只来自结构化 taxonomy 结果，不使用标题或正文正则。
- [ ] `report_mentions_company` 的一条精确 quote 可按 predicate policy 公开显示。
- [ ] unresolved entity、草稿、inactive target 不进入普通关系结果。
- [x] 相似公司和同业报告推荐不写正式 assertion。
- [x] 相似公司等推荐由后台生成并持久化，普通页面刷新不触发推荐计算。
- [x] 进程重启后可直接读取当前 recommendation generation，无需全量冷启动重算。
- [x] 主体、算法、反馈和兜底过期时间变化会失效并重建；语料变化由 reconciliation 分批重建。
- [x] 新 generation 原子激活，不向页面暴露半批结果。
- [x] 推荐生成失败保留上一代结果和重试记录，超出宽限期后隐藏而不是请求内重算。
- [ ] AI planner 只能选择候选白名单中的稳定 ID。
- [ ] AI planner 可以合法返回 0 条连接，不强制错连。
- [ ] 编辑性连接保存 reason、两侧 anchor、source revision、target revision 和 planner version。
- [ ] target 更新、删除和合并具有可测试的失效与重建行为。
- [x] Wiki Lint 不再通过标题包含和正文关键词判断 orphan/missing xref。
- [ ] 精确、非破坏性的补链默认自动应用。
- [ ] merge、delete 和无法隔离的高风险矛盾进入人工确认。
- [ ] relation 服务不可用或失败不阻断正文发布，内容和重试入口保留。
- [x] API 和 UI 明确区分事实关系、相关内容、入边内容、推荐阅读和相似公司。
- [x] 新模块均有注入式单元测试，不依赖真实数据库、网络或模型。
- [ ] `npm run check:syntax`、`npm run lint`、`npm test` 全部通过。

## 发布与回滚

### 发布

1. 先部署 registry 和只读审计。
2. 部署确定性 projector，dry-run 对比后回填。
3. 切换服务端 visibility policy，再切换前端。
4. 以小批量开启 planner，只处理最近和 orphan 内容。
5. 扩大历史回填。
6. 新旧 lint 并行观察后切换。

所有生产部署继续遵守：只部署干净工作区中与 `origin/main` 完全一致的提交，并核对线上
`.deployment-version.json`。

### 回滚

- planner 可通过 runtime config 停止 enqueue 和 claim。
- editorial assertion 按 projector key 批量 retract，不影响领域事实关系。
- 确定性 projector 可独立保留。
- 前端可以临时回到只展示事实关系。
- 不恢复标题包含 orphan 或正文关键词 xref；必要时仅暂停新 lint 规则。

## Review 意见

- @codex: 统一关系层已经足够，不建立平行 `content_connections` 表。
- @codex: 公司—行业文档必须区分“明确分析/提及”和“同业推荐”，避免把整个行业展开成稠密图。
- @codex: 优先修复已有稳定 ID 未投影，以及已有关系被统一证据门槛隐藏的问题。
- @codex: AI 负责阅读实际内容和选择语义关系，检索分数只负责召回，不作为正式连接结论。
- @codex: 借鉴 Wikova 的结构化连接、live target 和 relation-aware lint，但不照搬无类型
  `related` 边和强制每页至少一条连接。
