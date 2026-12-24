---
Status: Reference
Updated: 2026-07-30
---

# 站内搜索融合排序与前后对比

## 1. 范围

本次只改 `/api/search` 使用的站内全局搜索排序，召回来源保持不变：

- 中文及通用 Wiki 条目的 Postgres 文本匹配；
- US 公司记录的内存文本匹配；
- 已有向量库召回。

中文 Chromium Search、US 英文 Bing、公司研究搜索和融资雷达均未修改。这样可以把结果
变化明确归因到站内排序，而不是搜索 Provider、抓取或模型变化。

## 2. 改造前基线

基线采集自提交 `fe526a6c22ccaaf55de3dc1ed0385cb4eeaa0e18` 的
`entry/wiki-search-service.js`。原算法把通道原始分直接放到一个列表：

- Wiki 文本结果：原始文本分 `+100`；
- US 文本结果：从 `95` 起算；
- 向量结果：保留通常在 `0–1` 范围内的相似度；
- 任一文本结果达到 `110` 时，只允许向量结果补充已经被文本命中的 Entry。

这导致文本、US 和向量分数不可比较，也把“标题查到 A，同时语义发现 B”的 B 直接删除。

当前本地数据库 schema 落后于代码，服务启动层要求先执行迁移。数据库迁移会改变外部
状态，不属于本次排序改造范围，因此没有擅自迁移或把真实正文写入仓库。可提交基线使用
无敏感数据的固定语料，由
`tests/fixtures/wiki-search-ranking-benchmark.json` 保存，包含旧结果、原始通道结果和
期望的新顺序。

## 3. 新排序

`shared/reciprocal-rank-fusion.js` 是共享 RRF 实现；QA 上下文融合和站内搜索复用同一
实现。每个通道只提供自己的相对名次，不再跨通道比较原始分：

```text
RRF(item) = Σ 1 / (60 + rank_in_channel)
```

同一 Wiki Entry、US Company 或 Source 使用稳定命名空间键去重。一个结果同时被多个
通道召回时，分数会累加；一个通道里的重复 chunk 只计一次。原始检索分保存在
`retrievalScore`，融合结果同时返回：

- `rrfScore`：用于最终排序；
- `rrfRanks`：结果在各通道中的名次；
- `retrievalMethods`：命中的通道；
- `rrfMatchCount`：命中通道数；
- `scoreKind=rrf`：防止前端把 RRF 分误显示成相似度百分比。

精确标题或别名命中额外增加一次 `1 / 61`。这是一项确定性导航加权：用户输入完整公司
名时，精确结果不会被宽泛语义结果挤走；部分标题命中不享受该加权。

## 4. 前后结果

运行：

```bash
npm run eval:wiki-search
```

结果：

| Case | 改造前 | 改造后 | 变化 |
| --- | --- | --- | --- |
| `exact-title-plus-semantic-only` | Acme → Acme Health | Acme → Acme Health → Robotics Research | 精确标题仍为第 1；语义独有结果从 0 条恢复为 1 条 |
| `cross-channel-consensus` | Alpha Cloud → Beta Compute → Gamma Systems | Beta Compute → Alpha Cloud → Gamma Systems | 全文与向量共同命中的 Beta 从第 2 升至第 1 |

这两个 Case 分别保护两个核心目标：

1. `semantic-only recall@5` 从 `0/1` 提升为 `1/1`；
2. 跨通道共识目标排名从 `2` 提升为 `1`；
3. 精确标题排名保持 `1`；
4. 没有增加网络、模型或数据库调用。

这些数字是确定性回归样本，不代表真实生产语料的整体相关性结论。生产收益仍需在当前
数据库完成既有迁移后，用真实常用查询做只读快照和人工相关性标注。

## 5. 风险控制

- 向量服务失败时继续自动降级为文本与 US 搜索。
- 各通道仍受原有 `limit` 限制，RRF 不扩大抓取或模型预算。
- 精确标题加权保护实体导航场景。
- 审计事件增加 `ranking=rrf` 和实际参与的 `channels`，便于定位结果变化。
- 前端显示“融合分”，不把 RRF 伪装成概率或余弦相似度。
- 固定基准进入 `npm test`，后续排序改动不能静默丢失语义独有结果或共识提升。

主要剩余风险是向量通道可能带回主题相近但不可回答的结果。当前选择保留而不是硬过滤，
因为搜索页允许用户判断，且错误排除相关条目的损失更难恢复。如果真实查询验证显示噪声
明显，再基于标注集增加候选覆盖判断；不能重新使用不可解释的固定原始分阈值。

## 6. 验收与上线前检查

提交前：

1. `npm run eval:wiki-search`
2. `node --test tests/wiki-search*.test.js tests/shared-reciprocal-rank-fusion.test.js tests/qa-context-rank-fusion.test.js tests/global-search-view.test.js`
3. `npm run check`

上线前还需在环境所有者完成既有 Postgres schema 迁移后，记录一组常用公司名、业务问题
和中英文混合查询的真实结果。对比至少观察：精确标题 Top 1、Top 5 相关条目覆盖、无点击
结果率、向量独有结果保留率及搜索错误率。本次提交不执行数据库迁移或生产部署。
