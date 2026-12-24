---
Status: Reference
Updated: 2026-10-05
Owner: Architecture
---

# 领域服务所有权与迁移台账

本文是[全系统领域服务边界 EWIP](../ewip/ewip-system-service-boundary-evolution.md)阶段 0 的权威台账。它记录目标写 owner、当前主要入口和迁移出口；新增生产表、Command、Job 或 Event 必须先在这里归属。表名来自当前 `sql/` schema，运行时动态结构在落库前也必须补入。

直接修改 `wiki_entries`/`wiki_drafts` 的 JS/MJS 文件由 [`service-boundary-write-owner-baseline.json`](service-boundary-write-owner-baseline.json) 逐文件记录 owner、迁移状态和退出条件；全 schema 的表 owner 与当前直接 SQL writer 由 [`service-boundary-schema-write-baseline.json`](service-boundary-schema-write-baseline.json) 形成机器可读快照，新增表、增加或移动直接写入口都必须显式更新并评审；所有调用通用 Entry 写方法的入口由 [`entry-write-callsite-baseline.json`](entry-write-callsite-baseline.json) 记录用途、实体创建保护和退出条件。Research/Generation 的阶段、预算和迁移状态由 [`research-generation-pipeline-inventory.md`](research-generation-pipeline-inventory.md) 记录。架构测试禁止未登记写入口增长。

## 1. 所有权规则

- `Owner` 是业务含义和写入权限的唯一负责人，不等同于当前 SQL 文件所在目录；
- `Read consumer` 可以通过 Query/Repository View 读取，不能借读取接口 patch owner 数据；
- `Migration state` 只有 `owned`、`adapting`、`legacy` 三种；
- `legacy` 只能减少。新增 legacy 写入口属于架构回归；
- `wiki_app_state` 只允许灾难恢复或尚未迁移的兼容数据，不得承载新领域事实；
- append-only 审计允许各领域请求追加，但只有 Audit Adapter 写表。

## 2. PostgreSQL 数据所有权

| 数据/表 | 目标 Owner | 主要读方 | 当前入口与迁移状态 |
| --- | --- | --- | --- |
| `wiki_entries`、`wiki_drafts`、`wiki_entry_versions`、`wiki_entry_delete_tombstones`、`wiki_entry_publication_receipts` | Knowledge Entry | Control、QA、报告、各投影 | `entry/` 与 Postgres entry stores；发布边界已原子提交 Draft 删除、最终 Entry Version、当前版本指针、Entry、Decision/Audit/Outbox，删除墓碑和发布回执由同一聚合维护，调用方不得发布后补写版本；其余遗留维护脚本仍需改走 Entry Command；`adapting` |
| `wiki_entry_quality_decisions` | Quality Decision | Knowledge Entry、Control、人工审核 | Quality Decision store；`owned`，按内容 revision、policy version 与决策指纹追加，发布事务只引用有效决策 |
| Entry 与 Source 关联（当前嵌入 entry/draft data） | Knowledge Entry | Research、QA、报告 | `postgres-source-link-query` 等；`adapting`，写入并入发布事务 |
| `wiki_sources_core`、`wiki_source_processing_attempts` | Research and Evidence | Entry、Generation、Quality | source stores；`adapting`，统一 Evidence Bundle/Artifact Reference |
| `wiki_documents` | Research and Evidence | Retrieval、Generation | document stores；`adapting`，大正文改为受控 artifact |
| `wiki_events` | Knowledge Entry Event Store | Workflow Runtime dispatcher | 当前为 aggregate event stream；`owned`，不得直接改作 delivery outbox |
| `wiki_outbox_events`、`wiki_consumer_inbox` | Workflow Runtime 基础设施，领域事务共同写入 | 所有事件消费者 | 独立表与窄 Port 已建立；`owned`，领域事务只通过注入的 outbox writer 追加 |
| `wiki_jobs`、`wiki_pipeline_items` | Workflow Runtime | Control、全部 workers | Postgres job/pipeline stores；`adapting`，统一 lease/checkpoint/budget/cancel |
| `wiki_financing_radar_state`、`wiki_financing_radar_candidates`、`wiki_financing_radar_runs`、`wiki_financing_radar_notify_claims` | CN Radar | Reporting、Control | `radar-company/` stores/services；业务 Service、Admin、Entry 删除联动与 scheduler 只通过 `read/writeFinancingRadarState` Port；配置/调度元数据、候选和运行均由专表保存，migration 一次性导入旧 app-state 并保留旧 key 作为回滚证据；PostgreSQL 漏装专用 Port 时 fail closed；`owned` |
| `wiki_us_company_config`、`wiki_us_company_radar_candidates`、`wiki_us_company_radar_runs` | Overseas Radar | Reporting、Control | `us-company/` radar stores/services；生产状态读写只允许专用 Repository，目标 Server/worker、管理 API 和本地兼容入口复用唯一 Adapter；additive migration 将旧 `wiki_app_state.usCompanyRadar` 的元数据、候选和运行导入专表并保留旧 key 作回滚核对，PostgreSQL 运行时不再回退读取；漏装专用能力时 fail closed，本地文件模式继续使用显式 Adapter；`owned` |
| `wiki_us_companies`、`wiki_us_company_versions`、`wiki_us_company_sources`、`wiki_us_company_funding_events`、`wiki_us_company_funding_claims`、`wiki_us_company_projections`、`wiki_us_company_directory_projections` | Overseas Profile | Overseas Radar、QA、Reporting | `us-company/` repositories；`adapting` |
| `wiki_us_company_config` | Control Plane config adapter | Overseas Radar/Profile | runtime config/store；`adapting`，配置值不得伪造 env |
| `wiki_auth_state` | Control Plane | API、管理控制台 | Auth Repository；`owned`，用户与会话作为一个 revision-fenced Aggregate 原子提交，CAS 冲突从最新 snapshot 重新应用并最多重试 3 次；migration 仅从旧 `users/authSessions` key seed，旧值暂留用于回滚核对，PostgreSQL 漏装专用 Port 时 fail closed |
| `wiki_entity_identities`、`wiki_entity_aliases`、`wiki_entity_external_identifiers`、`wiki_entity_resolution_decisions`、`wiki_entity_identity_redirects`、`wiki_entity_relationships`、`wiki_entity_relationship_events` | Entity Identity | Entry、雷达、Person、Overseas Profile | additive schema 已建立；`adapting`，存量 identity/alias/external identifier/relationship 仍需回填 |
| 人物事实（当前嵌入 Entry）与 `wiki_person_duplicate_review_runs`、`wiki_person_duplicate_review_items` | Person Domain | Entity、Entry、QA、Control | 人工人物补全、事实操作及 CEO 开始/完成/失败保留状态已通过 revision-fenced Person Command 原子提交人物版本/指针、人物正文、公司人物链接、Audit 与 Outbox；API 的 Postgres 路径使用专用 adapter，不再走 full-state fallback。重复判断运行记录与人工核验 work item 已有窄 Repository；additive migration 将旧 worker run、pending queue 与 resolved decision 导入专表并保留旧 key 作回滚核对，PostgreSQL 运行时不再回退读取或写通用 app state，缺少专用能力时 fail closed。本地文件模式仍由显式 Adapter 兼容；内嵌事实结构仍需继续收敛；`adapting` |
| `wiki_chunks` | Retrieval and QA | QA、搜索页面 | chunk/vector stores；`owned`，作为可重建投影 |
| `legal_collections`、`legal_documents`、`legal_files`、`legal_chunks`、`legal_qa_sessions`、`legal_qa_messages` | Legal Knowledge | Control、QA | `legal-document/` stores；`owned` |
| `content_relation_*`、`research_graph_*`、`wiki_research_graph_knowledge_state` | Retrieval and QA Projection | 页面、推荐、QA | content-relation repositories；`owned`，不得反向成为 Entry 主数据；Research Graph Knowledge 使用专表和 revision CAS，服务冲突时从最新快照重新校验候选并最多重试 3 次，迁移只从旧 `wiki_app_state.researchGraphKnowledge` seed 且暂留旧值用于回滚核对 |
| `wiki_company_directory_taxonomy` 与 `wiki_entry_directory_categories` | Company Directory / Retrieval Projection | 目录页、入库、Research Graph | Company Directory repository；`owned`，分类配置只通过 `readCompanyDirectoryTaxonomy/commitCompanyDirectoryTaxonomy` 暴露，advisory lock、配置 revision、投影重建和审计由同一事务提交；additive migration 从旧 app-state seed 且保留旧 key 作回滚核对；通用 state sync 默认不得迁移分类，文件首次导入与显式迁移必须开启 owner-scoped 选项 |
| `wiki_company_similarity_feedback`、`wiki_relation_feedback` | Retrieval and QA | 排序/推荐评估 | feedback stores；`owned` |
| `wiki_industry_reports`、`industry_papers`、`industry_paper_sources` | Industry Automation | Entry、Reporting | industry stores；`adapting` |
| `wiki_weekly_financing_subscriptions` | Reporting and Delivery | Control | weekly-financing store；`owned`，PostgreSQL 模式缺少专用 reader/writer 时 fail closed，不再退回 `wiki_app_state.weeklyFinancingEmailSubscriptions`；无数据库模式只允许显式 local adapter |
| `wiki_financing_report_manifests`、`wiki_financing_report_schedule_manifests` 与 delivery attempt（部分嵌入 Job） | Reporting and Delivery | Control、Audit | 分类冻结 manifest 与带 lease 的调度运行 manifest 已持久化；delivery attempt 继续由持久 Job 承载；`adapting` |
| `wiki_lint_runs`、`wiki_lint_findings`、`wiki_lint_executions`、`wiki_lint_state`、`wiki_corpus_frontier_cursors` | Knowledge Maintenance | Control、Entry Command | lint stores；`owned`，生产路径已使用 revision-fenced `commitLintRepairTargets`，不再注入通用 Entry/Source writer；`lintConfig` 与 `lintHealth` 由 revisioned `wiki_lint_state` 持有，配置和健康度采用列级更新，扫描不得覆盖并发配置修改；findings/executions/runs 只读写专表。additive migration 导入旧 app-state 紧凑状态与数组但保留旧 key 作回滚核对，运行时不得回退读取；通用 state sync 默认不得替换 Lint 状态，只有首次导入/显式迁移可调用 Lint owner migration writer；Corpus Frontier 游标使用专表和单调 tuple upsert，迁移只读取一次旧 app-state 且不回写旧 key |
| `wiki_batch_ingest_items` | Content Generation | Control、Entry | batch ingest store；`adapting` |
| `wiki_investor_entities`、`wiki_entity_watches` | Entity Identity | 雷达、报告 | 当前 shared/company stores；`adapting` |
| `wiki_audit_events` | Audit Platform | 全部领域只读查询 | append-only audit adapter；`owned` |
| `wiki_app_state` | Compatibility State | 只允许明确白名单 | local/Postgres state adapter；`owned` compatibility storage，不接收新业务字段；浏览器及 internal worker 的 `POST /api/state` 与完整 `GET /api/state` 均已删除，只保留 `/api/state/core` 紧凑投影、owner migration seed 和独立灾备工具 |

### 2.1 剩余 adapting 的期限与下一批次

以下台账由 [`service-boundary-migration-exceptions.json`](service-boundary-migration-exceptions.json) 提供机器可读事实。每个仍标记为 `adapting` 的数据范围必须在这里恰好出现一次；到期未退出时文档与架构测试直接失败，不能静默延期或改写基线。

| ID | 范围 | Owner | 最晚复核 | 下一批次 |
| --- | --- | --- | --- | --- |
| K1-entry-command-retirement | Entry/Draft 聚合 | Knowledge Entry | 2027-01-31 | K1 |
| K2-entry-source-link-aggregate | Entry–Source 关联 | Knowledge Entry | 2027-02-28 | K2 |
| R1-evidence-bundle-contract | Source/Processing Attempt | Research and Evidence | 2027-02-28 | R1 |
| R2-document-artifact-externalization | Document Artifact | Research and Evidence | 2027-03-31 | R2 |
| W1-job-checkpoint-unification | Job/Pipeline | Workflow Runtime | 2027-01-31 | W1 |
| O1-overseas-profile-repository-contract | Overseas Profile | Overseas Profile | 2027-02-28 | O1 |
| C1-overseas-runtime-config-owner | Overseas Config | Control Plane | 2027-01-31 | C1 |
| I1-entity-identity-backfill | Entity Identity | Entity Identity | 2027-03-31 | I1 |
| P1-person-fact-aggregate | Person Facts | Person Domain | 2027-03-31 | P1 |
| A1-industry-automation-store | Industry Automation | Industry Automation | 2027-02-28 | A1 |
| D1-report-delivery-attempt-contract | Report Manifest/Delivery | Reporting and Delivery | 2027-02-28 | D1 |
| G1-batch-ingest-queue-contract | Batch Ingest | Content Generation | 2027-01-31 | G1 |
| I2-investor-watch-owner-ports | Investor/Entity Watch | Entity Identity | 2027-03-31 | I2 |

### 2.2 Schema 覆盖清单

上表中的通配分组在评审时便于阅读；以下清单用于自动门禁，保证每张由 `sql/**/*.sql` 创建的表都有明确 owner：

- Workflow Runtime：`wiki_jobs`、`wiki_pipeline_items`、`wiki_pipeline_stage_checkpoints`、`wiki_outbox_events`、`wiki_consumer_inbox`、`wiki_crawler_domain_health`；
- Knowledge Entry：`wiki_entries`、`wiki_drafts`、`wiki_entry_versions`、`wiki_entry_delete_tombstones`、`wiki_entry_publication_receipts`、`wiki_events`；
- Quality Decision：`wiki_entry_quality_decisions`；
- Control Plane：`wiki_auth_state`；
- Research and Evidence：`wiki_sources_core`、`wiki_source_processing_attempts`、`wiki_documents`、`wiki_web_page_corpus`；
- Content Generation：`wiki_batch_ingest_items`、`wiki_meeting_prep_briefs`、`wiki_meeting_prep_brief_versions`、`wiki_meeting_sum_reports`、`wiki_meeting_sum_report_versions`；
- CN Radar：`wiki_financing_radar_state`、`wiki_financing_radar_candidates`、`wiki_financing_radar_runs`、`wiki_financing_radar_notify_claims`、`wiki_financing_topic_assessments`；
- Overseas Radar/Profile：`wiki_us_company_radar_candidates`、`wiki_us_company_radar_runs`、`wiki_us_companies`、`wiki_us_company_versions`、`wiki_us_company_sources`、`wiki_us_company_funding_events`、`wiki_us_company_funding_claims`、`wiki_us_company_projections`、`wiki_us_company_directory_projections`、`wiki_us_company_discovery_events`、`wiki_us_company_discovery_query_ledger`、`wiki_us_company_discovery_source_health`、`wiki_us_company_entity_candidates`、`wiki_us_company_config`；
- Entity Identity：`wiki_investor_entities`、`wiki_entity_watches`、`wiki_entity_identities`、`wiki_entity_aliases`、`wiki_entity_external_identifiers`、`wiki_entity_resolution_decisions`、`wiki_entity_identity_redirects`、`wiki_entity_relationships`、`wiki_entity_relationship_events`；
- Person Domain：`wiki_person_duplicate_review_runs`、`wiki_person_duplicate_review_items`；
- Company Directory：`wiki_company_directory_taxonomy`、`wiki_entry_directory_categories`；
- Retrieval and QA：`wiki_chunks`、`wiki_company_similarity_feedback`、`wiki_relation_feedback`、`content_relation_assertions`、`content_relation_candidates`、`content_relation_evidence`、`content_relation_node_aliases`、`content_relation_nodes`、`content_relation_projection_runs`、`content_relation_projection_tasks`、`content_recommendation_generations`、`content_recommendation_results`、`content_recommendation_tasks`、`research_graph_edges`、`research_graph_mentions`、`research_graph_nodes`、`wiki_research_graph_knowledge_state`；
- Legal Knowledge：`legal_collections`、`legal_documents`、`legal_files`、`legal_chunks`、`legal_qa_sessions`、`legal_qa_messages`；
- Industry Automation：`wiki_industry_reports`、`industry_papers`、`industry_paper_sources`、`industry_prospectuses`、`industry_prospectus_sources`、`industry_prospectus_research_dossiers`；
- Reporting and Delivery：`wiki_weekly_financing_subscriptions`、`wiki_financing_report_manifests`、`wiki_financing_report_schedule_manifests`；
- Knowledge Maintenance：`wiki_lint_runs`、`wiki_lint_findings`、`wiki_lint_executions`、`wiki_knowledge_gap_work_items`；
- Presentation Projection：`wiki_entry_presentations`；
- Usage Projection：`wiki_token_usage_hourly`、`wiki_token_usage_totals`；
- Audit Platform：`wiki_audit_events`；
- Compatibility State：`wiki_app_state`。

## 3. 运行入口所有权

机器可读的目标 owner 清单和逐 Job 切换协议见[六类生产运行单元与 Job Owner 切换设计](runtime-unit-deployment-manifest.md)。下表表达目标边界；现有兼容入口在完成灰度切换前仍可能承担跨目标单元任务。

| 入口 | 目标运行单元 | 允许的同步写入 | 长任务方式 |
| --- | --- | --- | --- |
| `server.mjs`、`/api/*` | `wiki-api` | 轻量、原子的领域 Command | 创建持久化 Command/Job 后返回 |
| `scripts/financing-radar-worker.mjs` | `radar-cn-worker` | CN Radar Command | Workflow Runtime claim/checkpoint |
| `scripts/us-company-radar-worker.mjs` | `radar-overseas-worker` | Overseas Radar/Profile Command | Workflow Runtime claim/checkpoint |
| 内容入库、行业、法律、演示生成 worker | `content-worker` | Draft/Artifact Command | Workflow Runtime claim/checkpoint |
| lint、人物补全、索引、关系、目录任务 | `knowledge-maintenance-worker` | 各 owner 的公开 Command | Workflow Runtime claim/checkpoint |
| 周报、趋势、飞书、邮件、webhook | `report-delivery-worker` | Report/Delivery Command | Delivery outbox + 幂等回执 |
| 管理 CLI 与迁移脚本 | 对应领域组合根 | 显式、审计的领域 Command | 禁止成为新的旁路写入口 |

海外雷达的候选发现、管理搜索测试和 enrichment 统一消费 `us-company.radar.search` 窄 Port，只暴露 `search(subject, queries, context)`。英文 Bing Direct、Page Runtime、模型与 Web Corpus 属于 `crawler/us-company-radar-search-port.js` Adapter；人工 URL 补证的页面抓取仍是单独能力。中文雷达继续使用独立的 CN Chromium Search Port，不共享 Provider、配置或候选政策。

## 4. 第一批契约命名

| 类型 | 名称 | Owner | 首批消费者 |
| --- | --- | --- | --- |
| Command | `entry.publish.v1` | Knowledge Entry | Control、Automation |
| Command | `entry.archive-draft.v1` | Knowledge Entry | Control、Quality |
| Query | `entry.detail.v1` | Knowledge Entry | Control、QA |
| Event | `entry.published.v1` | Knowledge Entry | Retrieval、Reporting |
| Command | `workflow.enqueue.v1` | Workflow Runtime | 全部领域 |
| Query | `workflow.operation-status.v1` | Workflow Runtime | Control |
| Event | `workflow.job-terminal.v1` | Workflow Runtime | 任务所属领域、Control |
| Command | `identity.register.v1` | Entity Identity | Knowledge Entry publication projection |
| Command | `identity.resolve-before-create.v1` | Entity Identity | Entry、Person、中文/海外雷达 |
| Command | `identity.split-redirect.v1` | Entity Identity | 人工实体核验 |
| Command | `identity.upsert-relationship.v1` | Entity Identity | Person、公司与投资机构投影 |
| Command | `identity.revoke-relationship.v1` | Entity Identity | 人工核验、事实更新投影 |
| Command | `identity.project-investor-relationships.v1` | Entity Identity | 海外融资事实 Outbox consumer、存量回填 |
| Query | `identity.alias-candidates.v1` | Entity Identity | Entry、Person、中文/海外雷达 |
| Query | `identity.identifier-candidates.v1` | Entity Identity | Entry、Person、中文/海外雷达 |
| Query | `identity.by-resource.v1` | Entity Identity | Entry 发布投影、关系投影 |
| Query | `identity.metrics.v1` | Entity Identity | Control、运维状态 |
| Query | `identity.relationships.v1` | Entity Identity | Entry、QA、关系投影 |
| Command | `identity.record-resolution.v1` | Entity Identity | Entry、Person、中文/海外雷达 |
| Command | `radar-overseas.archive-candidate.v1` | Overseas Radar | Overseas workflow |
| Event | `radar-overseas.candidate-archived.v1` | Overseas Radar | Reporting、Audit projection |

契约在代码中通过 `core/contracts/` 定义与校验。此表记录跨领域公共契约，不要求枚举领域内部函数。

## 5. 已知旁路与退出条件

| 旁路 | 风险 | 退出条件 |
| --- | --- | --- |
| 聚合 `createPostgresWikiStore` 注入业务服务 | 暴露跨领域写能力 | 领域模块只接收窄 Repository Port，架构测试禁止新增依赖 |
| `adapters/repositories/postgres-entry-repository.js` 兼容 Port Adapter | 已删除自建 Entry SQL，只能委托 Knowledge Entry 的权威读写端口；缺少操作时 fail closed | 后续随 `core/` 试验层收敛决定是否重命名；不得重新注入裸 SQL query |
| 维护/迁移 store 直接更新 `wiki_entries` | 绕过 Entry 状态机、revision 与 outbox | 报告、人物派生和公司 Profile 的 JSON patch 已迁移到 revision-fenced Entry maintenance command；source-link 双向修复已迁移为带统一锁序、版本、Audit 与 Outbox 的 Entry/Source 联合命令 |
| Entry Version、lint、source-link backfill 和雷达流程直接写 Entry/Draft | 领域状态变更语义分散，部分路径缺少 revision/outbox | Entry Version 已只负责版本记录，当前版本指针写入委托权威 Entry writer 并保持同事务；其余入口按清单迁移到 Entry Command，每迁移一项增加冲突、审计和失败保留测试 |
| 实体创建流程各自查重并直接建档 | 同名歧义和跨中外库重复不可统一观测 | 创建前调用 Identity Port、追加 revision-bound resolution decision；多候选不自动合并 |
| `wiki_app_state` 保存领域事实 | owner 不清晰且可能覆盖新数据 | 字段逐项迁移，兼容状态只读或灾难恢复 |
| 进程内 EventBus 触发持久化副作用 | 崩溃后丢消息 | 改用事务 outbox/inbox；EventBus 仅做非权威即时通知 |
| worker/CLI 独立装配依赖图 | 同一流程在不同入口语义漂移 | 统一 Application Module Catalog 与 contract version |

## 6. 更新门禁

每个迁移 PR 必须同步更新本台账，并提供：

1. 被移除的旧写入口；
2. 新 Command/Query/Event 的 owner 和版本；
3. 表、状态字段和 outbox 的事务边界；
4. 重复、迟到、失租和进程重启测试；
5. 自动通过、修复、人工介入和内容保留行为是否变化。
