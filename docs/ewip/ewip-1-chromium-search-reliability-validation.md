---
Author: "@codex"
Created: 2026-07-15
Updated: 2026-07-15
Status: InProgress
---

# EWIP-1 验证、发布与参考资料附录

本文是 [EWIP-1: Chromium Search 可靠性、聚合质量与扩展能力](ewip-1-chromium-search-reliability.md) 的配套附录。

## 测试计划

所有单元测试使用注入的 mock engine、browser、clock、store 和 metrics，不访问真实网络、数据库或文件系统。

需要覆盖：

- 引擎错误分类和安全错误序列化。
- 熔断状态机全部合法流转和非法流转。
- fake clock 退避、暂停和恢复探测。
- 能力分发、SafeSearch、time range、分页和最大页数。
- 全局截止时间、每引擎超时、取消、队列上限和拒绝。
- Pipeline 固定步骤顺序和单步骤失败策略。
- URL 解包、追踪清理、canonical、主机策略和去重。
- RRF 固定样本、共识加分、域名多样性和旧排序回滚。
- 指标窗口、容量边界和百分位统计。
- 动态设置页渲染、真实 env 值展示、保存和热更新。
- 短期缓存、TTL、容量淘汰和相同请求合并。
- 匿名令牌 TTL、隔离和禁止个人 Cookie。
- 自动补全超时、缓存、去重和降级。
- 结构化结果 schema 和旧网页结果兼容。
- `/search`、`/health` 和管理接口向后兼容。

## 真实网络烟测

真实网络验证放在独立烟测脚本，不进入单元测试：

- Bing 网页和新闻。
- Brave 网页和新闻。
- Startpage 网页。
- 单引擎被限流时的部分结果返回。
- 部署后的服务版本、健康状态和真实查询。

2026-07-15 本地网络烟测（查询 `OpenAI funding`，每引擎 3 条，单次尝试，页面超时 15 秒）：

| 引擎 | 结果 | 耗时/错误 | 判定 |
| --- | --- | --- | --- |
| Bing | 3 条 | 957ms | 通过，返回结构化 `web` 结果 |
| Startpage | 3 条 | 7056ms | 通过，返回结构化 `web` 结果 |
| Brave | 0 条 | `page.goto` 15 秒 timeout | 当前网络路径不可达；直接 `curl` Brave Search 同样 15 秒连接超时，非 DOM 解析回归 |

Brave 失败时服务返回结构化 `unresponsive_engines`，错误被指标和健康状态记录，不伪装为空结果。由于尚未在目标生产网络复测，主 EWIP 的“三引擎真实烟测”验收项继续保持未完成。

2026-07-27 在目标生产网络复测：Bing 成功；Brave 因 `rate_limited` 熔断；
Startpage 返回 challenge/CAPTCHA。发布门禁因此拆为两层：

- `npm run chromium-search:smoke:required`：只检查 required engine，失败阻断发布。
- `npm run chromium-search:smoke`：严格检查 Bing、Brave、Startpage，用于来源多样性
  验收和运行告警，任一失败仍返回非零。

required 门禁不降低三引擎验收标准，只避免不受控的 optional provider 反爬故障阻断
仍可正常工作的自动入库主链路。

2026-07-19 使用正式独立 smoke 命令复测（查询 `OpenAI enterprise AI`，每引擎最多 5 条）：

| 引擎 | 结果 | 耗时/错误 | 判定 |
| --- | --- | --- | --- |
| Bing | 5 条 | 1079ms | 通过 |
| Startpage | 5 条 | 2227ms | 通过 |
| Brave | 0 条 | 服务端 `page.goto` 15 秒 timeout；单引擎 smoke 30531ms 后返回 502 | 当前本地网络路径仍不可达 |

`/health` 同时确认匿名令牌缓存只暴露 `engine`、`cookieCount` 和 `expiresAt`，
不返回 Cookie 值、个人身份、Profile、localStorage 或原始查询。Brave 未通过前不勾选
三引擎联合验收；生产部署后需在目标服务器重新运行同一命令。

每个实施提交至少运行：

```bash
npm run check:syntax
npm run lint
npm test
```

## 可观测发布与回滚

- 新排序通过 `rankingMode` 一键回滚到 `interleave`。
- 新引擎状态层可以按引擎关闭自动暂停，但保留指标。
- 动态配置异常时回退到旧环境变量。
- 缓存可以整体关闭，不影响直接搜索路径。
- 自动补全和结构化结果类型不改变自动入库默认行为。
- 发布后观察每个引擎的成功率、空结果率、P95、CAPTCHA、429 和最终结果贡献。
- 若线上 `.deployment-version.json` 不是 `ref=main` 或 commit 不等于部署时 `origin/main`，必须停止验证和数据操作，并从最新 main 重新部署。

## 参考资料
