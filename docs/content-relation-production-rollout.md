---
Status: Reference
Updated: 2026-09-29
---

# 内容关系功能生产灰度与回退手册

## 发布原则

- 生产只部署干净且与 GitHub `origin/main` 完全一致的提交。
- 部署脚本使用远端原子锁覆盖 prep、同步、迁移、启动和健康检查；排队部署在获得锁后必须再次
  确认目标提交仍是最新 `origin/main`，否则直接退出，避免旧部署覆盖新部署。
- 首次部署时三个关系任务开关保持关闭，部署只创建兼容性表结构和发布只读代码。
- 任何阶段失败都先关闭关系任务，不继续回填、抽取或清理数据。
- 旧研究图谱在迁移门禁通过前继续保留，作为查询回退。

## 发布开关

```text
CONTENT_RELATION_WORKER_ENABLED=0
CONTENT_RELATION_RECONCILIATION_ENABLED=0
CONTENT_RELATION_AI_EXTRACTION_ENABLED=0
CONTENT_RELATION_CONNECTION_PLANNER_ENABLED=0
LEGACY_RESEARCH_GRAPH_WRITES_ENABLED=1
CONTENT_RECOMMENDATION_WORKER_ENABLED=0
CONTENT_RECOMMENDATION_RECONCILIATION_ENABLED=0
```

- `WORKER_ENABLED`：是否消费已经明确排队的关系任务。
- `RECONCILIATION_ENABLED`：是否扫描全库并自动补齐缺失任务。
- `AI_EXTRACTION_ENABLED`：是否允许排队和执行 AI 关系抽取。
- `CONNECTION_PLANNER_ENABLED`：是否允许召回现有稳定条目并执行双端内容证据审计。
- `LEGACY_RESEARCH_GRAPH_WRITES_ENABLED`：迁移门禁通过前保持 `1`；完成旧报告关系迁移后改为 `0`，冻结旧图谱写入。
- `CONTENT_RECOMMENDATION_WORKER_ENABLED`：是否消费已明确排队的推荐生成任务。
- `CONTENT_RECOMMENDATION_RECONCILIATION_ENABLED`：是否分批扫描缺失、过期或版本不匹配的推荐。

前四个任务开关默认关闭；旧图谱写入默认开启，只有完成 Phase 5 门禁后才显式关闭。
权威关系回填阶段只开启 worker；AI 灰度阶段才开启 AI 抽取。

## Phase 1：暗发布

1. 确认本地工作区干净，`HEAD` 与 `origin/main` 一致。
2. 执行 `npm run check:release`。
3. 执行 `npm run deploy:remote -- --run-tests --require-public --legal-ui-smoke 1`。
4. 部署脚本必须在同步代码前生成：
   - `backups/deploy/state-<timestamp>.json`
   - `backups/deploy/postgres-<timestamp>.dump`
   - `backups/deploy/postgres-<timestamp>.dump.sha256`
   - `backups/deploy/files-<timestamp>.tar.gz`
5. 验证线上 `.deployment-version.json` 的 `ref=main`，commit 等于部署时的
   `origin/main`。
6. 验证健康接口、登录、公司目录、人物目录、公司详情和旧研究图谱。

此阶段不得运行关系回填。关系表应为空，详情页会自然隐藏空关联栏目。

## Phase 2：权威关系小批回填

1. 保持 reconciliation 和 AI 抽取关闭。
2. 在生产 `.env` 中设置 `CONTENT_RELATION_WORKER_ENABLED=1` 并重启服务。
3. 每批先 dry-run，再按 50 至 100 条执行：

```bash
npm run content-relations:backfill -- --limit 50 --offset 0
npm run content-relations:backfill -- \
  --execute --limit 50 --offset 0 --expected-commit <origin-main-commit>
```

4. 每批检查任务完成/失败/dead-letter、canonical 重复、证据覆盖、人物任职和公司行业关系。
5. 抽样检查详情页；确认无异常后再推进下一批。

## Phase 3：补偿和 US 融资关系

权威 Entry 回填稳定后，短时开启 reconciliation，让系统补齐遗漏 Entry 和 US
canonical funding 投影。AI 抽取仍保持关闭。补偿完成后重新关闭 reconciliation，
避免把全库扫描作为日常默认行为。

## Phase 4：AI 抽取灰度

1. 设置 `CONTENT_RELATION_AI_EXTRACTION_ENABLED=1`，保持 reconciliation 关闭。
2. 每批只选择 10 至 20 家公司或报告。
3. 观察模型 Token、失败率、候选数量、实体未解析比例和人工拒绝率。
4. 质量不稳定时立即关闭 AI 开关；尚未执行的 AI 任务会保留，不会被 worker 领取。

## Phase 5：旧报告关系迁移和停写

先预演旧报告图谱中可确定映射的主题、技术和标准关系：

```bash
npm run content-relations:migrate-legacy-reports -- --limit 100
```

预演结果确认无未解析公司、来源、待补引用或指标节点进入正式关系后，再执行：

```bash
npm run content-relations:migrate-legacy-reports -- \
  --execute --limit 100 --expected-commit <origin-main-commit>
```

迁移投影只接受注册的报告谓词和非空原文证据，保留旧边 ID、抽取版本和证据文本。旧图谱中没有绑定 canonical Entry 的公司节点不会自动迁移。

迁移和性能门禁通过后，将 `LEGACY_RESEARCH_GRAPH_WRITES_ENABLED=0` 并重启服务。读接口继续保留，作为冻结的历史回退；新发布或更新的报告不再创建旧图谱任务。

2026-07-19 的生产切换已完成：16 份报告迁移 276 条断言和 276 条证据，报告与证据覆盖率均为 100%；实体、图谱和报告匹配查询各采样 30 次，P95 分别为 11ms、14ms 和 3ms，失败率均为 0。生产已关闭旧图谱写入。

## Phase 6：编辑性内容连接灰度

1. 保持 `CONTENT_RELATION_CONNECTION_PLANNER_ENABLED=0`，先运行只读预览：

   ```bash
   npm run content-relations:canary -- --limit 5 --recent-days 30
   ```

   预览只选择已发布 Markdown 行业报告，近期与内容孤立交叉优先，并显示搜索索引就绪情况；
   当前 revision 已有 completed Planner run（包括合法 no-op）的报告不会重复入选。
   如果预览中的 `searchIndexReady` 为 `false`，先预览缺失索引回填。该命令只选择已发布且
   没有可用 Entry embedding 的条目，单批最多 20 条：

   ```bash
   npm run entry-search-index:backfill -- --entry-type 行业 --limit 5
   ```

   确认候选后，绑定线上 `main` 的精确提交执行。命令只排入现有幂等
   `entry-search-index` 任务，不在 CLI 内同步生成 embedding：

   ```bash
   npm run entry-search-index:backfill -- \
     --execute \
     --entry-type 行业 \
     --limit 5 \
     --expected-commit <origin-main-40-character-commit>
   ```

   需要固定 canary 样本时，可重复传 `--entry-id <entry-id>`；执行后等待 ingest worker
   完成任务，再重新运行只读 canary，必须确认样本的 `searchIndexReady` 全部为 `true`。
2. 确认线上 `.deployment-version.json` 为 `ref=main` 且提交等于当前 `origin/main` 后，运行
   最多 5 篇的显式 canary：

   ```bash
   npm run content-relations:canary -- \
     --execute \
     --limit 5 \
     --recent-days 30 \
     --expected-commit <origin-main-40-character-commit>
   ```

   开发分支的 canary 已改为持久化派发，命令不再单独启用或直接调用 Planner。执行前需确认
   worker 和 `CONTENT_RELATION_CONNECTION_PLANNER_ENABLED=1` 已启用；仍保持 reconciliation 关闭，
   并先核对现有待执行队列。开关关闭时返回 no_op，不表示已完成关系生成。
   搜索索引未就绪记为 deferred；单篇派发失败不终止整批。返回 taskId、taskStatus、deduplicated，
   queued 仅表示排队/运行/等待重试；completed 表示已有任务完成，blocked 表示原任务已耗尽。
   批次审计事件为 `content_relation.connection_canary.dispatched`，不再返回未经执行的审核数量。
3. 检查 canary 结果和关系证据内容，而不是只看数量门禁；尤其核对 predicate、双端逐字引文、
   目标 Entry 身份和更新/补充/对比语义是否真实成立。
4. 等待任务终态后单独检查候选审核结果和 Entry 搜索索引 worker；派发回执不能证明内容质量。
   本节涉及的开发分支改造仍须满足文末上线门槛后才能部署。
5. 先保持 reconciliation 关闭，只让新发布或更新的行业报告、论文解读、招股书解读和融资
   速递进入 Planner。
6. 每批检查候选召回通道、AI no-op、双端引文命中、目标快照过期、自动确认、人工专属矛盾
   候选和 dead-letter。
7. 搜索索引尚未就绪或候选通道不可用时，Planner 记录 `deferred`，不撤回旧连接；
   reconciliation 后续只补跑这些未完成修订。
8. 灰度稳定后短时开启 reconciliation，优先补最近内容；完成后重新关闭全库扫描。

## Phase 7：推荐物化灰度

1. 首次部署保持两个推荐开关关闭，只验证三张 `content_recommendation_*` 表和只读 API。
2. 开启 `CONTENT_RECOMMENDATION_WORKER_ENABLED=1`，保持 recommendation reconciliation
   关闭；页面发现缺失 generation 时只排去重任务并返回空结果，不进行请求内计算。
   首次验证使用显式主体 canary，默认仅预览，最多接受 10 个主体：

   ```bash
   npm run content-recommendations:canary -- \
     --subject company_similarity:wiki_entry:<company-entry-id> \
     --subject company_related_research:wiki_entry:<company-entry-id> \
     --subject report_further_reading:wiki_entry:<report-entry-id>
   ```

   确认主体身份后执行：

   ```bash
   npm run content-recommendations:canary -- \
     --execute \
     --expected-commit <origin-main-40-character-commit> \
     --subject company_similarity:wiki_entry:<company-entry-id> \
     --subject company_related_research:wiki_entry:<company-entry-id> \
     --subject report_further_reading:wiki_entry:<report-entry-id>
   ```

   canary 只写入去重推荐任务，由已开启的 worker 异步生成；它不会开启或调用全库
   reconciliation，也不会把推荐写入正式关系断言。
3. 抽样检查中美相似公司、公司相关研究、报告后续阅读和融资速递推荐的标题、目标身份、
   理由及排序，确认推荐没有写入 `content_relation_assertions`。
4. 短时开启 `CONTENT_RECOMMENDATION_RECONCILIATION_ENABLED=1`，每次分批补 500 个主体；
   观察任务失败、dead-letter、生成耗时和空结果率。完成历史回填后重新关闭全库扫描。
5. 验证相同页面连续刷新和服务重启后均读取同一 `generationId`，且同步推荐计算次数为 0。
6. 人工反馈后确认对应主体进入去重任务，新 generation 成功前继续保留上一代结果。
7. 关闭 worker 即可停止新计算；现有 current generation 继续只读。超过宽限期的旧结果自动隐藏，
   不回退到现场计算。

## 回退

### 立即止损

将四个开关全部设置为 `0` 并重启服务。该操作停止消费、全库扫描和 AI 调用，不删除
已生成关系。旧研究图谱仍可继续提供查询。

### 代码回退

禁止部署旧分支、游离提交或本地 tar 包。应在 GitHub `main` 创建 revert 提交，合并后
从新的 `origin/main` 重新部署。新增关系表是兼容性结构，代码回退时无需立即删除。

### 数据回退

优先通过关闭开关和撤回关系断言解决，不直接恢复整个数据库。只有发生跨领域数据破坏
且无法定向修复时，才在维护窗口停服务并使用部署前备份：

```bash
sha256sum -c backups/deploy/postgres-<timestamp>.dump.sha256
pg_restore --list backups/deploy/postgres-<timestamp>.dump
```

完整恢复属于破坏性操作，必须先恢复到临时数据库验证，再由人工确认生产恢复范围。

## 迁移完成门禁

```bash
npm run content-relations:audit-migration -- --assert-ready
npm run content-relations:audit-performance -- \
  --assert-ready --minimum-samples 30 --maximum-p95-ms 1000
```

迁移覆盖、证据覆盖、canonical 唯一性、旧写入静默窗口和性能门禁全部通过前，不停止
旧图谱写入，不删除旧表。


## 开发分支的租约改造（尚未部署）

雷达生命周期重构同时调整关系任务。新 schema 迁移增加有期限的执行租约，worker 使用同一任务累计接管次数；原雷达模型预算与持久化模型结果接入完成前，不应单独部署这组中间改造。无租约的历史 running 不会被新领取逻辑猜测恢复，必须保留并逐项对账。

手动抽取及 rebuild 的 extraction 模式改为返回持久化派发结果：queued 表示任务已排队或执行中，taskId 可关联任务查询，deduplicated 表示复用记录。completed/dead_letter 不因同版本重复请求重新获得执行次数；worker 或 AI 抽取关闭时返回不可用。接口成功不再表示候选关系已经产生，应读取任务和候选结果确认。

上线前还须验证执行租约、来源版本、原业务预算、模型 checkpoint 和手动入口共同闭环。迁移、部署、历史恢复和观察仍按精确 main 及分批验收要求执行，不能凭本节文档认定生产已具备这些保护。


### 原预算和模型结果接入进展（开发分支）

公司关系抽取现已接原候选预算，关系阶段上限为 3 次且不重置总预算；模型结果会在候选写入前保存，兼容的重试从 checkpoint 恢复。任务列表保留 checkpoint 版本字段，不返回大块模型产物。上述实现已有隔离数据库恢复证据，但尚未部署。

新插入的任务保存 modelBudgetVersion=1，更新已有任务不得补上此标记。无标记的历史任务必须先核对消耗和原账本；不得删除重建任务、修改标记或清空原账本来绕过。独立 canary 已改为队列派发；规划模型的任务预算已在开发分支接入；历史迁移、保留清理与真实入口恢复验证仍未完成，不能把本段进展视为解除整组上线门槛。


### 普通关系模型预算（开发分支）

普通关系抽取和连接规划的任务预算默认 3 次模型调用、100,000 token、24 小时、单次输出 4096 token；启动配置可通过 CONTENT_RELATION_MODEL_MAX_CALLS、CONTENT_RELATION_MODEL_MAX_TOKENS、CONTENT_RELATION_MODEL_MAX_DURATION_MS、CONTENT_RELATION_MODEL_OUTPUT_TOKENS 调整。已有任务冻结原限额和开始时间，改变输入、提高配置或 force 派发均不补充额度。雷达公司的关系抽取仍使用原候选预算。token 预留采用统一执行器的保守口径，返回用量后结算；未知消耗继续占用预算。

新插入任务记录 localModelBudgetVersion=1；已有任务不能通过重新派发补上该标记。历史预算未核对时拒绝新调用并保留内容，必须完成显式迁移后才能恢复，禁止以删除任务或修改标记绕过。预算耗尽不删除模型结果，兼容 checkpoint 可以继续复用。任务列表显示账本版本和 localModelBudgetSummary，不返回完整账本。当前仅有隔离验证，不代表已具备生产历史迁移或放量条件。
