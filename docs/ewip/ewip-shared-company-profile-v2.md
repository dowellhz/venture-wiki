---
Author: "@codex"
Created: 2026-07-25
Updated: 2026-07-26
Status: InProgress
---

# EWIP: 共享公司结构化档案 V2

## 动机

2026-07-25 对生产环境最近更新的 20 家公司库条目和 20 家海外公司库条目进行只读审计，发现以下共性问题：

- 公司库 20/20 都没有独立落位“公司定位”“产品与服务”“经营进展”三个核心栏目。
- 公司库 13/20 的字段级证据为空，19/20 仅有一个来源。
- 海外公司库只有 5/20 的 14 个核心栏目结构完整，10/20 缺少官网或域名。
- Reformed、Imagi 出现跨实体内容污染，Arrakis 的官网锚点指向同名 DeFi 项目。
- Assured Health、Lucis、智简未来出现最新融资与展示栏目不一致。
- Ropedia、Moa Technology、Etched 同时存在于公司库和海外公司库，缺少共享实体关联。
- 海外公司重新生成和入库协调流程可能清空尚未解决的 `verificationIssues`。
- 已有自动修复服务在常规修复未完成后会请求 `bypassQualityGate`，可能把自动闭环误实现为无条件覆盖。

仓库已经具备结构化基础：

- `shared-company/company-intro-*` 已提供公司介绍结构、解析、标准化、渲染和校验。
- `shared/company-detail-section-order.js` 分别定义国内公司 16 个核心栏目与海外公司既有 14 个核心栏目；国内新增「技术与产品壁垒」「竞争格局与差异化」。
- `us-company/funding/` 已实现 `FundingClaim -> CanonicalFundingEvent -> FundingProjection`。
- `entry/company-entry-auto-remediation-service.js` 已提供自动重生成、重试和延期机制。
- Entry 版本、字段更新保护、来源管理和审计能力已经存在。

根因是这些能力尚未形成贯穿中文公司、海外公司、生成、持久化、展示和修复的权威档案模型。继续补 prompt、栏目正则或单家公司脚本只能缓解症状，并会增加中外实现分叉。

本 EWIP 采用方案 B：增量建立共享结构化公司档案，复用现有基础设施，中文和海外分别通过适配器接入；不一次性统一中外存储，不迁移海外雷达状态机，不因普通质量问题改变已发布条目状态。

详细阶段任务、文件、测试和排期见[实施附录](ewip-shared-company-profile-v2-implementation.md)。

## 目标

- 建立中外公司共享的 `CompanyProfileV2` 领域契约。
- 让结构化档案成为事实入口，`sections`、`formattedSections` 和 `companyIntroData` 成为兼容投影。
- 保证国内 16 个、海外 14 个核心栏目键稳定存在，并在有结构化事实时正确投影。
- 让中文公司复用规范化融资事实、字段证据和安全重建能力。
- 对同名实体先校验来源，再把来源送入生成上下文。
- 把自动修复改为字段级、证据驱动、无质量回退的更新流程。
- 保留已发布条目、旧版本、质量提示和重试入口，不在本流程中归档公司。
- 通过 shadow、canary 和幂等回填逐步迁移历史记录。

## 非目标

- 不把中文公司搜索切换到英文 Bing；中文搜索继续使用独立 Chromium Search 服务。
- 不把海外雷达候选状态、国家判断、候选归档规则搬入中文公司领域。
- 不在本 EWIP 中合并 `wiki_entries` 和 `wiki_us_companies` 两套存储。
- 不要求无公开证据的栏目编造内容；允许栏目为空并记录非阻断提示。
- 不用公司名正则、人物名正则或关键词表替代实体、CEO、融资轮次等语义判断。
- 不在第一阶段重新生成全部历史公司。
- 不修改与本项目无关的候选保留和清理策略；本项目产生的修复任务不调用 archive。

## 设计原则

### 单向事实流

```text
中文公司分析结果 ─┐
                  ├→ CompanyProfileV2
海外公司分析结果 ─┘
                          ↓
       Identity / Leadership / Business / Funding / Evidence
                          ↓
             Sections / FormattedSections / IntroData
                          ↓
                 详情、目录、PDF、搜索、问答
```

AI、旧数据迁移和人工编辑只能写结构化事实或来源主张，不能把展示 Markdown 作为新的事实来源。迁移期允许从旧栏目构建初始结构化档案，但同一记录完成 V2 迁移后不得继续双向回写。

### 不阻断条目，保护字段更新

本 EWIP 不新增条目级阻断或归档动作。已经发布的条目保持已发布：

| 问题 | 条目状态 | 自动动作 |
| --- | --- | --- |
| 普通缺栏、弱证据、缺官网 | 保持已发布 | 记录 warning，进入定点补抓 |
| 新候选字段证据不足 | 保持已发布 | 不覆盖旧字段，延期重试 |
| 单个来源实体不匹配 | 保持已发布 | 隔离该来源，保留抓取审计 |
| 融资字段冲突 | 保持已发布 | 保留旧投影，重建 canonical facts |
| 明确跨实体污染 | 保持已发布 | 优先生成替代字段；通过检查后再覆盖 |
| 自动修复失败 | 保持已发布 | 保留旧版本、告警和下次重试时间 |

保护的是字段覆盖，不是把公司条目归档或从目录移除。新条目的既有发布质量规则不在本 EWIP 中放宽。

### 自动闭环

自动通过条件：

- 修复目标与条目实体指纹一致。
- 候选来源正文可读，来源相关性通过结构化判断。
- 修复字段具备可追踪来源，或明确标记无公开证据并保持空值。
- 修复没有新增 critical/high 事实冲突。
- 融资展示与 canonical funding events 的 source revision 一致。
- 字段更新保护判定为质量提升或等价规范化。
- 修复后 14 栏目 contract、格式和版本记录有效。

自动修复路径：

```text
质量审计
  → RemediationPlan
  → 定点搜索/补抓
  → 结构化 AI Patch
  → 实体与来源检查
  → 字段级合并保护
  → 重建投影
  → 记录版本和审计
```

人工介入只用于多次自动重试后仍无法可靠区分同名实体、关键证据持续互相矛盾或无法安全定位污染字段的情况。人工介入不删除原内容、不归档公司，并保留全部来源、候选 patch、覆盖未执行原因和重试入口。

## CompanyProfileV2 领域契约

第一版保存在现有 entry/company JSON 中，不新增跨库主表：

```js
{
  schemaVersion: 2,
  sourceRevision: "company-profile:2:<hash>",
  generatedAt: "",

  identity: {
    canonicalName: "",
    legalName: "",
    aliases: [],
    website: "",
    domain: "",
    headquarters: "",
    foundedAt: "",
    canonicalIdentityKey: "",
    relatedCompanyIds: [],
    confidence: 0
  },

  leadership: {
    ceo: null,
    founders: []
  },

  business: {
    introduction: null,
    positioning: null,
    investmentFields: [],
    coreBusiness: null,
    products: null,
    businessModel: null,
    progress: null
  },

  funding: {
    factsVersion: 1,
    claims: [],
    canonicalEvents: [],
    projectionRevision: ""
  },

  financials: {
    metrics: [],
    narrative: null
  },

  assessment: {
    risks: null,
    opinion: null
  },

  evidence: [],
  qualityWarnings: []
}
```

带事实内容的字段使用统一 field value：

```js
{
  value: "",
  status: "verified|weak|pending|conflict",
  confidence: 0,
  sourceRefs: [],
  updatedAt: ""
}
```

`sections` 等兼容字段继续保留，但由 projector 生成并携带 `sourceRevision`。中文 `wiki_entries.data` 保存 `companyProfile`；海外公司继续复用现有 JSON 和融资事实存储，适配器负责兼容，不在第一阶段移动已经稳定的 US funding 表。

## 模块边界

共享层新增或扩展：

- `shared-company/company-profile-model.js`
- `shared-company/company-profile-normalizer.js`
- `shared-company/company-profile-projection-service.js`
- `shared-company/company-profile-section-contract.js`
- `shared-company/company-identity-profile.js`
- `shared-company/company-source-identity-service.js`
- `shared-company/funding/`：从 `us-company/funding/` 下沉无 US 语义的事实逻辑。

共享层不得依赖 `company/`、`us-company/`、Store、Crawler 或模型客户端。

领域适配：

- `company/company-profile-adapter.js`
- `shared-company/company-profile-quality-service.js`
- `company/company-profile-remediation-planner.js`
- `us-company/us-company-profile-adapter.js`

Entry 层复用并改造：

- `entry/entry-regeneration-draft-builder.js`
- `entry/entry-published-entry-builder.js`
- `entry/entry-regeneration-draft-merge.js`
- `entry/company-entry-auto-remediation-service.js`
- `entry/entry-post-publish-hooks.js`

Entry 层只负责编排，不实现字段语义判断或融资归并。

## 数据兼容与回滚

- V2 初期写入 entry/company JSON，不破坏旧字段。
- `sections`、`formattedSections` 和 `companyIntroData` 继续输出，前端、PDF、搜索和问答无需同时切换。
- 每次 V2 写入保存 Entry/US Company 版本。
- `sourceRevision` 相同的投影不重复写入。
- 关闭运行模式后回读旧字段，不需要逆向数据迁移。
- 不删除旧来源、旧版本或旧融资投影。
- 在 shadow 和 canary 稳定前，不移除任何旧 API。

## 风险与取舍

### 迁移期事实重复

V2 与旧字段会短期共存。通过 `sourceRevision`、单向投影和 shadow drift 报告控制，不允许 V2 迁移后再从展示文本反向覆盖事实。

### 不阻断意味着旧污染可能短暂保留

替代字段没有通过前，旧字段可能继续存在。Reformed、Imagi、Arrakis 必须作为最高修复优先级并展示质量提示，不能用未经核验的新文本强行覆盖。

### 下沉 US funding 影响面

现有 US funding 已经稳定并有独立 EWIP。共享化时先提供兼容导出和等价测试，不一次性移动持久化结构。

### 跨库实体关联不等于自动合并

第一阶段只建立 identity key 和关系，不合并两库正文，不把英文公司转交中文候选流程，不创建新的中文公司记录。

### 自动修复成本

按字段生成搜索计划，优先处理 critical/high 和最近访问条目，避免整篇反复重生成。

## 总体验收标准

- [x] 中文和海外公司均可生成 `CompanyProfileV2`。
- [x] 国内 16 个、海外 14 个核心栏目键稳定，结构化内容不会在发布或重建时丢失。
- [x] 公司库样本中的“公司定位、产品与服务、经营进展”可正确投影。
- [x] 普通缺栏、弱证据、缺官网只产生 warning 和修复任务，不改变发布状态。
- [x] 本项目修复流程不调用 archive。
- [x] 自动修复不再使用 `bypassQualityGate` 强制覆盖。
- [x] Reformed、Imagi、Arrakis 回归样本的错误来源被隔离。
- [x] 智简未来、Assured Health、Lucis 的最新融资由 canonical facts 正确投影。
- [x] Meshy 缺币种金额保留原值并带非阻断提示，不猜币种。
- [x] Ropedia、Moa Technology、Etched 建立跨库实体关联，两个条目继续保留。
- [x] 修复失败后原条目、原状态、原版本和重试入口均保留。
- [x] 回填脚本默认 dry-run、显式 execute、可限定范围且幂等。
- [x] Shadow drift 和 canary 预览可观察，且不存在全量一次性迁移入口。
- [x] 生产 Shadow 和中文/海外 20 + 20 canary 完成。
- [x] 最近 100 家迁移完成。
- [x] 历史批次迁移完成。
- [x] 全库 Write 切换门禁通过，生产已切换为 Write。
- [x] 前端、PDF、搜索和问答兼容旧输出。
- [x] 新模块符合依赖注入、Result/Retry、状态机、审计和文件大小约束。
- [ ] `npm run check:syntax`、`npm run lint`、`npm test`、`npm run check` 全部通过。

## Review 意见

- @codex 2026-07-25：采用方案 B，不采用只补栏目的短期方案，也不采用统一中外存储的大迁移。
- @codex 2026-07-25：复用现有 `shared-company/`、US canonical funding 和 entry remediation，不新增重复领域实现。
- @codex 2026-07-25：本项目不归档被修复公司，不因普通质量问题改变已发布状态；来源和字段覆盖仍必须通过安全检查。
- @user 2026-07-25：确认采用方案 B 并开始开发。
- @codex 2026-07-25：第一批实施阶段 0～2，完成后先观察，再进入融资共享和实体隔离。

## 开发进度

- [x] 阶段 0：建立 7 家最小回归 fixture，并增加只读 Profile V2 shadow 审计。
- [x] 阶段 1：实现共享 `CompanyProfileV2`、14 栏目 contract、中外适配器和幂等投影。
- [x] 阶段 2：继承字段证据 lineage，保留海外未解决告警，并输出非阻断 warning 和 remediation intent。
- [x] 阶段 3：共享融资事实、中文 funding adapter、增量 claim 和币种状态。
- [x] 阶段 4：实体身份与来源级隔离。
- [x] 阶段 5：字段级非阻断自动修复（发布后持久化排队、到期执行、延期保留和防循环已接入）。
- [x] 阶段 6（工程）：三态模式、Shadow drift、20 + 20 canary 选择和幂等回填。
- [x] 阶段 6（生产灰度）：Shadow 观察及中文/海外各 20 家 canary。
- [x] 阶段 6（生产扩展）：中文/海外最近 100 家迁移。
- [x] 阶段 6（历史迁移）：其余历史记录分批迁移。
- [x] 阶段 6（Write 切换）：全库机器门禁通过后启用 Write，remediation 继续关闭。

2026-07-25 阶段 0～3 验证结果：

- `npm run check:syntax`、`npm run lint`、`npm run check:types` 通过。
- `npm test` 通过：4525 项，4524 通过，1 项跳过。
- `npm run check` 到 `test:audit --fail` 时被仓库原有 3 条测试治理债务拦截；本批次未修改对应旧测试文件。

2026-07-25 阶段 3 实施说明：

- `FundingClaim -> CanonicalFundingEvent -> FundingProjection` 的无地域语义实现已下沉到 `shared-company/funding/`。
- `us-company/funding/` 保留兼容导出，既有 US funding、详情、入库和漂移检查接口不变。
- 中文公司发布、再生成和合并通过 `company/company-funding-adapter.js` 接入同一 canonical bundle。
- 已迁移记录可以增量吸收新融资事件，不再因 `fundingFactsVersion >= 1` 忽略新事实。
- 缺币种金额保留原始文本并产生非阻断 warning；pending/conflict claim 不覆盖 accepted 投影。
- 本轮融资、融资历史和 `companyIntroData.financing` 来自同一 projection；财务与经营数据不接受融资投影。

2026-07-25 阶段 4 实施说明：

- `shared-company/company-identity-profile.js` 统一生成身份上下文、稳定 `canonicalIdentityKey` 和显式 `relatedCompanyIds`；无官方域名时不会仅凭同名自动跨库关联。
- `shared-company/company-source-identity-service.js` 统一 `accepted / rejected / unknown` 来源决策；只有高置信度结构化语义冲突会隔离页面，模糊判断继续保留。
- 中文首次入库、字段补搜和条目重生成均在生成前复用同一来源决策；模型不可用时保持原材料，不新增阻断。
- 海外候选结构化模型逐页输出 `sourceIdentityAssessments`，来源分类和 `rejectedSourceAttempts` 保留原 URL、匹配实体、置信度和原因。
- 被隔离页面不进入生成材料，但审校记录写入 source/candidate；所有记录均为 `blocking: false`，不改变条目状态、不调用 archive。
- Reformed/BrandArk、Imagi/香港动画公司、Arrakis Industrial AI/Arrakis Finance 以及 Ropedia、Moa Technology、Etched 跨库关联回归已覆盖。

2026-07-25 阶段 4 验证结果：

- `npm run check:syntax`、`npm run lint`、`npm run check:types`、`npm run deps:check` 通过。
- `npm test` 通过：4536 项，4535 通过，1 项跳过。
- `npm run test:audit -- --fail` 仍仅报告仓库原有 3 条测试治理债务。
- `npm run complexity:check` 报告 4 个既存超阈值函数；本阶段没有新增超过 500 行的源文件。

2026-07-26 阶段 5 实施说明：

- 新增稳定、可审计的 `RemediationPlan`，从 Profile V2 warning 和 remediation intent 推导目标字段、目标栏目、来源策略与完成条件。
- 自动修复只对计划内且现有补搜能力支持的栏目执行定点搜索，继续复用 `mergeProtectedSections` 和既有字段更新保护。
- 条目重生成自动审批默认不再请求质量门 bypass；公司自动修复的 regenerate、auto-fix 后复审两条路径均显式传入 `bypassQualityGate: false`。
- 修复成功记录 plan、字段 compare diff 和来源 revision；无内容变化记录 `remediation_no_change` 且不创建重复版本。
- 修复失败保留候选 `draftId` 并延期重试，不再调用 `rejectDraft`，不直接改写已发布 Entry 状态，不调用 archive。
- 普通发布产生的非阻断 Profile V2 warning 会按稳定 plan/source revision 写入持久化 remediation job；发布请求只入队，不同步执行抓取或模型。
- worker 在 `notBefore` 到期后执行修复；未通过质量门时保留已发布条目和候选草稿，按有上限的延期周期重排。
- 修复发布携带原 `RemediationPlan`，发布后 hook 据此跳过再次入队，避免递归修复循环。
- 条目修复元数据通过领域服务显式维护 `scheduled / completed / retry_exhausted`，不会留下已经结束但仍显示待执行的状态。
- `COMPANY_PROFILE_V2_REMEDIATION_ENABLED` 独立控制自动队列，默认关闭；最大单次尝试数和延期周期均由集中 runtime config 读取。

2026-07-26 阶段 5 验证结果：

- `npm run check:syntax`、`npm run lint`、`npm run check:types` 通过。
- `npm test` 通过：4553 项，4552 通过，1 项跳过。
- `npm run deps:check` 通过，2671 个模块无循环依赖。
- `ingest-worker-service` 的本次复杂度增量已拆到独立任务分发和优先级函数；复杂度检查仍仅报告此前记录的 4 个既存债务。
- `npm run test:audit -- --fail` 仍仅报告此前记录的 3 个测试治理债务。

2026-07-26 阶段 6 实施说明：

- 新增 `COMPANY_PROFILE_V2_MODE=off|shadow|write`，默认和非法值均为
  `off`；生产链路不再因代码部署而自动启用 Profile V2 写入。
- 中文公司和海外公司所有现有 Profile V2 写点均经过统一模式服务。
  `shadow` 仅写审计 drift 摘要，`write` 才保存结构化档案及兼容投影。
- Shadow 审计只包含稳定 hash、source revision、投影字段和变化栏目，
  不复制正文；普通 drift 继续保持非阻断。
- Profile V2 remediation 只有在模式为 `write` 且独立开关启用时运行。
  关闭期间持久化任务保留原状态，worker 不领取、不归档。
- 新增默认 dry-run 的回填脚本，支持 `--library`、`--id/--ids` 和
  `--limit`；execute 必须指定有界范围和线上精确 main commit。
- `--library all --limit 20` 产生中文 20 家、海外 20 家的固定 canary
  预览；写入只处理 changed 记录，并通过版本 writer 可用性保护。
- 回填候选计算为确定性纯操作，投影函数通过依赖注入，公共模块不反向
  依赖中文或海外领域目录。
- Profile V2 四项环境配置已纳入统一 runtime config、`.env` 写回顺序、
  配置一致性检查和后台任务设置页；页面输入只显示真实 env 值，空值不会
  被运行默认值覆盖。
- 后台页面单独显示按当前 env 计算的有效模式和修复消费状态，并提示保存
  后重启 Web 与 ingest worker，不声称配置已经热更新。
- 本节完成时生产开关和数据写入尚未执行；后续生产结果见下方记录。

2026-07-26 阶段 6 验证结果：

- Profile V2 模式、中文/海外写点、remediation 暂停、回填幂等、版本失败
  不写记录和 20 + 20 canary 选择均有自动化回归测试。
- `npm run check:syntax`、`npm run lint`、`npm run check:types`、
  `npm run deps:check` 和全量 `tests/*.test.js` 通过。
- 新增业务源文件均不超过 500 行，`git diff --check` 通过。
- `npm run complexity:check` 仍只报告此前记录的 4 个复杂度债务；
  `npm run test:audit -- --fail` 仍只报告此前记录的 3 个测试治理债务。
- 因上述既存治理债务，聚合命令 `npm run check` 仍不能标记为全绿；
  本阶段没有修改其对应旧债务文件来伪造通过。

2026-07-26 阶段 6 生产灰度结果：

- `main` 部署后启用 `COMPANY_PROFILE_V2_MODE=shadow`，显式保持
  remediation 关闭；线上部署版本、Web 健康、ingest worker 和域名
  smoke 均通过。
- 现场核验发现空字符串重试配置被压到 `1/0`，已通过
  `fix(config): preserve profile remediation defaults` 修复为业务默认
  `3/3`，并补充回归测试。
- 首次审计发现只读脚本漏算质量 warning，已通过
  `fix(company): include quality warnings in profile audit` 改为复用同一
  Profile V2 质量服务；普通 warning 保持可观察且不阻断。
- Shadow 样本中中文栏目内容覆盖预计由 `65%` 提升至 `77.5%`，海外由
  `87.14%` 提升至 `88.21%`；两库融资 projection drift 均为 `0`。
- 中文最近 20 家和海外最近 20 家分别执行有界 canary：共 40 条记录全部
  写入成功、全部预先记录版本、失败为 `0`。
- Canary 后两库 Profile V2 覆盖和 14 栏目键覆盖均为 `100%`；重复
  dry-run 均为 `changed=0`，确认幂等。
- 弱字段 evidence、缺官网和缺内容栏目继续作为非阻断 warning 保留；
  remediation 仍关闭，未自动补抓、未归档、未丢弃任何公司内容。
- 继续扩展到中文最近 100 家和海外最近 100 家：两库分别新增迁移 80 条，
  原有 20 条保持不变；160 条新增迁移全部预先记录版本，写入失败为 `0`。
- 100 + 100 扩展前 dry-run 共 200 条，其中 160 条 changed、40 条
  unchanged；投影仅涉及公司简介、公司定位、CEO、创始团队和经营进展，
  未产生融资 projection drift。
- 现场发现审计曾绕过中文/海外完整投影适配器，导致已回填记录仍被误报
  为 shadow changed；已统一复用真实 write projection，并补充幂等回归
  测试。
- 现场发现相同 `updatedAt` 的边界记录在审计和回填中分别按标题、ID
  排序，导致“最近 100 家”集合不一致；已抽取共享记录选择服务，以
  `updatedAt + record id` 作为唯一稳定顺序。
- 最终两库最近 100 家的 Profile V2 覆盖和 14 栏目键覆盖均为 `100%`，
  `shadowChanged=0`、融资 projection drift 为 `0`；重复 dry-run 为
  200 条全部 unchanged。
- 历史批次已按中文 `200 / 300 / 400 / 500 / 600 / 671`、海外
  `200 / 216` 的有界范围完成；全量 887 条重复 dry-run 均为
  `changed=0`、`failed=0`。
- 中文剩余 571 条和海外剩余 116 条均已建立 Profile V2，并在每次写入
  前保存版本；另有 152 次中文确定性收敛写入，用于清除迁移期遗留的
  重复稀疏融资事件和同步已消费的来源 revision。
- 现场发现旧中文融资适配器会把缺字段的同一融资轮次按数组位置生成不同
  key，并在无可投影轮次时遗漏同步来源 revision，导致重复回填不幂等；
  已改为按共同已知融资事实判定语义等价，并把空投影也标记为已检查。
- 收敛检查中 49 条记录的重复融资事件数量减少、无记录增加，且本轮融资、
  融资历史、融资 projection revision 均未变化；最终两库融资 drift 为
  `0`、`shadowChanged=0`。
- 历史迁移阶段保持 Shadow 和 remediation 关闭；中文 1,871 条、海外
  461 条非阻断 warning 继续保留，没有归档、阻断或丢弃条目。
- 新增全库 Write readiness 门禁：必须同时审计中文和海外全库，且
  Profile V2 覆盖、14 栏目键覆盖均为 100%，融资 drift 和 Shadow
  changed 均为 0；任一条件不满足时 `--require-write-ready` 返回非零。
- 栏目内容、字段 evidence、官网域名和普通 quality warning 明确作为
  非阻断 observation 输出，不能违反自动化规则而阻止 Write。
- 生产门禁返回 `ready=true`、`blockingIssueCount=0` 后，已把
  `COMPANY_PROFILE_V2_MODE` 从 `shadow` 切换为 `write`，继续保持
  `COMPANY_PROFILE_V2_REMEDIATION_ENABLED=0`。
- 切换后 Web 和 worker 均恢复运行；再次执行 887 条全库门禁仍为
  `ready=true`、融资 drift 为 0、Shadow changed 为 0。

2026-07-26 目录分类与定点修复收敛结果：

- 中文公司 672/672 家已有权威目录分类，列表投影中的“未明确领域”为
  0；缺失项通过有界 AI 分类批次补齐，写入前保存版本。
- 根因不是列表与详情采用不同领域，而是并发全量状态同步可能以旧快照
  覆盖刚写入的分类。状态同步现在锁定相关公司行后读取并合并最新分类。
- 定点修复的最终持久化边界重新执行字段保护，只接受计划内栏目及其新
  来源，保留标题、类型、状态、标签、别名、模板和其他稳定元数据；若
  目标栏目变化导致分类签名失效，只在投资领域仍与权威分类一致时刷新
  签名，禁止回退到文本规则误分类。
- 月之暗面单字段生产 canary 只修改“产品与服务”及其来源，17 个栏目
  无增删，摘要、公司简介和标签保持不变；成功 1、延期 0、失败 0。
- 新版本快照记录并可恢复目录分类；旧快照没有该字段时保留当前分类，
  避免历史回滚使目录分类再次丢失。
- 定点 remediation 会把目标栏目直接传入逐字段模型层：只调用包含目标
  栏目的字段组，跳过公司基本信息和其他栏目；定点结果为空时保留现有
  内容，不再回退整稿生成。逐字段定义已覆盖国内全部 16 个核心栏目；海外继续保持 14 个核心栏目。
- 批量恢复工具只输出条目、备份版本和恢复结果，不再把完整 client state
  写入终端或运维日志。
- AegisAI 继续按来源/实体冲突个案隔离，不机械回填、不归档。全局
  remediation 继续关闭，普通 warning 保留可观测但不阻断。

2026-07-26 定点修复扩大灰度与隔离治理：

- Ropedia、银科启瑞、伊辛智脑完成同一“产品与服务”目标的生产 canary：
  3 条全部自动发布，延期和失败均为 0；结构化 diff 仅包含目标栏目、
  新增来源和目录分类签名刷新，未改写非目标正文。
- Canary 后中文目录分类仍为 672/672 权威、0 条 finding；Ropedia 和
  银科启瑞的历史 Profile V2 投影漂移已收敛。
- 海外最近 4 条新发布记录的漂移根因是 `buildUsCompanyRecord` 返回持久化
  对象时遗漏身份投影字段，不是档案 prompt 或栏目模板问题；现已保存
  `canonicalIdentityKey`、`relatedCompanyIds` 和 `companyIdentity`，
  并增加新记录写后幂等测试。
- 高风险实体冲突改为显式 `companyProfileQuality.isolation` 状态。隔离命令
  默认 dry-run，执行时要求精确部署 commit、先记录可恢复版本，只增加
  blocking 质量标记和审计事件，正文及发布状态保持不变。
- Profile V2 重投影会保留有效隔离；自动 remediation 继续跳过 blocking
  条目。全库审计同时报告原始覆盖与 write-eligible 覆盖，只有带 active
  high-risk 隔离的记录可从全局收敛门禁中排除，并作为非阻断 observation
  保持可见；普通 warning 或未显式隔离的漂移不能绕过门禁。

2026-07-26 工程治理收尾：

- 论文工作流拆为独立步骤动作工厂，审批内容准备拆为规范化、公司内容
  清理、权威重建和 Profile V2 投影，入库 runtime 抽出公司研究动作，
  公司目录控制器拆为读取器、渲染辅助和路由动作；原有公开 API 保持不变。
- 4 个既存复杂度债务全部清零，`complexity:check` 返回 0 个新增债务；
  所有新增/调整业务文件均不超过 500 行。
- 招股书测试按解析身份、分析修复、尽调规则和事实审计运行时拆分；公司
  目录控制器重复 setup 下沉到 `tests/helpers`。测试标题和覆盖行为保持
  不变，`test:audit -- --fail` 返回 `ok=true`。
