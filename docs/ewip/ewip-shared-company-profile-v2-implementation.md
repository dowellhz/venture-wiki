---
Author: "@codex"
Created: 2026-07-25
Updated: 2026-07-26
Status: Reference
---

# 共享公司结构化档案 V2：实施附录

本附录记录[共享公司结构化档案 V2](ewip-shared-company-profile-v2.md)的详细阶段任务、文件、测试、排期和上线流程。架构目标、领域契约、边界和总体验收以主 EWIP 为准。

以下阶段任务保留实施前的计划名称；实际落位以仓库为准。证据继承回归集中在
`tests/company-profile-evidence-routing.test.js`，来源身份与跨库投影回归集中在
`tests/company-source-identity-profile.test.js`，不应再按计划中的占位文件名判断能力是否缺失。

## 阶段 0：基线、EWIP 和回归样本

预计 0.5 个开发日。

任务：

- 固化 40 家审计指标和问题分类，不保存生产密钥或无关全文。
- 为 Reformed、Imagi、Arrakis、智简未来、Assured Health、Lucis、BusinessNext 建立最小回归 fixture。
- 新增只读审计脚本，默认不执行写操作。
- 定义 Profile V2 shadow 对比报告。

建议文件：

- `scripts/audit-company-profile-v2.mjs`
- `tests/fixtures/company-profile-v2/`
- `tests/company-profile-v2-audit.test.js`

验收：

- 审计脚本分别输出公司库和海外库的栏目、证据、身份、融资漂移统计。
- fixture 不依赖数据库、网络或本地环境变量。
- dry-run 不修改任何 entry、candidate、source 或 version。

## 阶段 1：共享 Profile 与 14 栏目投影

预计 1.5 个开发日。

任务：

- 定义并标准化 `CompanyProfileV2`。
- 从现有 `companyIntroData` 和结构化 sections 构建中文 Profile。
- 从海外公司档案构建共享 Profile。
- 建立 14 栏目稳定 contract。
- 只在目标栏目为空时投影结构化内容。
- 禁止把“核心业务”无条件复制到“产品与服务”。
- 禁止把融资叙述投影到“财务与经营数据”。
- 为投影计算稳定 `sourceRevision`，相同输入重复执行不产生变化。

接入：

- `entry/entry-regeneration-draft-builder.js`
- `entry/entry-published-entry-builder.js`
- `us-company/profile-builder.js`
- 详情、搜索和 PDF 继续读取兼容 sections。

测试：

- `tests/company-profile-model.test.js`
- `tests/company-profile-projection-service.test.js`
- 扩展 `tests/entry-regeneration-draft-builder.test.js`
- 扩展 `tests/us-company-profile-core-sections.test.js`

验收：

- 国内 16 个栏目键顺序一致；海外继续保持既有 14 个栏目顺序。
- 有 `positioning/products/progress` 结构化内容时，相应栏目不再丢失。
- 无资料栏目保持空值，不生成占位废话。
- 重复执行投影结果幂等。

## 阶段 2：证据继承和非阻断质量提示

预计 1 个开发日。

任务：

- Profile 字段继承原 `fieldEvidence`，保持 source ID、URL 和 quote。
- 投影字段产生 lineage，不伪造 verified 状态。
- 修复 `profile-rebuild-merge.js` 生成内容后清空旧告警的问题。
- 修复 ingest reconcile 完成时无条件写空 `verificationIssues` 的问题。
- `profile-core-sections.js` 展示仍有效的资料核验问题。
- 缺栏目、弱证据、缺官网等问题只生成 warning 和 remediation intent。

测试：

- 扩展 `tests/us-company-profile-rebuild-merge.test.js`
- 扩展 `tests/us-company-admin-ingest-reconcile-service.test.js`
- 新增 `tests/company-profile-evidence-lineage.test.js`

验收：

- 未解决告警跨 rebuild、publish reconcile 后仍存在。
- 已解决告警可按明确 reason code 清理。
- warning 不改变已发布状态，不触发 archive。
- 内容变化时证据 revision 同步变化。

## 阶段 3：共享融资事实

预计 2 个开发日。

任务：

- 将无 US 语义的 claim、canonical event、date/round projection 下沉到共享层。
- 保留 `us-company/funding/` 兼容导出，避免一次性改动全部调用方。
- 为中文公司增加 funding adapter。
- enrichment 新增融资事件时生成增量 claim，不能因 `fundingFactsVersion >= 1` 忽略新事实。
- 本轮融资、融资历史、顶部融资信息从同一 canonical bundle 投影。
- 增加金额币种状态；缺币种保留原始值并产生 warning。
- 财务栏目不再接受纯融资表格投影。

回归场景：

- 智简未来：A 轮与天使轮冲突。
- Assured Health：Series A 与旧 Seed 当前轮次。
- Lucis：Series A 与旧 Seed 当前轮次。
- Meshy：`400M` 缺币种。
- 单轮融资：允许本轮与历史事实相同，但展示层可减少重复。

测试：

- `tests/shared-company-funding-claim-model.test.js`
- `tests/shared-company-funding-projection.test.js`
- `tests/company-profile-funding-adapter.test.js`
- 保持全部现有 US funding 测试通过。

验收：

- 新事实改变 canonical source revision。
- 最新事件按日期精度选择，不按展示字符串排序。
- pending/conflict 字段保留在 claim 层但不覆盖 verified 投影。
- 中外公司使用同一 round/date/amount contract。

## 阶段 4：实体身份与来源级隔离

预计 2 个开发日。

任务：

- 复用现有公司名 normalizer，建立共享 identity profile。
- 官方域名、别名、创始人、总部、主营业务、成立时间形成结构化匹配上下文。
- 来源页面在进入 AI 生成上下文前执行实体相关性判断。
- URL、域名、日期做确定性校验；同名实体语义判断使用结构化 AI。
- 不匹配来源记录为 rejected source attempt，不进入档案材料。
- 为跨库同一实体写入 `canonicalIdentityKey` 和 `relatedCompanyIds`，不删除任一条目。

回归场景：

- Reformed 与品牌方舟来源。
- Imagi 教育科技公司与香港动画公司。
- Arrakis 工业 AI 与 Arrakis Finance。
- Ropedia、Moa Technology、Etched 跨库关联。

测试：

- `tests/company-source-identity-service.test.js`
- `tests/company-profile-identity-adapter.test.js`
- 扩展现有 US source relevance 测试。

验收：

- 三类同名污染来源均不能进入生成材料。
- 被隔离来源保留可观测原因和原 URL。
- 条目状态不变，修复任务不调用 archive。
- 跨库关联幂等且不自动合并正文。

实施结果（2026-07-26）：

- 已完成共享 `CompanyIdentityProfile`、来源身份决策和跨库兼容投影。
- 中文首次入库、字段补搜、条目重生成及海外 enrichment 已接入。
- 高置信度错主体页面隔离为非阻断 `rejectedSourceAttempts`；低置信度判断保留页面。
- `canonicalIdentityKey` 优先使用官方域名；仅同名且无官方域名时不自动关联。
- 精确回归覆盖 Reformed/BrandArk、Imagi/香港动画、Arrakis/Arrakis Finance，以及 Ropedia、Moa Technology、Etched。

## 阶段 5：字段级非阻断自动修复

预计 1.5 个开发日。

任务：

- 复用 `entry/company-entry-auto-remediation-service.js`，不新增重复服务。
- 引入结构化 `RemediationPlan`，明确目标字段、原因、来源策略和完成条件。
- 移除自动修复中的 `bypassQualityGate: true` 覆盖路径。
- 使用现有 `mergeProtectedSections` 和字段更新 guard，只接受质量提升的字段。
- 修复成功后记录新版本、字段 diff、来源 revision 和审计事件。
- 修复未完成时保持原 entry，保存候选 draft 并进入 deferred retry。
- 发布后 hook 只负责排队，不在请求链路同步执行模型和抓取。

建议审计事件：

- `company.profile_v2.remediation_planned`
- `company.profile_v2.remediation_applied`
- `company.profile_v2.remediation_deferred`
- `company.profile_v2.remediation_no_change`
- `company.source.identity_rejected`
- `company.funding.projection_drift`

测试：

- 扩展 `tests/company-entry-auto-remediation-service.test.js`
- 新增 `tests/company-profile-remediation-planner.test.js`
- 新增字段级质量非回退集成测试。

验收：

- 自动修复不再请求质量门 bypass。
- 普通 warning 自动进入修复队列。
- 修复失败时已发布 entry 内容、状态和旧版本不变。
- 新 patch 出现实体或证据回退时不会覆盖旧字段。

实施结果（2026-07-25）：

- 已新增结构化 `RemediationPlan`，并把目标栏目传入现有字段补搜流程。
- regenerate 自动审批和 auto-fix 后复审均使用真实质量门，不再强制 bypass。
- 继续复用字段更新 guard；compare diff 为 unchanged 时不创建重复版本。
- 延期任务保存候选 `draftId` 和完整 plan，不 reject 草稿、不改发布状态、不归档条目。
- 新增 planned、applied、deferred、no-change 审计事件。
- 发布后 hook 已把非阻断 Profile V2 warning 排入稳定、幂等的持久化 remediation job；请求链路不执行抓取或模型。
- remediation worker 复用现有 ingest worker 和 persisted job 基础设施，通过 `notBefore` 延迟执行。
- 未完成修复保留已发布 entry、旧版本和候选 draft，并使用有上限的 deferred cycle 重排；不 reject、不 archive。
- 自动修复发布携带原 plan，发布后 hook 不重复入队，防止递归循环。
- remediation 状态服务在成功和重试耗尽时清除过期 `nextRetryAt`，分别标记 `completed` 和 `retry_exhausted`。
- 新增 `company.profile_v2.remediation_enqueued`、`remediation_retry_enqueued`、`remediation_retry_exhausted` 和入队失败审计。
- 新增 `tests/company-profile-remediation-job.test.js`、`tests/company-entry-remediation-defer-service.test.js`，并扩展 post-publish、worker 与 runtime config 测试。

## 阶段 6：Shadow、Canary 和历史回填

预计 1 个开发日，另加生产观察窗口。

运行模式：

- `off`：完全使用旧链路。
- `shadow`：计算 Profile V2 和投影，只记录 drift。
- `write`：保存 Profile V2 并使用其兼容投影。

配置通过 `shared/runtime-config.js` 读取，使用单一模式配置 `COMPANY_PROFILE_V2_MODE`。自动修复 worker 使用独立开关 `COMPANY_PROFILE_V2_REMEDIATION_ENABLED`。

回填脚本：

- `scripts/backfill-company-profile-v2.mjs`
- 默认 dry-run。
- `--execute` 才写入。
- 支持 `--ids`、`--limit`、`--library`。
- 每条记录计算 before/after hash。
- 只写 changed 记录。
- 每次写入前保存版本。
- 重复执行必须得到 `changed=0`。

上线顺序：

1. 部署 `shadow`，观察最近生成公司，不写 Profile。
2. 对 40 家样本生成 dry-run 修改报告。
3. 开启公司库最近 20 家 canary。
4. 开启海外库最近 20 家 canary。
5. 修复确定性栏目投影、告警和状态同步。
6. 再执行需要抓取和 AI 的定点修复。
7. 扩展到最近 100 家。
8. 指标稳定后逐批迁移历史记录。

实施结果（2026-07-26）：

- 已实现 `off / shadow / write` 三态模式，配置集中读取
  `COMPANY_PROFILE_V2_MODE`；未配置或非法值均 fail-closed 到 `off`。
- 中文发布、再生成、自动合并以及海外入库、来源补充、后台重建均接入同一模式边界。
- `shadow` 只记录 before/after hash、source revision、投影字段和变化栏目，
  不记录完整正文，也不改写原记录。
- remediation worker 仅在 `write` 且独立修复开关启用时消费 Profile V2
  任务；关闭时已有持久化任务保持待处理，不被领取、归档或丢弃。
- 回填脚本默认 dry-run，不初始化 schema、不写记录、不写审计；execute
  要求显式 ID 或正数 limit，并校验线上部署版本为精确 `origin/main` commit。
- 回填候选按更新时间稳定排序，输出 before/after hash、source revision 和
  projected fields；只写 changed 记录，且写能力不可用时拒绝修改。
- `--library all --limit 20` 固定选择中文最近 20 家和海外最近 20 家，供
  40 家 canary 预览；重复执行已由测试验证为 `changed=0`。
- 公共回填服务只接受注入的投影函数，不反向依赖 `company/` 或
  `us-company/`；跨库编排留在运维脚本层。
- Profile V2 模式、修复开关、最大尝试数和最大延期周期已进入统一
  runtime config 读写、`.env` 排序和文件/进程一致性检查。
- 后台任务设置页的 Profile V2 输入严格显示真实 env 值；未配置时保持
  空值，并把 fail-closed 后的有效模式和修复消费状态作为只读说明展示。
- 保存配置后明确要求重启 Web 服务和 ingest worker，避免把进程启动时
  捕获的模式误认为已经热更新。

常用命令：

```bash
npm run company-profile-v2:audit -- --library all --limit 20
npm run company-profile-v2:audit -- --library all --limit 0 --require-write-ready
npm run company-profile-v2:backfill -- --library all --limit 20
npm run company-profile-v2:backfill -- --execute --expected-commit <SHA> --library company --limit 20
```

工程阶段只完成能力和本地验证；2026-07-26 已按上述顺序完成生产
`shadow`、20 + 20 canary、中文/海外最近 100 家扩展及全部历史批次
迁移。

2026-07-26 目录分类与持久化边界补充：

- 目录分类审计已收敛到中文公司 672/672 家存在权威分类，列表投影
  “未明确领域”为 0；缺失公司通过有界 AI 批次分类，逐条版本化并保留
  非阻断 warning。
- 分类曾经成功写入但随后消失，生产审计证明根因是并发全量状态同步
  读取旧快照后覆盖新分类。Postgres state sync 现在对所有缺少传入分类
  的公司行执行稳定顺序的 `FOR UPDATE`，锁后读取最新分类再同步。
- 定点 remediation 的最终 state adapter 会在最后一次持久化前基于最新
  baseline 重做受保护字段合并；未接受目标栏目时来源完全回退，接受时
  只合并该栏目实际使用的新来源。若目标内容改变分类签名，仅在同步的
  投资领域仍可核验原分类时刷新签名，避免降级到文本规则误分类。
- 月之暗面单字段 canary 只改变“产品与服务”和来源，17 个栏目无增删，
  标签、摘要、公司简介保持不变；成功 1、延期 0、失败 0。
- Entry 新版本快照开始保存 `directoryCategoryClassification`；完整恢复
  新快照时同步恢复分类，旧快照未包含该字段时保留当前分类。
- regeneration command 将明确目标栏目传入逐字段模型层；定点任务只
  请求目标字段所在的组，跳过 basic info 和无关组，空结果也不再降级为
  整稿生成。“公司定位”“产品与服务”“技术与产品壁垒”和“竞争格局与差异化”
  已补入逐字段定义，使国内 16 个核心栏目均有对应的结构化生成字段；
  海外仍保持 14 个栏目。
- remediation 备份恢复脚本改为紧凑结果契约，过滤版本 API 返回的完整
  response state，避免单次恢复向终端输出数十 MB 状态。
- `COMPANY_PROFILE_V2_MODE=write` 保持不变，
  `COMPANY_PROFILE_V2_REMEDIATION_ENABLED=0` 继续关闭。AegisAI 的
  来源/实体冲突继续隔离，不做机械回填、不归档条目。

最近 100 家生产扩展结果：

- 扩展前 100 + 100 dry-run 共 200 条，160 条 changed、40 条
  unchanged、0 条失败，融资 projection drift 为 0。
- 中文和海外分别新增迁移 80 条，160 条均在写入前保存版本，失败为 0。
- 两库重复 dry-run 均为 100 条全部 unchanged；最终 Profile V2 和
  14 栏目键覆盖均为 100%，shadow changed 均为 0。
- 审计服务改为注入中文/海外真实 write projection，避免底层构造器与
  完整适配器 source revision 口径不一致。
- 审计和回填共用 `updatedAt + record id` 稳定批次选择服务，避免时间戳
  相同的第 100 条边界记录因不同次级排序产生集合漂移。
- 全程保持 `COMPANY_PROFILE_V2_MODE=shadow` 和 remediation 关闭；
  warning 保留可观察，不阻断、不归档、不丢弃内容。

历史批次生产迁移结果：

- 全量基线为中文 671 家、海外 216 家；迁移前分别仍有 571 家和
  116 家缺少 Profile V2。
- 中文按 `200 / 300 / 400 / 500 / 600 / 671`、海外按 `200 / 216`
  逐批执行，每批写入后立即对同一范围 dry-run；所有批次失败数为 0。
- 687 家剩余公司均已建立 Profile V2，每次修改前均保存可恢复版本。
  中文另有 152 次确定性收敛写入，处理此前已迁移记录的重复稀疏融资
  事件和来源 revision 标记。
- 现场回归定位到旧融资事件 key 的数组位置兜底与空投影 revision 未同步
  共同造成重复回填；修复后按共同已知日期、轮次和金额判定语义等价，
  无可投影轮次也会记录已检查的来源 revision。
- 首 200 家中文收敛中 49 条记录的重复融资事件数量减少，0 条增加；
  本轮融资、融资历史和融资 projection revision 均未变化。
- 最终 887 条全量 dry-run 为 `changed=0`、`unchanged=887`、
  `failed=0`。两库 Profile V2 和 14 栏目键覆盖率均为 100%，融资
  projection drift 与 shadow changed 均为 0。
- 中文栏目内容覆盖率为 80.72%，保留 1,871 条 warning；海外栏目内容
  覆盖率为 86.34%，保留 461 条 warning。弱证据和缺官网等提示继续
  非阻断可观测，未触发归档或内容丢弃。
- 历史迁移完成时仍保持 `COMPANY_PROFILE_V2_MODE=shadow` 和
  `COMPANY_PROFILE_V2_REMEDIATION_ENABLED=0`；Write 切换和自动修复
  分别作为独立决策，不随历史迁移自动开启。

Write 生产切换结果：

- 审计报告新增稳定的 warning code 汇总、remediation intent 总数和
  `writeReadiness` 结论；普通审计仍为只读，不创建审计事件或修改记录。
- `--require-write-ready` 只允许中文和海外全库审计通过：两库 Profile V2
  覆盖和 14 栏目键覆盖必须为 100%，融资 projection drift 与 Shadow
  changed 必须均为 0；部分样本、缺库或任一指标未收敛都会返回非零。
- 栏目内容、字段 evidence、官网域名和普通 quality warning 作为
  `blocking=false` observation 保留，不阻止 Write，也不触发归档。
- 生产全库门禁覆盖中文 671 家、海外 216 家，结果为 `ready=true`、
  `blockingIssueCount=0`。切换后再次运行同一门禁仍通过。
- 生产已切换为 `COMPANY_PROFILE_V2_MODE=write`，Web 与 ingest worker
  重启后均正常；`COMPANY_PROFILE_V2_REMEDIATION_ENABLED=0` 保持不变。
- Write 只让后续中文/海外公司生成和更新保存权威 Profile V2 及兼容
  投影，不会批量重写既有 887 条记录。自动补证仍待小范围独立 canary，
  不在本次切换中启用。

生产部署必须满足：

- 工作区干净。
- `HEAD == origin/main`。
- 完成语法、lint 和全量测试。
- 只部署 GitHub `origin/main` 精确提交。
- 部署后核对 `.deployment-version.json` 的 `ref=main` 且 commit 等于 `origin/main`。

## 可观测指标

按公司库、海外库分别统计：

- `profileV2Coverage`：存在 V2 Profile 的比例。
- `coreSectionKeyCoverage`：14 栏目键覆盖率。
- `coreSectionContentCoverage`：有证据内容的栏目比例。
- `fieldEvidenceCoverage`：核心事实字段的来源覆盖率。
- `identityDomainCoverage`：官网/域名覆盖率。
- `identityRejectedSourceCount`：被隔离的跨实体来源数。
- `fundingProjectionDriftCount`：融资事实和展示 revision 漂移数。
- `remediationApplied/Deferred/NoChange/Failed`。
- `versionRollbackAvailable`：修复记录是否有可恢复版本。

正常 warning 必须可见，但不得被统计成发布失败。高风险来源隔离要按来源计数，不能把整家公司计为归档或失败。

## 测试策略

单元测试：

- Profile normalize/project。
- 中文和海外 adapter。
- evidence lineage。
- identity/source relevance。
- funding claim/canonical/projection。
- remediation plan 和字段 merge。

集成测试：

- 新中文公司生成到发布。
- 新海外公司生成到 native record。
- 中文公司再生成并自动合并。
- 海外公司 source supplement 和 profile rebuild。
- post-publish hook 只排队。
- dry-run/backfill 幂等。

架构测试：

- `shared-company/` 不依赖 `company/`、`us-company/`、Store 和 Crawler。
- 中文适配器不导入海外雷达状态机。
- 业务 service 不直接读 `process.env`。
- 新文件均不超过 500 行。

发布检查：

```bash
npm run check:syntax
npm run lint
npm test
npm run check
```

## 开发排期

| 阶段 | 预计开发日 | 可独立上线 |
| --- | ---: | --- |
| 0. 基线和 fixture | 0.5 | 是 |
| 1. Profile 与栏目投影 | 1.5 | 是 |
| 2. 证据与 warning | 1 | 是 |
| 3. 共享融资事实 | 2 | 是 |
| 4. 实体与来源隔离 | 2 | 是 |
| 5. 非阻断自动修复 | 1.5 | 是 |
| 6. Shadow/Canary/回填 | 1 | 是 |
| 合计 | 9.5 | 分阶段 |

排期不包含生产观察窗口和大规模历史 AI 补抓耗时。

## 提交计划

1. `docs(ewip): 设计共享公司结构化档案 V2`
2. `test(company): 固化公司档案质量回归样本`
3. `feat(shared-company): 增加公司档案和栏目投影`
4. `fix(us-company): 保留未解决的核验提示`
5. `feat(shared-company): 共享规范化融资事实投影`
6. `feat(shared-company): 增加来源实体一致性检查`
7. `refactor(entry): 改为字段级非阻断自动修复`
8. `chore(company): 增加 Profile V2 shadow 和回填脚本`

每个提交必须通过相关单测；合并和部署前运行全量检查。

## 兼容导出退场记录

- 2026-08-12：仓库内调用方已直接切换到 `shared-company/`、`ai/`、`quality/` 和领域 runtime；删除仅做 `module.exports = require(...)` 的 US 公司与 route 转发文件。测试同步改为验证权威实现，不再把临时导入路径当成长期接口。
