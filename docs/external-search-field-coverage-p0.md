---
Status: Reference
Updated: 2026-07-30
---

# 外部搜索 P0：公司字段证据缺口闭环

## 1. 目标与边界

本阶段把中文公司入库的补充研究从“正文命中关键词、抓到固定页数”升级为
“国内 16 个核心栏目证据缺口驱动”。它建立在
`external-search-p0-observability.md` 的统一查询契约和观察基线之上。

本阶段不改变 Provider 边界：

- 中文公司仍使用 Chromium Search。
- US/海外雷达仍使用独立英文 Bing 直连。
- 不新增搜索引擎，不合并两套 Provider 配置。
- 不改变发布质量门，不新增固定人工审核节点。

## 2. 核心字段覆盖模型

权威字段列表来自 `shared/company-detail-section-order.js`：

1. 公司简介
2. 公司定位
3. 投资领域
4. CEO
5. 创始团队
6. 核心业务
7. 产品与服务
8. 经营进展
9. 商业模式
10. 本轮融资
11. 融资历史
12. 财务与经营数据
13. 风险与问题
14. 观点

每个字段统一使用以下状态：

| 状态 | 含义 |
| --- | --- |
| `missing` | 没有结构化字段值，也没有字段证据 |
| `weak` | 有字段值但没有可核验证据，或只有单一/较弱来源 |
| `sufficient` | 有一手来源，或已有足够的独立强来源 |
| `conflicted` | 来源之间存在需要消解的事实冲突 |

确定性覆盖评估只读取：

1. 已有语义覆盖结果 `researchCoverage/researchPlan.coverage`。
2. 已有 `fieldEvidence`。
3. 已有结构化 `sections/companyIntro/companyIntroData`。

原始正文中的关键词数量不再具有“字段充分”的判定权。原始正文的语义覆盖
由 AI 以结构化 JSON 评估；模型不可用时，系统保守地把无字段证据的内容标为
`missing/weak`，不会用正则伪造完整度。

权威实现：

- `company/research/company-research-field-coverage-service.js`
- `company/research/company-research-plan-service.js`

## 3. 缺口查询调度

查询按七个字段组调度：

| 字段组 | 目标字段 |
| --- | --- |
| 概览与定位 | 公司简介、公司定位、投资领域 |
| 产品与业务 | 核心业务、产品与服务、商业模式 |
| 团队 | CEO、创始团队 |
| 本轮融资 | 本轮融资 |
| 融资历史 | 融资历史 |
| 财务与经营 | 财务与经营数据、经营进展 |
| 风险与观点 | 风险与问题、观点 |

已达到 `sufficient` 的字段从 `intendedFields` 中移除；当组内所有字段都充分时，
整组不再生成查询。高优先级的公司身份、核心业务和团队字段优先进入搜索批次。

每条查询继续携带统一外部搜索契约中的：

- `queryId`
- `researchGroup`
- `intendedFields`
- `priority`

语料库命中必须覆盖当前批次的查询意图，才允许完全跳过外部搜索。已有语料只
覆盖部分字段组时，系统保留语料结果并继续补搜未覆盖组。

## 4. 自动研究循环

`ai/research-agent-service.js` 默认执行最多两轮，每轮最多三条缺口查询：

```text
结构化覆盖评估
  -> 选择最高优先级缺口查询
  -> 语料复用 / 外部搜索 / 正文抓取
  -> 合并新来源正文
  -> 重新评估14字段覆盖
  -> 自动停止或进入下一轮
```

可通过启动层环境值调整：

- `RESEARCH_AGENT_MAX_ROUNDS`：1–3，默认 2。
- `RESEARCH_AGENT_QUERIES_PER_ROUND`：1–5，默认 3。

同一运行已经获得的 URL 会写入 `currentRunUrls`，下一轮在正文抓取前排除，
避免重复搜索和重复水合。

自动停止原因：

| `stopReason` | 条件 |
| --- | --- |
| `coverage_sufficient` | 国内 16 个核心栏目均为 `sufficient` |
| `no_new_gap_queries` | 仍有缺口，但没有新的、未执行过的查询 |
| `no_new_sources` | 本轮没有获得新的可用正文来源 |
| `search_round_budget_exhausted` | 达到最大搜索轮数 |

达到轮次预算不是人工审核条件。系统继续使用已经获得的材料生成可见草稿，并由
现有事实审计、定点修复和发布质量门完成后续闭环。

## 5. AI 覆盖评估约束

模型必须输出完整字段覆盖和定向查询，不生成最终正文。以下规则是硬约束：

- 搜索标题、搜索摘要、关键词命中和系统占位文本不能标记为 `sufficient`。
- CEO 必须存在姓名和 CEO/首席执行官原始身份。
- 创始团队必须存在姓名和创始人/联合创始人原始身份。
- 来源互相矛盾时使用 `conflicted`，并生成用于消解冲突的查询。
- 只为 `missing/weak/conflicted` 字段生成查询。
- 查询必须包含公司名或简称，并明确填写 `intendedFields`。

模型不可用、HTTP 失败或 JSON 不合法时，回退到确定性的结构化覆盖计划；
失败不会删除已有来源、材料或草稿。

## 6. 观测与比较

每轮写入：

```text
research.coverage.observed
```

记录覆盖摘要、可行动字段、查询目标字段和查询数量。研究结束写入：

```text
research.search.completed
```

记录自动停止原因、轮数、来源数量和最终可观测覆盖摘要。

`crawler.external_search.baseline` 增加：

- `intendedFields`
- `hydratedIntendedFields`
- `uncoveredIntendedFields`
- `intendedFieldCoverageRate`

这些指标用于和改造前的页数型基线比较，不直接成为发布阻断。

## 7. 自动闭环和人工介入

- 自动通过：正文完整、发布质量门通过，且不存在仍生效的 critical/high
  事实阻断时继续自动发布。
- 自动修复：字段 `missing/weak/conflicted` 时优先定向补搜；补搜失败后保留
  现有内容和可重试状态。
- 人工介入：仅限实体身份无法可靠判定、关键证据矛盾无法隔离、严重高风险事实
  冲突或审计服务不可用等既有条件。
- 内容保留：任何覆盖不足、模型失败、Provider 失败或预算耗尽都不得丢弃已经
  获得的来源、正文或草稿。

## 8. 验证

对应测试覆盖：

- `tests/company-research-field-coverage-service.test.js`
- `tests/company-research-plan-service.test.js`
- `tests/research-agent-service.test.js`
- `tests/crawler-service-corpus-reuse.test.js`
- `tests/external-search-p0-integration.test.js`

提交前必须通过 `npm run check:syntax`、`npm run lint` 和 `npm test`。
