---
Status: Reference
Updated: 2026-07-30
---

# 人物入库 Deep Research 开发计划

## 背景对比

`docs/archive/person-column-development-plan.md` 对人物栏目原始目标写得很清楚：

- 人物详情需要 公开简历/个人主页 式资料卡。
- 人物事实应包括 `人物简介`、`当前身份`、`工作经历`、`教育经历`、`相关新闻`、`发表观点`、`外部链接`、`风险与争议`。
- 工作经历优先 公开简历/个人主页 和官方简历，教育经历优先 公开简历/个人主页、官方简介、大学/实验室页面。
- 自动采集的信息必须保留来源和证据；本次开发目标是完整自动入库，不设计待审核事实队列。
- 同名人物不能只按姓名合并，必须结合公司、职位、地区、教育/工作经历等上下文。

公司入库当前已经接近 Deep Research 流程：

```text
公司名称/资料
  -> buildCompanyResearchPlan
  -> public-enrichment 预搜索
  -> 按字段组判断 sufficient/weak/missing
  -> 缺口补搜
  -> analyze field groups
  -> field evidence / quality gate
  -> draft approve / publish
```

改造前，人物入库没有对应闭环：

```text
公司 CEO 字段
  -> 创建/更新人物
  -> 写 current_role / 简单履历文本
  -> person-enrichment 搜索少量页面
  -> 生成少量 facts，缺少完整自动补全和失败闭环
```

缺失点是：人物没有自己的研究计划、字段覆盖评估、缺口补搜、字段级证据状态和完整审核发布流程。

## 目标

把人物入库做成类似公司入库的 evidence-first 流水线：

```text
人物姓名 + 公司/职位/资料
  -> normalize person identity
  -> build person research plan
  -> 预搜索/预读取资料
  -> 字段覆盖评估
  -> 缺失字段补搜
  -> 按字段组抽取事实
  -> 证据挂载与同名校验/质量门禁
  -> 发布/更新正式人物
```

## 设计原则

1. 不按姓名单独搜索或合并。
   每次搜索必须带公司、职位、别名或已知履历上下文。

2. 人物字段以 `personFacts` 为主。
   `sections` 只是展示层，由已接受事实生成；长文本简介不能替代结构化履历。

3. 自动补全不产生待审核事实。
   搜索、补搜、公开网页和模型抽取生成的人物事实，必须通过同名校验、公司/职位上下文校验和字段质量门禁后直接进入 `accepted` 并刷新展示；低置信、来源受限或字段不完整的内容不写入人物事实，只记录 evidence/skip reason；冲突内容进入 `conflicted`。

4. 字段缺口驱动补搜。
   不能只搜索一次就结束。先看哪些字段缺失，再按字段构造补搜查询。

5. 证据必须能回溯。
   每条工作经历、教育经历、新闻和观点都应有 evidenceId。

6. 合规尝试 公开简历/个人主页。
   搜索阶段要尝试利用 公开简历/个人主页 线索：优先读取搜索结果摘要和公开可访问页面；如果遇到登录墙、验证码、robots 禁止或 403，则停止抓取，只保留链接和摘要线索，转入人工粘贴/合规 API。

## 人物字段组

### identity

字段：

- 姓名
- 当前职位
- 当前公司
- 地区
- 公开链接
- 数据状态

优先来源：

- 公司官网管理团队
- 公告/新闻稿
- 公司条目 CEO 字段
- 公开简历/个人主页/个人主页链接

### profile

字段：

- 人物简介
- 个人背景摘要
- 关键成就

优先来源：

- 官方简介
- 公司管理团队页
- 新闻访谈
- 公开演讲/会议嘉宾页

### work_experience

字段：

- organization
- role
- startDate
- endDate
- location
- description
- isCurrent

优先来源：

- 公开简历/个人主页
- 个人官网/简历
- 公司官网管理团队页
- 新闻访谈
- 招股书/年报管理层介绍

### education

字段：

- school
- degree
- field
- startDate
- endDate

优先来源：

- 公开简历/个人主页
- 官方简介
- 大学/实验室页面
- 学术主页

### news

字段：

- title
- sourceName
- publishedAt
- url
- summary
- relatedCompanyIds

优先来源：

- 公司新闻稿
- 权威媒体
- 融资新闻
- 会议/任命公告

### opinion

字段：

- claim
- topicTags
- sourceName
- publishedAt
- url
- quoteType

优先来源：

- 访谈
- 演讲
- 播客/视频转写
- 本人公开文章

### risk

字段：

- event
- authority
- publishedAt
- url
- riskType
- neutralSummary

规则：

- 不自动生成结论。
- 必须有监管、司法、公告或权威媒体来源。
- 同名人物风险默认进入 `conflicted`，不写入正式事实。

## 研究计划模型

新增 `person-research-plan-service.js`。

```js
{
  engine: "person_deep_research",
  version: 1,
  personName: "孙天祥",
  companyName: "Analemma",
  role: "创始人兼 CEO",
  knownContext: {
    companies: ["Analemma"],
    aliases: [],
    currentTitle: "创始人兼 CEO",
    existingFacts: []
  },
  groups: [{
    key: "education",
    label: "教育经历",
    fields: ["school", "degree", "field", "startDate", "endDate"],
    status: "missing|weak|sufficient|conflict",
    reason: "当前仅有简介文本，没有结构化 education fact",
    requiredEvidence: ["career_profile", "official", "academic"],
    queries: [
      "\"孙天祥\" \"Analemma\" 教育经历",
      "\"孙天祥\" \"Analemma\" 公开简历/个人主页",
      "\"孙天祥\" \"复旦大学\" Analemma"
    ]
  }],
  gaps: [],
  queries: []
}
```

## 公开简历/个人主页 采集策略

公开简历/个人主页 在人物履历里价值很高，但处理必须有明确边界：

1. 搜索命中 公开简历/个人主页 时先做同名校验。
   必须同时匹配人物姓名和公司/职位/已确认履历上下文；只命中姓名的结果不能进入事实抽取。

2. 先使用搜索结果摘要。
   如果搜索结果摘要已经包含职位、公司、学校等信息，可以生成候选事实；只有同时命中人物和公司/职位上下文且字段完整时，才允许自动 accepted，否则只记录 evidence/skip reason，不产生人物事实。

3. 尝试读取公开页面。
   对 `公开简历站点/*`、公开公司成员页或公开文章页做一次普通抓取；只有无需登录、无需验证码、无 robots 禁止、HTTP 成功且内容包含上下文时，才进入字段抽取。

4. 不绕过限制。
   如果返回登录页、验证码、403/429、robots 禁止或页面内容不可见，不继续重试、不使用账号登录、不使用规避手段。

5. 受限页面只存证据。
   保存 `sourceType=career_profile`、`fetchStatus`、`retrievalMethod`、URL、搜索摘要和匹配上下文，作为后续重试或手动补资料线索，不产生人物事实。

6. 公开简历/个人主页 不产生待审核事实。
   公开页面可读且通过人物、公司、职位上下文校验时，工作经历、教育经历、外部链接可以自动 accepted；搜索摘要不完整、登录墙/验证码/robots/403 等受限来源只保存 evidence/skip reason，不写入人物事实。

证据字段建议：

```js
{
  sourceType: "career_profile",
  provider: "public_profile",
  url: "https://www.公开简历站点/...",
  fetchStatus: "fetched|snippet_only|blocked_login|blocked_captcha|blocked_robots|http_error|manual_required|provider_api",
  retrievalMethod: "search_snippet|public_fetch|manual_paste|compliant_api",
  matchedPerson: true,
  matchedCompany: true,
  matchedContext: ["Analemma", "CEO"],
  usagePolicy: "extractable|link_only|manual_review"
}
```

## 流水线阶段

### Phase 1：人物研究计划

输入：

- `entryType=人物` 的入库请求。
- 公司审批触发的 CEO 人物。
- 人物详情页手动补全。

处理：

- 规范化姓名、公司、职位。
- 读取已有人物事实和 evidence。
- 对字段组做覆盖评估。
- 生成 `missing/weak/conflict/sufficient` 状态。
- 输出字段级查询计划。

验收：

- 不能出现 name-only 查询。
- 同名不同公司应生成不同计划。
- 已有 education/work fact 时不重复补搜。

### Phase 2：预搜索与来源归类

处理：

- 按计划执行第一轮预搜索。
- 对搜索结果按来源类型归类：official、career_profile、academic、media、social、database、regulatory。
- 只保留同时命中人物和公司/上下文的页面。
- 公开简历/个人主页 命中先读取搜索摘要，再尝试公开页面抓取；受限来源只保存链接和摘要线索，等待人工粘贴或合规数据源。

验收：

- 同名但不含公司/上下文的页面被拒绝。
- 每个候选来源有 `matchedPerson`、`matchedCompany`、`matchedContext`、`sourceType`。
- 公开简历/个人主页 来源必须有 `fetchStatus` 和 `retrievalMethod`。

### Phase 3：字段覆盖评估

处理：

- 对候选来源做字段覆盖评分。
- 判断每个字段组是否已可抽取。
- 形成缺口列表：
  - profile missing
  - work_experience weak
  - education missing
  - news sufficient
  - opinion missing

验收：

- 输出类似公司 `researchPlan.gaps` 的人物缺口。
- 每个缺口有字段、原因、严重级别、补搜建议。

### Phase 4：缺口补搜

处理：

- 针对缺失字段生成补搜查询。
- 查询模板按字段组区分：
  - education: `"{姓名}" "{公司}" 教育经历`、`"{姓名}" "{学校}" "{公司}"`
  - work: `"{姓名}" "{公司}" 履历`、`"{姓名}" "{公司}" 公开简历/个人主页`、`site:公开简历站点 "{姓名}" "{公司}"`
  - profile: `"{姓名}" "{公司}" 创始人 简介`
  - news: `"{姓名}" "{公司}" 采访 任命`
  - opinion: `"{姓名}" "{公司}" 演讲 观点`
- 对补搜结果再次做同名校验。
- 公开简历/个人主页 补搜结果按采集策略执行公开抓取或 link-only 记录。

验收：

- 初次预搜索不足时会继续补搜。
- 补搜次数、查询和命中来源写入 job progress/checkpoint。

### Phase 5：字段组抽取

处理：

- 按字段组把来源文本交给抽取器。
- 生成 `personFacts`，不直接拼长文本。
- 工作经历、教育经历必须结构化。
- 对同一事实做去重和合并。
- 通过质量门禁的事实直接 `accepted`；弱证据只记录 evidence/skip reason，冲突事实进入 `conflicted`。

输出：

- accepted facts
- conflicted facts
- evidence
- skipped evidence / blocking reasons

验收：

- `工作经历` 和 `教育经历` 不再只藏在 `人物简介`。
- 每条事实都能找到 evidence。

### Phase 6：质量门禁

新增 `person-quality-gate-service.js`。

检查：

- 当前身份是否有公司上下文。
- 教育经历是否有学校/学位至少一个核心字段。
- 工作经历是否有组织/职位至少两个核心字段。
- 新闻/观点是否有 URL 或来源。
- 风险是否来自监管/司法/公告/权威媒体。
- 是否出现同名误判。

输出：

- ready
- skipped
- conflicted
- blocked

验收：

- 风险和低置信履历不得自动 accepted。
- 自动搜索和模型抽取结果通过质量门禁后可以 accepted。
- 同名风险进入 conflicted。

### Phase 7：自动发布与展示刷新

处理：

- accepted facts 按字段组重建 `sections`：
  - 人物简介
  - 当前身份
  - 工作经历
  - 教育经历
  - 相关新闻
  - 发表观点
  - 外部链接
  - 风险与争议
- skipped/conflicted 只写入 job checkpoint 和 evidence，不进入正式展示。

验收：

- 人物详情页能显示履历区。
- 自动更新写版本记录。
- `sourceCoverage` 跟随 accepted facts 更新。

### Phase 8：与现有入口集成

入口：

1. 公司审批后的 CEO 自动人物。
2. 人物入库页上传/粘贴资料。
3. 人物详情页“补全资料”。
4. 人物详情页“搜索线索”。

改造：

- 公司 CEO 创建人物后进入 `person_deep_research` 队列。
- 人物入库页不再只生成普通 Markdown 草稿，而是进入人物研究计划。
- 手动 URL/文本补全复用同一事实抽取、质量门禁和自动发布流程。

验收：

- 所有入口都走同一套 plan/evidence/facts 流程。
- 不再出现公司入库和人物入库两套不一致逻辑。

## 关键模块规划

新增：

- `person-research-plan-service.js`
- `person-public-enrichment-step.js`
- `person-field-extraction-service.js`
- `person-quality-gate-service.js`
- `person-publish-service.js`

改造：

- `person-ceo-enrichment-service.js`
- `person-enrichment-service.js`
- `person-ceo-ingest-service.js`
- `ingest-service.js`
- `scripts/ingest-worker.mjs`
- `frontend/entry-detail-controller.js`
- `person/model/person-fact-model.js`

## 开发顺序

1. 补计划层
   - 实现 `person-research-plan-service`。
   - 输出字段组、缺口、查询。
   - 先不改线上行为，只加测试。

2. 补预搜索层
   - 从 `person-ceo-enrichment-service` 抽出通用人物搜索步骤。
   - 引入来源类型识别和同名校验评分。

3. 补字段抽取层
   - 强化 `person-fact-model.extractCandidateFactsFromText`。
   - 支持中文自然句中的教育、曾任、历任、当前任职、访谈观点。
   - 所有抽取事实带 evidence。

4. 补缺口补搜
   - 如果字段组 missing/weak，追加字段专用 query。
   - job checkpoint 记录每轮补搜。

5. 补质量门禁
   - 对 accepted/conflicted/skipped/blocked 做规则判断。
   - 风险和同名弱证据强制 skipped/conflicted，不进入正式事实。

6. 接入 CEO 自动队列
   - 公司审批后不只做简单 `person-enrichment`，而是执行 person plan。
   - 现有 `job_person_enrich_<personId>_<companyId>` 保持幂等。

7. 接入人物入库页
   - `entryType=人物` 走人物流水线。
   - 上传/粘贴资料作为最高优先级来源。
   - 无资料时不允许只靠姓名生成确定事实。

8. 接入详情页补全
   - “补全资料”提交 URL/文本后生成候选事实。
   - “搜索线索”通过质量门禁后自动 accepted；不通过则只记录 evidence/skip reason。

9. 前端状态展示
   - 按字段组展示已发布事实和来源覆盖。
   - 展示本轮 skipped/conflicted 原因，方便定位搜索失败或同名冲突。

10. 数据修复
   - 扫描已有 CEO 人物。
   - 把人物简介里的履历拆成 facts。
   - 清理脏行业分类和重复 seed。

## 测试计划

- `person-research-plan-service.test.js`
  - 缺失教育/工作经历时生成补搜查询。
  - 已有 accepted facts 时不重复补搜。
  - 查询必须包含公司上下文。

- `person-public-enrichment-step.test.js`
  - 拒绝 name-only 页面。
  - 公开简历/个人主页 搜索摘要通过上下文和字段门禁后能生成 accepted 事实。
  - 公开可读 公开简历/个人主页 页面能进入工作/教育字段抽取。
  - 登录墙、验证码、robots 或 403 的 公开简历/个人主页 页面只保存 link-only evidence 和 skip reason。
  - 同名不同公司不混淆。

- `person-field-extraction-service.test.js`
  - 抽取中文教育经历。
  - 抽取曾任/历任工作经历。
  - 抽取新闻、观点、外部链接。

- `person-quality-gate-service.test.js`
  - 风险事实必须有强来源。
  - 弱证据履历被 skipped，不进入正式事实。
  - 同名冲突进入 conflicted。

- API 测试
  - 创建人物补全任务。
  - 查询自动发布结果和 skipped/conflicted 原因。
  - 补全资料通过质量门禁后刷新人物展示。

- 前端测试
  - 人物详情履历区显示 accepted facts。
  - 本轮 skipped/conflicted 原因可见。
  - 补全资料和搜索线索入口正确触发。

## 首批验收样例

### 孙天祥 / Analemma

输入上下文：

- personName: 孙天祥
- companyName: Analemma
- role: 创始人兼 CEO
- source text: `复旦大学自然语言处理博士，2024年毕业，曾任上海创智学院助理教授`

期望：

- `current_role`: Analemma · 创始人兼 CEO · 当前任职
- `education`: 复旦大学 · 博士 · 自然语言处理 · 2024
- `work_experience`: 上海创智学院 · 助理教授
- 搜索查询必须包含 `孙天祥` 和 `Analemma` 或已确认上下文。
- 不能生成第二个孙天祥人物。

## 2026-07-19 实施记录

已完成：

- 独立人物研究计划、首轮身份/简介检索、字段覆盖评估和缺口驱动第二轮补搜。
- official、career profile、academic、media、social 等来源归类及人物/公司上下文过滤。
- 统一质量门：强证据直接 accepted，弱证据只保留 evidence/skip reason，风险与冲突进入 conflicted。
- CEO enrichment 通过实体级 Postgres adapter 原子更新人物及受影响公司，不再依赖普通 full-state 读写。
- 公司审批后的人物发布、详情页“搜索线索”统一进入持久化 `person_deep_research` worker。
- 手工文本、URL+正文和离线模式复用同一质量门；URL 作为原始引用保留，不再因为
  `link_only` 误拦正文事实，也不再生成新的 pending 事实。

线上验收与持续观察：

- `person-derived` 历史债的 audit、dry-run、确定性 backfill 和 strict audit 已完成。
- 后续持续抽查低覆盖人物、同名人物和受限来源，观察 skipped/conflicted 分布。
- 新出现的语义质量问题进入 AI 定点修复或实体核验，不恢复读时兼容和正则猜测。

### 同名 CEO

输入：

- 同名人物 A：公司甲 CEO。
- 同名人物 B：公司乙 CEO。

期望：

- 不按姓名合并。
- 搜索和候选事实必须绑定公司上下文。
- 如果来源只出现姓名，不出现公司/履历交集，则只作为低置信线索。

## 非目标

- 不绕过登录、验证码、robots、限流或条款限制抓取 公开简历/个人主页 私有内容。
- 不把模型搜索摘要当成已确认事实。
- 不一次性迁移到独立人物表。
- 不让未通过同名校验、证据门和冲突检查的自动事实覆盖人工事实。
