---
Status: InProgress
Updated: 2026-07-19
---

# State 架构任务拆分

本文把 [state-architecture-redesign.md](state-architecture-redesign.md) 拆成可执行任务。目标是按渐进路线推进：先建立护栏和 repository 边界，再替换高风险业务路径，最后做 schema 拆分和 legacy state 退场。

## 总体路线

推荐路线：渐进重构，目标按大胆重构设计。

阶段划分：

- P0：护栏和观测。阻止继续扩大 `readState -> mutate -> writeState`，拿到调用和数据规模证据。
- P1：Repository v1 和高风险写路径改造。先解决审核发布、入库、融资雷达 worker。
- P2：查询侧和后台任务改造。QA、lint、search、batch ingest 改为分页和局部读取。
- P3：schema v2 和 legacy state 退场。拆表、迁移、移除整库写入口。

## P0：护栏和观测

### T0.1 标记 legacy state access

目标：

- 明确 `readState/writeState` 是 legacy fallback，不是新业务开发接口。

范围：

- `state-store.js`
- `postgres-backed-state-access.js`
- 架构文档

任务：

- 给 legacy state access 增加代码注释。
- 在架构文档中写明禁止新增 `readState -> mutate -> writeState`。
- 记录允许例外：legacy import/export、debug snapshot、短期 fallback。

验收：

- 文档明确新代码不得直接使用完整 state 做业务写入。
- 代码入口能看出 legacy 属性。

风险：

- 只是护栏，不降低当前内存占用。

### T0.2 增加 state 调用观测

目标：

- 找到生产/本地最频繁、最重的全量 state 调用点。
- 排查 state 拆分后 `companyIntroData`、`sections`、compact view model 之间的字段同步问题。

范围：

- `postgres-backed-state-access.js`
- `state-store.js`
- `observability-service.js`

任务：

- 给 `readState()`、`writeState()` 增加 debug 级计数。
- 记录调用耗时、state 大小、entries/drafts/sources/pipeline 数量。
- 默认低噪声，仅在 env 开关开启时输出详细调用栈。
- 入库字段同步排查使用 `WIKI_INGEST_SECTION_TRACE=1`。该开关默认关闭；开启后重新入库会写入 `ingest.section_trace` 审计事件，记录模型分析、栏目选择、草稿生成和发布阶段的 `companyIntroData` 与 `sections` 字段预览。调试完成后删除该环境变量或设为 `0`。
- 线上 Postgres 主存储排查开关记录：
  - `WIKI_INGEST_SECTION_TRACE=1`：打开入库字段链路追踪；本轮用于定位茵诺医药字段从模型输出、草稿、审批到发布的变化。
  - `WIKI_ALLOW_FILE_STATE_FALLBACK`：旧开关已退出，Postgres 读失败始终拒绝回退 `data/state.json`；旧 bootstrap 开关也不能使读取隐式导入文件。
  - `WIKI_POSTGRES_FILE_SNAPSHOT_ENABLED=1`：显式开启从 Postgres 生成本地 `state.json` 灾备快照；默认关闭。
  - `WIKI_WORKER_POSTGRES_FILE_SNAPSHOT_ENABLED=1`：仅用于需要脱离主服务单独启动 worker 的灾备场景，并且要求同时开启上一项。默认关闭，避免多个进程重复物化全量 Postgres state。
  - `WIKI_POSTGRES_FILE_MIRROR_WRITE_ENABLED`：共享兼容层整库写入已退出，该层写后镜像不再启用；数据库到文件备份仅用显式 snapshot。
- 本轮建议：调试期间只打开 `WIKI_INGEST_SECTION_TRACE`；三个 state 文件相关开关均不设置。调试结束后关闭 trace，文件 fallback 已退出；snapshot 只在明确需要灾备快照时开启，导入另走显式迁移。

验收：

- 能看到每类 state 读写次数和耗时。
- 能定位主要调用方。
- 能通过 `ingest.section_trace` 判断字段是在分析、栏目选择、草稿生成还是发布阶段丢失。

风险：

- 记录调用栈会有开销，必须默认关闭。

### T0.3 数据规模体检脚本

目标：

- 建立迁移前基线，后续评估改造收益。

范围：

- 新增脚本或 admin 诊断命令。

任务：

- 统计 `state.json` 总大小。
- 统计 entries/drafts/sources/pipeline 各自 JSON bytes。
- 统计最大 N 条 entry/draft/source。
- 统计 `data/objects`、`data/materials`、job results、audit log 大小。
- 如 Postgres enabled，统计 JSONB 行大小和最大记录。

验收：

- 一条命令输出清晰 JSON 或 Markdown 报告。
- 报告可作为后续迁移前后对比。

风险：

- Postgres 行大小统计需要兼容无数据库环境。

### T0.4 新增 repository skeleton

目标：

- 先建立新边界，后续路径逐步迁移。

范围：

- 新增 `wiki-repository-v2.js` 或 `repositories/wiki-repository.js`。
- 测试文件。

任务：

- 定义 entries/drafts/sources/jobs/appState 子接口。
- 先用现有 `postgresWikiStore` 局部方法实现少量 read 方法。
- 不返回完整 state。
- 缺失能力先显式 throw，不静默 fallback 到 full state。

验收：

- 有最小单测覆盖接口契约。
- 现有业务不受影响。

风险：

- 过早设计过大接口会拖慢推进，第一版只覆盖 P1 需要。

## P1：高风险写路径局部化

### T1.1 审核发布 repository 化

目标：

- 发布草稿不再依赖完整 state 写回。

范围：

- `entry/entry-workflow-service.js`
- `postgres-wiki-store.js`
- repository v1
- 相关测试

任务：

- 将 `approveDraftWithRepository()` 作为默认 Postgres 路径。
- 补齐 draft、source、entry、pipeline、version 的事务方法。
- 保证发布时 entry/source/draft/pipeline 在一个事务提交。
- 返回前端需要的 compact view model，而不是完整 state。

验收：

- 审核发布不调用全量 `writeState()`。
- 发布后 entry、source relation、pipeline、version 一致。
- 原有审核测试通过，并新增 repository 路径测试。

风险：

- 现有 merge 逻辑依赖 repo array helper，需要拆出纯领域函数。

### T1.2 草稿退回 repository 化

目标：

- 退回草稿不再全量写 state。

范围：

- `entry/entry-workflow-service.js`
- `postgres-wiki-store.js`

任务：

- 使用或完善 `rejectDraftRecord()`。
- 更新 draft status、source verified、pipeline status。
- 保留 audit。

验收：

- 退回路径只读写 draft 和相关 sources/pipeline。
- 不触发 full `syncState()`。

风险：

- 当前行为可能是删除 draft，也可能是标记退回，需要先确认产品语义。

### T1.3 入库持久化局部化

目标：

- 入库新增 source/draft/pipeline/vector 时不写完整 state。

范围：

- `ingest-service.js`
- `ingest-pipeline/*`
- `postgres-wiki-store.js`
- repository v1

任务：

- 为入库结果新增 `commitIngestResult()` 事务方法。
- source、draft、draft_sources、pipeline item 局部 insert/upsert。
- auto approve 时串接审核发布事务。
- stale retry 从“重放到最新完整 state”改成“按实体 upsert 幂等提交”。

验收：

- 单公司入库成功后不调用 full `writeState()`。
- source/draft/pipeline/vector 关系一致。
- 重复 source 幂等处理正确。

风险：

- 入库流程复杂，需先固定输入/输出 DTO。

### T1.4 融资雷达 worker 去 full state

目标：

- worker 不再长期持有和写回完整 state。

范围：

- `scripts/financing-radar-worker.mjs`
- `radar-company/state.js`
- `radar-company/admin-service.js`
- repository/appState/radar tables

任务：

- 将 radar runs/candidates/seen ids 从 app state 大 JSON 拆到专用表或局部 appState keys。
- auto ingest jobs 使用 JobStore/repository。
- 状态页从 runs/candidates/jobs 聚合。
- 移除 worker 对 full state 的写回。

验收：

- worker 一轮扫描不调用 full `writeState()`。
- active jobs、seen candidates、runs 可独立查询。
- 重启恢复不依赖 `state.json`。

风险：

- 当前有用户未提交改动涉及融资雷达文件，实施前需先协调工作区状态。

## P2：查询侧和后台任务内存治理

### T2.1 QA 局部检索

目标：

- QA 默认不读取全量 entries/sources。

范围：

- `qa-service.js`
- `server.mjs` 的 `readQaState`
- `postgres-wiki-store.js` search/read methods

任务：

- entry scoped QA 只读一个 entry 和关联 sources。
- 无 scope QA 先通过 DB search/vector search 找候选，再 hydrate 内容。
- archive/source keyword retrieval 改成读取 selected content refs。
- 保留小型 context cache，但限制 bytes。

验收：

- 常规 QA 不调用 full `readState()`。
- 无 scope QA 有 limit，最大 hydrate 内容可控。
- 回答质量不明显下降。

风险：

- 公司名解析可能依赖全量 entries，需要 DB-side alias search。

### T2.2 Lint 分批扫描

目标：

- Lint 不再对完整 entries/sources 做整体 fingerprint 和全量扫描。

范围：

- `wiki-lint-service.js`
- lint storage

任务：

- lint run 按 batch/page 扫描。
- fingerprint 改为 entry/source/content hash 级别。
- findings 增量写入。
- 自动修复只提交相关实体。

验收：

- lint 大数据量下内存峰值稳定。
- findings 和 executions 不进入 full state 大对象。

风险：

- 需要保留已有 lint 配置和前端展示兼容。

### T2.3 Search API 局部化

目标：

- `/api/search` 不依赖完整 state fallback。

范围：

- `routes/api-router.js`
- `postgres-wiki-store.js`

任务：

- 文本搜索用 DB-side search。
- vector rows 只 hydrate 命中的 entries/sources。
- fallback search 也分页，不扫全量 state。

验收：

- search 在 Postgres enabled 时不调用 full `readState()`。
- 结果字段和现有前端兼容。

风险：

- 当前 `data::text ILIKE` 可先保留，但后续应替换为列化/FTS。

### T2.4 Batch ingest 版本记录局部化

目标：

- 批量入库记录版本不再读写完整 state。

范围：

- `batch-ingest-queue.js`
- `entry/entry-version-api-service.js`
- repository

任务：

- 根据 entryId 直接读取 entry。
- 记录 version 后局部更新 entry currentVersion。
- 不再为了写 currentVersion 回写完整 state。

验收：

- 批量入库版本记录不调用 full `writeState()`。

风险：

- 需确认版本记录和 entry 更新在同一事务或具备补偿机制。

## P3：schema v2 和 legacy state 退场

### T3.1 设计并创建 v2 schema

目标：

- 从宽 JSONB 表迁移到领域表。

范围：

- `sql/postgres-wiki-core.sql`
- 新 migration scripts

任务：

- 新增 entries、entry_contents、entry_sections。
- 新增 drafts、draft_contents。
- 新增 sources、source_contents。
- 新增 entry_sources、draft_sources。
- 新增 radar runs/candidates 如需要。

验收：

- schema 可重复执行。
- 有 migration 测试或 smoke。

风险：

- 一次拆太多会影响迁移质量，可分批建表。

### T3.2 legacy state import

目标：

- 支持从现有 `state.json` 或旧 JSONB 表导入 v2 schema。

范围：

- migration script
- ContentStore

任务：

- 读取 legacy state。
- 外置大内容。
- 写入 v2 tables。
- 建立 entry_sources/draft_sources。
- 校验 counts 和抽样内容。

验收：

- 导入后 entries/drafts/sources/pipeline 数量匹配预期。
- 抽样详情页可正常打开。

风险：

- 历史数据字段不一致，需要容错和报告。

### T3.3 legacy snapshot/export

目标：

- 保留只读 snapshot 能力，方便调试和灾备。

范围：

- 新 export service
- admin route

任务：

- 从 repository 组装 legacy-shaped state。
- 支持写 `state.snapshot.json`。
- 标记 snapshot 只读，不参与业务写入。

验收：

- 可生成兼容旧结构的 snapshot。
- 生成过程分页，不一次性 hydrate 所有大内容。

风险：

- 完全兼容旧 state 可能成本高，应只保证必要字段。

### T3.4 移除 `/api/state` 写入口

目标：

- 彻底去掉整库覆盖风险。

范围：

- `routes/api-router.js`
- frontend state client
- tests

任务：

- 删除或禁用 `POST /api/state` 业务写入。
- 前端只读 view model。
- migration/import 使用独立 admin endpoint 或 CLI。

验收：

- 普通前端和 worker 无法整库覆盖状态。
- 相关测试更新。

风险：

- 本地无后端 fallback/localStorage 模式需要另行定义是否保留。

## 横向任务

### H1 测试策略

要求：

- repository contract tests。
- 每条迁移路径至少有一个旧路径兼容测试和一个新路径测试。
- 高风险流程加事务一致性测试。
- 加内存/大小 smoke：构造大 sources/drafts，确认不 full hydrate。

### H2 Feature flags

建议 flags：

- `WIKI_REPOSITORY_V2_ENABLED`
- `WIKI_DISABLE_FULL_STATE_WRITE`
- `WIKI_STATE_ACCESS_TRACE`
- `WIKI_DEBUG_SNAPSHOT_ENABLED`
- `WIKI_QA_LOCAL_RETRIEVAL_V2`
- `WIKI_LINT_BATCHED_SCAN`

### H3 文档和开发纪律

要求：

- README 或架构文档说明新开发边界。
- PR/review checklist 增加：是否新增 full state 读写。
- 关键服务注释 legacy fallback 过渡计划。

### H4 运维和回滚

要求：

- 每次 schema migration 前生成 snapshot。
- repository 写失败不能静默 fallback 到 full state 覆盖。
- 每阶段保留旧路径 flag 至少一个发布周期。
- 增加数据规模 dashboard 或诊断命令。

## 推荐执行顺序

1. T0.1 标记 legacy state access。
2. T0.2 增加 state 调用观测。
3. T0.3 数据规模体检脚本。
4. T0.4 新增 repository skeleton。
5. T1.1 审核发布 repository 化。
6. T1.2 草稿退回 repository 化。
7. T1.3 入库持久化局部化。
8. T1.4 融资雷达 worker 去 full state。
9. T2.1 QA 局部检索。
10. T2.2 Lint 分批扫描。
11. T2.3 Search API 局部化。
12. T2.4 Batch ingest 版本记录局部化。
13. T3.1 设计并创建 v2 schema。
14. T3.2 legacy state import。
15. T3.3 legacy snapshot/export。
16. T3.4 移除 `/api/state` 写入口。

## 第一轮建议执行包

第一轮只做低风险基础设施，不碰业务主流程：

- T0.1 标记 legacy state access。
- T0.2 增加 state 调用观测。
- T0.3 数据规模体检脚本。
- T0.4 新增 repository skeleton。

第一轮完成后，再根据观测数据决定 T1.1/T1.3/T1.4 的具体顺序。

## 当前阻塞和注意事项

- 融资雷达稳定性改动已单独提交为 `0aa61fa Stabilize financing radar ingestion`。实施 T1.4 时仍建议保持独立变更集，避免和 repository/schema 改造混在一起。
- 现有 Postgres 表仍是 JSONB 主体。P1 阶段可以先利用局部方法减轻内存，P3 再拆 schema。
- `state.json` 仍需短期保留，避免迁移期缺少灾备和调试入口。

## 实施记录

### 2026-06-25：P0 第一轮准备包

已完成：

- T0.1：在 legacy full-state 入口标记 `readState/writeState` 的过渡属性。
- T0.2：新增可开关 state access 观测，`WIKI_STATE_ACCESS_TRACE=1` 时输出读写耗时、大小和集合计数；`WIKI_STATE_ACCESS_TRACE_STACK=1` 时附带调用栈。
- T0.3：新增只读体检脚本 `npm run audit:state-architecture`。
- T0.4：新增 `repositories/wiki-repository-v2.js` skeleton 和契约测试，第一版只封装现有 Postgres 局部方法，缺失能力显式失败，不 fallback 到完整 state。

验证：

- `npm run check:syntax` 通过。
- `node --test tests/postgres-backed-state-access.test.js tests/wiki-repository-v2.test.js` 通过。
- `npm run audit:state-architecture` 通过。
- `npm test` 通过，623 个测试全部通过。

体检基线：

- `data/state.json`：约 5.3MB。
- `data/`：约 414MB。
- `data/objects`：约 142MB。
- `data/materials`：约 88MB。
- `data/uploads`：约 166MB。
- state counts：entries 28、drafts 24、sources 52、pipeline 52、jobs 1。
- 最大 entry 约 75KB，最大 draft 约 48KB，最大 source 约 101KB。

### 2026-06-25：P1 repository 边界推进

已完成：

- T1.1/T1.2：`entry/entry-workflow-service.js` 支持注入 `WikiRepositoryV2`，审核发布和草稿退回优先通过 repository 边界调用；旧 `postgresWikiStore` 路径保留为兼容后备。
- T1.3 第一段：`postgres-wiki-store.js` 新增 `commitIngestResultState()`，可在一个事务里局部 upsert 单个入库结果的 source、draft、pipeline item。
- `WikiRepositoryV2` 新增 `ingest.commitResult()` 和 `ingest.commitResults()`。
- `ingest-service.js` 新增 feature-flagged repository persistence：`WIKI_INGEST_REPOSITORY_PERSISTENCE=1` 且没有自动发布结果时，入库结果可通过 repository 局部提交；默认行为不变。
- `server.mjs` 和 `scripts/ingest-worker.mjs` 注入 `WikiRepositoryV2`，为后续灰度打开局部提交做准备。

验证：

- `node --test tests/entry-workflow-service.test.js tests/wiki-repository-v2.test.js` 通过。
- `node --test tests/ingest-service.test.js tests/wiki-repository-v2.test.js tests/entry-workflow-service.test.js` 通过。
- `node --test tests/ingest-service.test.js tests/entry-workflow-service.test.js tests/wiki-repository-v2.test.js tests/api-router.test.js` 通过。
- `npm run check:syntax` 通过。

保守约束：

- 自动发布入库结果暂不走 repository persistence，避免 entry/draft/source/pipeline 半迁移造成状态不一致。
- 默认不开启 `WIKI_INGEST_REPOSITORY_PERSISTENCE`，现有生产路径保持不变。

> 2026-07-23 更新：以上灰度约束已完成退出。Postgres 模式现在固定使用定向 ingest context、approval context 和事务提交，不再读取或写入完整 state，也不再使用 `WIKI_INGEST_REPOSITORY_PERSISTENCE`。仅无 Postgres 的本地模式通过 `storage/local/ingest-state-adapter.js` 降级，并记录完整状态读写审计。

### 2026-06-25：T2.1 QA 局部检索小步优化

已完成：

- no-scope QA 在问题明确像“公司名/公司档案查询”时，server 端 `readQaState` 会优先通过 Postgres 文本搜索读取候选公司 entry 和关联 sources。
- 命中候选时返回小型 `{ entries, sources, financingRadar }` 状态，避免这类高频查询直接读取完整 state。
- 普通开放问题、融资雷达问题和未命中候选的场景保持旧路径，避免过早收窄回答范围。

验证：

- `node --test tests/qa-service.test.js tests/api-router.test.js` 通过。
- `npm run check:syntax` 通过。

后续：

- 继续把无 scope QA 的普通问题从 full state 改为 DB-side candidate retrieval + selected content hydration。
- 公司 alias 搜索后续应从 `data::text ILIKE` 迁到列化 alias/FTS。

### 2026-06-25：T2.2 lint fingerprint 内存治理

已完成：

- `computeLintContentFingerprint()` 不再把 entry/source 大正文、sections、public page rawText/rawMarkdown 原样复制进 fingerprint JSON。
- 大文本字段改为 `{ bytes, hash }` 摘要，保留内容变更检测能力，同时减少 fingerprint 构造时的内存复制。
- `computeLintFindings()` 支持 `scanBatchSize`，entries/sources 扫描主体按 batch 迭代。
- `runLint({ scanBatchSize })` 和 `WIKI_LINT_SCAN_BATCH_SIZE` 可控制扫描批大小，run summary 记录 entry/source 批次数。
- `createWikiLintService()` 支持 `writeLintState`；当 lint run 没有自动修复实体内容时，只持久化 `lintFindings/lintExecutions/lintRuns/lintHealth`。
- `server.mjs` 在 Postgres enabled 时把 lint-only 状态写入 `wiki_app_state`，并只镜像更新本地 snapshot 的 lint 字段。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。

后续：

- lint 仍依赖完整 state 输入；自动修复实体内容时仍需要完整写回。下一步需要把扫描输入改成 repository 分页读取，并把自动修复改成相关实体局部提交。

### 2026-06-25：T2.2 lint 扫描输入局部化第一段

已完成：

- `createWikiLintService()` 新增可注入 `readLintScanState()`，`runLint()` 优先使用 lint 专用扫描 state。
- `postgres-wiki-store.js` 新增 `readLintScanState()`，只读取 entries、sources 和 lint app state。
- `server.mjs` 在 Postgres enabled 时把 lint run 接到 `readLintScanState()`，避免 runLint 起步读取 drafts、pipeline、雷达等完整 state payload。
- 保留 legacy `readState()` fallback，非 Postgres 或缺少局部 API 时行为不变。
- 新增单测覆盖 lint 专用 scan reader，确保该路径不会调用完整 `readState()`。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- `readLintScanState()` 当前仍一次性返回 entries/sources 数组；下一步应把 `computeLintFindings()` 改成 entry/source 分页迭代器，降低单次数组和 source map 内存峰值。
- `autoApplyDeterministicFindings()` 仍在内存 state 上修改实体；后续需要把可自动修复的 source/entry 改成按 target 局部提交。

### 2026-06-25：T2.5 lint apply preview 局部化

已完成：

- `createWikiLintService()` 新增可注入 `readLintApplyState()`。
- `applyFinding({ previewOnly: true })` 优先读取 lint app state，不再需要完整 entries/sources state。
- `server.mjs` 在 Postgres enabled 时通过 `readAppStateValues(["lintFindings", "lintExecutions", "lintRuns", "lintHealth"])` 服务 apply preview。
- 正式 apply 保持完整 state 路径，因为它仍会修改 source/entry 实体内容。
- 新增单测覆盖 previewOnly 不调用完整 `readState()` / `writeState()`。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- 正式 apply 需要拆成 target source/entry 的局部读取、候选应用和实体级写回，才能彻底移除 full state 写入。

### 2026-06-25：T2.6 lint source apply 局部化

已完成：

- `createWikiLintService()` 新增 `readLintApplyTarget()` / `writeLintApplyTarget()` 注入点。
- `applyFinding()` 对 source 级候选 `clean_source_text` / `expire_pending_source` 使用局部 target state。
- Postgres enabled 时，`server.mjs` 通过 `readSourceById()` / `writeSourceRecord()` 只读写目标 source。
- lint finding 状态、execution、health 仍通过 `writeLintState()` 写回 app state。
- entry 级候选 `rebuild_citations` / `rebuild_company_intro` 保留完整 state fallback，避免跨 entry/source 写入一次性迁移。
- 新增单测覆盖正式 source apply 不调用完整 `readState()` / `writeState()`。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- 继续把 entry 级 apply 拆成单 entry + linked sources 局部读取和 `writeEntryRecord()` 写回。
- source apply 与 lint state 写回目前不是单数据库事务；后续 repository 层应提供 target entity + lint app state 的事务边界。

### 2026-06-25：T2.6 lint rebuild citations apply 局部化

已完成：

- `applyFinding()` 的局部 target apply 扩展到 entry 级 `rebuild_citations`。
- Postgres enabled 时，`server.mjs` 为 entry target 读取单个 entry 和其 `sourceIds` 对应 sources。
- entry citation 重建后通过 `writeEntryRecord()` 只写回目标 entry。
- source 级 target apply 和 entry citation apply 共用 `readLintApplyTarget()` / `writeLintApplyTarget()` 边界。
- 新增单测覆盖 entry citation apply 不调用完整 `readState()` / `writeState()`。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- `rebuild_company_intro` 仍需局部化；它涉及 normalizer、sections、citations 和 linked sources，是 T2.6 最后一个正式 apply fallback。

### 2026-06-25：T2.6 lint rebuild company intro apply 局部化

已完成：

- `applyFinding()` 的局部 target apply 扩展到 entry 级 `rebuild_company_intro`。
- company intro 重建使用单 entry + linked sources 的 target state 运行 normalizer、section sync 和 citation rebuild。
- Postgres enabled 下沿用 `readEntryById()` / `readSourcesByIds()` / `writeEntryRecord()`，不再需要完整 state。
- 新增单测覆盖 company intro apply 不调用完整 `readState()` / `writeState()`。
- 至此 lint 正式 apply 的四类确定性候选已全部具备局部 apply 路径：`clean_source_text`、`expire_pending_source`、`rebuild_citations`、`rebuild_company_intro`。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- 仍需把 target entity 写回和 lint app state 写回合并到 repository/Postgres 事务边界，降低部分成功风险。

### 2026-06-25：T2.7 lint entry 扫描 source lookup 分批化

已完成：

- `computeLintFindings()` 不再为 entry 扫描一次性构建全量 `sources` Map。
- entry 扫描按 `scanBatchSize` 分批后，只为当前 entry batch 的 `sourceIds` 构建 source lookup。
- 未被当前 entry batch 引用的 sources 不进入该批 lookup，降低大 sources 集合下的临时 Map 峰值。
- source 自身扫描仍保持独立 `sourceBatch` 迭代。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- `readLintScanState()` 仍一次性返回 entries/sources 数组；下一步需要在 store/repository 层提供分页 entry/source reader，让扫描输入本身也分页。

### 2026-06-25：T2.7 lint fingerprint 流式 hash

已完成：

- `computeLintContentFingerprint()` 不再构造完整 entries/sources fingerprint 数组。
- fingerprint 改为逐 entry/source 向 SHA1 hash 写入小对象 JSON。
- 大文本仍只写入 `{ bytes, hash }` 摘要，保持内容变更检测能力。
- 降低 lint run 起步 fingerprint 阶段的临时对象和 JSON 字符串峰值。

验证：

- `node --test tests/wiki-lint-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续：

- `publicPages` 仍按单 source 构造小数组；后续可继续改成逐 page hash。
- store/repository 分页读取仍待实现。

### 2026-06-25：T2.4 batch ingest 版本记录局部化

已完成：

- `batch-ingest-queue.js` 成功入库后的版本记录优先通过 `readEntryById()` 读取单个 entry。
- `postgres-wiki-store.js` 新增 `recordEntryVersionAndUpdatePointer()`，在一个局部事务内插入 entry version 并更新该 entry 的 `currentVersionId/currentVersionNo`。
- `WikiRepositoryV2.entries.recordVersionAndUpdatePointer()` 暴露上述领域边界。
- `batch-ingest-queue.js` 优先调用事务化版本边界，旧 store 缺少该方法时才 fallback 到 `recordEntryVersion() + writeEntryRecord()`。
- 缺少局部 entry API 时保留 legacy `readState()/writeState()` fallback。
- 丢弃批量入库任务清理向量时，已链接 sourceIds 优先通过 `readSourceIdsLinkedToEntriesOrDrafts()` 局部读取，避免为向量清理读取完整 state。
- `postgres-wiki-store.js` 新增 `readSourceIdsLinkedToEntriesOrDrafts()`，从 entries/drafts 的 `sourceIds` JSON 数组聚合去重。

验证：

- `node --test tests/batch-ingest-queue.test.js` 通过。
- `node --test tests/batch-ingest-queue.test.js tests/wiki-repository-v2.test.js` 通过。
- `npm run check:syntax` 通过。

后续更新：

- entry/version repository 注入已在 T2.9 完成；batch table SQL 边界已在 R5 通过 `batch-ingest-queue-store.js` 收口。

### 2026-06-25：T2.9 batch ingest entry/version repository 注入第一段

已完成：

- `createBatchIngestQueue()` 新增可选 `wikiRepositoryV2` 注入。
- 批量入库成功后的 entry version 记录优先通过 `wikiRepositoryV2.entries.getById()` 和 `entries.recordVersionAndUpdatePointer()`。
- 向量清理读取 linked source ids 优先通过 `wikiRepositoryV2.sources.listLinkedIds()`。
- `WikiRepositoryV2.sources` 新增 `listLinkedIds()` 边界，委托 `readSourceIdsLinkedToEntriesOrDrafts()`。
- `server.mjs` 创建 batch queue 时注入 `wikiRepositoryV2`。
- 保留旧 `postgresWikiStore` fallback，batch 表 SQL 暂不迁移。

验证：

- `node --test tests/batch-ingest-queue.test.js tests/wiki-repository-v2.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续更新：

- batch queue 的 batch table SQL 已在 R5 迁入 `batch-ingest-queue-store.js`，队列层通过 `batchIngestQueueStore` 注入访问。

### 2026-06-25：T2.1 QA 无 scope 查询局部化第一段

已完成：

- `server.mjs` 的 `readQaState()` 在无 `entryId` 普通问答场景下，Postgres enabled 时优先使用 `searchEntriesByText()` 取有限候选 entry。
- 普通候选只保留已发布条目，并二次限制最多 8 个 entry。
- 候选 source 通过 `readSourcesByIds()` 按需 hydration，不再在命中候选时读取完整 state。
- 融资雷达类问题在 QA 入口单独读取 `readFinancingRadarStatusState()`，避免普通候选检索路径丢失雷达结果。
- 无候选、缺少局部 API 或非 Postgres 场景保留 `readState()` fallback，避免一次性降低 QA 召回质量。

验证：

- `node --test tests/qa-service.test.js tests/api-router.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续更新：

- `searchEntriesByText()` 已在 R6 去掉 `data::text ILIKE`，改为列化字段和定向 JSONB 字段匹配；空命中 fallback 后续仍可继续收窄。

### 2026-06-25：T2.8 QA 无 scope 局部检索词扩展

已完成：

- 新增 `qa/local-search-query.js`，为无 scope QA 构建局部检索 queries。
- 从长问句中抽取公司/主体候选，例如“星辰天合的融资情况如何？”优先搜索“星辰天合”。
- 支持 direct company lookup 优先，并对 query 去重。
- `server.mjs` 的无 scope QA Postgres 局部读取改为多 query 顺序搜索，聚合最多 8 个已发布 entry。
- 仍保留空命中后的 `readState()` fallback，保证召回不因局部检索增强而下降。
- 新增单测覆盖公司主体抽取、direct lookup 优先和去重。

验证：

- `node --test tests/qa-local-search-query.test.js tests/qa-service.test.js` 通过。
- `npm run check:syntax` 通过。
- `npm test` 通过。

后续更新：

- `searchEntriesByText()` 已在 R6 去掉完整 JSON 文本扫描；后续可继续升级到 FTS/embedding candidate retriever。多 query 搜索仍可按 query 类型和数据库能力做批量查询。

### 2026-06-25：T2.3 Search API 局部化收尾

已完成：

- `/api/search` 文本搜索在 Postgres 局部方法存在时使用 `searchEntriesByText()`，不读取完整 state。
- 向量搜索命中后按需调用 `readEntriesByNames()` 和/或 `readSourcesByIds()` hydration。
- 向量 rows 为空时直接返回空局部状态，不再触发 full state fallback。
- 当只具备 source 局部读取能力时，source-only vector rows 也不会 fallback 到完整 state。

验证：

- `node --test tests/api-router.test.js` 通过。
- `npm run check:syntax` 通过。

后续更新：

- `searchEntriesByText()` 已在 R6 迁到列化字段和定向 JSONB 字段匹配；P3 仍可继续升级为 alias/summary/section FTS。

### 2026-06-25：T1.4 融资雷达 worker 去 full state 第一段

已完成：

- `scripts/financing-radar-worker.mjs` 新增局部 `readRadarRuntimeState()` / `writeRadarState()`。
- Postgres enabled 时，worker 读取 `readFinancingRadarStatusState()`，只拿 `financingRadar` 和公司 entry refs。
- 主扫描结果、候选入库状态、取消任务回滚、卡住状态清理、飞书通知标记等纯 `financingRadar` 更新改为 `writeAppStateValue("financingRadar", ...)`。
- 本地 `state.json` 只做 snapshot 镜像更新，并使用 `skipAfterWrite` 避免再整库 sync。
- `readCompanyEntryRefs()` 补充 `companyAliases/aliases`，避免轻量公司列表降低雷达 alias 匹配质量。
- 入库成功后的飞书通知按 entryId 读取详情时，Postgres enabled 下优先使用 `readEntryById()`，不再为单个 entry 读取完整 state。
- `postgres-wiki-store.js` 新增 `readFinancingRadarState()` / `writeFinancingRadarState()`，把 `candidates` 和 `runs` 从 `financingRadar` appState meta 中拆到 `financingRadarCandidates` / `financingRadarRuns`。
- 读取路径兼容旧 `financingRadar.candidates/runs`，新写入路径优先写 split keys。
- 管理页 action 和 worker 写入都改为 split radar state 边界。
- `GET /api/financing-radar/status` 支持 `candidateLimit` / `runLimit`，默认限制候选返回数量，metrics 仍基于全量 candidates 计算。

验证：

- `npm run check:syntax` 通过。
- `node --test tests/financing-radar-state.test.js tests/financing-radar-auto-ingest-utils.test.js tests/api-router.test.js` 通过。
- `node --test tests/api-router.test.js` 通过。

后续更新：

- radar candidates/runs 已在 R4 迁到专用表，并补管理页 DB-side 分页与 metrics 聚合。

### 2026-06-26：T1.4 融资雷达入库任务控制局部化

已完成：

- `postgres-wiki-store.js` 新增 `readIngestJobSummaries()`，支持按 status、id、radar/manual 来源和 limit 读取 ingest job 摘要。
- `postgres-wiki-store.js` 新增 `cancelJobsByIds()`，雷达 worker 可直接取消重复/超额入库任务，不再读取和重写完整 jobs 列表。
- `scripts/financing-radar-worker.mjs` 的自动入库去重、队列限流、完成任务 reconcile 和飞书通知路径改用 job summary；需要完整 result 时再按 jobId hydrate 单个任务。
- job 写入和取消路径统一使用单连接事务，避免连接池下 `BEGIN/COMMIT` 不在同一连接的风险。
- 新增雷达自动入库失败分类：并发/网络/5xx 等临时问题继续 retry，质量门禁/校验类问题直接终止，避免不可重试失败反复占用队列。
- 历史 retrying 候选会在 backlog 检查前先终结不可重试失败，避免旧状态长期残留。

验证：

- `node --check postgres-wiki-store.js` 通过。
- `node --check scripts/financing-radar-worker.mjs` 通过。
- `node --test tests/financing-radar-state.test.js tests/financing-radar-auto-ingest-utils.test.js tests/job-store.test.js tests/job-manager.test.js tests/postgres-backed-state-access.test.js tests/postgres-state-snapshot.test.js` 通过。
- `node --test tests/financing-radar-auto-ingest-utils.test.js tests/financing-radar-state.test.js` 通过。

后续：

- `wiki_jobs` 已有独立表，但 radar admission 仍靠 payload/channel/id 识别；后续可增加结构化 `origin/channel/company_key` 列和索引。

### 2026-06-26：T2.2/T2.7 Wiki lint 状态 hydration 分页

已完成：

- `postgres-wiki-store.js` 新增 `readLintStatus(options)`，用 DB-side JSONB array slicing 聚合 `lintFindings/lintExecutions/lintRuns` 的一页数据，并返回 total/limit/offset/hasMore。
- `GET /api/wiki-lint/status` 支持 `findingsLimit/findingsOffset/executionsLimit/runsLimit`，Postgres enabled 时优先使用轻量 status reader。
- 文件 fallback 保持兼容，但同样对返回数组做分页，避免管理页 hydration 一次传回完整 lint 数组。
- `state-client.js` 默认只请求 findings 50、executions 20、runs 20。
- `frontend/admin-view-model.js` 保存 `lintPage` 元信息，前端现有渲染继续兼容数组字段。

验证：

- `node --check postgres-wiki-store.js` 通过。
- `node --check routes/api-router.js` 通过。
- `node --test tests/api-router.test.js tests/admin-view-model.test.js tests/wiki-lint-service.test.js tests/postgres-backed-state-access.test.js tests/postgres-state-snapshot.test.js` 通过。

后续更新：

- lint findings/executions/runs 已迁到专用表；R1 已把普通 `writeLintState()` 改成按 id upsert/delete。

### 2026-06-26：T2.2 Wiki lint 状态表拆分第一段

已完成：

- `sql/postgres-wiki-core.sql` 新增 `wiki_lint_findings`、`wiki_lint_executions`、`wiki_lint_runs` 三张专用表及基础索引。
- `postgres-wiki-store.js` 新增 `readLintState()` / `writeLintState()`，写入时把 findings/executions/runs 落到专用表，并把 `wiki_app_state` 中对应大数组清空。
- `readLintStatus()` 改为优先从专用表分页读取；如果表为空则 fallback 旧 app_state 数组，支持现有数据首次迁移。
- `readLintScanState()` 和 server 的 lint apply 读取改用 `readLintState()`，避免直接从 app_state 大数组读取。
- Postgres enabled 下，server 的 `writeLintState()` 写入专用表；本地 snapshot 只镜像空 lint arrays 和 `lintHealth`，避免 snapshot 继续随 lint 明细膨胀。
- Postgres 初始 `syncState()` 会把旧 state 中的 lint 明细导入专用表，同时 app_state 只保留轻量 lint health/config。

验证：

- `node --check postgres-wiki-store.js` 通过。
- `node --check server.mjs` 通过。
- `node --test tests/api-router.test.js tests/wiki-lint-service.test.js tests/postgres-backed-state-access.test.js tests/postgres-state-snapshot.test.js` 通过。
- `npm run check:syntax` 通过。

后续更新：

- R1 已把 `writeLintState()` 改为增量 upsert/delete；R2 已增加 compact scan input、hash fingerprint 和 scan limit/page 元信息。lint 自动分页迭代仍需继续推进。

## 2026-06-26 起：剩余架构任务整体执行队列

目标：把剩余 state/app_state 大对象路径按风险从高到低收口。每完成一个任务独立测试、独立提交，然后自动进入下一项。

### R1：Lint 表写入增量化

- 将 `writeLintState()` 从整体 `DELETE + INSERT` 改为按 id 删除缺失项、upsert 当前项。
- `syncState()` 初次导入仍允许整体同步，但普通 lint run 不应重建三张 lint 表。
- 验证 lint run/apply/status 相关测试。

状态：已完成。`writeLintState()` 现在只删除不在当前 lint state id 集合中的行，再 upsert 当前 findings/executions/runs；`syncState()` 的初次导入仍保留全量同步语义。

### R2：Lint 扫描分页和增量 finding 写入

- 将 lint scan 输入从一次性 entries/sources 集合继续拆成分页读取。
- fingerprint 以 entry/source hash 为粒度推进，避免构造完整扫描大对象。
- findings 增量写入，降低 run 期间内存和写放大。

状态：进行中。已完成：

- 第一段：Postgres lint scan reader 返回有界 source 文本和 `lintContentHash`，lint fingerprint 优先使用完整 source content hash，避免为 fingerprint 阶段重新 hash 大段 source/publicPages 正文。
- 第二段：Postgres lint scan reader 返回有界 entry 文本和 `lintContentHash`，lint fingerprint 优先使用完整 entry content hash，减少大 entry summary/companyIntro/sections 的扫描态内存和 hash 成本。
- 第三段：`readLintScanState()` 支持 `entryLimit` / `sourceLimit` / `entryOffset` / `sourceOffset` 或 `WIKI_LINT_SCAN_ENTRY_LIMIT` / `WIKI_LINT_SCAN_SOURCE_LIMIT`，server 会把 lint run payload 透传给 Postgres scan reader；返回的 `lintScanPage` total/returned/offset/hasMore 会进入 lint run summary，为后续自动分页迭代打基础。

### R3：Lint apply 事务边界

- 为 source/entry target apply 提供 repository/Postgres 事务边界。
- 同一事务内完成目标实体写入、lint finding 状态、execution、health 更新。
- 消除“实体已写成功但 lint 状态未更新”的部分成功风险。

状态：第一段已完成。`postgres-wiki-store.js` 提供 `commitLintApplyTarget()`，source/entry 局部 apply 在 Postgres enabled 时同一事务提交目标实体和 lintState；非事务实现仍通过 `writeLintState()` fallback 保持兼容。

### R4：融资雷达 candidates/runs 表化

- 将 `financingRadarCandidates` / `financingRadarRuns` 从 app_state JSON 数组迁到专用表。
- 支持 company/status/time 索引、分页和 metrics 聚合。
- worker 和管理 API 走表级读写，保留旧 split key fallback。

状态：第二段已完成。

- 第一段：新增 `wiki_financing_radar_candidates` / `wiki_financing_radar_runs` 表及索引；`readFinancingRadarState()` 优先从表恢复 candidates/runs，表为空时 fallback 旧 split app_state；`writeFinancingRadarState()` 写表并清空 app_state 大数组，`syncState()` 会导入旧 radar arrays。
- 第二段：`readFinancingRadarStatusState()` 支持 `candidateLimit` / `runLimit`，Postgres 路径只返回展示页，并用 SQL 计算 candidates/runs 总数和雷达 metrics；管理 API 识别预计算分页状态，避免把分页结果当完整 radar state reconcile 后写回。

后续一致性清理：

- 2026-06-26 线上确认：`readFinancingRadarStatusState()` 和 `readFinancingRadarState()` 已从 `wiki_financing_radar_candidates` / `wiki_financing_radar_runs` 表恢复 candidates/runs，页面/API 聚合状态正确；但直接读取 app_state 旧 split key `financingRadarCandidates` / `financingRadarRuns` 会得到空数组。
- 当前这是表化后的兼容状态：`writeFinancingRadarState()` 写专用表，并主动清空 app_state 大数组，旧 split key 只作为“表为空时的 legacy fallback”。后续应消除这个命名误导，例如改成显式 `legacyFinancingRadarCandidates` fallback、增加 store 诊断接口，或移除外部直接读取 split key 的可能，避免重启排查时把空 split key 误认为雷达数据丢失。
- 禁止 worker、管理 API、Feishu/QA 等运行态路径直接读取 `financingRadarCandidates` / `financingRadarRuns` app_state key；运行态应只用 `readFinancingRadarState()`，展示态应只用 `readFinancingRadarStatusState()`。

### R5：Batch ingest queue store 边界

- 抽出 batch queue store/repository，隐藏 `wiki_batch_ingest_items` SQL。
- `batch-ingest-queue.js` 不再直接依赖 `postgresWikiStore.query/withClient`。

状态：第一段已完成。新增 `batch-ingest-queue-store.js` 封装 `wiki_batch_ingest_items` 的 submit/status/overview/recent/reset/claim/update SQL；`batch-ingest-queue.js` 改为依赖注入的 `batchIngestQueueStore`，默认使用 Postgres store，队列层不再直接调用 batch 表 SQL。

### R6：QA/Search 候选检索升级

- 将 `searchEntriesByText()` 从 `data::text ILIKE` 迁到列化/FTS 或 embedding candidate retriever。
- 减少全局 QA 空命中 fallback。

状态：第一段已完成。`searchEntriesByText()` 已去掉 `data::text ILIKE`，改为匹配 `title` / `entry_type` 列和定向 JSONB 字段（summary、companyIntro、description、businessOverview、aliases、companyAliases、tags、sections），避免普通 QA/API search 对完整 entry JSON 做文本扫描。后续可继续升级到 `tsvector`/trigram 索引或 embedding retriever。

### R7：普通入库和审批全量写审计

- 对普通入库、草稿审批、重新生成做 full-state write 审计。
- 保证主链路使用局部 repository 事务，长任务不携带旧 state 快照写回。

状态：第一段已完成。普通入库、草稿审批、重新生成在无法使用 repository/事务边界而退回 `writeState()` 时，会分别记录 `materials.ingest.full_state_write`、`draft.approve.full_state_write`、`entry.regenerate.full_state_write` audit，便于后续线上统计和清理残留全量写路径。

### R8：前端与状态文档收尾

- 继续拆 `app.js` 剩余视图和本地降级逻辑。
- 更新 `DEVELOPMENT_STATUS.md` 中已经过期的“未迁移数据库/缺少测试”等描述。

状态：第一段已完成。`DEVELOPMENT_STATUS.md` 已更新当前 Postgres/repository/store、对象外置、QA/search、自动化测试和下一步优先级描述，移除“未迁移数据库/缺少自动化测试”等过期判断；`app.js` 仍较大，后续继续按视图和本地规则模块拆分。

## 2026-06-26：剩余 state 使用点清理计划

目标：把仍直接依赖 `readState()` / `writeState()` 的主业务路径继续迁到局部 repository/store；保留 `state.json` 作为 snapshot、legacy import 和非 Postgres fallback。

### R9：Entry workflow full-state fallback 清理

- 优先处理 `entry/entry-workflow-service.js` 中草稿审批、重新生成、删除、来源移除、warning ignore/reject draft 等路径。
- Postgres enabled 时默认走 `workflowRepository` / `wikiRepositoryV2` 局部提交。
- 对无法一次迁移的 fallback 保持 `*.full_state_write` audit，并补测试确保 repository 路径不读写完整 state。

状态：第二段已完成。

- 第一段：`deleteEntry()` 新增 repository/Postgres 路径：`postgres-wiki-store.deleteEntryRecord()` 在事务内删除单个 entry 并更新相关 sources 的 `usedBy`，`WikiRepositoryV2.entries.delete()` 暴露边界；workflow 删除条目时不再必须读取完整 state，并保留融资雷达局部 reconcile、向量清理和 audit。
- 第二段：`autoFixDraft()` 新增 repository 路径：通过 `drafts.getById()` / `sources.getByIds()` 读取局部 bundle，变更后只 upsert 目标 draft 和关联 sources；`postgres-wiki-store.writeDraftRecord()` / `WikiRepositoryV2.drafts.upsert()` 提供写边界。
- 第三段：repository-backed regeneration 的补充文件解析失败分支改为只 upsert 当前 source，避免为了记录 `pendingExtraction` / `requireSourceVerification` 等失败状态写回完整 state。

### R10：Ingest service 普通入库局部化

- 将 `ingest-service.js` 普通入库起步的 full `readState()` 拆成 taxonomy/config、entry/source/draft/pipeline 局部读取。
- 自动审批路径与 repository commit 协调，避免长任务携带旧完整 state 写回。
- 继续保留 stale retry fallback，但用 audit 统计剩余调用。

状态：第二段已完成。

- 第一段：`ingestMaterials()` 的必填参数校验已前移到 `readState()` 之前，缺少公司名/行业条目名/普通条目名的无效请求直接返回错误，不再为了错误响应 hydrate 完整 state。
- 第二段：repository persistence 成功后，`ingest-service.js` 优先返回 `readClientState()` 的轻量视图，而不是把工作期 full state 继续作为响应对象传给调用方。

### R11：Feishu connector 局部查询

- 将 `connectors/feishu-connector.js` 和 `connectors/feishu/*` 中的公司查找、QA 路由、入库后状态读取改为 repository 查询。
- 避免一次飞书消息触发完整 state hydrate。
- 保留非 Postgres fallback。

状态：第一段已完成。`createFeishuConnector()` 支持注入 `wikiRepositoryV2`；URL/附件资料归属识别的 `resolveCompanyNameForIngest()` 优先用 `entries.searchText()` 做有限候选匹配，命中时不再读取完整 state，保留旧 `readState()` fallback。

### R12：Auth users/sessions store 拆分

- 将 `auth-service.js` 的 users/authSessions 从 full state 拆到独立 app_state key 或专用表。
- 登录、创建用户、会话刷新不再写完整 state。
- 更新 client state view model 只返回必要认证状态。

状态：第一段已完成。`auth-service.js` 支持显式 `readAuthState` / `writeAuthState` 快照接口，登录、用户创建、密码更新、删除用户、会话刷新在新 server 注入路径下只读写 `users` / `authSessions`；保留旧 `readState` / `writeState` fallback 兼容测试和非拆分调用。

### R13：剩余 API/script fallback 审计

- 扫描 `routes/api-router.js`、workers、一次性 scripts 中仍直接使用完整 state 的路径。
- 区分生产请求、后台 worker、维护脚本和 snapshot/legacy import。
- 对生产请求新增局部 API 或显式 audit，对维护脚本只记录用途和运行前提。

状态：第九段已完成。`/api/search` 的文本搜索和向量 hydration fallback 仍保留完整 state 兼容路径，但会写入 `state.full_state_read_fallback` 审计，记录 scope、query/rows 和 fallback 原因；`/api/state`、entry detail、wiki lint status、融资雷达队列 admission 的完整 state fallback 也已接入同一审计事件；QA 在缺少 targeted `readQaState` 时也会记录 `qa.answer` fallback；人物补全的整包读写 fallback 已记录 `person.mutation.*`；entry version API 的非 repository 读写 fallback 已记录 `entry.version.*`；融资雷达 admin 状态读取 fallback 已记录 `financing.radar.status`；飞书主连接器直接读取 state 的 fallback 已统一记录 `feishu.*` scope；PDF 渲染缺少 targeted bundle reader 时记录 `entry.pdf.bundle`；飞书意图路由构造 company hints 的 fallback 已记录 `feishu.intent.company_hints`，便于后续按线上频率继续局部化。

脚本/worker 剩余项分类：

- `scripts/ingest-worker.mjs`：后台 worker，lint config 已复用 server 侧 app_state 优先读写；启动时默认不读取或维护文件镜像，也不再重复执行全量 Postgres snapshot。剩余重点是 worker 入库结果路径，后续应继续复用 repository commit 边界，避免 worker 直接携带 full state。
- `scripts/wiki-lint-worker.mjs`：后台 worker，当前已经把写入限制到 lint app_state 合并；保留 full state access 作为 stateAccess fallback，优先级低于 ingest worker。
- `scripts/financing-radar-worker.mjs`：后台 worker，融资雷达主体已拆到 Postgres/app_state；非 Postgres `stateAccess` fallback 已记录 `financing.radar.worker.*` 审计。启动时默认不生成重复 snapshot，仅在灾备独立运行时通过 `WIKI_WORKER_POSTGRES_FILE_SNAPSHOT_ENABLED=1` 显式开启。
- `scripts/externalize-source-content.mjs`、`scripts/externalize-job-results.mjs`、`scripts/migrations/20260623-normalize-state.mjs`：一次性迁移/外置脚本，允许完整 state 读取，运行前提是维护窗口和备份。
- `scripts/regenerate-entry-once.mjs`、`scripts/repair-industry-entry-sections.cjs`、`scripts/polish-markdown-entry.js`：人工维护脚本，允许完整 state 读取/写入，但必须手动指定目标、先备份、运行后走语法/业务 smoke。

## 2026-06-26：前端 MVVM 整改计划

目标：清理当前页面中不符合 `docs/architecture/mvvm-frontend.md` 的状态和编排残留，优先处理 `app.js` 中仍承担页面状态所有权的模块。

### M1：Status 页拆分

- 新增 `frontend/status-view-model.js`，承接系统状态页的 `status/jobs/radar/loading/error/hydratedAt` 页面状态，以及是否需要水合的判断。
- 新增 `frontend/status-controller.js`，承接 `/api/system-status`、`/api/jobs/status`、`/api/financing-radar/status` 的异步编排和刷新动作。
- 保持 `status-view.js` 只负责 DOM 输出；`app.js` 只负责 wiring 和委托调用，不再持有 `systemStatusState`。
- 补充 ViewModel/Controller 单测，并保留现有 `status-view` 渲染测试。

状态：已完成。`Status` 页状态已迁入 `frontend/status-view-model.js`，接口编排已迁入 `frontend/status-controller.js`；`app.js` 只保留 wiring 和委托调用，并新增 ViewModel/Controller 单测。

### M2：Batch Ingest 拆分

- 从 `frontend/batch-ingest-controller.js` 中移出 `running/items/batchId/deferredResultsRender` 到 ViewModel。
- 将结果列表 DOM 输出拆到 View，Controller 只保留提交、轮询、后端状态同步。
- 将 `localStorage` 访问改为 Controller 注入依赖，避免隐式全局访问。

状态：待开始。

### M3：Review 页 legacy 派生数据清理

- 删除 `review-view.js` 的 `buildLegacyReviewModel` fallback，强制由 `review-view-model.js` 提供 `reviewModel`。
- 将 `renderDrafts()` 中 View 返回 `selectedDraftId` 再写回的模式改为 Controller/ViewModel 显式选择。
- 保留富文本编辑器 mount 在 Controller 层。

状态：待开始。

### M4：Sources/Pipeline 轻量 ViewModel

- 为来源页和流水线页补最小 ViewModel，统一页面显示数据入口。
- `app.js` 继续只做 wiring，不直接把全局 state 切片传给 View。

状态：待开始。
