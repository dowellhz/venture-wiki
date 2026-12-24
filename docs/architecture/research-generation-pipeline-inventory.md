---
Status: Reference
Updated: 2026-10-05
Owner: Architecture
---

# Research、Generation 与自动化 Pipeline 台账

本文把“拆服务”落实为同仓、可独立装配的逻辑边界。当前阶段不把模块直接改造成网络微服务；先统一输入输出、owner、checkpoint、预算与恢复语义。只有运行数据证明存在独立扩缩容、故障隔离、权限或发布节奏收益时，才把同一 Port 的 Adapter 换成 HTTP/RPC。

权威基础类型：

- `research/evidence-bundle.js`：Evidence Bundle v1 与内容寻址 Artifact Reference；
- `workflow-runtime/pipeline-definition.js`：Pipeline Definition 校验器；
- `shared/pipeline-stage-checkpoint-service.js`：版本兼容、阶段复用与失败保留；
- `storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js`：lease、revision 与持久化 checkpoint；
- `core/contracts/message-envelope.js`：Command、Event 与 Artifact Reference。

## 1. 不变量

1. Research 只负责找证据，不决定发布；Generation 只生成候选产物，不直接发布；Quality 给出 decision；Entry 在提交时重新验证 revision。
2. 中文 Chromium Search 与海外英文 Bing 保持独立策略和配置，但输出同一 Evidence Bundle。统一输出不等于统一 Provider。
3. 每个高成本外部调用前后必须有 checkpoint。恢复只重跑不兼容或未完成阶段，不能因后置质量失败重新抓取全部来源。
4. 非空正文、结构化抽取和 Evidence Bundle 先持久化，再执行质量门。失败时保留最佳草稿、来源、finding、预算和下一步。
5. 外部副作用阶段必须声明稳定 idempotency key；失租、迟到或重复执行不得产生第二份发布、通知或版本。
6. retry 由统一策略和阶段预算控制。领域代码不得新增裸循环、私建模型客户端或私建 Crawler。
7. Evidence Bundle 不携带无限正文。正文放受控 Artifact，Bundle 只保留来源身份、有限引用片段、claim/conflict、完整性和 Artifact Reference。

## 2. Evidence Bundle v1

Bundle 的必备维度：

| 维度 | 作用 |
| --- | --- |
| `bundleId`、`schemaVersion`、`inputRevision` | 稳定身份、兼容判断和输入失效边界 |
| `subject` | 被研究实体/文档/会议，不用正文猜主体 |
| `provenance` | producer、strategy、provider、design/prompt/model revision |
| `sources` | 来源 ID、URL、发布/抓取时间、来源类型、可信度、主体相关性与有限 excerpt |
| `claims` | 结构化结论、领域、置信度、source IDs、是否为推断 |
| `conflicts` | 未解决冲突、涉及字段与来源；不能被合并文本覆盖 |
| `completeness` | 来源/claim/conflict 计数、缺口和完成状态 |
| `budget` | search/fetch/model 调用、耗时、token 与是否耗尽 |
| `artifactRefs` | 大正文、OCR、报告和模型产物的内容寻址引用 |

Artifact Reference 的 hash 和 bytes 用于恢复校验。首个会前研究纵切暂时把 Bundle 正文与 Reference 一起保存在现有 checkpoint 中，保证兼容和可恢复；后续接入 Artifact Store 后，checkpoint 只保留 Reference 和小型投影。

## 3. Pipeline Definition 必备字段

每条定义必须声明：

- 稳定名称、owner、版本、design version、input revision version；
- 有序阶段、每阶段 artifact kind、checkpoint 与 failure policy；
- 外部副作用及 idempotency key；
- 明确的最大次数、deadline/timeout、token/资源预算；
- terminal stage，且完成态不可回退。

默认失败策略：

- `retry-stage`：仅重试当前阶段，使用已保存输入和前序 artifact；
- `degrade-and-continue`：缺少可选来源时记录 gap/warning，继续形成可见产物；
- `stop-and-retain`：身份冲突、安全风险、正文空/严重截断、关键证据矛盾或预算耗尽时停止，并保留当前最佳产物。

## 4. 全系统迁移矩阵

| Pipeline | Owner | 关键阶段边界 | 自动通过/修复 | 人工介入 | 失败保留 | 当前状态 |
| --- | --- | --- | --- | --- | --- | --- |
| 中文公司入库 | Content Generation；发布归 Entry | material → identity → CN search/fetch → Evidence Bundle → structured fields → draft → quality | 结构完整且无有效 critical/high 时发布；缺口做定点补证/修复 | 实体歧义、关键来源冲突、审计不可用 | Draft、来源、decision、checkpoint | 公开资料 enrichment Definition 与 Bundle v1 已接入；后续生成阶段继续迁移 |
| 海外公司档案 | Overseas Profile + Content Generation | candidate identity → English Bing → Evidence Bundle → 14 栏 profile → audit → publish | 保留 14 栏；非美国海外主体允许；字段缺口定点补搜 | 实体混淆、关键事实冲突 | candidate、14 栏最佳草稿、来源、重试入口 | Definition 与 Bundle v1 已接入 durable pipeline；Profile Source Refresh 只依赖 overseas Search Port，Crawler/Page Runtime/模型装配已移到 crawler Adapter；14 栏模板不变 |
| 人物/CEO 补全 | Person Domain + Content Generation | plan → sources → Evidence Bundle → facts → clean → identity → draft | 结构化 AI 修正；非阻断 warning 不阻止产出 | 同名歧义、已发布实体合并 | facts、public pages、最佳 candidate | 已迁移统一 checkpoint/Definition/Bundle v1；兼容恢复 v2 flat artifacts |
| 行业论文 | Industry Automation | parse → citation → research Bundle → interpretation → finalization → quality | 按受影响阶段重跑；正文不因外部研究失败丢失 | 论文身份/引用根本冲突 | parsed paper、research report、final report | research/finalization Definition 与 Bundle v1 已接入；旧 report 原位补 Bundle，不重跑 ODR |
| 招股书 | Industry Automation | submit → fetch → parse/OCR → external Bundle/dossier → report → quality → draft/publish | Job lease 下按阶段恢复；输入变化仅失效受影响阶段及下游 | 文档身份错误、核心数字互斥、审计不可用 | PDF、OCR、dossier、报告、质量决策、最佳草稿 | 完整 7 阶段 Definition 已接统一 checkpoint Runtime；大产物保存为内容寻址引用，研究 Bundle 继续使用领域权威 dossier |
| 法律文档 | Legal Knowledge + Content Generation | retain original → parse → persist extracted reference → chunk/embed → atomic index revision → QA | 格式错误确定性修复；事实判断走 AI/来源 | 法域或文档身份不明、重大冲突 | 原文、抽取正文、索引 revision、checkpoint | 文件入库 Definition 与持久 checkpoint 已接入；索引和 embedding revision 原子提交，回执丢失后不重复 embedding；权威网页补证输出 Bundle v1；交互式问答保持请求生命周期，不伪装成长任务 |
| 会前研究 | Content Generation | knowledge → prior research → plan → resources → research → Evidence Bundle → brief → audit → quality → persist | 可选 Provider 失败降级；质量定点修复 | 人物关系无法核验、关键矛盾 | Bundle、研究报告、最佳 brief | 首个 Bundle v1 与 Definition 已接入 |
| 会议纪要 | Content Generation | extract → analyze → research → Evidence Bundle → verify → report → quality → persist | 数据核验与局部报告修复 | 录音/文档严重截断、关键陈述冲突 | 抽取、研究、最佳报告 | Definition 与 Bundle v1 已接入，旧 evidence DTO 兼容保留 |
| 行业研究报告 | Content Generation | plan → seed source → ODR → source audit → Evidence Bundle → quality/repair → Entry | 来源失败降级并保留报告；高风险 finding 定点修复 | 关键事实阻断、恢复预算耗尽 | research report、sources、Bundle、checkpoint | Definition/Bundle v1 已接入；修复后生成新 artifact revision |
| 融资周报/月报 | Reporting and Delivery | select facts → Evidence Bundle/manifest → render → delivery outbox → receipt | 渲染与投递独立重试 | 不可逆外发目标异常 | manifest、render artifact、delivery attempt | 月报 12 阶段 Definition/Bundle v1 已绑定生产 CLI；周报和月报发布均可通过 Outbox/持久 Job 交给独立 Delivery Adapter，月报按 Entry ID + revision 精确读取冻结版本；周/月/半年调度已有带 lease 的持久 Manifest 和目标 worker 切换开关 |
| 中文融资雷达 | CN Radar | discover → candidate policy → evidence request → trigger profile/Entry Command → disposition | 候选策略自动归档/补证；不拥有 Entry 生成实现 | 实体歧义、不可隔离冲突 | candidate、decision、触发 job | 领域只依赖 CN Search Port；Chromium/Crawler/模型装配已移至 crawler Adapter，候选重试使用共享 Retry 与持久 workflow policy |
| 海外融资雷达 | Overseas Radar | English discover → candidate policy → country/entity decision → trigger overseas profile → disposition | 明显抓错/非公司/中国公司可自动归档，不转中文库 | 实体关联需人工核验 | candidate、来源、归档原因、profile job | 保留独立 Bing/地区政策；worker 私有 Crawler Runtime 已迁入惰性 overseas Search Adapter，discovery、管理搜索与 enrichment 统一消费 `searchPort.search(subject, queries, context)`，人工 URL 页面抓取保持独立能力 |
| 知识维护 | Knowledge Maintenance | select work item → owner Query → owner Command → projection → audit | 仅调用目标 owner Command | destructive/不可逆修复 | work item、finding、command result | durable publication consumer 已切入；其余逐项迁移 |

## 5. 迁移顺序

1. 会前研究、会议纪要、中文公司公开资料 enrichment 和海外 profile 作为参考实现：Bundle v1、Artifact Reference、Definition 和 checkpoint 已形成纵切。
2. 法律、报告与招股书已复用统一 checkpoint/Definition；继续用生产恢复指标验证 lease 接管、artifact 保留和阶段复用率。
3. 中文公司后续生成阶段继续适配 Bundle v1；用 shadow comparison 验证来源数、claim 覆盖和冲突没有退化。
4. 法律、招股书和报告补足 Definition、预算与最佳产物保留。
5. 雷达只保留候选 Aggregate 和 workflow policy；搜索、生成、质量、Entry 写入改走 Port。
6. 所有调用方切换后，删除领域私有 retry loop、模型客户端和 Crawler 构造。

## 6. 验收与观测

- checkpoint 复用率、阶段重试率、重复外部调用率；
- Bundle 来源数、可读正文覆盖、claim 覆盖、conflict 与 gap；
- 非空产物保存率必须为 100%；
- 自动发布、定点修复、人工介入、预算耗尽率；
- 每一外部副作用的重复 effect 数必须为 0；
- 中文与海外 Provider 的指标分开，不允许用统一平均值掩盖单侧退化；
- 真实 PostgreSQL 下验证 lease 接管、revision conflict、进程崩溃恢复和部署续跑。

本台账描述目标和迁移状态，不表示所有行已完成。只有接入代码、契约/恢复测试、运行观测和旧入口删除同时满足后，状态才能改为完成。
