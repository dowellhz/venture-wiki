---
Author: "@codex"
Created: 2026-08-01
Updated: 2026-08-01
Status: Reference
---

# EWIP: 自主知识学习与可信维护闭环

## 动机

系统已经具备自动研究、入库、质量门、Wiki Lint、版本、问答、网页语料和统一运行控制台，但这些能力之间仍存在五个断点：

- Wiki Lint candidate 只有松散的 `kind` 和展示字段，缺少统一 payload 契约、冲突策略和可执行 Effect IR。
- 引用可以被后置 Lint 检查，版本可以记录字段差异，但写入边界尚未统一阻止新增无效引用和严重内容回归。
- 问答会在当前请求内补搜索，却不会把稳定的知识缺口转成可恢复、可去重的研究任务。
- 网页语料只保存实际抓取成功的页面，搜索中发现但当次未使用的高价值结果无法在后台受控补齐。
- 统一运行控制台解释“任务发生了什么”，但还缺少以条目和证据为中心的维护变更流。
- 条目已经保存权威财务和融资结构化数据，但正文展示仍以表格为主，缺少受数据契约约束的派生图表。

目标不是引入另一套 agent、任务引擎或审批流，而是把既有领域能力连接成可验证的自动闭环，让系统在不扩大人工审核范围的前提下提高自动修复率、知识复用率和变更可解释性。

## 方案

### 阶段一：Wiki Lint Candidate Registry 与 Effect IR

在 `quality/` 下建立单一 candidate registry。每种 candidate kind 声明：

- payload 校验器与确定性 normalizer；
- `fix` 或 `dispatch` 分类；
- 自动应用模式；
- 冲突组、是否需要 preview；
- Effect compiler。

`wiki-lint-finding-model` 只负责编排 finding，不再复制 kind 规则。Candidate 在进入 finding 时校验并保留结构化 payload；非法 AI candidate 转成可观测的 validation finding/detail，不进入执行器。Effect 是声明式写入意图，不直接执行 SQL；现有 application/apply service 仍拥有执行权威。

同一目标上的互斥 Effect 在 propose/normalize 阶段合并或拒绝，避免第一个修复改写内容后使后续 patch anchor 失效。所有执行保留 candidate、effects、结果和错误。

### 阶段二：引用写入门禁与版本回归信号

新增两个纯领域服务：

- Citation Write Gate：只校验本次新增或修改的引用，确认 source 存在且 quote 能在权威来源正文中定位；历史未触碰的脏引用保留为 warning，不阻断无关变更。
- Entry Regression Signal：比较前后版本的正文体量、14 核心栏目覆盖、引用数量、可验证引用比例和来源覆盖，输出结构化 severity 与 repair targets。

写入门禁接入 entry approval、regeneration merge、Wiki Lint apply 和版本记录前的共享发布准备边界。版本仍由 `entry-version-service`/store 记录；回归信号写入 version diff/audit，不在业务 Service 中写 SQL。

### 阶段三：问答知识缺口工作项

QA 在最终审计确认覆盖不足时，生成结构化 `KnowledgeGapObservation`，包含实体、问题、缺失证据槽、引用状态和查询建议。新的工作项服务负责：

- 按实体身份、缺失槽和规范化问题去重；
- 累积出现次数和最近发生时间；
- 对绑定条目的高价值缺口立即创建定向研究 Job，重复缺口按次数限制自动尝试；
- 将研究结果送入既有 ingest、quality gate 和发布链；
- 记录 resolved、evidence_pending、failed 和 retryable 结果。

QA 不直接写条目，研究 Job 不绕过入库和发布质量门。单次低价值问题只留观察；重复问题、关键字段缺口或高业务价值问题自动触发。

### 阶段四：受控 Corpus Frontier

Corpus Frontier 包含两条互补游标：

- 条目/来源变更游标只扫描上次成功游标之后的 corpus 变化，按稳定 Job ID 投递定向 Wiki Lint；全部投递成功才推进游标。
- 网页候选游标把搜索阶段发现但尚未读取正文的合格 URL 保存为 placeholder，再由 worker 受控抓取。

扩展现有 `wiki_web_page_corpus`，允许保存尚未抓取正文的 search candidate，并记录状态、优先级、来源任务、尝试次数、下次重试时间和失败原因。

只有满足以下条件的候选进入 frontier：

- URL 通过公共 URL、安全和去重策略；
- 搜索排名、来源质量或字段覆盖收益达到阈值；
- 不属于已知噪声、已抓取有效页面或 retry exhausted 记录；
- 每次研究和每个 host 均受预算限制。

后台 worker 通过 repository 的 claim 方法领取批次，复用现有 crawler、host limiter、Result/Retry 和页面质量审计。抓取失败保留 placeholder 与重试信息；达到上限后进入 exhausted，不循环重试。

### 阶段五：维护证据流

新增只读 `MaintenanceEvidenceProjectionService`，从 entry versions、Wiki Lint executions、知识缺口工作项、引用门禁和关系投影生成统一维护事件：

- `entry_created`
- `entry_refreshed`
- `citation_repaired`
- `fact_corrected`
- `knowledge_gap_closed`
- `relation_connected`

事件展示条目、版本、来源、字段变化、自动修复原因和结果，但不成为新的写入权威。API 复用现有 entry/operation 权限；前端在条目详情和系统状态页按需读取，继续使用自适应轮询，不引入 SSE。

### 阶段六：结构化正文可视化

参考 Wikova 将 Usage Charts 封装为小型 typed primitives、将知识关系图保持为派生视图的边界，在主站条目增加只读 Chart Projection：

- 只读取 `formattedSections.financialData` 和 `formattedSections.financingData`，不从自然语言抽取或猜测数值；
- 多期同口径指标生成折线图，分类比较生成柱状图，同币种且至少两轮的融资金额生成柱状图；
- 金额、百分比和普通计数按单位分组，不在同一坐标轴混画；混币、范围值、单位不明或有效数据覆盖不足时不生成图表；
- 图表使用可访问 SVG，保留标题、图例、单位、数据点提示和派生说明；权威表格始终保留在图表下方；
- 图表是渲染期派生物，不写回条目、不新增表、不改变审批和发布质量门。

## 自动闭环策略

### 自动通过条件

- candidate payload 合法，Effect 与目标状态匹配且不存在未解决冲突；
- 写入使用最新版本或成功完成 fresh-snapshot retry；
- 本次新增/修改的引用全部可定位；
- 正文完整、领域发布质量门通过；
- 不存在仍生效的 critical/high 事实阻断或实体身份冲突。

满足条件时必须自动应用并发布，不因 AI 生成、medium/low warning、可选测评缺失或传统审核习惯停留在待审核。

### 自动修复路径

- payload 非法：返回结构化校验问题，重新生成该 candidate；
- 版本过期：读取新快照，重新 compile/preview 后有限重试；
- 引用不可定位：重建引用或只重生成受影响字段；
- 核心栏目或正文回归：从前一版本保留未被新证据推翻的内容，再定点补全缺失栏目；
- 证据不足：创建定向研究任务，完成后重新进入质量门；
- 外部服务暂时不可用：统一 Retry 后保留 retryable 状态和重试入口。

### 人工介入条件

- 实体身份无法可靠判定；
- 关键证据互相矛盾，自动审计无法确定取舍；
- critical/high 事实冲突无法定位或安全隔离；
- 正文为空或严重截断且自动恢复失败；
- 删除、不可逆合并等高风险操作。

普通 warning、medium/low 提示、单次抓取失败和可恢复的版本冲突不得进入人工审核。

### 失败后的内容保留

- Candidate、Effect、preview、执行结果和失败原因进入审计/执行记录；
- 已生成正文保存为草稿或版本快照，不因门禁失败丢弃；
- 知识缺口与 frontier placeholder 保留 retry、archived 或 exhausted 终态；
- 维护投影读取失败不删除或改写任何来源记录。

## 数据与迁移策略

- 阶段一优先使用代码契约，不新增表。
- 阶段二优先把回归信号写入现有 version diff/audit；需要独立查询能力时再增加有界 JSONB 字段迁移。
- 阶段三新增知识缺口工作项表和显式状态机，业务通过 repository 访问。
- 阶段四扩展 `wiki_web_page_corpus`，迁移必须幂等并注册到 schema migration registry。
- 阶段五只做现有权威记录的读投影，不新增维护事件双写表。
- 阶段六只做渲染期派生，不新增存储字段或迁移。

## 实施顺序

1. Candidate Registry、payload schema、冲突策略和 Effect IR。
2. 引用写入门禁与版本回归信号。
3. 知识缺口 observation/work item 与自动研究编排。
4. Corpus Frontier repository、worker 和 crawler 集成。
5. 维护证据投影、API 和前端。
6. 结构化正文 Chart Projection、SVG 渲染和表格降级。
7. 全量回归、文档和生产迁移说明。

每一阶段必须独立通过测试并保持旧数据可读，后续阶段不得成为前一阶段上线的强依赖。

## 影响范围

- `quality/`：Candidate Registry、Effect IR、引用门禁和回归信号。
- `entry/`：发布准备、版本 diff 和再生成写入边界。
- `qa/`：知识缺口 observation，不直接写条目。
- `storage/postgres/`、`sql/migrations/`：知识缺口与 frontier repository/migration。
- `crawler/`、`scripts/`：受控 frontier worker，复用现有抓取与限流。
- `operations/`、`routes/`、`frontend/`：维护证据只读投影和展示。
- `frontend/`、`entry/entry-formatting-adapter.js`：结构化正文图表投影、可访问 SVG 和表格降级。
- `tests/`：所有新模块使用注入 mock，不依赖真实数据库、网络和文件系统。

## 实施结果与运行配置

六个阶段已接入现有模块化单体，没有新增第二套任务状态机或直接写条目的 QA 捷径：

- Candidate Registry 是 kind、payload、Effect 和冲突组的唯一代码契约，原有 Wiki Lint 执行器继续拥有写入权威。
- entry approval、定向 regeneration 和 Wiki Lint apply 共享引用写入门与回归保护；可确定恢复的正文、栏目和来源自动恢复，剩余 high 风险阻断保留草稿。
- QA 缺口通过 Postgres 指纹去重和原子 claim 投递 `knowledge-gap-research`；worker 调用既有 `regenerateEntryDraft(autoApprove=true)`，不绕过质量门。
- corpus 变更游标投递增量 Wiki Lint；网页 URL frontier 使用 lease/claim、host 预算、有界重试和 exhausted 终态。
- `/api/maintenance/evidence` 只读投影版本、Lint、知识缺口和写入门审计；条目版本面板按需加载展示。
- 条目财务时序、分类比较和同币种融资序列按确定性契约派生折线图或柱状图；不可靠数据自动只显示原表格。

新增幂等迁移：

- `202608010003_knowledge_gap_work_items`：知识缺口工作项及队列索引。
- `202608010004_web_corpus_frontier`：网页 frontier 状态、lease、重试字段与索引。

后台 worker 可选配置均在启动层读取，未配置时使用有界默认值：

- `CORPUS_FRONTIER_INTERVAL_MS`，默认 5 分钟。
- `CORPUS_FRONTIER_BATCH_SIZE`，默认 25。
- `WEB_CORPUS_FRONTIER_INTERVAL_MS`，默认 5 分钟。
- `WEB_CORPUS_FRONTIER_BATCH_SIZE`，默认 10。

Postgres 关闭时持久化缺口与 frontier 调度显式跳过，当前回答和已生成内容仍保留；开启 Postgres 后由现有 schema migration runner 应用迁移并恢复持久任务处理。

## 验收标准

- [x] Candidate kind 只有一个权威 registry；非法 payload 无法进入执行器。
- [x] Effect 可 preview、可审计，互斥写入在执行前被识别。
- [x] 新增/修改引用在发布前验证，历史未触碰引用不会阻断无关更新。
- [x] 严重正文缩减、核心栏目丢失和引用坍塌会触发自动修复或高风险阻断。
- [x] 低覆盖问答可形成去重工作项，并在满足策略时自动研究、入库和发布。
- [x] Frontier 只抓取符合策略的候选，支持并发 claim、重试上限和失败保留。
- [x] 维护证据流能解释新增、刷新、引用修复、纠错、缺口关闭和关系连接。
- [x] 自动通过、自动修复、人工介入和内容保留均有结构化审计结果。
- [x] 不新增强制人工审核、第二任务状态机、跨域双写或常驻 SSE。
- [x] `npm run check:syntax`、`npm run lint` 和 `npm test` 通过。
- [x] 图表只从权威结构化字段派生，不从自然语言猜数值，不写回条目。
- [x] 金额、百分比、普通计数和不同币种不会在同一坐标轴混画。
- [x] 图表具备可访问说明并与原表格并存；不适合画图时稳定降级为表格。

## Review 意见

- @codex: Wikova 的 typed candidate/effect、引用落点验证、query-scoped research、corpus frontier 和 maintenance feed 有参考价值，但不照搬其服务拆分、BullMQ、SSE、业务层 SQL 或默认人工纠错审批。
- @codex: 六个阶段已完成实现和全量回归；方案遵循模块化单体、依赖注入、Result/Retry、状态机、派生视图和默认自动发布原则，转为 Reference。
- @codex: Wikova 的 Usage Charts 和 Knowledge Graph 证明 typed chart primitive 与派生视图边界可复用，但其正文没有自动选图；本项目第六阶段基于自身 `formattedSections` 增加确定性正文图表，不引入 PPTX 或自然语言数值抽取。
