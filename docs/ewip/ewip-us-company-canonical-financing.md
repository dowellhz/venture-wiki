---
Author: "@codex"
Created: 2026-07-13
Updated: 2026-07-13
Status: Reference
---

# EWIP: US 公司融资事实与可失效投影

## 动机

US 公司融资信息目前同时存在于顶层字段、`fundingEvents`、`companyIntroData.financing`、`sections` 和 `formattedSections`。这些副本没有来源修订号，也没有统一优先级。详情构建会保留既有 `formattedSections`，导致旧的 AI 表格可以覆盖更新、更可靠的融资事件；人工编辑接口还允许直接修改展示副本，使版本记录混合事实变化与格式变化。

Quaise Energy 已暴露该缺陷：结构化融资事件中的轮次、金额和投资方正确，但旧融资历史表把新闻措辞“扩大”“首次关闭”写进投资方列。继续增加 prompt、关键词黑名单或质量门只能拦截部分症状，不能消除多份可写数据之间的漂移。

## 方案

建立单向数据流：

`FundingClaim -> CanonicalFundingEvent -> FundingProjection`

- `FundingClaim` 保存来源级字段主张，包括日期、轮次、金额、投资方实体、估值、资金用途、来源引用、置信度和状态。投资方实体允许机构、个人投资者和待确认类型，但必须有来源明确支持其参与投资。AI 与旧数据迁移只产生 claim，不直接产生最终表格。
- 归并服务按融资事件身份聚合 claim，并逐字段选择权威值，生成 `CanonicalFundingEvent`。来源级差异保留在 claim 中，不靠字符串覆盖丢失。
- 投影服务从 canonical events 同时生成“本轮融资”“融资历史”的结构化表格与 Markdown，并记录 `schemaVersion`、`sourceRevision`、`sourceHash`。任何事实变化都会产生新投影，旧 `formattedSections` 不再具有融资字段覆盖权。
- US 公司记录在迁移期继续返回 `sections` 和 `formattedSections` 以兼容前端、PDF 与搜索，但它们是投影输出。融资编辑只修改结构化 `fundingEvents`，不接受直接写融资展示副本。
- Postgres 新增融资 claims、canonical events 和 projections 表；写入通过独立 store 和统一事务完成。详情统一使用持久化 canonical bundle，完成切换后只接受 v3 投影。
- 提供幂等回填命令，把历史 `fundingEvents` 转成 claims/canonical/projection。线上迁移完成后，运行时不再从旧融资表格反向生成事实；仅有旧展示副本的记录会明确报版本不支持，禁止静默误读。
- v3 投影统一把可解析的中英文日期保存为 ISO 精度值，并单独保留年/月/日或年初/年中/年末精度；最新轮次使用日期语义排序，不再对展示字符串排序。
- canonical event 保存逐字段证据状态。历史迁移或语义复核明确标记为 `pending/unresolved` 的字段继续保留在事实审核层，但不能进入正式融资投影；上游已经确认的结构化事实保持兼容。
- 投资方证据不完整时只把 investors claim 降为 `pending`，不得连带隐藏已核验的日期、轮次和金额；模型会先统一重试一次，仍不完整才执行字段级隔离。
- 历史投资方使用 `review-us-company-funding-history.js` 基于抓取到的原始来源和结构化模型复核。模型必须返回可在来源正文中验证的事件、参与及类型证据；未命名群体不能成为投资方实体，无法核验的类型保持 `unknown`。
- 复核日期必须同时返回来源中的精确日期片段，规范化值与来源精度必须一致；年份不得通过通用日期解析被扩成 1 月 1 日，也不得凭空补月或日。

迁移分四步：

1. 写入新事实模型并保留旧 API 投影。
2. 历史回填并对比 canonical 与旧表格。
3. 详情、目录、PDF 和编辑统一读取 canonical 投影。
4. 观测稳定后移除融资字段对旧 `formattedSections` 的写入能力；其他栏目另行迁移，不在本 EWIP 中扩大范围。

## 影响范围

- `us-company/funding/`：claim 模型、归并、投影和编排服务。
- `us-company/profile-*`、`us-company/detail-service.js`、`us-company/routes.js`、`us-company/ingest-service.js`：构建、读取、编辑和发布链路。
- `storage/postgres/`、`sql/postgres-us-company.sql`：融资事实与投影持久化。
- `scripts/`：历史回填命令。
- `tests/`：Quaise Energy 回归、归并、投影失效、存储和编辑边界。

## 验收标准

- [x] Quaise Energy 的融资历史由 canonical events 生成，投资方不再出现“扩大”“首次关闭”。
- [x] 当 `fundingEvents` 与旧 `formattedSections` 冲突时，投影只使用 canonical events。
- [x] canonical event 的任一事实字段变化都会改变 `sourceRevision/sourceHash` 并重建 Markdown 与结构化投影。
- [x] 人工编辑接口不能直接写“本轮融资”“融资历史”的 `formattedSections`，结构化融资编辑仍可用。
- [x] 新发布和历史回填均能幂等写入 claims、events、projections。
- [x] 机构与个人投资者均可进入 canonical event，并以 `organization/person/unknown` 保存实体类型；交易限定词不能作为投资者实体。
- [x] 中英文融资日期规范为统一精度值，混合格式不会再导致“本轮融资”选错。
- [x] 无来源 pending 字段不进入正式投影，仍保留在 claim 层供后续复核。
- [x] 历史投资方语义复核只接受来源正文支持的命名实体、参与关系和实体类型，并记录应用审计。
- [x] 线上融资事实全部为 v3 后关闭 v1/v2 运行时兼容，旧投影读写均明确失败。
- [x] 14 个 US 公司核心栏目保持不变，详情、目录和 PDF 兼容现有输出。
- [x] `npm run check:syntax`、相关单测、`npm run lint` 和 `npm test` 通过。

## Review 意见

- @codex: 不采用投资方关键词黑名单；根因是权威数据边界缺失，方案收敛到来源材料、结构化 AI 输出、事实模型与派生投影。
- @codex: 2026-07-13 完成实现；本地语法、lint 与全量测试 2903/2903 通过。
- @codex: 线上完成 90/90 条 US 公司 v3 迁移与来源刷新，持久化 559 条 claims、143 条 canonical events 和 90 条投影；复核结果为 57 个接受、31 个修正、55 个未决、0 个失败，幂等校验为 `changed=0`、`drifted=0`、`failed=0`。未决字段只留在审核层，公开 88 轮投影不包含可疑投资方文本；Quaise Energy 保持四轮融资，Anthropic H 轮日期校正为 2026-05-28。
- @codex: 允许有来源支持的个人/天使投资者，不再把“防止交易措辞污染”误实现为“仅允许机构”；历史无类型实体迁移为 `unknown`，禁止按姓名规则猜测类型。
- @codex: v3 增加日期精度、字段级投影资格和历史语义复核，修复混合日期排序、无来源字段展示和投资方整句污染。
