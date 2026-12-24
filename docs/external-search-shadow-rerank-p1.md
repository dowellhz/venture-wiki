---
Status: Reference
Updated: 2026-07-31
---

# 外部搜索 P1：历史来源去重与 Shadow Rerank

## 1. 背景与目标

P0 已统一外部搜索契约、URL 身份和观察预算，但调用方仍需手工传入
`excludedUrls`，而相关性排序仍只能通过固定夹具判断。P1 解决两个低风险问题：

1. 公司研究自动从已有结构化材料提取来源 URL，在正文抓取前排除重复来源。
2. 用现有 BGE Reranker 计算影子排序并记录新旧差异，但不改变实际候选、
   正文抓取、内容生成或发布结果。

这两项能力借鉴了 Wikova 的“检索候选与最终排序分层”思路，但没有复制固定
相关性阈值，也没有把模型排序直接接入生产选择。是否切换必须由本系统的真实
运行数据决定。

## 2. 保持不变的边界

- 中文企业仍走独立 Chromium Search。
- US/海外雷达仍走英文 Bing 直连并使用 `ensearch=1`。
- Provider 已有结果时的 failover 规则不变；Shadow Rerank 不触发 WebSearch。
- 实际进入正文抓取的仍是 legacy selection。
- 搜索失败、Reranker 失败和审计失败都不能删除已有材料或阻止原流程继续。
- 搜索观测不新增人工审核节点，也不改变公司或 US 公司发布质量门。

因此，这一阶段可以独立回滚，不会改变 Chromium、Bing、Brave 或 WebSearch
之间的路由关系。

## 3. 处理流程

```text
已有材料
  └─ 提取并规范化历史来源 URL
       └─ Provider 召回
            └─ 去噪、URL 去重、排除历史来源
                 ├─ Legacy selection ──> 正文抓取 ──> 原有生成与发布流程
                 └─ Shadow Rerank ─────> 只写新旧排序对比审计
```

`crawler/external-search-candidate-selection-service.js` 是候选选择的统一边界。
它复用现有 URL 有效性检查、Provider 噪声过滤、canonical URL 去重和按查询
多样化逻辑。不要在新的搜索入口复制这组规则。

## 4. 历史来源自动排除

`company/research/company-research-source-scope-service.js` 在研究开始前递归读取
结构化材料，只接受以下明确的 URL 字段：

- `canonicalUrl`
- `href`
- `originalPath`
- `originalUrl`
- `sourcePath`
- `sourceUrl`
- `url`

候选值必须通过统一的 `canonicalizeSearchResultUrl()`；本地路径、任意正文中
出现的 URL 文本和非 HTTP/HTTPS 值不会被当作已保存来源。服务同时合并调用方
显式传入的 `context.excludedUrls`，去重后最多保留 500 个 URL。

研究的多个搜索轮次继续通过 `currentRunUrls` 排除本轮已处理页面。因此：

- `excludedUrls` 表示任务开始前已经存在的来源。
- `currentRunUrls` 表示当前任务内已经抓取或消费的来源。

两者都在正文水合之前生效，不会制造重复网络请求。

## 5. Shadow Rerank

### 5.1 输入

Shadow Rerank 只处理已通过 legacy 过滤的候选，并只向 Reranker 发送：

- 研究主体；
- 查询文本和目标字段；
- 搜索结果标题、URL、摘要或 snippet。

它不发送已经抓取的完整网页正文。这样既控制模型开销，也保证影子计算位于
“召回之后、正文抓取之前”的候选选择阶段。

### 5.2 输出

每次有效影子计算记录：

```text
crawler.external_search.shadow_rerank
```

主要字段如下：

| 字段 | 含义 |
| --- | --- |
| `scope` | `company_public_info`、`company_research`、`configured_search` 等入口 |
| `status` | `live`、`cache` 或 `failed` |
| `candidateCount` | 参与影子计算的候选数 |
| `selectedCount` | 实际 legacy selection 数量 |
| `legacySelectedUrls` | 当前生产逻辑选择的 URL 顺序 |
| `shadowSelectedUrls` | Reranker 分数加查询多样化后的 URL 顺序 |
| `overlapCount/overlapRate` | 两种选择的 URL 重合情况 |
| `changedPositions` | 相同位置上 URL 不一致的数量 |
| `scoreSummary` | 本轮分数最小值、最大值和平均值 |
| `cacheHits/cacheMisses` | Reranker 分数缓存情况 |
| `failureReason` | 影子计算失败原因；成功时为空 |
| `elapsedMs` | 影子计算耗时 |

线上默认不等待影子计算结束；测试或诊断可以传
`context.waitForShadowRerank=true`，用于确定性读取审计结果。无论是否等待，
`selection.pages` 都不会被影子结果覆盖。

### 5.3 失败语义

- Reranker 未启用或候选不足两个：跳过，不写无意义对比。
- 模型进程超时、输出非法或临时不可用：本次 `status=failed`，影子选择视为
  legacy selection，实际搜索结果继续执行。
- 首次模型冷启动超过 Shadow 超时时，只让当前请求降级，不终止正在加载的
  常驻模型进程；同一服务实例的后续轮次可在模型就绪后自动恢复。
- 单次失败不会永久关闭 Reranker；后续调用会自动重试。
- 审计写入失败：不影响搜索结果，也不向上抛出影子异常。

## 6. Reranker 缓存

Reranker 分数以以下组合的 SHA-256 为键：

```text
model + query + document
```

缓存使用共享 `Cache` 抽象，默认参数：

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `RERANKER_CACHE_TTL_MS` | 30 天 | 单个分数有效期 |
| `RERANKER_CACHE_MAX_ENTRIES` | 5000 | 单进程最大条目数 |
| `RERANKER_TIMEOUT_MS` | 30000 ms | 通用 Reranker 调用超时 |
| `EXTERNAL_SEARCH_SHADOW_RERANK_TIMEOUT_MS` | 5000 ms | 搜索影子调用超时 |
| `EXTERNAL_SEARCH_SHADOW_RERANK_ENABLED` | `1` | 搜索影子开关 |

影子开关开启不代表模型一定运行；只有
`RERANKER_ENABLED=1` 或 `BGE_RERANKER_ENABLED=1` 且候选充足时才执行。
服务进程和 ingest worker 都让搜索与既有 RAG 使用同一个进程内 Reranker
实例，因此相同输入可复用缓存。

Reranker 通过 `scripts/bge-rerank.py --serve` 以 JSON Lines 协议复用一个
Python 模型进程，而不是每次评分都重新加载 BGE 权重。Node 客户端按请求 ID
匹配并发响应；某个请求超时或取消时只清理该请求，模型进程继续运行。进程异常
退出会让当时所有请求安全降级，下一次调用再自动拉起新进程。

## 7. 如何评估是否切换

不能只看 `changedPositions`，也不能照搬其他项目的单一分数阈值。应按
`scope` 分组，在一段稳定样本期内把影子 URL 对应到后续抓取和质量结果，至少
比较：

1. 实体错配率，尤其是同名公司。
2. 14 个公司核心栏目和融资目标字段的证据覆盖率。
3. 官网、监管披露、公司公告、主流媒体等强来源比例。
4. 重复来源率和无正文页面比例。
5. 正文抓取次数、抓取字节数、失败率和端到端延迟。
6. 中文 Chromium 与 US Bing 两条路线各自的结果，禁止合并样本得出结论。

只有 Shadow 在质量指标上稳定优于 legacy，且延迟和失败率可接受，才进入下一
阶段灰度。下一阶段也应先按 scope 配置小比例切流，并保留 legacy 回退；本 P1
不包含该切换。

## 8. 自动闭环与内容保留

- 自动通过条件：仍由既有正文完整性、事实审计和领域质量门决定。
- 自动修复路径：搜索或 Reranker 临时失败后自动沿用 legacy 结果，后续调用
  自动重试；公司研究仍按栏目缺口继续补搜。
- 人工介入条件：仅沿用实体无法可靠判断、关键证据矛盾、无法隔离的高风险
  事实冲突等现有条件；影子排序差异本身不是人工审核理由。
- 内容保留：任何影子失败都保留搜索结果、已有来源、已生成正文和草稿；
  若主搜索失败，也继续执行现有的材料保留与可重试策略。

## 9. 验证

相关单元和回归测试覆盖：

- 结构化材料 URL 的规范化、合并、循环引用和数量上限。
- 相同 `(model, query, document)` 的缓存命中。
- 多次请求复用同一 Reranker 进程，单次超时后仍可在同一进程恢复。
- Reranker 单次失败后下一次自动恢复。
- 影子顺序发生变化时 legacy selection 不变。
- Reranker 和审计异常不影响搜索结果。
- Chromium 公司搜索、US Bing 直连、历史 URL 排除和观察预算兼容性。
