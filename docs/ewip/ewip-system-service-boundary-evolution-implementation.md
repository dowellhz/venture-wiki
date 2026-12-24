---
Author: "@codex"
Created: 2026-10-05
Updated: 2026-10-05
Status: Draft
---

# 全系统领域服务边界与运行单元演进：实施与验收附录

本文是[主 EWIP](ewip-system-service-boundary-evolution.md)的实施附录。领域划分、数据所有权、接口和一致性规则以主 EWIP 为准；模块依赖矩阵、运行单元装配、协议字段、恢复语义和逐批完成定义见[实施详细设计](../architecture/system-service-decomposition-implementation-design.md)。

## 当前实施状态

| 阶段 | 状态 | 当前证据 |
| --- | --- | --- |
| 阶段 0：基线与决策冻结 | 已完成（代码） | ADR-006；[领域服务所有权与迁移台账](../architecture/service-boundary-ownership-inventory.md)；89 张 schema 表的 owner、85 张表的现存直接 SQL writer、Entry/Draft 高风险 writer 及通用 Entry 写方法 callsite 均有机器可读非增长门禁；生产观测仍随各阶段 canary 执行 |
| 阶段 1：Contract Kernel | 已完成 | `core/contracts/`；模块契约注册、唯一 owner、schema 兼容和版本化 handler 测试 |
| 阶段 2：Workflow Runtime 与 Outbox | 已完成（代码） | migration registry、原子 `entry.published.v1`、检索/通知消费者、Feishu 稳定 UUID、Inbox 去重、崩溃续投、lag/dead-letter 健康指标、灰度 owner 切换和部署验收均已实现；尚未启用生产灰度 |
| 阶段 3：Entry 与 Quality 原子边界 | 进行中（发布、归档与版本化编辑纵切已完成） | Quality Decision 已按内容/policy revision 独立持久化，并通过只读/纯构造 Application Module 和 `quality.latest-decision.v1` Query 从详情读取；模块不拥有发布或 Entry 状态修改能力。发布原子提交 Entry、Decision、Audit、Outbox；`entry.publish.v1` 与 `entry.archive-draft.v1` 已由 Entry Application Module 拥有并供生产路由调用；发布、归档、删除、再生成具备 stale revision 拒绝测试；版本化编辑已在真实 PostgreSQL 验证并发 fencing、事务回滚和 Store 重建读取；仍需把其余存量 Entry 更新迁移到窄 Command |
| 阶段 4：Entity Identity 边界 | 进行中（主要创建纵切、人物—公司及投资机构—公司关系已接入） | identity/alias/external identifier/resolution/redirect/relationship schema、领域模型、窄 Repository Port、Application Module 与版本化契约已建立；中文 Entry 审批、人工 Entry 创建、公司发布后人物创建和海外原生公司发布均执行创建前解析；发布投影与有写保护的存量回填工具已完成；已发布人物合并强制人工确认并原子提交 redirect；拆分有 revision、资源存在性与审计保护；人物结构化公司关系具备权威 current state、append-only history、revision 与审计；海外融资通过稳定 investor registry ID 投影机构/人物 `invested_in` 关系并以 Outbox/Inbox 重试，受保护的 Identity 回填入口也会顺序补齐海外公司身份和融资关系；通用 Entry 写入口已逐文件标注实体创建保护与退出条件；仍需生产回填/canary 和按基线迁移 legacy/adapting 入口 |
| 阶段 5：Research、Generation 与自动化定义 | 进行中（十二个纵切完成） | Evidence Bundle v1、Artifact Reference、Pipeline Definition 校验器及会前研究、会议纪要、中文公司公开资料 enrichment、海外 profile、人物 CEO 补全、行业论文、招股书完整 workflow、行业研究报告、融资月报、法律文件索引、中文与海外融资雷达独立 Search Port 纵切已落地；其余领域按迁移台账推进 |
| 阶段 6：六运行单元切换 | 进行中（代码已具备 owner 释放开关） | 六类运行单元、入口、Job 类型与 schedule 的机器可读清单和唯一 owner 校验已建立；Content/Maintenance 已有互斥白名单入口与启动冲突保护；API 持久长任务、批量入库、维护 scheduler、报告 scheduler、演示生成、行业文档分析与人物重复判断均可通过互斥配置释放给目标 worker；目标报告 scheduler 只派发统一 `financing-report-scheduled-run` 持久 Job，兼容入口仍保留 Manifest/CLI 回滚路径；尚未切换生产 claim owner，其余兼容进程整合与生产 canary 仍待完成 |
| 阶段 7：删除兼容路径 | 进行中（Artifact retention、客户端整库状态 API 与显式业务整库写 fallback 纵切完成） | 统一 Job cleanup 已能按引用、年龄、文件数与字节预算清理招股书 workflow Artifact；浏览器与 internal worker 的完整状态 GET/POST 已删除；Lint、人物补全、中文雷达和本地入库改为 target/projection merge，业务代码已无 `appendFullStateWriteFallback` 调用；其余 full-state 读取、跨领域 Store、旧状态/retry/identity 兼容路径仍按基线退出 |
| 阶段 8：评估网络服务化 | 未开始 | 必须在阶段 7 验收和生产 canary 后，以容量、故障、发布和权限数据决定是否拆网络服务 |

“已完成”表示该阶段在当前工作树的代码和自动测试中达到本附录验收条件，不代表已经合并、部署或完成生产观察周期。

### 本轮实施证据

- 阶段 0 已将全部 schema 表与直接 SQL writer 纳入 `service-boundary-schema-write-baseline.json`：当前 89 张表全部具有明确领域 owner，85 张存在直接写入的表覆盖 74 个生产 JS/MJS 文件；架构测试会扫描 INSERT/UPDATE/DELETE，新增表、增加或移动 writer 均需显式更新基线评审，不能只靠目录约定形成跨域旁路；
- Entry 审批提交在同一 PostgreSQL 事务内写入 Entry、来源关联、pipeline 状态和 Outbox Event；任一步失败均整体回滚；
- 同一审批事务同时追加 revision-bound Quality Decision 和稳定 ID 的 `draft.approve` Audit；组合根结构测试防止把 durable adapter 误接到非提交 Store；
- 草稿读取暴露基于 `content_hash` 的 optimistic revision，发布提交在锁行后验证；Entry 删除和再生成验证数值 revision，旧页面/旧任务返回明确 conflict 且不产生部分写入；
- 人工退回与定时过期归档均携带 `expectedDraftRevision`；PostgreSQL 在锁定草稿后验证 content hash，active 草稿的迟到命令返回 `DRAFT_REVISION_CONFLICT` 且不修改正文、来源或 pipeline，已进入终态的重复归档则幂等跳过。生产 API 通过 `entry.archive-draft.v1` Command，发布通过 `entry.publish.v1` Command；
- 被阻断正文仍原子保留为 Draft 并追加 Quality Decision；条目/草稿详情可查询最新决策，后续人工绕过会以不同 decision fingerprint 留下独立历史；
- Entity Identity 使用权威公司名与人物名规范化器生成带 scope 的 canonical key；alias 保持 identity-scoped，同名可以返回多个候选而不会被名称规则直接合并；resolution decision 绑定 subject revision 和 decision fingerprint，变更判断不会覆盖历史；
- `identity.resolve-before-create.v1` 已提供统一创建前决策：无候选时只有在持久化 `create_new` decision 后才允许创建；存在候选而缺少证据评估时保守进入实体核验；自动链接必须命中实际候选、置信度不低于 0.9 且携带结构化证据，名称相同本身不足以自动合并；决策写入失败时流程 fail closed，但上游正文/候选仍应保留；
- 中文 Entry 审批在质量门后、写入前执行身份解析；manual review 或 Identity 不可用时草稿保持可见且不写新 Entry。人工 Entry 创建返回规范化后的 retained input。中文雷达最终走相同审批链，不能旁路创建；
- 公司发布后的 CEO/核心人物自动建档也经过 Identity Port；已有明确人物则定点补充公司关系，同名歧义只追加可观测 review，不再自动创建第二个已发布人物；
- 海外原生公司在高成本 profile pipeline 前执行身份解析，歧义时保留雷达候选且不启动生成；发布成功后以独立可恢复 checkpoint 注册 `us_company` identity，身份投影失败不会重跑已经完成的公司提交；
- `identity.metrics.v1` 与受保护的 `GET /api/identity/metrics` 报告 active identity/alias/external identifier/relationship、已撤销关系、歧义 alias key、潜在重复 canonical group、各 resolution outcome 和人工核验率；
- 外部标识独立存入 `wiki_entity_external_identifiers`，同一 entity type、identifier type、规范 key 和 scope 只能属于一个 identity；统一社会信用代码、注册号和 LEI 的精确命中可以确定性链接，网站域名、LinkedIn 等弱标识只提供候选，不单独触发自动合并；冲突注册整体回滚；
- `scripts/backfill-entity-identities.mjs` 可将存量已发布公司、人物和海外公司幂等投影到 Identity；海外目标在公司 Identity 成功后继续从 canonical funding bundle 投影投资机构关系，关系失败会保留已注册身份并作为逐项失败等待安全重试。入口默认是有限条数 dry-run，写入必须显式 `--execute --expected-commit <完整 main SHA>`，并记录完成审计与逐项失败；
- `entry.published.v1` 新增身份投影 consumer，以 `entryId + revision` 作为幂等边界，将已发布公司/人物及其 alias 注册到统一 Identity Port；该投影失败会进入 Outbox 重试，不回滚已经提交的 Entry；
- 人物重复判断即使置信度很高，只要任一实体已发布就必须进入人工确认；确认后的合并在同一事务内锁定 survivor、duplicate 和受影响公司，校验全部 Entry revision，追加版本、改写人物和公司关联、转移来源、删除重复项并记录审计；任何 stale revision 都整体回滚；
- Identity ID 对新数据按 canonical resource 稳定生成；历史数据若已有同一资源的 active identity，注册与回填会复用旧 ID 并重映射 alias/identifier，避免 rename 或升级制造第二 identity；同一资源只能存在一个 active identity；
- 合并后的 alias 与 external identifier 会通过 `wiki_entity_identity_redirects` 解析到 survivor；人工拆分必须提供 expected revision、持有行锁并原子写审计。若 duplicate 对应的 Entry/US company 已删除，拆分会返回 `IDENTITY_SPLIT_RESOURCE_RESTORE_REQUIRED` 并保留 redirect，禁止产生指向不存在实体的 active identity；
- 人物—公司权威关系写入 `wiki_entity_relationships`，每次创建、更新和撤销同时追加 `wiki_entity_relationship_events` 与 Audit；写命令校验两个 endpoint 均为 active identity、expected revision 和 source revision fingerprint。人物发布投影只接受结构化 company Entry ID，不按名称猜测；完整快照会撤销已移除事实，任一目标 identity 暂缺时保留旧关系等待重试；迟到的旧 Entry revision 不覆盖新关系；查询与后续投影会跟随 merge redirect 并复用原关系记录；
- 投资机构已使用独立 `organization` Identity，不复用公司条目身份。海外 canonical funding 事务会原子追加 `us-company.funding-updated.v1` Outbox；Maintenance consumer 重新读取最新 v3 funding bundle，只接受 `projectionEligible=true`、带稳定 `wiki_investor_entities.id` 且类型明确为 organization/person 的投资者，以 `identity.project-investor-relationships.v1` 建立 `invested_in` 关系。unknown、类型冲突或公司 Identity 尚未可用时保留待处理并重试，不按名称猜测、不撤销已有关系；Outbox 写失败会使融资事实事务整体回滚；
- `entry-write-callsite-baseline.json` 对所有 `writeEntryRecord`、`commitEntryRecords`、`commitIngestResultState` 和 `commitApprovedDraftState` 调用文件记录用途、实体创建保护与退出条件；自动测试拒绝新增未登记入口。该门禁证明当前入口集合不再静默增长，但不把 `caller-command-required` 视为最终安全状态，后续仍需按 exit plan 收窄通用 facade；
- Research 已建立 Evidence Bundle v1：显式记录 subject、输入 revision、producer/strategy/provider、来源身份与有限引用、claim/conflict、完整性、预算和 Artifact Reference；内容 hash/bytes 可验证篡改，dangling source link 不进入 Bundle。统一的是输出契约，中文 Chromium Search 与海外英文 Bing 的 Provider 和政策仍保持独立；
- Workflow Runtime 已建立可校验 Pipeline Definition，强制 owner、版本、有序阶段、预算、外部副作用 idempotency key、checkpoint 和终态。会前研究与会议纪要已形成两个纵切：`evidence-normalized` checkpoint 同时保存 Bundle v1 与内容寻址 Reference，恢复可直接复用；会议纪要保留既有 evidence DTO 供验证/报告消费，避免迁移时丢失 metric 等领域字段。全系统迁移矩阵见 [`research-generation-pipeline-inventory.md`](../architecture/research-generation-pipeline-inventory.md)；
- 中文公司公开资料 enrichment 同样由显式 Definition 驱动阶段清单和预算，最后一步把上传材料与已通过主体审校的公开页面规范化为 Bundle v1。默认 provenance 明确记录 `cn-chromium-search`/`chromium-search`；只有显式 `ensearch=1` 才记录海外英文 Bing，统一契约没有合并两套 Provider 配置；
- 海外 profile durable pipeline 在来源补全与 14 栏 profile 生成之间新增纯 `evidence` 阶段，Bundle provenance 固定为 `overseas-english-bing`/`bing-direct`，并由 Definition 守卫完整阶段集合。失败后 Bundle、profile 草稿和下游进度继续由同一 lease/checkpoint 保留；这次改造没有移除或缩减海外详情的 14 个核心栏目；
- 人物 CEO 补全已删除领域自建 checkpoint 状态机，改用统一 stage checkpoint 的串行持久化、Result 失败识别和版本兼容规则；来源收集后先保存人物 Bundle v1，再做 AI 事实抽取。历史 v2 flat artifacts 会就地映射为按阶段 artifacts，已完成搜索不会因格式升级重复执行；
- 行业论文 research 与 finalization 已各自声明独立 Definition，保留各自输入 revision 与预算；ODR research artifact 同时保存 Bundle v1/Reference。兼容的历史 research report 会在恢复时原位补充 Bundle，而不是为了新元数据再次运行高成本 ODR；
- 招股书现有 research dossier 继续是领域权威结构，不另建重复数据库；其 `evidence_ready` checkpoint 仍同时保存通用 Bundle v1/Reference。完整 submit→fetch→parse/OCR→analysis→quality→persist→publish 已新增版本化 Definition，并在持久 Job lease 内复用统一阶段 checkpoint；解析、报告与草稿等大产物写入原子、带 hash 校验的内容寻址 Artifact，Job checkpoint 只保存引用。相同输入从失败阶段续跑，变更 `userFocus` 或模型 revision 时复用 PDF/解析前缀，只失效分析及下游；来源、流水项和草稿使用稳定身份，checkpoint 回执丢失不会制造第二份记录。同步测试调用不伪装成持久流程，只有真实 Job context 才启用该 Runtime；
- 法律网页补证的所有结果（成功、无缺口、Provider 不可用和失败）现在都返回 Bundle v1/Reference；失败不伪装成空成功，而是在 completeness 中保留 gap。法律文件索引已声明四阶段 Pipeline Definition，并在 PostgreSQL 模式复用统一 lease/checkpoint/retry/retention Runtime；原件、抽取正文和 chunks 留在各自受控 Store，checkpoint 只保留路径、hash、计数等紧凑引用。`legal_files.index_revision` 与 chunks 在同一事务提交，索引提交后 checkpoint 回执丢失时可直接续接而不重复 embedding；交互式问答仍按请求生命周期执行，不伪装成持久长任务；
- 行业研究报告已由 Definition 驱动 plan、seed source、ODR generate、source audit 和 evidence normalization；最终可见 material 携带 Bundle v1/Reference。若发生一次有界定点修复，最终 Bundle 使用新的 artifact revision 并反映修复后的已验证来源，高成本初始研究仍从 checkpoint 复用；
- 月度融资报告的 collect、分类、digest、主题、公司上下文、图表、研究、审计、Evidence Bundle、渲染、保留和发布 12 个阶段已有权威 Definition，并由生产 CLI 显式绑定；现有 lease/checkpoint、失败最佳产物和重试预算保持不变。结构化融资事件 claim 会关联其来源 URL，事实审计中断与关键冲突进入 Bundle completeness/conflicts，Bundle 与 Reference 随可见 Draft/Entry 保留；月报发布原子产生 Outbox，独立 consumer 以 Inbox effect 创建稳定 `monthly-financing-email-delivery` Job，Delivery worker 按 `(entry_id, version_no)` 精确读取冻结版本并以稳定 Provider 幂等键发送。缺失版本、收件人或 Provider 失败均保留任务重试，不回退到当前 Entry；
- Reporting and Delivery 已新增独立 Application Module，声明周报/月报两个版本化 worker contract，统一提供 Job 类型白名单、任务分派和 retry policy。`report-delivery-worker` 通过 Catalog 注入周报/月报 Delivery Port，不再直接维护两套 `if/else` runner 分支；模块入口受独立测试、依赖方向和契约 owner 守卫；
- Quality Decision 已新增独立 Application Module，服务端默认 Catalog 注入窄 `readLatestDecision` Port；Entry/Draft 详情通过 `quality.latest-decision.v1` Query 获取 revision-bound 结论，不再从路由直接依赖聚合 Store 的质量读取方法。模块只提供纯 decision 构造和只读查询，不暴露发布、Entry 写入或状态迁移，Decision 写入继续只能随 Entry 权威事务提交；
- Retrieval and QA 已新增独立 Application Module，`POST /api/ask`、飞书公司/全局/字段问答以及 Entry 再生成的招股书证据提取均通过 `qa.answer.v1` Query contract 调用注入的问答引擎，不再直接依赖具体 `qaService`。飞书的草稿修复、发布和来源解绑也分别通过 `entry.auto-fix-draft.v1`、`entry.publish.v1` 与 `entry.source-ref.remove.v1`；模块不暴露 Entry/Source 写或发布能力，最小组合缺少真实引擎时注入 fail-closed Adapter，返回明确 unavailable，而不是绕过 Catalog；
- Retrieval/QA 模块接入后的最新全量本地门禁为 7199 项（7195 通过、4 项按测试定义跳过），0 失败；3916 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Research and Evidence 已新增独立 Application Module，分别声明 `research.search.cn.v1` 与 `research.search.overseas.v1` Query contract。CN Port 注入普通 Chromium crawler，overseas Port 注入海外雷达英文 Bing crawler；若两个能力误用同一 Provider 实例，模块启动 fail closed。内部研究 HTTP 路由已优先走 CN contract，地区配额和 Provider 不因统一模块契约而合并；
- Research 模块接入后的最新全量本地门禁为 7202 项（7198 通过、4 项按测试定义跳过），0 失败；3919 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Content Generation 已新增独立 Application Module，以 `content-generation.batch.submit.v1` Command、`content-generation.batch.status.v1` 和 `content-generation.batch.recent.v1` Query 暴露批量入库队列。HTTP 层只传递请求和响应，不再需要了解队列 Store、item processor 或入库编排；持久任务、可见产出、版本和失败保留语义仍由原有权威队列实现负责；
- Content Generation 首个纵切接入后的最新全量本地门禁为 7205 项（7201 通过、4 项按测试定义跳过），0 失败；3922 个 JavaScript 文件语法检查、lint、类型检查与 137 份文档治理通过；
- Control Plane 已新增独立 Application Module，以只读 `control-plane.system-status.v1` Query 暴露进程与主机资源指标。采集实现已从 HTTP 路由移到可注入、可独立测试的 reader；模块和路由都不获得 Entry、雷达、Job、配置或数据库写能力；
- Control Plane 首个纵切接入后的最新全量本地门禁为 7209 项（7205 通过、4 项按测试定义跳过），0 失败；3927 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Automation Family 已新增独立 Application Module，以 `automation.cn-radar.status.v1` Query、`automation.cn-radar.configure.v1` 和 `automation.cn-radar.action.v1` Command 暴露中文雷达管理能力。服务端组合根装配原权威 CN Admin Service，HTTP 路由和统一 Operation 投影复用模块 capability；海外 `us-company` 模块、英文 Bing Provider、地区政策与资源配额没有并入或改写；
- 中文雷达业务层已退出对 `wiki_app_state.financingRadar` 的直接读写：状态访问、管理动作、兼容 scheduler 和 worker 到期判断统一使用 `read/writeFinancingRadarState` 窄 Port，PostgreSQL enabled 但 Port 漏装配时 fail closed。权威 PostgresRadarStore 仍负责紧凑雷达元数据以及候选/运行专用表的事务组合，本地模式继续通过显式 Local Adapter；这不合并中文 Chromium 与海外英文 Bing 的状态、Provider 或候选策略；
- `core/application-domain-manifest.js` 已将十个目标逻辑领域映射到唯一模块名、入口和 factory；自动测试逐一装载并验证稳定版本及非空公共契约，防止领域入口删除、重命名或退化为空壳后文档仍误报完成；
- Automation 与十领域模块清单接入后的最新全量本地门禁为 7213 项（7209 通过、4 项按测试定义跳过），0 失败；3932 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Knowledge Entry 模块已补齐设计中首批 `entry.detail.v1` Query。新的 Entry Detail Query Service 只接收 Entry、Source、处理轨迹、Quality Reader 和本地 bundle 等窄 Port；Postgres 与文件回退均由同一查询语义组装，HTTP 路由优先走 Catalog contract，不再直接决定 Entry 详情的数据访问路径；
- Entry Detail Query 接入后的最新全量本地门禁为 7216 项（7212 通过、4 项按测试定义跳过），0 失败；3935 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- 中文融资雷达 worker 已使用与 API 相同的 Automation Module factory 和 capability graph：worker 只注入 `automation.cn-radar-runner` Port，通过模块 service 执行 scheduled/manual pass 并报告 `isRunning`，同时以 worker contribution 声明 `automation.cn-radar-pass`；API 组合根仍只注入 Admin Port，两种运行单元不会互相获得不需要的能力；
- 中文融资雷达领域已删除私有 Crawler Runtime：候选发现、主体别名核验和入库前补证只依赖 `searchPort.search/searchCompany`。唯一 CN Adapter 位于 `crawler/cn-financing-radar-search-port.js`，由 worker 组合根注入共享的结构化模型、runtime config、取消/超时策略与 Web Corpus Store，并保持惰性初始化；领域目录不再创建 Crawler、Page Runtime 或模型客户端。原 `getCrawlerRuntime` 兼容形状及 `radar-company/financing-radar-crawler-runtime.js` 已删除。候选级延迟重试仍是 Aggregate 的持久 workflow policy，基础设施瞬时失败只使用共享 `withRetry`，没有新增裸 retry loop。该迁移不触及海外英文 Bing Port；
- 海外 Profile Source Refresh 已删除领域内默认基础设施装配：`us-company/profile-source-refresh-service.js` 不再读取 runtime config，也不再创建 Page Runtime、结构化模型、Bing Provider 或 Crawler，只调用 `searchPort.search` 并执行来源身份校验、裁剪与合并。`crawler/us-company-profile-refresh-search-port.js` 是唯一 profile 预算 Adapter，Server Application Module、HTTP 组合根和受保护重建 CLI 显式注入查询/候选/补水/新增来源预算。无 Port 时保留原公司与来源并返回零新增，不会隐式启动另一套搜索运行时；
- 海外雷达 worker 的主搜索运行时也已从 `scripts/us-company-radar-worker-runtime.mjs` 提取到 `crawler/us-company-radar-search-port.js`：worker 不再导入 Playwright、Crawler/Page Runtime、结构化模型或 Bing Provider 工厂，只注入 root/config、Web Corpus、审计和统一取消/超时能力。Adapter 固定 `region=overseas`、`provider=bing-direct`，保持惰性单例、Playwright readiness 审计和海外雷达专用搜索预算；动态 Radar 配置仍由 worker 闭包通过 `getCrawlerConfig` 提供。Discovery、管理搜索测试、主 enrichment、canonical-name 补搜和 correction 补搜现全部只依赖 `searchPort.search`；Application Module 以独立 `us-company.radar.search` capability 注入该 Port，页面抓取继续保留在只服务人工 URL 补证的独立 Crawler 能力中。架构测试禁止这些领域服务重新引用 `crawlerService` 或 `fetchConfiguredSearchInfo`。状态侧也已把目标 Server、worker config、管理 API 与兼容模式收敛到唯一 Overseas Radar Repository Adapter；additive migration 将旧 `wiki_app_state.usCompanyRadar` 导入配置、候选和运行专表，PostgreSQL 运行时不再回退旧 key，生产缺少专用 reader/writer 时 fail closed；
- 招股书七阶段 workflow Artifact 已接入统一 Job cleanup：清理前从仍保留的 `industry-prospectus-analysis` Job 的 checkpoint/result/data 递归收集引用，只选择超过独立 retention 且未引用的规范内容寻址 JSON，并受每批文件数与字节数双预算限制。dry-run 不删除，数据库引用读取失败会中止清理，根目录外路径、非规范文件、近期文件和任何仍引用产物均保留；删除失败会使 cleanup 结果失败并保留可观测路径。该纵切关闭招股书 Artifact 的阶段 7 待办，但不把其他领域 Artifact GC 或整个阶段 7 标为完成；
- 客户端整库状态兼容链路已删除：`frontend/state-client.js` 不再延迟序列化并提交完整 state，状态同步控制器与所有调用端也不再传递 `persistToServer` 假选项；服务端同时删除普通用户和 internal worker 共用的 `POST /api/state` ignored handler。后台任务完成/丢失后的刷新已从完整 `GET /api/state` 切换为注入的 compact reader，两个无调用方的 full-state hydration 方法及完整 GET 路由也已删除。真实写入继续走领域 API/Command，无后端本地模式仍保存 localStorage；`GET /api/state/core` 和独立灾备工具保持可用。静态边界测试禁止重新加入 full-state GET/POST、opt-in 标记或 ignored 审计；
- API compact client response 与本地 Wiki 目录读取已删除完整 state fallback：缺少 `readClientStateCore/readClientState` 时明确 fail closed，不再静默调用 `readState`。原通用 `api-full-state-fallback-reader` 也已删除；融资雷达 admission 的非 Postgres 本地模式改为注入只返回 Job 列表的 `radar-ingest-job-fallback-reader`，Radar 领域服务只消费 `readRadarIngestJobs()`，不再接收任意 scope/fallback 的通用整库读取能力。该 Adapter 记录 `radar.ingest_jobs.local_projection_read`，以 `source=local_state_snapshot` 保留物理文件兼容模式观测，而不再把窄投影误报为调用方整库读取；
- Wiki Lint 的本地运行写路径已删除 `state.full_state_write_fallback`：扫描修复只把声明过的 Entry/Source target 合并到重新读取的最新 snapshot，配置、Lint projection、修复准备、Finding 应用和修复应用也分别只提交自己的字段；未声明/不存在的 target、生产缺少原子 writer 或不支持的类型均 fail closed。跳过运行现在先记录 run 再持久化，消除了旧实现依赖对象引用在写后继续变异的隐式行为。Postgres 生产路径仍优先使用 `writeLintState` 与 `commitLintRepairTargets` 原子边界；Local Adapter 只为无数据库模式保留单写者 snapshot 实现，并保护并发更新的雷达 claim、无关 Entry/Source 和其他 app state；
- 中文融资雷达本地 Adapter 的 Aggregate 与 retained Draft 写入也不再记录或暴露通用 `state.full_state_write_fallback`。两种写入都先重读最新 snapshot：Aggregate 只替换 `financingRadar` projection，Draft 只按 ID 替换已存在目标；其他 Entry、Draft、Source 与跨域 projection 保持不变，目标 Draft 不存在时返回失败。PostgreSQL 模式仍使用专用融资雷达状态和 Draft Store；显式文件镜像仍是受开关控制的兼容 snapshot，不属于领域 fallback；
- 本地入库 Adapter 已关闭最后一处业务 `state.full_state_write_fallback`。`load/reload` 会保存隔离基线，提交时按 ID 计算 Entry、Draft、Source、Pipeline 的增删改，并只合并实际变化的顶层 projection；每个目标都要求最新值仍等于基线或已等于当前幂等结果，否则抛出既有 stale 错误，由入库持久化服务在最新 snapshot 上重放 Source/Draft/Pipeline、自动批准与内容不变量。写成功后才同步内存型 Store 引用，失败不会泄漏半成品；共享 write-fallback helper 已删除，历史审计检查仍保留旧事件识别；
- 海外公司本地目录 Reader 与中文融资雷达本地管理状态 Reader 已改为显式 projection：前者只返回 `usCompanyEntries`，后者只返回 `financingRadar + entries`，不再把 Draft、Source、用户或其他 app state 交给目录/管理服务，也不再记录通用 full-state read fallback。两者仍可从文件 snapshot 取数，但调用方获得的能力和审计均已收窄；生产有原生 PostgreSQL Store 时继续优先使用专用 reader；
- 人物手工资料补全与 CEO 补全的本地读取已共用 `entries` projection，只把人物和关联公司工作集交给领域流程；Draft、Source、Radar、用户等其他 snapshot 字段不会进入长任务内存。目标提交仍会独立重读最新完整 snapshot、校验人物基线并只合并目标人物和受影响公司链接，因此读取收窄没有削弱并发保护。已无调用方的旧 `ingest-research-state-adapter` 同步删除，避免为死兼容层保留虚假的读取能力；
- 中文融资雷达 worker 的本地读取也已按查询拆成投影：运行态只返回 `financingRadar + entries`，Entry/Draft/Source 查询分别只返回目标记录或指定集合，不再把完整 snapshot 交给雷达领域。底层文件读取仍作为非 PostgreSQL 模式实现细节保留，审计改为 `financing.radar.local_projection_read` 并标记具体 projection；
- Feishu connector 的 17 个本地读取 scope 已建立显式字段注册表：公司匹配类只取得 `entries + drafts`，发布结果、报告和广播查询只取得 `entries`，来源命令才可取得 `entries + drafts + sources`；未注册 scope 直接 fail closed。投影在 Reader 内复制后返回，用户、Radar、Job 和其他 app state 均不能进入 Connector，审计改为记录 scope 与授权字段；
- Wiki Lint 的直建/本地兼容读取已收窄为明确工作集：`entries + sources + lintConfig + lintFindings/lintExecutions/lintRuns/lintHealth`，并按需携带 `lintScanPage`；Draft、Job、Radar、用户和其他 app state 不再交给扫描、AI review 或修复流程。专用 PostgreSQL scan/apply reader 可用时仍优先使用；
- Wiki Lint 配置已退出 Server 与 ingest worker 对 `wiki_app_state.lintConfig` 的直接读写，并进一步把 `lintConfig/lintHealth` 迁到 revisioned `wiki_lint_state`。独立 PostgresLintStateStore 提供窄 `read/writeLintConfig` 与内部 compact-state Port；配置和健康度列级更新并分别递增 revision，扫描不会覆盖并发配置修改。findings/executions/runs 只使用专表，运行时不再读取旧数组；additive migration 导入旧紧凑状态与数组并保留旧 key 作回滚核对。写配置不再通过整份 lint state 替换，因此不会删除或覆盖 findings、executions、runs。PostgreSQL enabled 但窄方法漏装配时 fail closed，worker 仅在专用写成功后按原策略镜像本地 config；
- Company Directory 分类配置已从 `wiki_app_state.companyTaxonomy` 迁到 revisioned `wiki_company_directory_taxonomy`。`commitCompanyDirectoryTaxonomy` 在事务 advisory lock 内校验 expected taxonomy、递增 revision、重建目录投影并追加审计；并发提交串行后旧 expected taxonomy 会 fail closed。additive migration 只在专表为空时 seed 并保留旧 key 作回滚核对；Research Graph、入库上下文、增量合并 CLI 及 compact/full compatibility view 只读新 owner。通用 `syncState` 默认不迁移分类，只有文件首次 bootstrap 和显式 normalize-state 可开启 owner-scoped migration writer；
- Corpus Frontier 的扫描 tuple 已从 `wiki_app_state.corpusFrontierCursorV1` 迁到 `wiki_corpus_frontier_cursors`。additive migration 只在专表为空时导入旧值并保留旧记录作回滚证据；运行时只调用 Knowledge Maintenance Repository 的窄 reader/writer。writer 使用数据库 tuple 比较做单调 upsert，重复 worker 或迟到批次不能把游标回退；确定性 Job ID 继续使并发扫描产生的重复 enqueue 幂等；
- Research Graph Knowledge 已从 `wiki_app_state.researchGraphKnowledge` 迁到 `wiki_research_graph_knowledge_state`。Retrieval/QA Repository 只暴露带 revision 的 snapshot 与 expected-revision writer，PostgreSQL enabled 但窄能力漏装配时 fail closed；确认/忽略候选发生 CAS 冲突后会读取最新 snapshot、重新验证候选并在最多 3 次预算内重试，避免覆盖同期人工判断。additive migration 仅在专表为空时 seed，旧 key 暂留作回滚核对且运行时不再读写；
- Auth 的 `users/authSessions` 已从通用 app-state 迁到 Control Plane 的 `wiki_auth_state` Aggregate。用户管理、登录、退出和会话清理统一通过原子 mutation Port；writer 以 expected revision 做 CAS，冲突时从最新 snapshot 重新应用变更并最多重试 3 次。删除用户会在同一次提交中撤销其会话，登录持久化失败会移除进程内临时会话，PostgreSQL 漏装专用能力时 fail closed；首次 migration 原子 seed 两个旧 key 并保留旧值供回滚核对，兼容 full-state 导出也只读取新 owner；
- 中文雷达配置与调度元数据已从 `wiki_app_state.financingRadar` 迁到 `wiki_financing_radar_state`，与既有候选、运行、通知 claim 专表共同构成 CN Radar 的唯一持久 owner。additive migration 会在不覆盖专表记录的前提下导入旧元数据、候选和运行数组，旧 key 保留用于回滚核对；运行态、compact/full compatibility view 和显式 full-state migration 均只读写新 owner。Entry 删除联动改为显式注入 `FinancingRadarRepository` Port，`WikiRepositoryV2` 不再暴露任意 app-state get/set；
- 本地入库工作 snapshot 已收窄为 `entries/drafts/sources/pipeline + companyTaxonomy + draftCount`；其他领域 projection 只在 target commit 重读最新底层 snapshot 时被保留，不进入长任务。写侧同时只允许四类记录 target 和 `companyTaxonomy/draftCount` projection，临时加入 Lint、Radar、用户等顶层字段会 fail closed；
- 中文雷达 Worker 接入后的最新全量本地门禁为 7217 项（7213 通过、4 项按测试定义跳过），0 失败；3935 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Content worker 的批量入库消费生命周期已接入与 API 相同的 `createContentGenerationModule()`：只有真实 Queue 同时提供 `start/stop` 时模块才贡献 `content-generation.batch-ingest` worker；重复启动由单一 in-flight composition promise 抑制，启动失败会 dispose Catalog，关闭先停止队列再释放模块。API 的 fail-closed Queue 不具备 lifecycle，因此不会误报或启动后台消费；
- Content worker 模块生命周期接入后的最新全量本地门禁为 7218 项（7214 通过、4 项按测试定义跳过），0 失败；3935 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Knowledge Entry 模块新增 `entry.regenerate.v1` 与 `entry.delete.v1` Command，API 的同步/后台再生成和删除路由均优先执行 Catalog contract；Contract Router 将取消信号、进度上报等瞬时 execution context 作为 message 之外的第二参数传递，避免把函数或进程对象写入版本化消息。后台 Job 类型、payload、版本语义、自动发布后 lint 和状态刷新保持不变；
- Entry 再生成与删除契约接入后的最新全量本地门禁为 7220 项（7216 通过、4 项按测试定义跳过），0 失败；3936 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Knowledge Entry 的草稿定点修复、来源解绑和忽略来源警告已分别接入 `entry.auto-fix-draft.v1`、`entry.source-ref.remove.v1` 与 `entry.source-warning.ignore.v1`；HTTP 层保留鉴权、响应压缩和兼容回退，默认 Catalog 路径不再直接选择具体 Workflow 实现；
- Workflow Runtime module factory 新增 API 专用 `job-control` 角色，提供 `workflow.job.enqueue/status/cancel/cleanup.v1` 契约；Maintenance 仍使用同一 factory 的 `dispatcher` 角色，API 不获得 Outbox claim 能力。Job 管理路由、统一 Operation 投影/取消，以及材料入库、论文、招股书的持久任务提交已改走该契约，缺少生命周期能力时返回明确 unavailable；
- Entry 剩余 HTTP 写入口与 Workflow Runtime Job Control 接入后的最新全量本地门禁为 7223 项（7219 通过、4 项按测试定义跳过），0 失败；3937 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- Maintenance 组合根已把关系/推荐/过期草稿、人物重复判断和 Wiki Lint 三组可选 scheduler 作为窄生命周期 Port 注入 Automation Module；模块按声明顺序启动、重复启动幂等、失败时回滚已启动项，并在 Catalog dispose 时反向关闭。Outbox Dispatcher 继续由 Workflow Runtime 拥有，未与 scheduler 混成一个超级服务；
- Maintenance Scheduler 接入后的最新全量本地门禁为 7224 项（7220 通过、4 项按测试定义跳过），0 失败；3937 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- 当前生产切换仍被发布门禁阻断：本地 `main` 的 `HEAD=d5912f4f2092278743be460a679029ecb9aed66a`，`origin/main=85c550b7c40ce82823f09102c350926465232fd3`，双方分别有 3/1 个独有提交，且工作区包含 490 个修改或未跟踪路径；在变更归属整理、合并到精确 `origin/main` 并重新通过发布检查前，不执行部署、生产回填或 owner canary；
- Knowledge Entry 已将人工创建、编辑、版本列表/读取/比较、整版恢复和字段恢复接入版本化 Contract。组合根通过惰性 `entry.version-api` Port 引用容器内唯一服务实例，避免 Catalog 与 Identity 解析形成启动循环，也没有复制 Entry Version 写实现；API 路由仅保留授权、参数映射和 HTTP 状态语义；
- Entry 创建、编辑与版本 API 接入后的最新全量本地门禁为 7225 项（7221 通过、4 项按测试定义跳过），0 失败；3938 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过；
- 飞书、生产 API 与 Entry 内部的 QA/Entry 契约旁路已收敛：组合根只向这些调用方注入 `qa.answer.v1` 与 Entry Command Adapter；行业文档/论文运行时也只接收窄 `publishPort`，不再获得完整 `entryWorkflowService`。最新全量本地门禁为 7234 项（7230 通过、4 项按测试定义跳过），0 失败；3942 个 JavaScript 文件语法检查、lint、类型检查、138 份文档治理和 `git diff --check` 通过；
- QA 知识缺口任务现只依赖 `entryRegenerationPort.regenerateForEvidence`，行业研究草稿复审只依赖 `publishPort.publishIndustryResearchDraft`；两者都保留现有质量门、有界重试、瞬时 execution context 和失败草稿留存语义。最新全量单元测试为 7238 项（7234 通过、4 项按测试定义跳过），0 失败；3943 个 JavaScript 文件语法检查、lint、类型检查、138 份文档治理、测试治理和依赖检查通过。完整 `npm run check` 在复杂度门禁处被当前工作树已有的 12 个超阈值函数且空基线阻断，未扩大复杂度豁免；
- ingest/content worker 已通过独立组合模块装配 Retrieval/QA 与 Entity Identity 两个 Application Module：Entry 再生成证据问答执行 `qa.answer.v1`，创建前身份解析执行 `identity.resolve-before-create.v1`；无持久 Identity Store 时不暴露创建解析能力。组合代码从大 runtime 文件拆出并保持其低于 450 行收缩线，关闭时先 dispose Catalog 再释放 Crawler；`createIngestWorkerService` 的固定 runtime 投影也已抽成纯辅助函数，退出复杂度债务清单。最新全量单元测试为 7242 项（7238 通过、4 项按测试定义跳过），0 失败；3946 个 JavaScript 文件语法检查、lint、类型检查、138 份文档治理和 `git diff --check` 通过。复杂度门禁仍被其余 11 个已有超阈值函数和空基线阻断；
- 复杂度存量已经按职责边界全部拆除，未向 `tests/code-complexity.baseline.json` 增加豁免：Entry Version 查询、Repository method resolver、前端人物动作委托、海外公司生成结果读取、法律文件读取、Entry commit target 解析、Postgres Store/API facade、人物 CEO Entry 构建、API 知识路由组，以及公司版本化命令分别进入独立模块。公司目录分类、画像隔离、融资参与方修复和 Profile V2 回填仍保持原有行锁、revision fence、Version、Audit、Outbox 和事务回滚语义；通用公司字段命令只负责窄投影更新。复杂度扫描覆盖 2037 个文件、27245 个函数，基线条目为 0；最新全量单元测试 7251 项（7247 通过、4 项按定义跳过、0 失败），3956 个 JavaScript 文件语法检查、lint、类型检查、138 份文档治理和 `git diff --check` 均通过；core 覆盖率为 96.43%/80.01%/92.60%，platform 为 92.19%/72.00%/83.48%，全部门禁通过；
- Content Generation 模块新增 `content-generation.ingest-materials.v1` 与 `content-generation.company-research.v1` Command。模块只通过可选 Ingest Port 委托现有权威实现；Port 缺失时明确 unavailable，不会启用本地替代流程。生产 API 和飞书统一注入 Contract Adapter，不再取得具体 `ingestService`；同步入库的取消信号、进度回调继续作为 message 之外的 execution context 传递，后台入库仍只提交现有持久 `ingest-materials` Job，由 Content worker 执行并复用 checkpoint、质量门和可见产出保留语义。最新全量及覆盖率执行共 7255 项（7251 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.02%/92.61%，platform 为 92.19%/72.00%/83.48%，全部门禁通过；
- 行业论文与招股书的 payload 准备、创建、重试和读取也已归入 Content Generation 版本化契约，论文另提供 readiness Query。Catalog 绑定的是延迟行业文档 Port，API Route Runtime 创建唯一权威 Workflow 后登记到 `runtimeRefs`；请求时契约解析这一实例，因此没有第二套 Workflow，也避免 Entry 发布 Contract 与 Catalog 启动循环。生产路由接收 workflow-shaped Contract Adapter；同步执行的取消/进度 context 不进入消息，后台请求仍只写既有 `industry-paper-analysis` / `industry-prospectus-analysis` 持久任务。最新全量及覆盖率执行共 7261 项（7257 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.03%/92.62%，platform 为 92.19%/72.02%/83.50%，全部门禁通过；
- 会议纪要的生成、读取、版本列表和 PDF 渲染已归入 Content Generation 契约。API Route Runtime 同样只登记一个权威 Meeting Sum Runtime，生产路由获得 Contract Adapter；生成过程的 execution context 不持久化。读取、版本或 PDF 能力不可用时 HTTP 明确返回 503，不再把失败 Result 包装成成功报告或版本数组；后台生成仍保持原 `meeting-sum` Job、脱敏 payload 和 Content worker owner。最新全量及覆盖率执行共 7267 项（7263 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.03%/92.62%，platform 为 92.21%/72.01%/83.51%，全部门禁通过；
- Entry 演示文稿的生成、失效、状态和下载已归入 `content-generation.entry-presentation.*.v1` 契约。生产 API 以及 Entry 发布/更新/删除事件只获得 Contract Adapter；唯一具体 `entryPresentationJobService` 由组合根登记到延迟 Content Generation Port，因此继续复用原 `entry-presentation-generate` 持久 Job、artifact store、checkpoint/lease 与 Content worker owner，没有第二条 PPT 流程。Port 未装配时返回明确 503/unavailable。最新全量及覆盖率执行共 7274 项（7270 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.02%/92.63%，platform 为 92.21%/72.02%/83.52%，全部门禁通过；复杂度扫描覆盖 2037 个文件、27276 个函数，基线为 0；
- 会前研究指令解析、生成、最新版读取和按公司读取历史已归入 `content-generation.meeting-prep.*.v1` 契约。生产飞书及其 Server 恢复入口只获得 Contract Adapter，不再持有具体生成服务或模型解析器；具体 `meetingPrepService` 与 `meetingPrepModelService` 由组合根装配一次并登记到延迟 Content Generation Port，Content worker 内部仍直接使用同一组领域实现。取消信号、进度、checkpoint 函数等瞬时对象保留在 execution context，不进入持久消息；原 `meeting-prep` Job、Pipeline checkpoint、质量修复、最佳报告保留和稳定飞书投递身份均未改变。最新全量及覆盖率执行共 7280 项（7276 通过、4 项按定义跳过、0 失败），core 覆盖率 96.44%/80.03%/92.63%，platform 为 92.21%/72.01%/83.52%，全部门禁通过；复杂度扫描覆盖 2037 个文件、27283 个函数，基线为 0；
- 飞书会议纪要的生成、按报告读取、按稳定 request ID 恢复读取和 PDF 渲染已统一使用 `content-generation.meeting-sum.*.v1` Contract Adapter，不再取得具体 `meetingSumRuntime`。新增 `content-generation.meeting-sum.read-by-request-id.v1` Query，使进程崩溃后即使 checkpoint 尚未保存 report ID，也能先按持久 request ID 查回复用既有报告，避免重复生成。唯一具体 Runtime 仍由 Server 组合根装配并登记到延迟 Port；Content worker 的 Meeting Sum Runner 属于 owner 内部调用，继续直接复用同一领域实现。原持久 Job、checkpoint、最佳报告保留、PDF 和稳定飞书 delivery UUID 语义均未改变。最新全量及覆盖率执行共 7281 项（7277 通过、4 项按定义跳过、0 失败），core 覆盖率 96.44%/80.05%/92.63%，platform 为 92.21%/72.03%/83.52%，全部门禁通过；复杂度扫描覆盖 2037 个文件、27286 个函数，基线为 0；
- 会前研究 PDF 渲染新增 `content-generation.meeting-prep.render-pdf.v1` Query。生产飞书将同一个 Meeting Prep Contract Adapter 同时作为请求解析、报告生成/读取和 PDF Renderer，不再单独注入具体 `meetingPrepPdfService`；组合根创建唯一 PDF Service 后仅登记到延迟 Meeting Prep Port。Content worker 的会议 Runner 仍可在 Content owner 内部直接装配该实现。原 PDF 内容、失败后已完成研究保留、checkpoint 与稳定 delivery UUID 均未改变。最新全量及覆盖率仍为 7281 项（7277 通过、4 项按定义跳过、0 失败），core 覆盖率 96.44%/80.06%/92.64%，platform 为 92.21%/72.03%/83.53%；复杂度扫描覆盖 2037 个文件、27287 个函数，基线为 0；
- Reporting and Delivery Application Module 新增 `entry-pdf` 运行角色与 `reporting.entry-pdf.render.v1` Query。API 下载路由和飞书 Entry 投递统一使用 Catalog 契约；具体 `entryPdfService` 仅由组合根装配，并通过延迟 Renderer Port 调用。默认 `delivery` 角色及周报/月报 worker 契约保持不变，API 的 Reporting 角色不会获得邮件投递 Job 或 Entry 写能力。最新全量及覆盖率共 7286 项（7282 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.01%/92.64%，platform 为 92.20%/72.01%/83.52%，全部门禁通过；复杂度扫描覆盖 2037 个文件、27292 个函数，基线为 0；
- Research and Evidence 新增 `research.page.fetch.v1` Query 与 `research.document.extract.v1` Command。飞书链接材料抓取和会前研究附件抽取共用 Research Contract Adapter，不再注入具体 Crawler/Extraction Service；页面 Port 固定使用 CN Chromium，未改动独立 overseas Bing Search。文件 path/metadata 进入版本化 message，AbortSignal 与进度函数留在 execution context，Port 缺失时明确 fail closed。最新全量及覆盖率共 7291 项（7287 通过、4 项按定义跳过、0 失败），core 覆盖率 96.44%/80.03%/92.64%，platform 为 92.21%/72.02%/83.52%，全部门禁通过；复杂度扫描覆盖 2037 个文件、27295 个函数，基线为 0；
- Knowledge Entry 新增 `entry.lookup.get/find-by-names/search.v1` 三个只读 Query。生产飞书只获得 Repository-shaped Contract Adapter，不再注入完整 `wikiRepositoryV2`；Adapter 只暴露三项读取并在 unavailable 时抛出，使现有 Connector state fallback 继续生效，不把写入、版本或投影能力泄漏给 Connector。最新全量及覆盖率共 7295 项（7291 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.02%/92.64%，platform 为 92.21%/72.01%/83.53%，全部门禁通过；复杂度扫描覆盖 2037 个文件、27301 个函数，基线为 0；
- 生产 HTTP API 的文件抽取已改用与飞书相同的 Research Contract Adapter；批量入库 Route 与 Operation 投影改用 `content-generation.batch.submit/status/recent.v1`，Server 不再向 API 注入具体 Batch Queue。Adapter 只补齐已有契约方法，真实队列及其 worker lifecycle 仍由 Content Generation owner 持有。最新全量及覆盖率仍为 7295 项（7291 通过、4 项按定义跳过、0 失败），core 覆盖率 96.44%/80.03%/92.64%，platform 为 92.21%/72.02%/83.53%，全部门禁通过；复杂度基线保持 0；
- 生产 HTTP API 注入给 Entry Version 路由的兼容依赖也已切换为 Knowledge Entry Contract Adapter。人工创建、编辑、版本列表/读取/比较、整版恢复和字段恢复均映射到既有 `entry.create/update/version.*.v1` 契约；具体 `entryVersionApiService` 只保留为模块惰性 Port 的唯一实现，不再由 API 组合根直接注入路由。Identity 解析、revision fence、Version/current pointer、Audit 与 Outbox 的原子语义保持不变。22 项聚焦测试、7295 项全量测试和覆盖率门禁通过；复杂度仍为 2037 个文件、27301 个函数、基线 0；
- 生产 HTTP API 的 ODR 网页搜索与法律网页补证已切换为地区化 Research Contract Adapter，不再直接注入 CN Crawler 或海外雷达 Crawler。CN/overseas Adapter 分别执行 `research.search.cn/overseas.v1`，同时保留严格主体搜索调用形状；契约的 `mode=company` 优先使用 Provider 的 `fetchCompanyInfoByQueries`，避免接口迁移降低实体匹配约束。CN Chromium 与海外英文 Bing 仍是独立 Port、配置与策略，API 没有取得海外候选管理或 worker 能力。最新全量及覆盖率共 7298 项（7294 通过、4 项按定义跳过、0 失败），core 覆盖率 96.43%/80.04%/92.64%，platform 为 92.21%/72.03%/83.53%；复杂度为 2037 个文件、27302 个函数、基线 0；
- Retrieval and QA 已把关系读写投影、研究图谱、内容推荐、中外公司相似查询及反馈收敛为 24 个版本化 Query/Command。生产 API 和 MCP 只接收 route-shaped Contract Adapter，不再直接选择 `contentRelationService`、`researchGraphService`、`recommendationRuntime` 或公司相似度具体实现；原 Repository、投影任务、Maintenance scheduler 和领域事件消费者仍由既有 owner 持有。统一 Operation 通过契约读取投影任务，可选 Port 缺失时 fail closed。58 项聚焦测试、7302 项全量测试及覆盖率门禁通过，core 为 96.43%/80.05%/92.64%，platform 为 92.21%/72.04%/83.53%；复杂度为 2037 个文件、27303 个函数、基线 0；
- Automation 新增 Wiki Lint 状态、运行、Finding 应用、修复准备/应用、配置和失效 7 个版本化契约；生产 API 与统一 Operation 不再直接取得具体 Lint Service。Retrieval/QA 则新增 Entry 关系入队/撤回、推荐失效和索引失效命令，使生产领域事件订阅器也只通过契约触发跨域副作用；Maintenance scheduler 内部仍使用唯一 owner 实现。组合能力拆到单职责文件后主组合文件为 437 行。最终全量及覆盖率共 7309 项（7305 通过、4 项按定义跳过、0 失败），core 为 96.44%/80.05%/92.64%，platform 为 92.21%/72.02%/83.53%；复杂度为 2037 个文件、27304 个函数、基线 0；
- Retrieval/QA 新增 Wiki 全局搜索 Query 和未引用 Source 索引清理 Command。唯一 Wiki Search Service 继续负责 PostgreSQL/海外文本检索、向量召回、定向补水、RRF 和审计，但作为 Retrieval owner Port 装配；生产 API 的 ODR、问答与 MCP 搜索，以及 `/api/vector/delete-sources` 均通过 Contract Adapter，API 不再注入具体 Vector Store。法律文档的 Collection/Chunk embedding 流水线保持独立。52 项聚焦测试、7313 项全量测试及覆盖率门禁通过，core 为 96.43%/80.08%/92.64%，platform 为 92.22%/72.06%/83.53%；复杂度为 2037 个文件、27304 个函数、基线 0；
- Legal Workspace 已作为 Retrieval/QA 的独立 Port 增加 19 个版本化 Query/Command，覆盖法律资料库、文件、索引、问答、会话、引用和 PDF。生产 API 只接收 Contract Adapter，不再现场组合 Store、Embedding 与 Reranker；法律专用检索、共享读/owner 写权限和本地文件 fallback 保持不变，用户身份通过瞬时 execution context 传递。同步问答尚未伪装成持久 Job，后续须按耗时迁移 Workflow Runtime。51 项聚焦测试、7316 项全量测试及覆盖率门禁通过，core 为 96.42%/80.05%/92.64%，platform 为 92.21%/72.03%/83.53%；复杂度为 2037 个文件、27307 个函数、基线 0；
- Knowledge Entry 新增草稿详情、目录摘要、目录分页和公司根页四个只读契约。生产草稿详情、状态/bootstrap 与目录路由统一使用 Entry Contract Adapter，不再为这些入口直接注入宽泛 Postgres 读取能力；非 Catalog 独立装配仍保留显式 Store/local fallback。Entry 读取路由契约绑定已从总装配函数提取，未增加复杂度豁免。57 项聚焦测试、7319 项全量测试及覆盖率门禁通过，core 为 96.44%/80.04%/92.63%，platform 为 92.22%/72.03%/83.52%；复杂度为 2037 个文件、27310 个函数、基线 0；
- Control Plane 新增统一运行记录列表、详情、取消及维护证据查询四个版本化契约。六类运行来源通过 Workflow Runtime、Automation、US Company、Content Generation 与 Retrieval/QA 契约聚合，Entry 维度维护证据由窄 Postgres Port 提供；生产 API 只负责权限和 HTTP 映射，不再现场创建两类投影服务。海外雷达运行记录新增独立只读契约，没有与中文雷达合并 Provider、候选政策或 owner。43 项聚焦测试、7324 项全量测试及覆盖率门禁通过，core 为 96.44%/80.06%/92.63%，platform 为 92.22%/72.04%/83.52%；复杂度为 2037 个文件、27312 个函数、基线 0；
- Control Plane 新增 `control-plane.token-usage.summary.v1` 只读 Query。周期聚合、历史总量、覆盖区间和审计 fallback 由单一 Token Usage 投影服务选择，生产 API 不再直接探测 Postgres Store 能力；运行时配置写入及其 Chromium/飞书刷新副作用明确留给后续独立 Command，未混入只读查询。63 项聚焦测试、7327 项全量测试及覆盖率门禁通过，core 为 96.43%/80.02%/92.63%，platform 为 92.22%/72.02%/83.54%；复杂度降为 2037 个文件、27306 个函数、基线 0；
- Control Plane 已以三个 Query 接管模型配置、可编辑运行时配置和一致性检查，并以七个 Query/Command 接管配置更新、模型/WebSearch/Chromium/ODR 连接诊断、Chromium 状态与受控探测。配置保存后的 Chromium 热刷新、飞书长连接重启和审计由单一 Command Service 编排，刷新失败不撤销已保存配置且保留可见结果；生产 API 不再获得这些具体依赖。组合复杂度触线后拆出 Control Plane 注册与 API Router 装配两个单职责文件，未增加豁免。76 项聚焦测试、7334 项全量测试及覆盖率门禁通过，core 为 96.43%/80.03%/92.63%，platform 为 92.23%/72.05%/83.53%；复杂度为 2037 个文件、27295 个函数、基线 0；
- 治理 HTTP Adapter 已删除中文雷达、Runtime Config、Token Usage、Wiki Lint、Operation Runs 与 Maintenance Evidence 的具体实现 fallback，只接收 Automation、Control Plane 和 Workflow Runtime 契约；未装配时明确 fail closed。中文雷达管理通过 `automation.cn-radar.*.v1` Contract Adapter，不与海外雷达的英文 Bing、候选策略或 worker owner 合并。Wiki Lint 补检索入口统一提交 `workflow.job.enqueue.v1` 的 `wiki-lint-research` 持久任务，不再在 API 进程用 `startBackgroundJob/runCancelableJob` 执行；Maintenance worker 继续作为唯一目标 owner。7338 项全量与覆盖率测试通过（7334 通过、4 跳过、0 失败），core 为 96.44%/80.06%/92.63%，platform 为 92.23%/72.09%/83.57%；
- Retrieval/QA 补齐 `retrieval.relation.feedback.list/record.v1`，唯一 Relation Feedback Service 在 owner Port 内与 Repository 组合。生产关系 HTTP 路由不再现场创建 Feedback Service 或 Recommendation Runtime，也不再接收 Postgres Store；关系反馈、推荐和中外公司相似度只使用 Contract Adapter，能力缺失时明确返回 503。生产 Legal Registry 同时删除 Store、Checkpoint、Embedding、Reranker、Crawler 和模型 Answerer 等具体 fallback 注入。56 项聚焦测试、7342 项全量及覆盖率测试通过（7338 通过、4 跳过、0 失败），core 为 96.43%/80.04%/92.63%，platform 为 92.25%/72.10%/83.57%；复杂度为 2037 个文件、27293 个函数、基线 0；
- Reporting API 角色新增周融资状态、生成、研究、发送、订阅列表、订阅和退订七个版本化 Query/Command。生产路由只接收 Reporting Contract Adapter，不再现场创建 Weekly Financing Service 或持有 PostgreSQL、完整状态、ODR 与模型依赖；唯一 Service 由 Server 组合根注册并通过延迟 owner Port 调用。生成/研究已有领域 checkpoint，但同步 HTTP 仍需在后续接入 Reporting worker 持久 Job，当前未宣称长任务迁移完成。32 项聚焦测试、7345 项全量及覆盖率测试通过（7341 通过、4 跳过、0 失败），core 为 96.44%/80.04%/92.63%，platform 为 92.25%/72.09%/83.57%；复杂度为 2037 个文件、27294 个函数、基线 0；
- Control Plane 新增 `control-plane.review-inbox.list.v1` 只读 Query，生产 Review Inbox 路由只负责权限和 HTTP 映射，草稿发布待办与人物重复核验 work item 的合并、过滤、排序及统计由 owner Port 完成。随后 Knowledge Entry 补齐 `entry.review-drafts.list.v1`，独立 Person Module 补齐 `person.duplicate-review.pending/resolve.v1`；Control Plane 不再读取 core state 或人物具体状态服务，生产 bootstrap、核验写入口和 Review Inbox 共用 Person Contract Adapter。Entity Watch 写入口保持独立，没有混入只读聚合。最终 34 项聚焦测试、7351 项全量及覆盖率测试通过（7347 通过、4 跳过、0 失败），core 为 96.44%/80.07%/92.63%，platform 为 92.25%/72.11%/83.57%；测试治理审计覆盖 7356 项并通过；复杂度为 2037 个文件、27296 个函数、基线 0；
- Reporting and Delivery API role 新增 Entity Watch 列表、Feed、订阅、退订和已读五个版本化 Query/Command。生产路由只接收 Reporting Contract Adapter，不再现场创建 `EntityWatchService` 或直接持有其 Repository；Wiki Entry 与海外公司只共享用户订阅/变更投递边界，不合并内容领域、搜索 Provider 或候选策略。24 项聚焦测试、7352 项全量及覆盖率测试通过（7348 通过、4 跳过、0 失败），core 为 96.44%/80.03%/92.63%，platform 为 92.25%/72.09%/83.57%；测试治理审计覆盖 7357 项并通过；
- 周融资生成与研究 API 已由同步 Command 改为 `weekly-financing-generate` / `weekly-financing-research` 持久 Job，返回 `202 + operationId + statusUrl`。稳定 ID 绑定 action、variant、日期窗口和规范化输入，显式失败重试受统一 Job Manager 预算约束；`report-delivery-worker` 是两类 Job 的唯一目标 owner，API recovery 不领取。ODR 文件 checkpoint 与持久 Job checkpoint 同步保存，跨进程优先恢复匹配 input revision 的持久 checkpoint；失败保留现有 Digest/研究文件并把 Job 标成 failed。默认输出目录增加 variant 前缀，避免中文、海外、医疗与对比周报覆盖。Reporting capability 进一步拆成 API 状态/发送/订阅 Port 与 worker generate/research Port，API 组合根已删除 ODR、结构化模型和文本模型装配。目标 scheduler 随后改为只派发稳定 ID 的 `financing-report-scheduled-run`，由同一 worker 的统一 Job Runtime 持有 lease、heartbeat、cancel、checkpoint 和失败预算；CLI executor 仅作为 Job 内部兼容 Adapter，尚未删除。37 项报告聚焦测试通过；最新全量 7393 项（7389 通过、4 跳过、0 失败），core 覆盖率 96.45%/80.01%/92.68%，platform 为 92.27%/72.10%/83.67%；测试治理审计覆盖 7398 项并通过；
- 生产 API 组合根不再注入只供旧 Entry fallback 使用的 `companyEvidenceService`、`modelAnalysisService` 和 `eventBus`。生产 Entry Detail/Version 路径固定走 Catalog 契约；具体 Evidence 刷新、Identity 解析与事务事件依赖留在 Knowledge Entry owner 内部。路由工厂仍保留显式 fallback 以支持独立测试，但生产组合不能选择该路径。56 项聚焦测试、7298 项全量测试及同一覆盖率门禁再次通过；
- 六类目标运行单元已由 `core/production-runtime-units.js` 形成机器可读目录。目录拒绝重复 Job、schedule 和 entrypoint owner，API 不允许声明后台 Job；自动测试还确保 `start.sh` 的现有 worker 入口以及混合 `ingest-worker`、API recovery 当前领取的全部 Job 都有唯一目标 owner。ownership policy 可将旧混合列表拆成 owned/foreign/unregistered，调度与 API recovery 已支持注入收窄白名单，但默认仍保持旧行为，不会自行切换生产 owner；现状、错位和逐 Job 灰度协议见 [`runtime-unit-deployment-manifest.md`](../architecture/runtime-unit-deployment-manifest.md)；
- `content-worker` 与 Maintenance Job worker 已有独立入口，并从同一 `ingest-worker` Runtime 装配互斥 Job 类型和 reconciliation scheduler；Maintenance 不启动内部 Research Search 端口。`start.sh` 的启动前配置校验拒绝 legacy/split 或两个同域入口形成重复 claim owner；两个新入口默认关闭，可以按 Content、Maintenance、完整拆分三种组合灰度，不改变当前生产默认；
- `entry-regenerate`、`meeting-prep`、`meeting-sum` 与 `wiki-lint-research` 已从 Server 专用恢复路径接入共享 Job Runtime，前三类归 Content、最后一类归 Maintenance。会议 worker 组合根直接复用领域服务、持久 repository、飞书文件下载和稳定 UUID 发送 Port，不装配完整 API Connector。API recovery 支持 `legacy`、按域释放、`meeting-only` 和 `disabled` 白名单；启动前校验会拒绝 API 与目标 worker 同时领取已迁移类型。当前飞书结果发送仍在会议 Job 内完成，后续可再演进为独立 Delivery Job，但已不要求 API 进程执行生成；
- Wiki Lint 的周期执行已抽成共享 scheduler runtime，兼容入口与 `knowledge-maintenance-worker` 使用同一调度语义。目标入口复用 Maintenance 的 Store、审计和 graceful shutdown；`start.sh` 通过互斥 owner 校验禁止两个 scheduler 同时运行。后台扫描修复不再接收通用 `writeEntryRecord` / `writeSourceRecord`：批量目标通过 `commitLintRepairTargets` 原子校验 revision，写 Entry Version、`entry.updated.v1` Outbox、Source、审计和 lint state；冲突整批回滚。新开关默认关闭，尚未执行生产切换；
- Entry 通用写调用文件基线本轮从 27 个降至 6 个：server/ingest 的 Lint writer、搜索索引 service/worker、公司自动修复 runtime，以及手工分类、投资领域同步、地区回填、公司修复和高风险 Profile 隔离 CLI 已改用窄 Command；批量入库版本记录已强制使用“版本 + 当前指针”原子边界，来源解绑/忽略警告已强制使用带清理 outbox 的窄事务命令，不再回退为 Entry/Source 两次独立写；人工 Entry 创建、编辑、整版回滚和字段回滚现通过版本化 Entry 命令原子提交正文、版本指针、Audit 与 Outbox，并用 `entryRevision` 拒绝迟到写；Lint 本地适配器只允许重读最新 snapshot 后按声明 target/projection 合并，不再写调用方携带的完整旧 state；人物重复合并缺少 Identity 原子仓储时现会 fail closed，不再分步覆盖 survivor、公司投影并删除 duplicate；人物质量回填也已删除 full-state write 和通用 Entry write，Postgres apply 通过带 revision fence、修复前版本、Audit 与 Outbox 的 Person 命令，文件 fallback 只允许 dry-run；中文公司融资参与方修复现由带 revision fence 的公司领域命令在同一事务内保存修复前版本并更新条目，拒绝过期复核计划覆盖并发修改；Markdown 报告布局修复也已通过 Reporting 命令在同一事务内完成 revision 校验、修复前版本、正文/大字段投影、Audit 和 `entry.updated.v1` Outbox；周融资简报 CLI 不再直接掌握 Draft/Entry 事务，Reporting 命令先保留可见 Draft，再调用原子批准边界，批准失败会明确返回 `draftRetained`。`company.region` 与 `company.profile_isolation` 只允许更新各自投影字段，并带行锁、可选 revision fence 和统一命令审计；搜索索引 service 已删除通用 writer fallback，自动修复组合根也不再携带不会使用的通用能力。Profile V2 中文回填现由公司领域命令原子提交完整投影、修复前版本、Audit 与 Outbox，海外回填由 US Company Store 在行锁和 `updatedAt` 乐观锁下原子保存旧版本与新 Profile；底层 `writeEntryRecord` 与 `commitEntryRecords` 死接口及其专项测试已删除，剩余 6 个文件均为领域 Port 或规范事务 owner；
- Entry/Draft 直接 SQL writer 基线已从 8 个降至 4 个：legacy data audit 的报告、人物派生和公司 Profile patch 不再执行裸 `UPDATE wiki_entries`，而是先读取 revision，再由 `commitEntryMaintenancePatch` 在行锁下合并允许字段并原子写入版本、Entry、Audit 与 Outbox；命令会忽略 id/type/title/status/createdAt 等不可变字段，缺少窄命令时 apply fail closed。source-link legacy writer 也不再直接更新 Entry/Source，改由 `commitEntrySourceLinkMaintenance` 按全局 link 锁、排序后的 source advisory lock、Entry/Source 行锁顺序提交双向关系、Entry Version、Audit 与 Outbox；过期 revision、缺失 Source 或任一步失败均整体回滚。原测试专用 `PostgresEntryRepository` 的第二套 INSERT/DELETE SQL 也已删除，兼容 Port Adapter 只能委托权威 Entry Store，缺少操作时 fail closed；Entry Version Store 只追加版本记录，当前版本指针通过注入的权威 Entry writer 在同一事务更新；
- 聚合 `PostgresWikiStore` 与 `WikiRepositoryV2` 已删除无人使用的通用 `writeEntryRecord` / `commitEntryRecords` 公开能力；生产调用方只能取得版本化 Entry Command、批准/再生成/入库结果等窄事务边界。底层 writer 继续作为 Knowledge Entry 内部 adapter 和专项测试目标存在，不再通过跨领域 facade 暴露；
- Person 重复审核与海外雷达的旧状态完成 additive import 后，聚合 `PostgresWikiStore` 也删除了 `readAppStateValue/readAppStateValues/writeAppStateValue` 三个任意 key facade。灾备、冻结 migration 和 legacy Job 审计仍可在 owner-scoped persistence 内访问 `wiki_app_state`，但业务调用方不能再通过聚合 Store 获得通用状态读写能力；
- 公司目录 AI 分类、手工分类、历史分类恢复和投资领域同步不再先单独 `recordEntryVersion` 后写分类；现有 `applyCompanyDirectoryClassification` 已升级为 revision-fenced 原子命令，在同一事务写版本、分类/投资领域投影、当前版本指针、Outbox 和分类审计。公司融资参与方修复已删除 `recordEntryVersion + writeEntry` fallback，只接受公司领域原子修复命令；Profile 隔离也删除通用 writer 与外置版本/审计，改由 `updateCompanyProfileIsolation` 原子保留正文、写隔离状态、版本、Outbox 和 Audit；
- `commitApprovedDraftState` 现将最终发布版本和当前版本指针纳入统一批准事务，版本写失败会连同草稿删除、Entry 与 Outbox 一起回滚。公司自动修复、行业研究复审和后台 Entry 再生成恢复只向批准命令传递 `versionReason/versionSource`，不再在发布成功后补写版本；普通人工发布、周报和月报复用同一事务 owner；
- 同步/后台/重启恢复入库、人工草稿批准以及同步/后台 Entry 再生成也已删除路由或 worker 层的发布后版本补写；`prepareIngestMaterials` 将版本语义传到统一批准边界，调用方只标记 `ingest`、`ingest_worker`、`ingest_resume`、`draft_approve` 或 `regenerate` 来源。生产代码中 `recordEntryVersionFromState` 的业务调用只剩 Profile V2 Canary 执行前的显式回滚快照，不再承担发布提交；
- 人工人物补全、人物事实增删改审和 CEO 补全开始/完成/失败保留状态已统一走 `commitPersonEnrichmentMutation`：命令按稳定顺序锁定人物及受影响公司，校验每个 Entry revision，保存人物修改前版本，并在同一事务提交人物、公司人物链接、当前版本指针、Audit 与 Outbox。API 在 Postgres 可用时使用专用 Person adapter，不再为这些操作读取/覆盖 full state；过期公司投影会在任何版本或正文写入前拒绝。无 Postgres 的本地 Adapter 也已删除 `state.full_state_write_fallback`：读取边界先复制 snapshot，提交时重读最新状态，只替换目标人物并在最新公司记录上重算人物链接；同一人物已变化、被删除或类型不符时拒绝迟到覆盖，其他 Entry、雷达 claim 和跨域 projection 保持不变；
- API 中的批量入库 drain 已可转交 Content worker；关系投影、推荐生成和过期草稿归档已可由独立 Maintenance scheduler 组合根运行。两组迁移均有新旧 owner 互斥校验、显式默认兼容开关和 graceful timer/queue shutdown；完整切换后 API 不再恢复持久 Job，也不运行这四类后台循环，只保留 HTTP、查询/命令接收与飞书连接入口；
- 周报发布先保留可见 Draft，再以 `commitApprovedDraftState` 原子提交 Entry 与 `entry.published.v1`。事件仅为带 `weekly-financing-email` 路由的 Entry 创建稳定持久投递 Job；`report-delivery-worker` 是该 Job 的唯一 owner，发送使用稳定 Provider idempotency key 和有界重试。`start.sh` 会拒绝只开持久投递、却未同时启动 Outbox dispatcher 或 Delivery worker 的配置；默认仍保持旧同步直发，尚未执行生产 owner 切换；
- 周报、月报和半年报的 schedule 计算已从文件专用实现抽为共享 Runtime。兼容 worker 可使用 `wiki_financing_report_schedule_manifests` 持久化 schedule key、运行状态、attempt、lease、checkpoint 与失败原因；目标 `report-delivery-worker` 则不再 claim 第二套 schedule lease，只创建稳定 ID 的 `financing-report-scheduled-run` 并由统一 Job Runtime 执行。queued/running/completed 抑制重复派发，失败达到两次显式重试预算后进入 `retry_exhausted` 并保留错误、checkpoint 和最佳产物。月报/半年报 12 阶段及周报 generate/publish/deliver 均已抽成注入式 Reporting Runner，目标 worker 进程内复用 Store、模型、ODR、Audit、文件存储和取消信号；周报原子发布失败保留 Draft，durable 投递只标记 queued，不在生成任务内重复发送。周报生成与发布 CLI 已从 397/127 行重复编排收窄为调用相同领域服务的 108/73 行组合入口；CLI Executor 仅保留给兼容 scheduler 回滚。启动门禁拒绝双 owner、无 PostgreSQL durable 模式和未启动目标 worker；默认仍保留兼容 owner，尚未做生产切换；
- `entry-presentation-generate` 已可由 `content-worker` 的统一持久 Job 领取循环处理：PPT Runner 作为扩展能力注入，复用同一 lease、并发预算、重启恢复与关闭路径，并在同一组合根执行 reconciliation。`CONTENT_ENTRY_PRESENTATION_ENABLED=1` 只有在 active Content worker 且兼容 `ENTRY_PRESENTATION_WORKER_ENABLED=0` 时才允许启动；默认仍保留兼容 owner，尚未做生产切换；
- `industry-paper-analysis` 与 `industry-prospectus-analysis` 也已接入同一 Content 领取循环。目标组合根通过 `extendIndustryDocumentWorkerRuntime` 扩展已加载的 Content Runtime，不重复构造连接池、Crawler 和模型依赖；论文 stale-analysis reconciliation 保留原频率。`CONTENT_INDUSTRY_DOCUMENT_ENABLED=1` 要求 active Content worker 且兼容 `INDUSTRY_DOCUMENT_WORKER_ENABLED=0`，启动门禁拒绝双 owner；
- 人物重复判断 scheduler 已抽为可复用 Runtime，可由 `knowledge-maintenance-worker` 共用现有 Postgres、模型、审计和关闭生命周期。目标模式要求 `PERSON_DUPLICATE_JUDGE_WORKER_ENABLED=0` 与 `KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED=1`，双 owner 会在启动前失败；关闭会等待 active 判断完成。`wiki_person_duplicate_review_runs` 保存不可变运行记录，`wiki_person_duplicate_review_items` 保存 pending/resolved/superseded pair work item；additive migration 已把旧 app-state worker run、待审核队列和人工决议导入这些专表并保留旧 key 作回滚核对。目标/兼容 scheduler、API 和人工合并 CLI 在 PostgreSQL 模式只使用专用 Repository，即使为空也不再回退；缺少 reader/writer 时立即失败。本地文件模式继续使用显式 Adapter；
- `entry.published.v1` 使用 `entryId + revision` 生成稳定事件 ID，检索索引 consumer 使用相同 revision 生成稳定 effect/job key；
- Inbox claim 保证重复投递不会重复执行已经完成的 consumer effect，失败 effect 可释放并按统一 retry policy 重投；
- 发布通知通过窄 `notifyEntryPublished` Delivery Port 消费同一事件，失败会交回 Outbox 重试；Feishu Adapter 已按 `FEISHU_ENTRY_EVENT_NOTIFY=1` 在 worker 组合根启用，邮件/webhook 可继续通过同一 Port 扩展；
- 飞书通知 Adapter 使用由 Event ID 派生的稳定 UUID；即使外部发送后进程中断，重投也不会生成新的消息身份；
- `knowledge-maintenance:worker` 已接入 `start.sh` 和远端验收，但只在 `ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED=1` 时接管；旧同步 subscriber 同时停用对应索引/通知，避免双副作用；
- worker 原子写入健康快照，系统状态区分 disabled、unavailable、stale、degraded 和 running，并报告 pending、dispatching、dead-letter、最大尝试次数与最老未投递年龄；
- 当前全量本地门禁为 7195 项（7191 通过、4 项按测试定义跳过），0 失败；架构守卫、3911 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 也已通过。另以 `/tmp` 一次性 PostgreSQL 17 + pgvector 实例执行真实数据库集成测试：迁移双 runner 并发、重复 apply、搜索投影同步和 MCP 单次凭证交换 3/3 通过；Entry Command 场景 1/1 通过，证明同 revision 并发只有一个 winner、迟到写返回 `ENTRY_REVISION_CONFLICT`，Audit 故障会使正文、版本和 Outbox 整体回滚。该场景还在 Audit 事务阶段挂起独立 Node 子进程并执行 `SIGKILL`，确认连接丢失后未提交 Entry/Version/Outbox/Audit 全部回滚；随后使用同一 revision 的 maintenance command 重试成功、不可变 title patch 被忽略，以 Entry/Source 联合命令清理污染 `usedBy`、提交双向关系，并对真实公司连续执行分类与隔离原子命令，revision 从 0→1→2 且版本指针、目录投影和隔离状态一致。统一发布事务也已在真实数据库验证：成功路径同时删除 Draft、提交 Entry、最终版本及当前版本指针和 Outbox；版本表触发故障时 Draft 保留且 Entry/Version/Outbox 均未落库。Person 命令实际同时提交人物事实、人物版本/指针和公司人物链接；使用旧公司 revision 重放时在任何新版本、正文或事件写入前拒绝，人物计数和正文保持不变。关闭并重建 Store 后只读到已提交状态。临时实例已正常停止，日志保留在 `/tmp/enterprise-wiki-pg17.vxJqjA/postgres.log`。这些结果仍不替代其他高成本 Pipeline 的进程恢复与生产 canary。

- Quality Decision 模块接入后的最新全量本地门禁为 7197 项（7193 通过、4 项按测试定义跳过），0 失败；3913 个 JavaScript 文件语法检查、lint、类型检查、137 份文档治理和 `git diff --check` 通过。

## 1. 可观测性与 SLO

统一传播 `traceId`、`correlationId`、`commandId`、`jobId`、`aggregateId`、`revision` 和 `leaseId`，但日志不得记录密钥、完整正文或模型 prompt。

最低指标：

- Command 接受、完成、冲突、重试和人工介入数；
- 各 Job 类型 queue age、execution age、heartbeat age 和 retry count；
- lease 冲突、过期接管、迟到提交拒绝和终态残留 lease；
- checkpoint 复用率、重复外部调用率和预算耗尽率；
- 草稿保存率、自动发布率、人工介入率和阻断类别；
- outbox lag、重复投递、consumer lag 和 dead-letter 数；
- 搜索、抓取、模型、Postgres 和 Artifact Store 延迟/错误分类；
- 磁盘、Artifact 生命周期和数据库增长率。

初始 SLO 建议：

- 已接受 Command 100% 在 5 秒内持久化 Job 或返回稳定拒绝；
- 终态 Job 不允许回退，重复 effect 为 0；
- 非空生成内容持久化率 100%；
- 有效 lease 下同一 Aggregate 并发 owner 数为 1；
- outbox 99% 在 60 秒内被消费；
- critical/high 阻断绕过自动发布数为 0。

## 2. 安全与权限

- 外部 API 通过用户/应用身份授权；内部 Command 记录服务身份和 actor；
- 第一阶段共库时用 Repository 与架构测试隔离写权限；后续可按 PostgreSQL role 限制表写入；
- 密钥只由组合根注入 Adapter，不进入事件、Job payload 或配置页面明文；
- Artifact 使用受控相对引用，禁止领域模块拼接任意文件路径；
- 人工重试、实体合并、删除和发布必须写审计并携带请求 ID；
- 内部 HTTP/RPC 若引入，必须使用认证、deadline、请求大小限制和版本化错误模型。

## 3. 测试与架构守卫

### 3.1 测试层级

- Domain test：状态机、规则和不可变量；
- Contract test：Command/Query/Event schema 与 Port 行为；
- Adapter integration：真实 PostgreSQL、Artifact Store 和搜索 fake server；
- Concurrency test：revision、lease、重复事件和迟到结果；
- Process recovery test：SIGTERM/SIGKILL、部署、租约接管和 checkpoint 复用；
- Journey test：发现到发布、阻断到修复、发布到通知；
- Production canary：指标不退化且没有重复副作用。

### 3.2 架构守卫

- 模块只能导入其他领域的 `public.js`/contract；
- 领域/application 层不得依赖 `storage/postgres`、routes、server 或 scripts；
- 新领域模块不得接收聚合 Wiki Store；
- 禁止新增裸状态字段 patch 和跨领域 SQL；
- 禁止新增业务层 `process.env`；
- 禁止新增内存事件承担持久化副作用；
- 所有新 Job 类型必须声明 owner、schema、checkpoint、预算和终态；
- 所有新事件必须注册 producer、consumer、版本和幂等策略。

## 4. 分阶段迁移计划

### 阶段 0：基线与决策冻结

- 建立领域/表/Command/Job/Event 清单；
- 为所有现有写入口标记 owner 和调用方；
- 记录跨领域 Store、full-state、内部文件导入和内存事件基线；
- 通过 ADR 确认“领域服务化但不立即全面微服务化”。

验收：没有未归属的生产写入口；所有表有临时 owner；架构基线只减不增。

### 阶段 1：Contract Kernel

- 扩展 Application Module contract，声明 commands、queries、events、workers 和 health；
- 定义 Command/Event envelope、Result disposition、Artifact Reference；
- 建立 contract registry 和兼容测试；
- 不改变线上业务行为。

验收：内存 Adapter 可独立装配两个领域并通过版本化 contract 通信。

### 阶段 2：Workflow Runtime 与 Outbox

- 收敛 Job、lease、checkpoint、budget、cancellation 和 heartbeat；
- 为权威领域事务增加 outbox/inbox；
- EventBus 降级为进程内即时通知；
- 先迁移发布后索引和通知两个低风险消费者。

验收：事务提交后进程崩溃仍可投递；重复事件不产生重复索引或通知。

### 阶段 3：Entry 与 Quality 原子边界

- 所有 Draft/Entry 状态变化迁移到 Entry Command；
- Quality Decision 按 content revision 持久化；
- 发布事务统一 Version、Source Link、Audit、Outbox；
- 删除领域外直接 status patch。

验收：发布、退回、归档、再生成和删除均具备并发与恢复测试。

### 阶段 4：Entity Identity 边界

- 建立公司/人物统一 identity key、alias 和 resolution decision；
- 迁移公司查重、人物同名、雷达归属和已有实体链接；
- 已发布实体合并继续人工确认；
- 不自动把海外高置信中国候选转交中文建档。

主要创建纵切已经接入统一 Identity Port：中文入库与中文雷达共用 Entry 审批门，人工 Entry 创建、公司到人物联动和海外原生发布也不能仅凭名称旁路创建。候选为空才允许创建，单一高置信且有结构化证据的候选可链接，多候选或证据冲突必须保留当前产出并进入实体核验。存量 Entry/US company 已有受保护的幂等回填路径，注册号等强外部标识具备唯一 owner 约束。merge redirect 已由人物人工合并事务生成，alias/identifier/relationship 查询可跟随 redirect；split command 通过 revision、资源存在性和原子审计 fail closed。人物发布和存量回填会把结构化公司关联投影为带历史的权威关系；海外融资更新与受保护的存量回填入口也会通过稳定 registry ID 投影 `organization/person -> invested_in -> company`，类型未知或冲突时保留待处理且不撤销既有关系。下一步是在满足精确 main 部署门禁后执行有界 dry-run、生产回填和 canary，并继续用写入口自动扫描迁移剩余 legacy/adapting 旁路。海外候选被高置信判断为中国公司时仍只归档海外候选，不自动创建或更新中文记录。

验收：所有实体创建前经过同一 Identity Port；重复实体创建率可观测。

### 阶段 5：Research、Generation 与自动化定义

- 搜索/抓取输出统一 Evidence Bundle；
- 公司、人物、行业、法律、会议和报告迁移为 Pipeline Definition；
- 中文/海外雷达只保留候选政策与流程定义；
- 删除各领域自建 retry loop、模型客户端和 Crawler。

验收：局部阶段失败只恢复受影响阶段，成功抓取和生成不重复执行。

### 阶段 6：六运行单元切换

- 使用同一模块 Catalog 组装六类进程；
- 按 Job 类型灰度切换 owner；
- 新旧 worker 不得同时拥有同一 Job 类型执行权；
- 统一 deployment manifest、版本检查和回滚顺序。

验收：每类 worker 可独立停止和恢复；API 重启不影响后台任务 checkpoint。

### 阶段 7：删除兼容路径

- 清除 full-state 业务写入口和跨领域 Store 依赖；
- 删除旧状态推断、重复 retry 和重复 identity 实现；
- 将领域表写权限收紧到 owner Repository；
- 更新系统设计、运维手册和架构图。

验收：依赖/复杂度 baseline 为空；生产 canary 指标稳定至少两个完整业务周期。

### 阶段 8：评估网络服务化

- 根据容量、故障、发布和权限数据评估每个领域；
- 只拆满足主 EWIP 网络拆分准入条件的能力；
- 网络化前完成同进程 Port 到远程 Adapter 的 contract parity test。

验收：拆分带来的 SLO、容量或权限收益可以量化，且无共享写数据库回退。

## 5. 发布、灰度与回滚

- 每阶段使用 Strangler：新 Command 包装现有实现，调用方切换后才删除旧入口；
- schema 只做 additive migration，旧版本可忽略新表/列；
- 使用稳定 idempotency key 做影子执行时只比较决策，不重复副作用；
- worker 切换顺序是停止领取、保存 checkpoint、等待/回收 lease、部署、验证 commit、再开启新 owner；
- 回滚应用版本时保留新事件、checkpoint、草稿和 artifact，不反向删除；
- 新旧 contract 不兼容时必须发布新版本，不能修改已经持久化事件的含义；
- 生产部署仍只允许干净 `origin/main` 精确提交，并核对 `.deployment-version.json`。

## 6. 影响范围

- `core/`：Application Module、contract registry 和组合规则；
- `server/`、`routes/`：Control Plane、Query/Command 路由和统一组合根；
- `entry/`：Knowledge Entry Aggregate、Command 与发布事务；
- `company/`、`person/`、`shared-company/`：Entity、Profile 和领域投影；
- `crawler/`、`ai/`、`ingest/`：Research、Generation Port 和 Pipeline Definition；
- `radar-company/`、`us-company/`：候选领域和自动化定义；
- `qa/`、向量与搜索模块：Retrieval/QA 投影；
- `weekly-financing/`、`financing-trends/`、报告模块：Manifest 与 Delivery；
- `connectors/`：Delivery Adapter；
- `storage/postgres/`、`sql/`：窄 Repository、outbox/inbox 和权限；
- `scripts/`：六类运行单元入口、迁移、审计和 smoke；
- `frontend/`：按领域 Query DTO 与 Operation 视图；
- `tests/`：contract、并发、恢复、架构与 journey 测试。

## 7. 总体验收标准

- [ ] 十个逻辑领域均有 owner、公开 contract、模块入口和架构守卫。
- [ ] 所有生产表和状态字段有唯一写 owner，无跨领域直接 SQL/patch。
- [ ] Server、worker、CLI 使用同一 capability graph 和 contract version。
- [ ] Job、checkpoint、lease、budget、cancel 和 outbox/inbox 使用统一 Runtime。
- [ ] 发布、归档、失败保留和租约释放不存在分步终态窗口。
- [ ] 自动通过、定点修复、人工介入和内容保留规则覆盖所有生成流程。
- [ ] 中文与海外搜索/地区政策保持独立，海外 14 个核心栏目不缩减。
- [ ] 六类运行单元可以独立启停、限流、恢复和观测。
- [ ] 重复命令、重复事件、迟到结果和失租 worker 不产生重复副作用。
- [ ] 非空产物在门禁失败、部署或崩溃场景下 100% 可恢复。
- [ ] 页面查询不依赖完整 state，大正文默认不 hydrate。
- [ ] 架构、契约、真实 PostgreSQL 并发、进程恢复、journey 和生产 canary 验收通过。
- [ ] `npm run check:syntax`、`npm run lint`、`npm test`、架构检查和发布 smoke 通过。
- [ ] 每阶段记录迁移证据、剩余兼容路径和明确回退方案。

## Review 意见

- @codex: 实施顺序必须先完成写 owner、contract 和持久化消息边界，再拆运行进程；禁止用多进程拓扑掩盖共享写状态。

## 8. 真实 PostgreSQL 迁移验收记录（2026-10-06）

- PostgreSQL 17 隔离库完整应用并重复执行全部冻结 migration；同一 schema 内两个 migration runner 的并发申请验证通过。
- Lint、Person 重复审核和海外雷达旧 app-state payload 已验证可导入专属 owner，重复执行幂等，旧 key 保留作回滚证据。
- 专属 owner 已存在的 Person run/item、海外雷达配置/候选不会被旧 snapshot 覆盖；Person resolved decision 的冲突策略已从更新改为保留 owner 数据。
- `npm run test:postgres:migrations` 固定覆盖 4 项真实数据库用例；测试文件串行执行以隔离数据库级 extension 创建竞争，文件内部并发 runner 验收保留。
- 本记录只证明本地隔离数据库 migration 与数据语义，不替代干净 `origin/main` 部署、生产数据核对、单 owner canary 和回滚演练。
