---
Status: Reference
Updated: 2026-07-30
---

# 外部搜索 P0：结果契约、基线与观察预算

## 1. 目标

P0 为公司研究、融资补搜、US/海外研究和其他公开网页研究建立可比较的
外部搜索基线。它不调整 Provider 路由、不改变候选排序、不减少搜索结果，
也不新增发布阻断。

本阶段包含四项能力：

1. 统一 `SearchQuery` 和 `SearchHit` 数据契约。
2. 统一 URL 身份，支持在抓取正文前排除已有来源。
3. 记录固定夹具基线和每次真实运行的审计基线。
4. 以 observe-only 模式累计搜索预算，超限只记录、不停止任务。

P0 是后续“先召回摘要、再筛选、最后抓全文”改造的比较基础。没有 P0
数据，不应直接调整相关性阈值或启用硬预算。

## 2. Provider 边界

P0 严格保留现有双通道：

- 中文企业搜索继续使用独立 Chromium Search。
- US/海外雷达继续使用英文 Bing 直连，并保留 `ensearch=1`。
- 两类 Provider 的配置、故障转移和查询语言不合并。

统一契约只统一结果字段，不代表统一 Provider 路由。`providerRoute` 字段用于
记录路由决策，不能用于绕过现有领域入口。

## 3. SearchQuery 契约

入口仍接受旧的 `key`、`group`、`section`、`field` 等字段。规范化后保证提供：

| 字段 | 含义 |
| --- | --- |
| `queryId` | 查询稳定标识；优先复用调用方的 `queryId/id` |
| `query` | 实际发送给 Provider 的查询文本 |
| `key` | 兼容现有搜索意图键 |
| `section` | 兼容现有目标栏目 |
| `researchGroup` | 研究计划字段组，例如 `identity`、`financing` |
| `intendedFields` | 本次查询预期补充的一个或多个字段 |
| `priority` | 研究计划优先级；未提供时为 `null` |
| `language` | 查询语言或 locale |
| `providerRoute` | 已决定的 Provider 路由标签 |

权威实现是 `crawler/external-search-contract.js`。业务模块不应再新增另一套
查询字段映射。

## 4. SearchHit 契约

搜索结果在保留原 Provider 字段的同时，增加：

| 字段 | 含义 |
| --- | --- |
| `canonicalUrl` | 去 fragment、跟踪参数并稳定排序后的 URL 身份 |
| `queryId` | 产生该结果的查询 |
| `researchGroup` | 结果所服务的研究字段组 |
| `intendedFields` | 结果预期覆盖的字段 |
| `provider` | 实际结果来源 Provider |
| `resultRank` | Provider 内原始排名 |
| `language` | 查询或结果语言 |
| `providerRoute` | 查询使用的领域路由 |
| `evidenceState` | `search_hint` 或 `fetched_source` |

`search_hint` 只表示搜索摘要线索，不能独立支持事实结论。页面存在可用
`rawText` 后才标记为 `fetched_source`；后续领域质量门仍负责实体一致性、
来源强度和具体事实证据判断。

## 5. URL 身份与提前排除

URL 身份由 `shared/search-result-url.js` 统一计算：

- 仅接受 HTTP/HTTPS。
- host 规范化。
- 删除 fragment。
- 删除 `utm_*`、`fbclid`、`gclid`、`msclkid`、`spm` 等跟踪参数。
- 对剩余查询参数排序。
- 规范化非根路径尾斜杠。

搜索调用方可传：

```js
{
  excludedUrls: ["https://example.com/already-saved"],
  currentRunUrls: ["https://example.com/already-fetched"]
}
```

排除发生在候选正文抓取之前。未传这些字段时，P0 不改变现有结果。

## 6. 观察模式 SearchBudget

`crawler/external-search-budget.js` 记录以下指标：

| 指标 | 说明 |
| --- | --- |
| `queries` | 经过归一化、去重和 query limit 后实际进入搜索的逻辑查询数 |
| `providerCalls` | 可观测到的 Provider 调用数 |
| `searchPages` | 搜索结果页请求数 |
| `recalledHits` | Provider 返回的候选数量 |
| `candidateUrls` | 进入正文水合阶段的候选数 |
| `excludedUrls` | 因已有来源或本轮已处理而提前排除的结果数 |
| `hydrationAttempts` | 正文抓取尝试数 |
| `hydratedPages` | 获得可用正文的页面数 |
| `fetchedBytes` | 获得正文的 UTF-8 字节数 |
| `fetchFailures` | 未获得可用正文的次数 |
| `providerFailures` | Provider 请求失败数 |

预算固定为 `mode=observe`。即使 `wouldBlock=true`，任务仍完整执行，结果不会
被截断。`observationBudget` 只定义公共比较阈值，`observationBudgets` 可按
`company_public_info`、`company_research`、`configured_search` 覆盖阈值，两者
都不是执行开关。

默认公司公开资料和通用检索预算为 3 个逻辑查询；公司研究允许 5 个逻辑查询，
以覆盖五个标准研究字段组。原词/别名 fallback 会额外计数，因此异常扩张仍会
产生 `wouldBlock=true`，但输入查询计划中未实际发送的项目不再制造假超限。

上层任务可以通过 `context.externalSearchBudget` 注入共享预算，使多个补搜步骤
累计到同一运行账本。若未注入，Crawler 会为单次公开搜索入口创建预算。

## 7. 运行时基线事件

每个顶层外部搜索入口结束后写入：

```text
crawler.external_search.baseline
```

事件包括：

- `scope`、`subject`、查询数和研究字段组。
- 结果页面数、规范化后的唯一 URL 数和可用正文页数。
- 正文总字节数、Provider 列表和耗时。
- 运行状态和错误摘要。
- 完整预算 `usage/limits/exceeded/wouldBlock`。

搜索成功事件中的 `providers` 只列出本次实际尝试的渠道，`resultProviders`
进一步只列出实际产出候选页面的渠道。已配置但因主渠道有结果而未执行的
WebSearch 不得出现在这两个字段中。

失败也会记录基线事件，但不会吞掉原异常。若调用方已有安全降级逻辑，仍由
原调用方保留已有材料和草稿。

基线审计自身写入失败时不得推翻已经完成的搜索结果。系统通过任务进度记录
审计失败，搜索结果继续进入原有质量门和内容保留流程。

## 8. 固定基线

`tests/fixtures/external-search-p0-baseline.json` 固定了 P0 前的两个关键行为：

1. 不同查询之间按轮询方式分配候选位置。
2. 跟踪参数和 fragment 变体视为同一 URL，同时保留首次出现的原始 URL。

P1 引入语义重排时，应同时运行：

- `legacySelectedUrls`
- `shadowSelectedUrls`

至少比较以下指标后才能切换：

- 目标字段来源覆盖率。
- 重复 URL 比例。
- 实体错配率。
- 强来源比例。
- 正文抓取次数与字节数。
- Provider 调用数、失败率和端到端延迟。

不得直接复制 Wikova 的固定相关性阈值。

## 9. 自动闭环与失败策略

P0 不改变发布质量门：

- 自动通过条件：仍由现有正文完整性、事实审计和领域质量门决定。
- 自动修复路径：搜索失败后仍沿用现有补搜、重试和定点修复流程。
- 人工介入条件：仍仅限审计不可用、严重正文问题、无法隔离的高风险冲突、
  关键证据矛盾或实体身份无法可靠确认。
- 内容保留：搜索失败、预算超限或 URL 全被排除时，不删除已有材料、草稿或
  已保存来源；事件保留失败原因和预算快照，供自动重试使用。

观察指标不得被解释成新的人工审批条件。`wouldBlock` 只是“若未来启用硬预算
会发生什么”的影子信号。
