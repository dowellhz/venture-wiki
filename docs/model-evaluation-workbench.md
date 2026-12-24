---
Status: Reference
Updated: 2026-07-31
---

# 模型评测工作台

## 目标

模型评测工作台把固定案例、重复运行、质量得分、输出稳定性、Token 和工具调用统计放进同一份报告。它只负责评测和比较，不参与入库、发布、修复或生产数据写入。

默认套件完全离线，复用现有的内容质量、站内搜索排序和法律问答 golden fixtures：

```bash
npm run eval:model
npm run eval:model -- --repeat 3
```

可用套件：

- `content-quality`：公司内容质量坏样本到修复结果。
- `wiki-search`：站内全文、US 和向量融合排序。
- `legal-qa`：法律回答、引用和检索 trace。
- `company-profile-live`：固定公司材料调用当前配置模型，显式启用，不在默认命令中运行。

只运行部分离线套件：

```bash
npm run eval:model -- --suite content-quality,legal-qa
```

## Live 公司档案评测

```bash
npm run eval:model:company -- --repeat 3
```

命令默认加载仓库根目录的 `.env`；如需使用独立评测配置，可传
`--env-file /absolute/path/to/eval.env`。密钥只由 runtime config 读取，不进入报告或命令参数。

Live 套件读取 `tests/fixtures/model-evaluation/company-profile-live-cases.json` 中的虚构公司材料，直接调用当前模型分析服务，但采用隔离依赖：

- 不读取或写入 Postgres。
- 不创建 Entry、Draft、Source 或 Job。
- 不调用搜索、爬虫和向量库。
- 审计事件只保留在当前进程内，用于统计 Token 和工具事件。
- 报告不保存模型正文，只保存质量结果、失败项和不可逆推出正文的短指纹。

Live 套件会产生外部模型费用；没有配置模型 API Key 时直接失败，不允许用本地 fallback 冒充模型评测。

## 报告和基线

输出 JSON 并保存为基线：

```bash
npm run eval:model -- --repeat 3 --json --out /tmp/enterprise-wiki-model-baseline.json
```

与基线比较：

```bash
npm run eval:model -- \
  --repeat 3 \
  --baseline /tmp/enterprise-wiki-model-baseline.json \
  --max-token-increase-ratio 0.2
```

默认基线门禁不允许通过率或平均得分下降。可用参数：

- `--min-pass-rate 0.95`：最低总体通过率。
- `--max-pass-rate-drop 0.02`：相对基线允许的最大通过率下降。
- `--max-score-drop 0.01`：相对基线允许的最大平均得分下降。
- `--max-token-increase-ratio 0.2`：相对基线允许的最大单 case Token 增幅。

报告的主要指标：

- `passRate`：case run 通过率。
- `averageScore`：质量检查平均得分。
- `stabilityRate`：同一 case 多次运行中最常见输出指纹占比。
- `usage`：输入、输出、总 Token 和模型调用次数。
- `tools`：工具调用和错误次数。
- `averageTokensPerCaseRun`：便于不同版本横向比较的标准化成本。

## 扩展约束

新增评测套件应返回统一的 `results[]`，每项至少包含 `caseId` 和 `passed`。建议同时返回 `score`、`failures`、`usage`、`tools` 和 `outputFingerprint`。

评测语义必须由领域质量服务提供，工作台只做编排、聚合和回归比较。不得在工作台中复制公司质量门、法律引用规则或搜索排序规则。
