---
Status: Superseded
Archived: 2026-07-03
SupersededBy: ../architecture/person-code-architecture.md
ArchiveReason: Original person column plan is superseded by current person architecture docs and implementation.
---

# 人物栏目开发计划

## 目标

人物栏目先从公司条目的 CEO 信息生成种子人物，复用公司二级行业分类体系，提供按行业浏览、人物基础档案、关联公司、相关新闻和观点的后续扩展空间。

## 第一阶段：CEO 种子人物

- 从公司条目提取 CEO 姓名，优先读取 `companyIntroData.basicInfo.CEO`，其次读取 `sections.CEO`。
- CEO 为空、疑似占位或明显不是姓名时跳过。
- 同一姓名去重合并为一个人物，保留多个关联公司。
- 人物行业分类继承关联公司的公司分类，不单独维护人物分类体系。
- 初始人物状态标记为 `seeded`，表示由公司资料自动生成，待完善。

## 第二阶段：人物目录

- 人物栏目支持二级行业路径：一级行业、二级行业、人物列表。
- 人物列表展示姓名、当前职位、关联公司、行业分类、数据状态和摘要。
- 支持按公司分类筛选人物，交互风格与公司目录保持一致。

## 第三阶段：人物详情基础版

- 人物详情展示 公开简历/个人主页 式基础档案：姓名、当前职位、当前公司、地区、行业标签、简介。
- 展示关联公司关系，默认关系为当前任职 CEO。
- 预留职业经历、教育背景、外部链接、新闻和观点区块。

## 第四阶段：新闻与观点

- 人物相关新闻支持标题、来源、发布时间、摘要、原文链接、关联公司和新闻类型。
- 发表观点支持来源、发布时间、观点摘要、主题标签和原文链接。
- 新闻和观点应能关联一个或多个人物，并在人物详情中聚合展示。

## 当前实现策略

第一版先做前端派生人物目录，不改动存储模型：公司数据仍是权威来源，人物数据由公司条目实时计算。等人物字段、审核状态和补充流程稳定后，再落独立 `Person` 实体与人物公司关系表。

## 信息来源设计

人物信息按可信度分层采集，所有自动补充的信息都必须保留来源、采集时间、来源类型和置信度，避免把官方披露、媒体转述和模型推断混在一起。

### 来源优先级

1. 公司内部已有数据：从公司条目的 CEO、管理团队、公司介绍、近期动态和观点中生成种子人物。
2. 官方来源：公司官网管理团队页、投资者关系页、公告、新闻稿、招股书、年报、交易所披露。
3. 职业履历来源：公开简历/个人主页、个人官网、The Org、Crunchbase、PitchBook、Wellfound、其他公开简历页。
4. 国内商业数据库：企查查、天眼查、爱企查、IT 桔子、烯牛数据、36 氪创投平台等，优先通过采购数据或 API 接入。
5. 新闻与访谈来源：36 氪、晚点、财新、界面、虎嗅、机器之心、量子位、TechCrunch、Bloomberg、The Information 等。
6. 观点来源：公开演讲、会议嘉宾页、播客、视频转写、微信公众号、微博、知乎、X/Twitter、Medium、Substack。
7. 学术与技术来源：大学官网、实验室主页、Google Scholar、Semantic Scholar、ORCID、专利数据库。
8. 风险来源：监管处罚、法院公告、裁判文书、SEC enforcement、企业信用公示和失信信息。

### 字段与证据结构

- `人物简介`：优先官方简介，其次新闻/职业资料综合摘要。
- `当前身份`：优先公司官网、公告、年报、招股书。
- `工作经历`：优先 公开简历/个人主页 和官方简历，重要经历需要来源逐条挂载。
- `教育经历`：优先 公开简历/个人主页、官方简介、大学/实验室页面。
- `关联公司`：优先公司条目、工商数据、公告和官网。
- `相关新闻`：来自新闻、公司新闻稿、公告，每条保留标题、来源、时间、链接、摘要。
- `发表观点`：来自采访、演讲、社交媒体和文章，每条保留观点摘要、原文链接、发布时间、主题。
- `风险与争议`：只接收有明确来源的监管、司法、公告或权威媒体信息。

## 信息采集开发步骤

### 第五阶段：来源模型与证据挂载

- 为人物条目定义统一来源对象：`sourceType`、`sourceName`、`url`、`publishedAt`、`collectedAt`、`confidence`、`claimPath`。
- 支持给人物字段和列表项挂证据，例如单条工作经历、教育经历、新闻和观点。
- 人物详情页展示来源标记，区分官方、职业资料、新闻、社交媒体和推断。
- 正式人物条目保留 `dataStatus`：`seeded`、`enriched`、`verified`、`conflicted`。

### 第六阶段：官方来源补全

- 从公司官网、公告、年报、招股书和新闻稿中补全当前身份、官方简介和任命事件。
- 先做人工输入 URL 的补全流程，再接自动发现官网管理团队页。
- 对同一字段多来源冲突时，优先官方披露并标记冲突待审核。

### 第七阶段：公开简历/个人主页补全

- 将 公开简历/个人主页 作为职业经历和教育经历的重点搜索入口。
- 优先实现“人工粘贴资料/链接后解析”的合规流程，再评估 API 或外部数据供应商。
- 解析结果进入待审核状态，不直接覆盖已有官方字段。
- 对工作经历按组织、职位、起止时间、地点、描述拆分，教育经历按学校、学位、专业、起止时间拆分。

### 第八阶段：新闻与观点聚合

- 基于人物姓名、关联公司、职位构造搜索查询，聚合新闻、访谈、演讲和社交媒体观点。
- 建立去重规则：URL、标题相似度、发布时间和来源组合去重。
- 新闻默认按时间排序，观点按主题聚合，支持关联到多个公司或行业。
- 对观点标记来源类型：本人发布、采访引用、媒体转述、演讲整理。

### 第九阶段：风险与争议采集

- 只接入可验证的司法、监管、公告和权威媒体来源。
- 风险信息默认不自动生成结论，只展示事实、来源和时间。
- 涉及同名人物时必须结合公司、职位、地区和时间交叉验证。

### 第十阶段：审核与合并流程

- 新采集信息进入人物待审核队列，支持逐条接受、忽略、合并和标记冲突。
- 对同一人物建立去重合并规则：姓名、公司、职位、公开链接、教育/工作经历交叉匹配。
- 审核通过后写入正式人物条目，并保留原始来源证据。
- 支持从人物详情页查看“来源覆盖率”和“待补充字段”。

## 详细开发设计

## 2026-06-27：人物正文框架修正计划

### 已发现问题

- 人物条目的主正文仍可能显示公司模板残留，例如“一句话简介 / 公司基本信息”，不符合人物栏目结构。
- 工作经历区会混入新闻或事件句，例如“Analemma 将揭秘科研流程”这类动态，不应作为履历展示。
- 新闻和观点区只显示文本，没有把事实中的 `url` 渲染成可点击链接。
- 新闻和观点会出现重复条目，需要按 URL 和清洗后的标题/观点内容去重。

### 开发计划

1. 人物正文框架固定为人物结构：人物摘要、当前任职、工作经历、教育经历、创业/项目经历、研究与成果、相关新闻、发表观点、公开链接、来源备注。
2. 人物详情页不再展示公司模板残留；如果 `companyIntro` 命中公司模板信号，则隐藏主正文区，改由人物档案面板承载正文。
3. 工作经历只接受结构化履历事实：必须有组织和职位，且职位具备角色语义；新闻、公告、融资、发布、采访类句子不进入工作经历。
4. 新闻和观点展示为带链接的列表；有 URL 时渲染可点击链接，没有 URL 时保留纯文本。
5. 新闻和观点按 URL 优先去重，无 URL 时按规范化标题/观点文本去重。
6. 补充单元测试覆盖：公司模板残留不展示、工作经历过滤新闻句、新闻/观点链接渲染和去重。

### 设计目标

- 人物数据不再只依赖公司 CEO 派生，逐步演进为可独立维护、可审计、可合并的人物实体。
- 所有人物字段必须能追溯来源，自动采集结果默认进入待审核状态。
- 人物信息以“事实项”为核心存储，详情页再组合展示，避免新闻、观点、履历混成不可维护的长文本。
- 采集能力分层实现：先支持人工输入 URL/文本解析，再支持搜索发现和供应商/API 接入。

### 核心数据模型

#### PersonEntry

正式人物仍复用现有 `entry` 体系，`type = "人物"`，新增 `personProfile` 作为结构化资料区。

```js
{
  id: "person_...",
  type: "人物",
  title: "张三",
  status: "草稿",
  summary: "张三现任蓝海智能 CEO。",
  tags: ["人物", "CEO", "AI"],
  personProfile: {
    dataStatus: "seeded|enriched|verified|conflicted",
    currentTitle: "CEO",
    currentCompanies: ["蓝海智能"],
    location: "北京",
    industryCategories: [{ level1: "AI", level2: "模型" }],
    companyRelations: [
      { companyEntryId: "company_1", companyName: "蓝海智能", role: "CEO", relationType: "current_role" }
    ],
    sourceCoverage: {
      profile: "official",
      workExperience: "career_profile",
      education: "career_profile",
      news: "media",
      opinions: "media"
    }
  },
  personFacts: []
}
```

#### PersonFact

`personFacts` 用于承载可审核、可溯源的结构化事实。每条事实可以映射到详情页的一个区块。

```js
{
  id: "fact_...",
  personId: "person_...",
  factType: "profile|current_role|work_experience|education|news|opinion|external_link|risk",
  status: "pending|accepted|rejected|conflicted",
  confidence: 0.86,
  value: {},
  normalizedValue: {},
  evidenceIds: ["evidence_..."],
  createdAt: "2026-06-25T00:00:00.000Z",
  updatedAt: "2026-06-25T00:00:00.000Z",
  acceptedAt: "",
  rejectedReason: ""
}
```

`value` 按类型存不同结构：

- `work_experience`：`organization`、`role`、`startDate`、`endDate`、`location`、`description`、`isCurrent`。
- `education`：`school`、`degree`、`field`、`startDate`、`endDate`。
- `news`：`title`、`sourceName`、`publishedAt`、`url`、`summary`、`relatedCompanyIds`。
- `opinion`：`claim`、`topicTags`、`sourceName`、`publishedAt`、`url`、`quoteType`。
- `risk`：`event`、`authority`、`publishedAt`、`url`、`riskType`、`neutralSummary`。

#### Evidence

证据对象记录来源和原文片段，不直接等同于事实。一个证据可以支持多个事实。

```js
{
  id: "evidence_...",
  sourceType: "internal|official|career_profile|database|media|social|academic|regulatory|manual",
  sourceName: "公开简历/个人主页",
  url: "https://...",
  title: "张三 - 公开简历/个人主页",
  publishedAt: "",
  collectedAt: "2026-06-25T00:00:00.000Z",
  collector: "manual_url|search|api|paste",
  rawTextHash: "sha256...",
  excerpt: "Partner at ...",
  reliability: "high|medium|low",
  usagePolicy: "link_only|excerpt_allowed|licensed|manual_input"
}
```

### 存储设计

第一版继续复用本地 JSON/state 和现有 entry version 体系，避免一次性引入新表。

- `entries[].personProfile`：人物结构化摘要。
- `entries[].personFacts`：已接受和待审核事实。
- `entries[].evidence`：人物证据列表。
- `entries[].sections`：仍作为可读展示文本，由 `personFacts` 生成或人工编辑。

后续如果迁移到数据库，建议拆为：

- `person_entries`
- `person_facts`
- `person_evidence`
- `person_company_relations`
- `person_collection_jobs`
- `person_review_items`

### 采集流水线

#### 1. 种子生成

输入：公司条目。

处理：

- 提取 CEO/创始人/管理团队姓名。
- 根据公司分类写入人物行业分类。
- 生成 `current_role` 和 `company_relation` 类型事实。
- 将公司近期动态和观点转换为初始 `news` 和 `opinion` 候选事实。

输出：

- `dataStatus = "seeded"` 的人物。
- 来源类型为 `internal` 的 evidence。

#### 2. 人工 URL/文本补全

输入：用户在人物详情页提交 URL 或粘贴文本。

处理：

- 识别来源类型：官网、公开简历/个人主页、新闻、公告、社交媒体等。
- 抽取工作经历、教育经历、当前身份、观点、新闻。
- 生成 pending facts 和 evidence。

输出：

- 待审核事实队列。
- 不直接覆盖正式字段。

#### 3. 搜索发现

输入：人物姓名、公司、职位、行业。

搜索查询模板：

- `"{姓名}" "{公司}" CEO`
- `"{姓名}" "{公司}" 公开简历/个人主页`
- `"{姓名}" "{公司}" 采访`
- `"{姓名}" "{公司}" 演讲`
- `"{姓名}" "{公司}" 年报`
- `"{姓名}" "{公司}" 招股书`

处理：

- 搜索结果按来源域名、标题匹配、时间、关联公司打分。
- 只保存候选来源，不自动确认。
- 对 公开简历/个人主页 等站点优先保存链接和人工补全入口，避免直接抓取受限内容。

输出：

- `person_collection_jobs` 记录。
- 候选 evidence 列表。

#### 4. 事实归一化

处理目标：

- 时间统一为 `YYYY-MM` 或 `YYYY-MM-DD`。
- 公司名称尝试匹配已有公司 entry。
- 职位标准化，例如 `Founder & CEO`、`创始人兼 CEO` 归一为 `创始人 / CEO`。
- 学校名称和常见别名归一。
- 新闻/观点去重。

#### 5. 审核入库

审核动作：

- 接受：写入 `personFacts.status = accepted`，更新展示 sections。
- 忽略：写入 `rejected` 和原因。
- 合并：把两个相似事实合成一个事实，保留多个 evidence。
- 标记冲突：保留并列事实，`dataStatus = conflicted`。

### 后端接口设计

#### 人物补全任务

- `POST /api/persons/:entryId/enrichment-jobs`
  - 创建采集任务。
  - body：`{ mode: "manual_url|manual_text|search", url, text, sourceType }`

- `GET /api/persons/:entryId/enrichment-jobs`
  - 查看采集任务和候选事实。

#### 人物事实审核

- `POST /api/persons/:entryId/facts`
  - 手动新增事实。

- `PATCH /api/persons/:entryId/facts/:factId`
  - 修改事实内容或状态。

- `POST /api/persons/:entryId/facts/:factId/accept`
  - 接受候选事实。

- `POST /api/persons/:entryId/facts/:factId/reject`
  - 拒绝候选事实。

- `POST /api/persons/:entryId/facts/merge`
  - 合并多个事实。

#### 证据管理

- `POST /api/persons/:entryId/evidence`
  - 新增来源证据。

- `GET /api/persons/:entryId/evidence`
  - 获取人物证据列表。

### 前端界面设计

#### 人物详情页

新增四个区域：

- 资料卡：姓名、当前身份、公司、地区、行业、数据状态、来源覆盖率。
- 履历区：工作经历、教育经历，按 公开简历/个人主页 样式展示，右侧显示来源标签和审核状态。
- 动态观点区：相关新闻、发表观点，支持按时间、主题、来源筛选。
- 证据抽屉：展示该人物所有来源、原文片段、采集时间和支持的事实。

#### 补全入口

详情页顶部新增动作：

- `补全资料`
- `添加来源`
- `搜索线索`
- `查看待审核`

补全弹窗：

- URL 输入。
- 文本粘贴。
- 来源类型选择。
- 是否立即生成候选事实。

#### 审核队列

候选事实按字段分组：

- 当前身份
- 工作经历
- 教育经历
- 新闻
- 观点
- 风险

每条候选显示：

- 抽取值。
- 来源。
- 置信度。
- 与现有事实的差异。
- 操作：接受、忽略、编辑后接受、合并、标记冲突。

### 去重与冲突规则

#### 人物去重

同名人物不直接合并，必须至少满足两个辅助条件：

- 关联公司一致。
- 当前职位一致或高度相似。
- 公开简历/个人主页/个人官网 URL 一致。
- 教育或工作经历有明显交集。
- 新闻来源同时提到姓名和公司。

#### 工作经历去重

同一组织、相似职位、时间段重叠时合并。

优先级：

1. 官方披露。
2. 公开简历/个人主页/公开简历。
3. 新闻采访。
4. 模型推断。

#### 教育经历去重

同一学校、同一学位或专业相似时合并；时间缺失不作为冲突，只标记待补充。

#### 新闻去重

URL 相同直接去重。URL 不同但标题相似、发布时间相近、来源转载关系明显时合并为同一事件。

#### 观点去重

同一来源、同一发布时间、语义相似的观点合并；本人发布优先于媒体转述。

### 质量与安全规则

- 风险与争议不得由模型单独推断，必须有明确来源。
- 涉及同名人物的风险信息默认进入冲突待审核，不自动展示为确定事实。
- 社交媒体观点必须标明来源类型，区分本人发布和媒体转述。
- 公开简历/个人主页 等职业资料默认使用人工输入、链接记录或合规 API，不默认直接抓取页面内容。
- 自动摘要必须保留原文链接和提取片段，便于人工复核。

### 测试计划

- `person-directory-model`：CEO 种子、分类继承、同名合并、正式人物覆盖种子。
- `person-fact-normalizer`：时间、职位、公司、学校归一化。
- `person-evidence-service`：证据创建、hash 去重、来源类型识别。
- `person-enrichment-service`：URL/文本输入生成候选事实。
- `person-review-service`：接受、拒绝、合并、冲突标记。
- API 测试：创建任务、提交证据、审核事实、版本记录。
- 前端测试：详情页来源标签、审核队列、补全弹窗、待审核状态。

### 分阶段落地顺序

1. 数据结构：在人物 entry 中加入 `personFacts` 和 `evidence`。
2. 渲染结构化事实：人物详情页从 `personFacts` 渲染工作经历、教育经历、新闻和观点。
3. 人工补全：支持粘贴 URL/文本生成待审核事实。
4. 审核队列：支持接受、忽略、合并、冲突。
5. 搜索线索：基于姓名和公司生成搜索候选来源。
6. 官方来源优先补全：官网、公告、年报、招股书。
7. 公开简历/个人主页补全：以人工粘贴或合规数据接入为主。
8. 新闻与观点聚合：搜索、去重、主题聚合。
9. 风险来源接入：只做事实展示和严格审核。
10. 数据库拆分：当人物数据量和审核任务稳定后，再从 entry 内嵌结构迁移到独立表。
