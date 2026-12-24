---
Author: "@codex"
Created: 2026-07-16
Updated: 2026-07-19
Status: Reference
---

# EWIP: 统一内容关系层

## 动机

Enterprise Wiki 已经存在多套关系数据：

- 行业研究图谱把报告、主题、公司、技术、标准、指标和来源写入 `research_graph_*`。
- 行业目录根据共享节点或人工配置的知识关系连接报告。
- 公司详情页在浏览器中从 `sections` 临时生成投资方、竞品、技术和业务关系。
- 人物领域持有带 `companyEntryId` 的 `companyRelations`，公司侧持有 `peopleLinks`。
- Entry 与 Source、论文与分析报告、US 公司与 canonical funding event 已经存在确定关系。

这些关系没有统一的数据契约、可信度分层和查询入口。报告中的公司文本节点与真实公司 Entry 不一定对齐；人物关系已经有稳定 ID，却没有进入图谱；公司关系图不能反查、审核或供问答复用；行业图节点点击后实际使用正文 `LIKE`，并非关系查询。

现有行业图谱的存储、证据和可视化基础值得保留，但不应直接扩成全站事实库。目标应从“画一张更大的图”改为建立统一、可审计、可重建的内容关系层，图只是该关系层的一种投影视图。

## 目标

- 使用稳定 ID 连接公司、人物、行业、报告、论文、融资事件和投资方。
- 区分权威领域关系、人工维护关系和证据支持的 AI 抽取关系。
- 保存关系断言的来源、证据、生成器版本、审核状态和源数据修订。
- 支持出边、入边、反向引用和研究图谱所需的最多两跳查询。
- 允许各领域继续拥有事实模型，关系层只做可重建投影。
- 为详情页提供可解释的事实关系列表，为行业和研究报告提供图谱读模型。
- 为搜索、问答、行业主页和后续 Graph RAG 提供统一读模型。

本 EWIP 不引入独立图数据库。当前查询以单实体邻接、反向引用、分组统计和最多两跳为主，Postgres 足够承担。

## 非目标

- 不用关系层替代 `wiki_entries`、人物事实模型或 canonical funding event。
- 不自动把未解析名称创建成公司、人物或行业 Entry。
- 不通过正则直接生成 CEO、创始人、投资、竞品、客户或风险等语义事实。
- 不在第一阶段实现任意深度遍历、全局图编辑器或自动矛盾裁决。
- 不按名称自动合并中文与 US 公司实体，不从 US 候选自动写中文企业。
- 不把指标字符串长期建模为普通节点；指标需要单独的时间、地区和口径模型。

## 核心方案

完整领域契约、存储、投影、API、前端和迁移细节见 [content-relation-layer.md](../architecture/content-relation-layer.md)。

### 1. 关系层是可重建读模型

公司、人物、融资、论文和来源继续由各自领域拥有。关系层通过确定性 projector 或证据 extractor 生成关系断言：

```text
领域事实 / 内容材料
        |
        v
Relation Projector / Extractor
        |
        v
节点 + 断言 + 证据 + 候选
        |
        v
Relation Query Service
        |
        +--> 关联内容面板
        +--> 行业关系图
        +--> 研究报告图谱
        +--> 搜索与问答
```

业务流程不得读取关系层后反向修改领域事实。关系投影删除后必须能从领域主数据重建。

### 2. 保存断言，不直接保存最终边

同一逻辑关系可能有多个独立来源，也可能存在冲突。每个来源或领域 projector 分别写入 `RelationAssertion`；高风险 AI 输出先进入 `RelationCandidate`，确认后才生成正式断言。查询层按主体、谓词、客体和有效时间聚合，返回当前状态、支持和冲突数量、最强证据、来源覆盖及复核状态。

不同 owner 的断言不得互相覆盖。用户看到的图边是聚合结果，不是底层事实存储。

### 3. 四种可信层级

| 层级 | 来源 | 默认状态 | 示例 |
| --- | --- | --- | --- |
| `authoritative` | 结构化领域主数据 | 自动生效 | 人物 `companyEntryId`、canonical funding event |
| `curated` | 人工维护的分类或知识关系 | 人工确认后生效 | 行业上下位、技术栈关系 |
| `extracted` | AI 基于材料生成 | 按谓词策略生效或待审核 | 报告提及公司、公司使用技术、竞品关系 |
| `derived` | 查询时计算 | 不作为事实持久化 | 共同投资方、共同技术、报告相似度 |

UI 必须区分可信层级，不能用相同样式暗示相同可信度。

### 4. 稳定实体优先

所有可对齐对象优先使用 canonical ref：

```text
wiki_entry:<entryId>
source:<sourceId>
us_company:<companyId>
funding_event:<eventId>
industry_paper:<paperId>
taxonomy_concept:<conceptId>
```

无法解析的文本只创建 `external_entity` 或 `unresolved_mention`，并保存候选匹配；不能自动获得真实 Entry 的关系，也不能触发跨领域写入。

实体解析依次使用 canonical ID、精确 alias 与类型、确定性上下文候选、AI 结构化候选和人工审核。US/海外关系解析继续遵守项目特例，只允许不确定实体进入人工核验、合并或去重。

### 5. 可靠异步投影

内存 EventBus 只负责低延迟通知，不能作为唯一可靠机制。领域写事务同时写入专用持久化关系投影任务，worker 按 owner revision 幂等执行；reconciliation 定期扫描源 revision 与 projection run，补偿历史数据、失败和服务重启。

关系投影失败不回滚已成功发布的 Entry，但必须可观测、可重试。发布请求不等待 AI 关系抽取完成。

### 6. AI 只生成受约束的证据候选

AI extractor 只输出 predicate registry 允许的结构化对象，经过实体解析、证据校验和关系质量策略后，才能成为 auto accepted assertion 或 pending candidate。

- `report_mentions_*` 必须有原文证据且实体精确解析；首版仍进入候选审核，不直接自动接受。
- `company_uses_technology` 只在高置信度和强来源下自动接受。
- 创始人、竞品、投资参与等高影响关系默认待审核，除非来自 canonical 领域模型。
- 证据缺失、实体歧义或来源冲突一律进入候选。

正则只用于 URL、日期、金额、空白、格式校验和防御性兜底。

### 7. 推荐与事实关系分离

“相关报告”“相关公司”不作为正式事实边持久化，也不由关系查询服务生成泛化的
派生列表。报告图谱只展示已确认关系；公司相似度由独立推荐领域负责。

相似公司采用独立动态推荐接口和独立 UI，不混入“关联内容”。首版使用行业、
产品/技术、商业模式和公司阶段四个维度；不持久化相似边，低分时不强行推荐。
后续质量门要求同细分领域，或同一级行业且存在有效产品重合；双方分类冲突时不
允许通用文本词越过行业门禁。资料不足单独显示待补字段，不解释为“没有相似公司”。
详情页只展示校准匹配度不低于 60% 的公司，并采用仅含公司名称的紧凑列表。

## 产品形态

### 统一关联内容面板

公司、人物、行业、报告和论文详情页复用同一 ViewModel：

```text
关联内容
├── 直接关系
├── 被哪些内容提及
└── 待核验关系（有权限用户）
```

每条关系显示目标内容、方向、可信层级、证据来源数、关系原因和审核状态。公司推荐统一进入“相似公司”。普通条目详情仅展示列表，不显示局部关系图；独立图谱能力保留给行业主页和研究报告。

### 行业知识主页

行业页逐步升级为行业与子行业、相关公司和人物、技术与标准、产品与应用场景、最新融资、活跃投资方、报告与论文、最近变化和局部关系图。文章筛选改为 assertion 查询，不再依赖正文 `LIKE`。

### 关系审核台

审核卡片展示主体、谓词、客体、原始证据、实体解析歧义、模型理由、版本和冲突。服务端必须基于当前 snapshot 重新校验，不能信任前端提交的关系内容。

## 分阶段实施

### Phase 0：契约和基线

- 固化 node、assertion、evidence、candidate 和 predicate schema。
- 统计旧图谱节点、重复、未解析、边和证据覆盖。
- 增加架构边界测试，禁止新业务直接写 `research_graph_*`。

### Phase 1：权威关系投影

- 建表和 repository。
- 接入 Entry—Source、人物—公司、公司—行业、论文—报告。
- 接入专用持久投影任务、projection run 和 reconciliation。
- 提供 entry relation query API。

### Phase 2：关联内容 UI

- 公司、人物、行业和报告详情增加统一关联面板。
- 支持入边、出边、证据摘要、管理员证据展开和反向引用。
- 公司旧前端临时关系图切到统一 payload。

### Phase 3：行业 AI 抽取与实体解析

- 用结构化模型替换主要语义正则。
- 接入候选状态机和审核台。
- 图节点筛选切到真实 assertion 查询。
- 将人工知识关系迁入 Postgres。

### Phase 4：融资和跨域关系

- 投影 US canonical funding event 和投资方。
- 中文融资只有建立 canonical funding model 后接入，不从展示文本反推正式关系。
- 行业主页增加融资和投资方视图。

### Phase 5：切换和清理

- 旧 research graph API 改为新查询服务 adapter。
- 完成回填、对比和只读观察。
- 停止旧表写入，归档旧 extractor、配置文件写入和前端临时图构建。
- 没有性能证据前不引入图数据库。

## 影响范围

- `content-relation/`：新增统一关系领域。
- `report/research-graph-*`：迁移为 adapter 或归档。
- `person/`、`company/`、`industry-paper/`、`us-company/funding/`：提供 projector 输入，不改变事实所有权。
- `entry/`：发布、更新、删除事件和投影任务。
- `storage/postgres/`、`sql/`：节点、断言、证据、候选和投影运行记录。
- `routes/`、`frontend/`：统一关系 API、关联内容、审核台和局部图。
- `qa/`、搜索：后续消费关系读模型。
- `scripts/`、`tests/`：回填、reconciliation、质量审计、迁移对比和分层测试。

## 验收标准

- [x] 同一 canonical ref 不会产生重复节点；同名不同实体不会被自动合并。
- [x] Entry—Source、人物—公司、公司—行业和论文—报告可幂等投影并按 owner revision 失效。
- [x] US canonical funding event 可投影公司—事件—投资方，pending funding claim 不进入正式关系。
- [x] 每条 auto accepted/manual confirmed assertion 有领域记录或可访问证据；无证据 AI 结果只能进入候选。
- [x] 多来源断言不会互相覆盖，查询能返回支持、冲突和证据覆盖。
- [x] 公司、人物、行业和报告详情均能显示出边、入边和反向引用。
- [x] 行业图筛选使用关系查询，不再依赖 Entry 正文 `LIKE`。
- [x] 公司关系图不再从前端 sections 临时生成正式关系。
- [x] 候选确认、拒绝、撤销通过状态机和服务端 snapshot 校验，并写审计。
- [x] 投影任务可在进程重启和事件漏发后通过 reconciliation 恢复。
- [x] Entry 删除、恢复、来源失效和 extractor 升级具有可测试的失效行为。
- [x] 旧图谱完成数量、实体对齐率、证据覆盖和详情结果对比后再停止写入。
- [x] Source 权限约束证据展示；独立 Source ACL 建立前采用默认闭合策略，普通用户只返回证据计数，管理员才可读取来源 ID、URL、原文和扩展数据。
- [x] API 已有分页、最多两跳、100 节点/200 边限制和 P50/P95/P99 指标；生产真实数据回填后已验证 P95 满足详情页交互要求。
- [x] 回填 execute 校验线上 `.deployment-version.json` 必须为精确 `main` commit；迁移审计和 dry-run 不执行隐式 schema 写入。
- [x] 性能验收脚本可按最少样本数、P95 和失败率自动 fail closed。
- [x] 新模块均有对应单元测试，不依赖真实数据库、网络或模型。
- [x] `npm run check:syntax`、`npm run lint`、`npm test` 全部通过。

## Review 意见

- @codex: 不把现有行业图谱直接扩成全局事实库；采用“领域主数据 -> 可重建关系断言 -> 聚合查询”的单向架构。
- @codex: 不持久化无解释的“相关”边；相似度在查询层计算并返回构成原因。
- @codex: 不让 AI 抽取结果直接创建或合并公司、人物 Entry；实体对齐和关系审核是独立流程。
- @codex: 优先落地关联内容列表和反向引用，局部图复用同一查询结果，全局大图延后。
- @codex: 2026-07-16 开始实施 Phase 1；已完成领域模型、首批 predicate registry、候选状态机、Postgres schema/repository、Entry—Source、人物—公司、公司—行业权威投影、实体关系查询 API、发布/来源解除/删除联动，以及持久投影任务、重试与 dead-letter、定时 reconciliation 和 dry-run 默认的历史回填工具。AI extractor、候选审核服务和前端关联面板仍待后续阶段。
- @codex: 2026-07-16 开始实施 Phase 3 后端闭环；已接入报告主题、公司、技术和标准的结构化 AI 抽取。模型输出必须使用注册谓词并提供 Entry section 中可逐字校验的 quote；公司仅在 title/alias 精确唯一匹配时生成可确认断言，同名或未匹配名称保存为不可直接确认的实体核验候选。候选确认、拒绝和撤销通过状态机、数据库事务、Entry 更新时间快照和统一审计执行。
- @codex: 2026-07-16 完成首版前端闭环；公司、人物、行业和报告详情复用统一“关联内容”面板展示出边、入边、可信层级和证据数，管理员页增加关系候选审核面板。审核按钮通过统一事件动作调用服务端确认/拒绝 API，未解析实体不显示确认入口。
- @codex: 2026-07-16 将行业图节点筛选切换到统一关系查询。节点类型、规范化 key 和注册 predicate 精确解析为报告 Entry ID，再由目录 Store 分页；移除 Postgres、文件状态和浏览器本地的 Entry 正文 `LIKE/includes` 关系推断，服务不可用或节点无正式断言时 fail closed。
- @codex: 2026-07-16 收紧关系证据访问边界。实体关系查询默认移除 evidence payload，仅保留证据数和脱敏标记；路由只对管理员显式开启完整证据，关系重建也改为管理员操作。当前没有独立 Source ACL，因此先按 fail closed 处理，后续来源级授权必须复用服务端证据策略。
- @codex: 2026-07-16 完成关系聚合和融资/论文投影。查询按逻辑边聚合多个 owner assertion，返回支持数、显式冲突、证据覆盖和复核状态。US canonical funding event 只投影 projectionEligible 字段，pending 事件和投资方不进入正式关系；论文解读通过 canonical paper record 投影 report—paper。
- @codex: 2026-07-16 修正领域边界：外部网页、上传材料和 Source 只作为 evidence，不再创建 `entry_uses_source` 或共享来源关系；雷达候选只属于发现工作流，发布成 canonical 实体后才允许进入关系层。查询、predicate registry 和 schema cleanup 均对 source/radar candidate fail closed。
- @codex: 2026-07-16 完成失效、局部图和迁移门禁。版本恢复触发重投影，来源 evidence lifecycle 控制撤回/恢复，extractor version 参与 source revision 与 reconciliation。公司前端 sections 临时关系图已移除，统一关系 DTO 同时驱动列表和 Cytoscape 局部图；API 支持分页、最多两跳和节点/边硬限制，并提供管理员延迟指标。旧 report graph API 已优先适配新关系层，新增 `content-relations:audit-migration`；生产数据覆盖率、24 小时旧写入静默窗口和 P95 尚需实际运行验证，因此旧表停写仍保持 fail closed。
- @codex: 2026-07-16 补齐生产操作保护。回填写入必须提供完整 `origin/main` commit，并与远端 `.deployment-version.json` 的 `ref=main`、`commit` 精确匹配；审计和 dry-run 不再隐式执行 schema 写入。新增 `content-relations:audit-performance`，对实体、图谱和报告匹配查询的样本数、P95 和失败率执行自动门禁。
- @codex: 2026-07-17 修复中文公司行业投影输入，回填预演覆盖 51 家公司并生成 135 条行业断言；US 融资模型预演覆盖 12 家公司且均有结构化事件，但生产写入仍受精确 main 部署门禁保护。
- @codex: 2026-07-17 扩展公司 AI 关系抽取到技术、产品、明确竞品、具名客户和客户群，全部进入人工审核；条目写入同步刷新权威投影并使前端缓存失效。实体 API 返回稳定 revision 和直接关系总数；管理员可展开证据并跳转 US 公司节点。
- @codex: 2026-07-17 迁移审计增加全量 Entry 投影、US canonical funding model 和 US 关系投影覆盖率，避免仅按旧报告分母误报 100% 完成。
- @codex: 2026-07-17 删除无产品入口的泛化派生相关内容查询、公开局部图接口及其权重和存储查询；公司相似度继续由独立推荐领域负责，关系层图查询仅作为研究报告 adapter 的内部读能力。
- @codex: 2026-07-18 收敛公开详情交互。普通详情页只显示至少有两个独立证据支持的精简“关联内容”列表，不展示勾、叉、问号审核控件，也不展示局部关系图；候选审核继续保留在管理员入口。相似公司由独立推荐领域预计算并缓存，只展示达到 60% 阈值的公司名称。
- @codex: 2026-07-19 完成生产切换。16 份旧行业报告迁移 276 条主题、技术和标准断言及 276 条逐条证据；未对齐公司、来源、待补引用和指标节点未迁移。迁移审计的报告与证据覆盖率均为 100%，canonical 重复、缺证据断言、冲突断言、失败和死信任务均为 0。生产只读采样各 30 次，实体、图谱和报告匹配查询 P95 分别为 11ms、14ms 和 3ms，失败率均为 0；随后设置 `LEGACY_RESEARCH_GRAPH_WRITES_ENABLED=0`，旧图谱保留只读回退。
