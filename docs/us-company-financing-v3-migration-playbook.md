---
Author: "@codex"
Created: 2026-07-14
Updated: 2026-07-14
Status: Reference
---

# US 公司融资 v3 迁移复盘与中文融资复用手册

## 1. 文档目的

本文记录 US/海外公司融资从多份可写展示数据迁移到 v3 融资事实模型的完整过程，包括问题发现、设计决策、代码切换、历史数据回填、来源语义复核、线上校准、旧兼容退出和最终验收。

它是未来改造中文融资链路的参考实施手册，不是要求中文模块复制 US 实现。可以复用的是事实模型、证据状态、投影、迁移和验收方法；不能直接复用的是海外雷达的搜索 Provider、地域判断、自动归档政策和公司身份规则。

相关设计提案见 [ewip-us-company-canonical-financing.md](ewip/ewip-us-company-canonical-financing.md)。本文侧重已经发生的实施过程、踩坑和下一次迁移应如何执行。

## 2. 最终结果

2026-07-14，US 融资迁移完成并关闭 v1/v2 运行时兼容：

- 90 家线上 US/海外公司全部使用 v3 融资投影。
- 持久化 559 条 `FundingClaim`、143 条 `CanonicalFundingEvent` 和 90 条 `FundingProjection`。
- 来源重审结果为 57 个接受、31 个修正、55 个未决、0 个失败。
- 362 条 claim 为 `accepted`，197 条为 `pending`；未决事实留在审核层，不进入正式投影。
- 正式投影包含 88 轮融资，可疑投资方文本为 0。
- 幂等验证结果为 `changed=0`、`drifted=0`、`failed=0`。
- 投资方注册表从 539 条校准到 376 条，清除 87 个错误的实体级 `role`，删除 163 个没有合格事件支撑的历史实体。
- 投资方注册表最终为：缺失引用 0、机构/个人具体类型冲突 0、事件角色污染 0。
- 线上部署清单、GitHub `main` 和运行版本最终一致于提交 `39387af`。

这些数字是迁移完成时的快照，不应成为长期硬编码门槛。未来验收应关注比例、零错误约束和幂等性，而不是要求记录数永远不变。

## 3. 为什么必须迁移

### 3.1 旧系统有多个事实源

同一轮融资可能同时存在于：

- 公司顶层字段，如 `fundingDate`、`fundingRound`、`fundingAmount`、`investors`。
- `fundingEvents`。
- `companyIntroData.financing.rounds`。
- `sections["本轮融资"]` 和 `sections["融资历史"]`。
- `formattedSections["本轮融资"]` 和 `formattedSections["融资历史"]`。

这些副本没有统一优先级、来源修订号或失效规则。业务更新结构化事件后，旧 `formattedSections` 仍可能被详情页保留并覆盖新事实；人工编辑又能直接修改展示副本，导致事实变化与格式变化混在一起。

### 3.2 Quaise Energy 暴露了根因

Quaise Energy 的结构化轮次、金额和投资方基本正确，但旧融资历史表把新闻措辞“扩大”“首次关闭”写进了投资方列。表面上像投资方抽取或质量门问题，实际根因是：

1. 展示表格被当作可写事实源。
2. 旧表格与结构化事件并存且没有失效机制。
3. 投资方是语义实体，却由非权威文本和格式化逻辑反向生成。

增加关键词黑名单只能挡住已知词，无法解决新的新闻措辞、来源冲突和多个副本漂移。因此没有采用“继续堆 prompt、正则或质量门”的方案。

### 3.3 迁移目标

目标不是生成一张更干净的表，而是建立唯一、可追踪、可失效的事实链路：

```text
来源材料
  -> FundingClaim
  -> CanonicalFundingEvent
  -> FundingProjection
  -> sections / formattedSections / API / PDF / 搜索
```

所有展示均为投影，不能再反向成为事实。

## 4. 目标领域模型

### 4.1 FundingClaim：来源级字段主张

每条 claim 只表达某个融资事件的一个字段主张：

- `date`
- `round`
- `amount`
- `investors`
- `valuation`
- `useOfFunds`
- `transactionQualifier`

Claim 同时保存：

- 稳定 id、公司 id、事件 key 和字段 key。
- 原始或规范化后的字段值。
- `accepted` 或 `pending` 状态。
- 置信度。
- 来源引用和来源类型。
- 日期精度、事件索引和来源 origin 等 metadata。

旧数据迁移、AI 复核和新入库只能产生 claim，不能直接写最终融资表格。

### 4.2 CanonicalFundingEvent：字段级归并结果

归并服务按事件身份聚合 claims，并逐字段选择权威值。Canonical event 保存：

- 日期、轮次、金额、投资方、估值、用途等当前值。
- 参与归并的 claim ids。
- 每个字段独立的 `fieldEvidence`。
- 每个字段是否具备 `projectionEligible`。

关键设计是“字段级资格”，而不是“整个事件一次性通过或失败”。投资方证据不足时，只把 investors claim 设为 `pending`；已经核验的日期、轮次和金额仍可进入投影。

### 4.3 FundingProjection：唯一展示来源

投影服务只读取 canonical events，生成：

- “本轮融资”的结构化对象和 Markdown。
- “融资历史”的结构化 rounds 和 Markdown。
- `schemaVersion`。
- `sourceRevision`。
- `sourceHash`。

Canonical 事实变化会改变修订号和 hash，从而使旧投影失效。前端、详情、PDF 和搜索继续消费 `sections/formattedSections`，但这些字段只能由投影服务派生，不能独立编辑。

### 4.4 投资方实体和事件角色必须分开

投资方实体类型为：

- `organization`：机构、基金、企业投资主体。
- `person`：个人或天使投资人。
- `unknown`：来源能确认参与投资，但不能可靠确认实体类型。

不能用姓名规则猜测个人或机构，也不能因为防止文本污染而只允许机构。

`role` 表示投资方在某一轮融资中的关系，例如 `lead`、`participant`、`existing`。它属于“投资方 × 融资事件”，不属于投资方全局实体。同一机构在不同轮次可以承担不同角色，因此：

- `role` 保存在 canonical event 和投影中的 investor occurrence 上。
- 投资方注册表只保存 id、名称、规范化名称和实体类型。
- 注册表不得保存或合并事件级 `role`。

### 4.5 日期必须保留精度

融资来源可能只给年份、年月、完整日期或“年初/年中/年末”。如果统一调用通用 `Date.parse`，`2026` 可能被错误扩成 `2026-01-01`，进而影响“本轮融资”排序。

v3 保存：

- ISO 形式的精度值：`YYYY`、`YYYY-MM` 或 `YYYY-MM-DD`。
- `datePrecision`。
- `dateQualifier`。
- 仅用于排序的 `dateSortKey`。

AI 复核日期时必须返回来源中的精确日期证据，规范化值和来源精度必须一致，不得凭空补月或日。

## 5. 存储与事务边界

Postgres 将融资事实拆为三个表：

- `wiki_us_company_funding_claims`
- `wiki_us_company_funding_events`
- `wiki_us_company_projections`

投资方实体存于 `wiki_investor_entities`。

写入通过 US 融资 store 和统一事务完成：先替换某公司的 claims/events，再更新 v3 projection。投影版本低于 v3 时写入直接失败；读取到旧版本投影时也明确报错，不再静默回退。

最终将融资 SQL 从过大的 `postgres-us-company-store.js` 拆到单职责的 `postgres-us-company-funding-store.js`。这个拆分不是形式要求：它使事务、版本约束、注册表校准和测试集中在同一边界，避免业务脚本直接写 SQL。

## 6. 历史数据迁移全过程

### 阶段 0：盘点和冻结事实边界

迁移前先列出所有融资读写路径，确认哪些是事实、哪些是展示、哪些只是兼容输入。实施期间禁止新增从 `sections/formattedSections` 反向抽取融资语义的逻辑。

盘点必须覆盖：

- 新公司入库。
- 雷达候选富集、发布和归档。
- 公司详情构建。
- 人工编辑。
- PDF、搜索和目录展示。
- Postgres 保存、读取和版本记录。
- 历史脚本和后台 worker。

### 阶段 1：先建立单向事实链路

在 `us-company/funding/` 建立 claim、canonical、projection、日期规范化、投资方实体规范化和历史复核服务。业务链路改为调用统一 `createUsCompanyFundingService(deps)`，不在详情、路由或脚本里各写一套融资清洗。

迁移早期仍返回旧 API 需要的 `sections/formattedSections`，但写入权已经转移给投影服务。这允许前端保持稳定，同时切断新的展示副本漂移。

### 阶段 2：确定性回填

回填命令：

```bash
node scripts/backfill-us-company-funding-model.js
node scripts/backfill-us-company-funding-model.js --execute
node scripts/backfill-us-company-funding-model.js --fail-on-drift
```

执行原则：

1. 默认 dry-run。
2. 先从结构化 `fundingEvents` 生成 claims。
3. `companyIntroData.financing` 只能形成较低优先级的 pending claims。
4. 旧展示表格不能重新成为投资方事实来源。
5. 同一输入重复执行必须得到相同 revision/hash。
6. 执行后立即 dry-run，要求 `changed=0`、`drifted=0`、`failed=0`。

早期曾出现 86 家、1205 条 claims 的中间统计，后续来源重审会重建和去重 claim，最终变为 90 家、559 条 claims。Claim 数量不是只增不减的业务指标；稳定事件身份、证据状态、投影结果和幂等性才是验收对象。

### 阶段 3：来源驱动的语义重审

确定性回填只能搬运已有结构，不能判断“谁是投资方”“累计融资是不是本轮金额”“日期是否被错误补全”。因此使用结构化 AI 基于来源材料复核历史事件：

```bash
node scripts/review-us-company-funding-history.js --all
node scripts/review-us-company-funding-history.js --execute --all
```

复核流程：

1. 读取当前 canonical bundle。
2. 汇总公司存档来源和事件 source refs。
3. 对 HTTP 来源重新抓取，避免只使用历史缓存。
4. 合并最新抓取正文与已存档材料。
5. 要求模型逐事件输出 `accept/repair/reject/unresolved`。
6. 要求命名投资方、参与关系、实体类型和日期都有来源支持。
7. 模型结果通过 schema、normalizer 和证据校验后生成新 claims。
8. 事务化写回事实和投影并记录审计事件。

来源正文不足时必须保持 `pending/unresolved`，不能为了提高“成功率”而放宽证据要求。

### 阶段 4：修复复核过程中暴露的系统缺陷

全量重审不是单纯的数据操作，它暴露并推动修复了以下问题。

#### 4.1 投资方证据拖累整个事件

最初投资方证据不足会让整轮融资不进入投影，导致已核验的日期、轮次和金额也消失。修复为字段级隔离：模型统一重试后仍不能确认投资方，只将 investors claim 设为 pending。

#### 4.2 日期精度被通用解析破坏

年份字符串曾被补成 1 月 1 日。修复后日期规范化保留年/月/日精度，并要求历史复核返回精确 `dateEvidenceQuote`。

Anthropic 的 H 轮因此从错误日期修正为来源支持的 `2026-05-28`；旧 G 轮无来源事实保留 pending，不进入投影。

#### 4.3 存档来源缺少网页发布日期

部分新闻页面正文抽取不包含发布日期，但 HTML meta、JSON-LD 或应用 payload 中存在 `datePublished/publishedOn`。抓取器增加了标准 meta、JSON 字段和转义应用 payload 的发布日期提取，并把 `publishedAt` 传给复核服务。

#### 4.4 历史缓存掩盖最新证据

显式历史重审必须刷新 HTTP 来源，并把最新 raw Markdown/text 与存档文本合并。否则即使抓取器已经能提取发布日期，旧缓存仍会让事件长期 unresolved。

#### 4.5 注册表混入未核验实体和事件角色

旧流程曾把所有 canonical investors 写入注册表，包括 pending 投资方，并把事件级 `role` 留在实体 data 中。最终治理为：

- 只有 investors 字段 `projectionEligible` 的实体才进入注册表。
- upsert 永久移除实体 data 中的 `role`。
- 具体类型不会被后来的 `unknown` 降级。
- `organization/person` 发生真实冲突时标记冲突，不静默覆盖。
- 使用可重复执行的注册表校准命令清除历史污染。

```bash
node scripts/reconcile-us-company-investor-registry.js
node scripts/reconcile-us-company-investor-registry.js --execute
```

首次线上 dry-run 报告 87 条角色污染和 163 条不合格实体；事务执行后均为 0。

#### 4.6 新维护能力没有暴露到总 store

注册表校准脚本第一次线上 dry-run 暴露了装配遗漏：领域 store 已有方法，但 Postgres 总 store API 未导出。因为先执行 dry-run，线上数据没有被修改。补充装配测试、修复总 store API、重新检查和部署后才执行写入。

这个问题说明：脚本单元测试不能只注入 mock store，还必须至少有一个组合层 contract test，证明真实总 store 暴露了所需能力。

### 阶段 5：关闭旧兼容

关闭兼容不是删除某个 `if`，而是同时完成读、写和数据三层切换：

- 运行时不再从旧 `sections/formattedSections` 导入融资事实。
- 人工编辑不能直接写融资展示副本。
- Postgres 拒绝低于 v3 的投影写入。
- 读取到旧投影时明确报 `US_FUNDING_PROJECTION_VERSION_UNSUPPORTED`。
- 仅有旧展示数据、没有 v3 事实的记录明确报 `US_FUNDING_SCHEMA_UNSUPPORTED`。
- 回填脚本从迁移工具转为 v3 幂等和漂移验证器。

保留 `sections/formattedSections` 字段本身不等于保留旧事实兼容。它们仍服务前端和 PDF，但内容完全由 v3 projection 派生。

## 7. 验收和观测

### 7.1 代码级验收

每次关键修改都运行：

```bash
npm run check:syntax
npm run lint
npm test
npm run check
```

迁移相关测试至少覆盖：

- Claim 稳定 id 和来源状态。
- Canonical 字段归并。
- 投影失效和 v3 版本约束。
- 日期精度与排序。
- 个人、机构、unknown 投资方。
- 投资方字段级 pending。
- 注册表类型合并和角色隔离。
- Postgres 事务替换。
- 总 store 装配契约。
- Quaise Energy 等真实缺陷回归样本。

### 7.2 数据级验收

最终检查包括：

- 公司、claims、events、projections 之间无孤儿记录。
- 有融资事件的公司都有 v3 projection。
- projection column 和 JSON 内的 schema version 都是 3。
- `sourceRevision/sourceHash` 一致。
- 无空事件、重复事件、无效日期、未来日期或无效投资方。
- 所有可投影投资方都有注册实体。
- 注册表无具体类型冲突、无 `role` 字段。
- 正式投影没有新闻整句、URL 或参与措辞伪装成投资方。
- 再跑 backfill verifier 时 `changed=0`、`drifted=0`。

历史审核层允许保留缺少来源的 pending claims。最终快照中仍有 16 个事件和 44 条 claim 缺少来源，它们是已知待核验材料，不是投影缺陷；验收要求是这些内容不得进入正式投影或实体注册表。

### 7.3 部署级验收

每次线上写数据前必须确认：

1. GitHub `main` 是目标提交。
2. 部署清单 `ref=main` 且 commit 与 GitHub 一致。
3. 健康检查返回 200。
4. 主服务和 US radar worker 正常。
5. 先执行 dry-run，再执行写入。
6. 写入后复跑幂等、结构、投影和注册表审计。

不要把账号密码、Token、连接串写入命令输出、文档、提交或审计报告。

## 8. 关键提交时间线

以下提交代表迁移过程中的主要能力节点：

| 提交 | 作用 |
| --- | --- |
| `b8b17e1` | 强制 US 融资投影 v3，开始关闭旧事实兼容 |
| `16c894b` | 隔离投资方证据，不再让 investors 拖累整轮融资 |
| `1479182` | 保留融资日期证据和日期精度 |
| `4742800` | 显式历史复核刷新来源证据 |
| `8ef3f66` | 抓取器保留网页发布日期 |
| `342f5fb` | 支持渲染页面和转义 payload 中的发布日期 |
| `9806d4b` | 按投影资格校准投资方注册表并剥离实体级 role |
| `39387af` | 补齐总 store 装配并完成最终线上迁移 |

提交号用于追溯设计演进，不应在业务代码中形成版本判断。

## 9. 哪些经验可直接复用于中文融资

中文融资应复用以下抽象和工程方法：

- `FundingClaim -> CanonicalFundingEvent -> FundingProjection` 单向链路。
- 字段级证据和 `projectionEligible`。
- 个人、机构、unknown 三态投资方类型。
- 投资方实体与事件角色分离。
- 日期精度模型和语义排序。
- 稳定事件身份、source revision 和 projection hash。
- Store/Repository 事务边界。
- Audit 先行、默认 dry-run、幂等 backfill。
- 来源驱动的结构化 AI 语义复核。
- Pending 留在审核层、不得进入正式投影。
- 兼容规则必须有计数、退出条件和明确错误。
- 全量迁移后再关闭读写兼容。

如果实现允许，融资事实模型和确定性 normalizer 应下沉为共享领域能力，中文和海外只提供来源适配、术语适配和策略配置；不要复制一套 `company/` 版本再独立演化。

## 10. 中文融资不能直接复制的部分

### 10.1 搜索 Provider

US/海外雷达使用独立英文 Bing 直连流程，并带 `ensearch=1`。中文企业搜索使用独立 Chromium Search。中文迁移不得因为复用 US 服务而改变搜索 Provider。

### 10.2 候选归档和地域规则

海外候选允许对明显抓错、非公司、实体混淆或证据不足的候选自动归档；高置信确认是中国公司时也直接归档海外候选，不能自动转交中文企业流程。

这条政策不能套到中文企业主站入库。中文融资需要自己的候选状态机、人工复核和实体合并策略。

### 10.3 公司身份与去重

中文公司常涉及：

- 中文全称、简称、品牌名和英文名。
- 集团、子公司、融资主体和运营主体差异。
- 工商主体变更。
- 同音、同名和地区前缀。

不能只用海外英文名称规范化规则。必须复用 `shared/company-name-normalizer.js` 的权威边界，并为中文融资主体关系增加来源支持的实体核验。

### 10.4 轮次、币种和金额语义

中文来源更常出现“战略融资”“Pre-A+”“数千万元”“近亿元”“累计融资”“首关/终关”和人民币、美元混合表达。需要独立的术语 normalizer 和结构化 AI schema，但仍应保留：

- 原始金额表达。
- 可比较的规范化币种/数值（只有证据足够时）。
- `transactionQualifier`。
- “本轮金额”和“累计金额”的明确区分。

禁止仅靠正则判断累计额、轮次成立或融资主体。

### 10.5 来源可信度

中文来源可能来自公司公众号、投资机构公告、工商信息、媒体转载和聚合平台。需要建立中文来源优先级和转载去重策略。海外复核 prompt、英文网页日期抽取和来源名单不能原样复用。

## 11. 推荐的中文融资迁移步骤

### Phase A：只读盘点

1. 列出中文融资所有事实副本、API、编辑入口和展示消费者。
2. 抽样统计字段冲突、无来源投资方、累计额混入本轮金额、主体错配和日期精度问题。
3. 选取不少于四类真实回归样本：正常轮次、个人投资者、累计额歧义、融资主体混淆。
4. 写中文融资 EWIP，明确范围、非目标和退出标准。

### Phase B：共享模型与中文适配

1. 评估把 US 融资事实模型提取为共享模块，而不是复制代码。
2. 保留统一 claim/event/projection contract。
3. 注入中文来源适配、轮次术语、币种金额和主体核验服务。
4. 为中文 14 个或现有核心栏目建立不缩减约束。

### Phase C：双写投影但不切读

1. 新写入同时生成 canonical bundle 和旧展示输出。
2. 页面仍读旧链路，但后台比较新旧投影。
3. 记录 drift、字段级 pending 和来源覆盖率。
4. 不允许新代码继续直接编辑融资展示副本。

### Phase D：历史回填与语义复核

1. 默认 dry-run，输出目标数、预计 claims/events/projections 和冲突样本。
2. 先回填确定性结构，再对语义字段做来源驱动 AI 复核。
3. 分批执行，先真实缺陷样本，再小批量，最后全量。
4. 每批执行后立即跑幂等和公开投影审计。

### Phase E：切换读取

1. 详情、目录、搜索、PDF、人工编辑统一读取 canonical projection。
2. 监控旧读路径命中数和 projection drift。
3. 对 pending 数据提供人工复核入口，而不是重新启用旧表格 fallback。

### Phase F：关闭兼容

只有同时满足以下条件才能关闭中文融资旧兼容：

- 所有目标公司都有当前 schema projection。
- 连续观测窗口内旧读路径命中为 0。
- Backfill dry-run `changed=0`、`drifted=0`、`failed=0`。
- 公开投影无待核验证据和投资方文本污染。
- 人工编辑、PDF、搜索和详情 smoke 全部通过。
- 有明确的版本不支持错误和回滚方案。
- GitHub main、部署清单和线上代码一致。

## 12. 不应重复的做法

- 不要把 `formattedSections` 当作历史事实数据库。
- 不要用投资方关键词黑名单代替实体证据。
- 不要为了降低 unresolved 数量而放宽来源要求。
- 不要把无来源的个人投资者强行改成机构或删除。
- 不要把事件 `role` 合并到全局投资方实体。
- 不要用通用日期解析补齐未知月日。
- 不要让 investors 一个字段阻塞整轮已核验事实。
- 不要只测领域 store，遗漏总 store、启动层或脚本装配。
- 不要先写线上再验证 dry-run。
- 不要在迁移完成前删除兼容，也不要在完成后无限保留 fallback。

## 13. 迁移完成的定义

一次融资迁移只有在以下事项全部完成后才算结束：

1. 新事实模型成为唯一写入边界。
2. 所有展示由可失效投影生成。
3. 历史数据完成确定性回填和必要的语义复核。
4. Pending 数据与正式投影严格隔离。
5. 投资方实体、类型和事件角色边界正确。
6. 幂等、结构、投影、注册表和部署审计通过。
7. 旧读写兼容已关闭并有明确错误。
8. 迁移命令、验收指标、异常和经验形成文档。

US 融资 v3 已满足上述条件。中文融资应以同样的完成定义推进，但必须先完成自己的数据盘点和领域适配设计。
