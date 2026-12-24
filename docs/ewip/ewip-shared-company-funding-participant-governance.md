---
Author: "@codex"
Created: 2026-07-27
Updated: 2026-07-27
Status: InProgress
---

# EWIP: 共享公司融资参与方语义治理

## 动机

2026-07-27 检查中文公司条目 RevComm 时发现，融资历史把“第一次关闭”
和“第二次关闭”写成了投资方。生产数据还同时存在以下问题：

- “第一次关闭”“第二次关闭”实际是交易关闭阶段，不是投资实体。
- 同一笔 B 轮融资被拆成“无真实投资方的一行”和“真实参与方的一行”。
- 股权投资者与债务融资提供方混在同一个 `investors` 字段。
- 污染已经进入 `fundingClaims`、`canonicalFundingEvents`、融资表格和
  公司简介，不是单纯的前端展示错误。
- 现有规范化器主要处理字符串格式，没有验证候选项是否为真实参与实体；
  质量评分还会奖励“非空投资方”，使错误值更容易进入权威事实。

US 公司融资已经建立
`FundingClaim -> CanonicalFundingEvent -> FundingProjection`，共享公司
档案 V2 也已复用该事实流。本需求不再新增一套融资实现，而是在共享融资
领域补齐参与方语义、事件证据归属和自动修复门禁，让中文与海外公司共同
受益。

继续增加“第一次关闭”等关键词黑名单只能修复已知措辞，无法识别新的
交易阶段、顾问、贷款机构、承销机构或新闻描述。本需求必须以来源材料和
结构化 AI 判断为主，确定性逻辑只负责 schema 校验、格式规范、归并和投影。

## 目标

- 明确区分交易阶段、股权投资者、债务融资提供方和其他交易参与者。
- 每个参与方及融资字段绑定本事件自己的来源证据，不再继承全局来源。
- 未核验的参与方保留为待复核 claim，不进入正式 canonical 投影。
- 通过定点 AI 复核、字段级隔离、事件归并和投影重建形成自动闭环。
- 修复失败时保留已经核验的轮次、金额、日期和正文，不因单个参与方异常
  丢弃整笔融资或阻断整家公司。
- 提供历史数据 dry-run 审计和有界回填，优先清理伪投资方、重复事件及
  股权/债务混写。

## 非目标

- 不用机构名称白名单或关键词黑名单替代实体语义判断。
- 不要求所有参与方都是机构；有来源支持的个人投资者仍可进入正式事实。
- 不因参与方字段待核验而隐藏已经核验的轮次、金额或日期。
- 不把中文和海外公司存储合并，也不改变海外候选归档规则。
- 不新增固定人工审批节点；人工介入只处理无法自动消除的高风险歧义。
- 不直接编辑 `sections`、`formattedSections` 或公司简介来掩盖权威事实污染。

## 领域契约

共享 `CanonicalFundingEvent` 扩展为：

```js
{
  round: null,
  amount: null,
  date: null,
  transactionQualifier: null,
  equityInvestors: [],
  debtProviders: [],
  otherParticipants: [],
  valuation: null,
  useOfFunds: null,
  fieldEvidence: {},
  reviewStatus: "verified|partial|pending|conflict"
}
```

参与方 claim 至少包含：

```js
{
  name: "",
  participantType: "organization|person|unknown",
  financingRole: "equity_investor|debt_provider|other",
  confidence: 0,
  sourceRefs: [],
  evidenceText: "",
  status: "accepted|pending|rejected"
}
```

兼容期继续读取旧 `investors`，但新写入不再把它作为权威字段。兼容投影可
按现有界面需要合成参与方显示，事实层必须保留股权与债务的区别。

`transactionQualifier` 用于保存“首次关闭”“第二次关闭”“追加关闭”等
事件阶段，禁止投影到任一参与方列表。

## 方案

### 1. 结构化 AI 抽取与参与方复核

融资抽取模型按事件返回轮次、金额、日期、交易阶段、股权投资者、债务
提供方、其他参与者和逐字段证据。每个参与方同时返回：

- 是否为来源明确命名的实体；
- 在该融资事件中的角色；
- 支持该角色的原文证据；
- 置信度和无法确认的原因。

模型输出通过统一 schema 校验。模型不可用或输出不完整时使用 Result/Retry
进行有限重试；仍无法确认的参与方进入 `pending`，不能靠字符串非空自动
升级为 accepted。

参与方复核通过依赖注入的共享服务提供，不在 adapter、projector 或 store
中创建模型客户端。可按“规范化名称 + 来源指纹”使用统一 Cache 抽象缓存
复核结果，避免同一来源反复调用模型。

### 2. 事件级证据归属与归并

每个 claim 只能携带直接支持该事件和字段的 `sourceRefs`。禁止把公司级
`fieldEvidence` 或全部来源复制到所有融资事件。

事件归并综合日期、轮次、金额、交易阶段和证据重合度：

- 同一轮次、金额、日期和交易阶段的重复记录归并为一个 canonical event。
- 同轮不同关闭阶段保留为独立事件，例如 A 轮首次关闭与第二次关闭。
- 信息较完整的 claim 不因稀疏重复 claim 而被降级。
- 股权与债务参与方分别归并，名称相同但角色冲突时保留 conflict。

归并、复核、投影和持久化通过显式 Pipeline 编排；状态变更由领域状态函数
统一处理，store 只负责 SQL 和事务。

### 3. 自动质量门与修复闭环

自动通过条件：

- 事件 schema 有效；
- 正式参与方均完成实体与角色复核；
- 正式字段具有事件级来源证据；
- 不存在未隔离的 high/critical 参与方冲突；
- canonical event 与融资投影的 revision 一致。

自动修复路径：

```text
质量审计
  → 定位异常事件和字段
  → 重新读取已有来源
  → 定点结构化 AI 复核
  → 移动交易阶段
  → 拆分股权与债务参与方
  → 归并重复事件
  → 重建融资表格、公司简介和 claims 投影
  → 记录版本、审计与结果
```

自动修复失败时：

- 保留原始 claim、来源、候选修复结果和失败原因；
- 清空或隔离不能确认的参与方正式投影；
- 保留已核验的日期、轮次、金额和其他正文；
- 标记字段级 `pending/conflict` 并安排有限重试；
- 只有实体身份无法可靠判定或关键证据持续矛盾时才进入人工复核。

普通 `pending`、medium/low warning 不阻止公司自动发布，也不归档公司。

### 4. 历史审计与回填

新增默认 dry-run 的有界审计/回填命令，至少检测：

- 交易阶段、新闻措辞或完整句子进入参与方字段；
- 同一融资事件重复；
- 股权投资者与债务提供方混写；
- 参与方缺少事件级来源；
- canonical facts 与展示投影 revision 不一致。

检测结果进入统一审计，不直接靠检测规则修改语义事实。需要语义修复的
记录调用同一 AI 复核服务。执行模式要求明确的公司范围、写前版本、幂等
写入和逐条结果；不得提供无边界的一键全库覆盖入口。

首个生产回归对象为 RevComm：

- 从参与方中移除“第一次关闭”“第二次关闭”；
- 将其保存为对应事件的 `transactionQualifier`；
- 合并重复的 B 轮 33.5 亿日元事件；
- 根据官方来源区分五个股权投资方和两个债务融资提供方；
- 重建 `fundingClaims`、`canonicalFundingEvents`、融资历史、本轮融资和
  公司简介；
- 保留来源、版本、审计记录和修复前快照。

## 影响范围

- `shared-company/funding/`：领域模型、参与方复核、归并、质量门和投影。
- `shared-company/company-financing-data-service.js`：兼容读取和投影入口。
- `company/company-funding-adapter.js`：中文公司融资 claim 接入。
- `company/`、`us-company/`：仅保留领域 adapter，不复制语义实现。
- `ai/`：结构化融资事件与参与方 review schema、追踪和重试。
- `entry/`：融资字段级修复计划、版本和自动发布后的重建。
- `storage/postgres/`、`sql/`：如现有 JSON 结构不足，再增加兼容迁移。
- `scripts/`：历史 dry-run 审计和有界回填命令。
- `tests/`：领域、管道、回填、投影、兼容和 RevComm 回归测试。

## 分阶段实施

1. 固化 RevComm fixture、领域契约和失败分类，不修改生产数据。
2. 扩展共享 claim/event 模型及兼容投影，保留旧 `investors` 读取。
3. 接入结构化 AI 参与方复核和事件级证据，建立自动质量门。
4. 改造事件归并和 Profile V2 投影，完成 shadow drift 验证。
5. 上线默认 dry-run 的历史审计，评估污染规模和模型成本。
6. 对 RevComm 执行单条 canary，验证版本、幂等性和展示结果。
7. 按有界批次修复其他历史记录；稳定后停止旧 `investors` 权威写入。

## 验收标准

- [x] “首次/第一次/第二次关闭”等交易阶段不会成为投资方实体。
- [x] 股权投资者和债务融资提供方在事实层独立保存。
- [x] 每个正式参与方都有本事件的来源和角色证据。
- [x] 未核验参与方仅留在 claim/review 层，不进入正式投影。
- [x] 稀疏重复 claim 不会生成重复 canonical event。
- [ ] RevComm 的 A 轮关闭阶段、B 轮事件和参与方按官方来源正确重建。
- [ ] 修复失败保留原正文、来源、版本及可重试入口，不归档公司。
- [x] 历史工具默认 dry-run、要求有界 execute、幂等且逐条可审计。
- [x] 中文和海外公司复用同一共享融资语义实现。
- [ ] 新模块符合依赖注入、Result/Retry、Pipeline、统一审计和 Cache 约束。
- [x] 单元测试不访问真实网络、数据库或模型，RevComm fixture 覆盖回归。
- [ ] `npm run check:syntax`、`npm run lint`、`npm test` 和相关数据 dry-run
  全部通过。

## Review 意见

- @codex 2026-07-27：不采用继续增加 AI 调用次数或交易措辞黑名单的方案；
  根因是 AI 判断没有进入参与方事实边界，且现有归并和质量评分信任了非空
  字符串。方案收敛到共享领域契约、事件级证据、结构化 AI 定点复核和
  字段级自动隔离。
- @codex 2026-07-27：本次仅记录未来开发需求，尚未修改代码、生产配置或
  RevComm 数据。
- @user 2026-07-27：确认开始开发。
- @codex 2026-07-27：实施从现有共享 canonical funding 继续演进，不新建
  中外分叉；旧 `investors` 仅作为迁移兼容输入，新事实按参与角色保存。

## 实施记录

- 2026-07-27：共享融资 claim、canonical event 和 projection 已增加
  `transactionQualifier`、`equityInvestors`、`debtProviders` 和
  `otherParticipants`。旧 `investors` 仅保留为股权投资方兼容镜像，projection
  schema 保持 v3 以避免线上旧记录被拒读，revision 会随新字段自动变化。
- 2026-07-27：历史融资复核从 US 专用目录提升到 `shared-company/funding/`，
  模型必须给出事件原文、参与原文和角色；确定性校验只接受来源中存在的
  精确证据，未核验参与方保持 pending。
- 2026-07-27：中文公司新增默认 dry-run 的
  `company:review-funding-participants`。execute 必须指定公司，单批最多
  20 个，写前建版本并记录统一审计。
- 2026-07-27：RevComm fixture 已验证 closing 阶段不会进入参与方，股权
  投资方和银行债务资金方分别投影；尚未执行生产 canary 或修改生产数据。
- 2026-07-27：同时修复入库目录分类结果被旧全量状态覆盖的问题；分类改为
  最终正文完成后执行，失败进入持久化有界重试，Postgres 同步保护较新版本、
  分类和版本指针。
