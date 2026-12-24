---
Author: "@codex"
Created: 2026-07-15
Updated: 2026-07-15
Status: InProgress
---

# EWIP-1: Chromium Search 可靠性、聚合质量与扩展能力

## 动机

Enterprise Wiki 已有独立 Chromium Search 服务，通过 Playwright/Chromium 聚合 Bing、Brave 和 Startpage，并提供 `/search` JSON 接口。当前实现已经完成浏览器进程复用、隔离 Context、并发限制、基础重试、分类能力声明、URL 去重和部分故障返回，但仍主要解决“能够搜索”的问题，尚未形成适合长期运行的搜索平台能力。

当前主要缺口包括：

- 引擎遇到 CAPTCHA、403、429 或 DOM 变化后没有熔断，会继续访问并放大封禁。
- 引擎能力只声明了分类，尚未覆盖分页、最大页数、语言、SafeSearch 和时间范围。
- Context 有并发限制，但等待队列、全局截止时间和每引擎请求预算没有明确上限。
- 聚合排序采用固定轮询交错，不能利用多引擎共识、引擎权重、来源质量和时效性。
- URL 清洗、过滤、去重和排序仍在聚合服务中串联，缺少可测试的显式结果 Pipeline。
- 只有单次请求耗时和失败列表，缺少长期的引擎成功率、延迟、空结果率、封禁和贡献度指标。
- 1234 设置页使用固定引擎组合，无法单独配置权重、超时、速率和查看暂停状态。
- 没有短期结果缓存、相同请求合并、匿名引擎令牌缓存、自动补全和结构化结果类型。

如果在这些能力完成前继续增加搜索引擎，验证码、流量控制、低质量结果和运维问题会随引擎数量成倍增加。本 EWIP 的目标是先形成稳定的引擎运行、聚合、观测和扩展基础，再继续接入 Mojeek、百度等新来源。

## 目标

- 为每个搜索引擎建立统一能力、错误、健康状态和运行指标模型。
- 在部分引擎变慢、被限流或被验证码拦截时，仍能在请求预算内返回已有结果。
- 使用可解释、可回滚的融合排序提高多引擎结果质量和来源多样性。
- 将结果规范化、过滤、去重和排序组织成显式 Pipeline。
- 在 1234 设置页按引擎配置运行参数并观察健康状态。
- 通过短期缓存、相同请求合并和匿名令牌缓存降低上游访问压力。
- 为自动补全、文件、论文等结构化搜索结果提供扩展契约。

## 非目标与边界

- US/海外雷达继续使用独立英文 Bing 直连和 `ensearch=1`，不得切换到 Chromium Search 或本 EWIP 新增的通用聚合策略。
- 本 EWIP 不建设面向公众的通用搜索门户，也不实现主题、外部 bang、CSV、RSS、图片代理、计算器或单位换算功能。
- 不通过正则判断来源内容是否真实。来源优先级仅表示可配置的检索排序信号，事实真实性仍由后续证据和领域模型判断。
- 不持久化个人 Cookie、登录状态、个人浏览器 Profile 或可还原的搜索历史。
- 不把 Startpage 网页结果伪装成新闻；Startpage 在当前服务器地区只声明 `general` 能力。
- 现有 `/search` JSON 契约必须保持向后兼容。

## 设计原则

- 搜索引擎是独立 adapter，通过依赖注入装配，不在 HTTP 路由和 Wiki 业务服务中加入引擎专用逻辑。
- 所有可失败流程使用统一 Result、Retry 和搜索错误抽象，不散落临时 `{ ok: false }` 或手写重试循环。
- 引擎健康变化使用显式状态机；指标、缓存、日志分别使用统一抽象。
- 配置可编辑值严格反映 env/.env；业务默认值只在有效配置层使用，不伪装成设置页已配置值。
- 优先采用可测试、可观测的领域模型，不用继续堆 DOM 正则或 prompt 掩盖运行层缺陷。
- 新能力先以兼容和观察模式上线，再逐步成为默认行为。

## 核心契约

### 搜索引擎接口

```js
SearchEngine {
  name
  capabilities
  search(input)
  updateConfig(config)
  status()
}
```

建议的能力模型：

```js
capabilities: {
  categories: ["general", "news"],
  paging: true,
  maxPage: 10,
  locales: true,
  safeSearch: false,
  timeRanges: []
}
```

聚合服务只能向声明支持对应能力的引擎分发任务。不支持某项能力不是引擎故障，不能计入 `unresponsive_engines`。

### 查询契约

保留现有参数：

- `q`
- `format`
- `language`
- `categories`
- `engines`
- `pageno`
- `results`

新增兼容参数：

- `time_range=day|week|month|year`
- `safesearch=0|1|2`

新增参数必须进入统一请求对象，由能力分发层决定每个引擎实际收到的字段。

### 统一错误分类

搜索错误至少分为：

- `timeout`
- `captcha`
- `rate_limited`
- `access_denied`
- `parse_failed`
- `empty_result`
- `network_error`
- `unsupported`

HTTP 状态、页面挑战特征和 DOM 解析错误由各引擎转换成统一错误类型。业务聚合、熔断和指标层不得依赖引擎专用错误字符串。

## 里程碑 1：可靠性基础

### 引擎错误分类

建议新增：

- `browser-search/search-engine-error.js`
- `browser-search/search-engine-failure-classifier.js`

职责：

- 定义可序列化的错误类型和安全诊断信息。
- 将 403、429、超时、验证码、空结果和解析失败转换为统一分类。
- 保留底层 cause 供日志使用，但不把上游 HTML 错误页返回给客户端。

### 熔断与自动恢复

建议新增：

- `browser-search/search-engine-health-state-machine.js`
- `browser-search/search-engine-circuit-breaker.js`

状态流转：

```text
healthy → degraded → suspended → probing → healthy
```

基本规则：

- 普通 timeout 使用短退避。
- 429 使用中等退避。
- CAPTCHA 使用长时间暂停。
- 连续 DOM 解析失败暂停引擎并产生版本告警。
- 暂停到期后只允许有限探测请求。
- 探测成功恢复，探测失败重新进入暂停。
- 状态机注入 clock，测试不得使用真实 sleep。

`/health` 应返回每个引擎的状态、失败类型、暂停时间、恢复时间和最近探测结果。

### 完整能力分发

在现有 `supportedCategories` 基础上扩展统一 `capabilities`。聚合器负责：

- 校验页码和全局最大页数。
- 只把 SafeSearch 和 time range 发送给支持的引擎。
- 对不支持分页的引擎跳过第二页以上请求。
- 区分请求参数不合法和没有引擎支持目标能力。

### 请求预算、限流和队列保护

建议新增：

- `browser-search/search-request-budget.js`
- `browser-search/search-rate-limiter.js`

需要实现：

- 全局搜索截止时间。
- 每引擎超时。
- 每引擎并发限制。
- 最大等待队列。
- 每引擎最小请求间隔或滑动窗口预算。
- 队列满时返回 429 或 503。
- 截止时间到达时取消未执行任务并返回已有部分结果。
- 客户端断开后取消等待和运行中的浏览器任务。

## 里程碑 2：结果质量

### 显式结果 Pipeline

建议新增目录：

```text
browser-search/result-pipeline/
  search-result-pipeline.js
  result-url-normalizer.js
  result-tracker-cleaner.js
  result-host-policy.js
  result-deduplicator.js
  result-ranker.js
```

固定处理顺序：

```text
结果结构校验
→ 搜索跳转链接解包
→ 追踪参数清理
→ canonical URL
→ 搜索引擎自有页面过滤
→ 主机策略
→ 去重合并
→ 融合排序
→ 域名多样性限制
→ 数量截断
```

主机策略通过配置注入：

- `highPriorityHosts`
- `lowPriorityHosts`
- `blockedHosts`
- `maxResultsPerHost`

主机策略不得直接写入各引擎，也不得在 Pipeline 中进行 CEO、融资、风险等语义事实判断。

### 加权融合排序

保留旧排序作为回滚模式：

```text
rankingMode = interleave | rrf
```

建议使用加权 Reciprocal Rank Fusion：

```text
基础分 = Σ engineWeight / (constant + rank)
最终分 = 基础分
       + 多引擎共识分
       + 来源权重
       + 时效分
       - 同域名拥挤惩罚
```

结果增加可解释字段：

```js
{
  engines: ["bing", "brave"],
  positions: { bing: 2, brave: 4 },
  score: 0.038,
  rankingSignals: []
}
```

排序必须满足：

- 多引擎共同命中的结果通常高于单引擎弱结果。
- 单一网站不能占满结果前列。
- 同一 URL 的追踪版本和可判定 canonical 版本合并。
- 切换回 `interleave` 时保持旧行为。

## 里程碑 3：指标与 1234 后台

### 引擎指标

建议新增：

- `browser-search/search-metrics-service.js`
- `browser-search/search-metrics-snapshot.js`

每个引擎至少记录：

- 请求量、成功率、空结果率。
- CAPTCHA、403、429、timeout、parse failure 次数。
- P50、P95、P99 延迟。
- 原始结果数、去重后保留数和最终前列贡献数。
- 熔断次数、最近成功、最近失败和最近恢复时间。
- 当前并发、等待队列和拒绝数量。

接口：

- `/health` 返回运行摘要。
- `/stats` 返回后台需要的结构化指标。
- 可选 `/metrics` 输出受保护的 Prometheus/OpenMetrics 数据。

指标实现必须有容量边界和时间窗口，不得用无限增长的裸 `Map` 保存历史事件。

### 动态引擎设置

1234 设置页将固定组合下拉框演进为引擎列表。每个引擎显示：

- 启用和默认启用开关。
- 权重、超时、最大并发和请求间隔。
- 支持分类和能力。
- 当前状态、暂停原因、预计恢复时间。
- 最近成功率和延迟。
- 测试引擎操作。
- 解除暂停并执行受控探测操作。

建议保存为结构化配置：

```json
{
  "bing": {
    "enabled": true,
    "weight": 1,
    "timeoutMs": 15000,
    "maxConcurrency": 1,
    "minimumIntervalMs": 500
  }
}
```

迁移期间继续读取 `CHROMIUM_SEARCH_DEFAULT_ENGINES`，不得立即删除旧配置。设置页输入必须显示真实 env 值，不能把默认配置伪装成已保存值。

## 里程碑 4：缓存与请求合并

### 搜索结果短期缓存

建议新增：

- `browser-search/search-result-cache.js`
- `browser-search/inflight-search-registry.js`

缓存键至少包含：

- 查询哈希。
- 语言。
- 分类。
- 引擎集合。
- 页码。
- SafeSearch。
- time range。

策略：

- 默认 TTL 2 至 5 分钟。
- 完全相同的并发查询只执行一次真实搜索。
- 失败和空结果使用更短 TTL。
- CAPTCHA、429 和服务级故障不得缓存成正常空结果。
- 缓存必须有容量上限、命中率和淘汰指标。
- 如需落盘，只保存不可逆查询哈希，不持久化原始查询。

### 匿名引擎令牌缓存

建议新增：

- `browser-search/search-engine-token-cache.js`

允许保存：

- 搜索引擎产生的匿名临时令牌。
- 令牌过期时间。
- 引擎级非个人状态。

禁止保存：

- 登录 Cookie。
- 用户身份和个人设置。
- 搜索历史。
- 浏览器个人 Profile。

令牌缓存必须由引擎 adapter 显式声明用途和 TTL，不允许聚合服务猜测或抓取任意 Cookie。

## 里程碑 5：扩展搜索能力

### 自动补全

新增统一接口：

```text
GET /autocomplete?q=...
```

Provider 独立于正式搜索引擎：

```js
AutocompleteProvider {
  name
  suggest(input)
}
```

首批候选：

- Bing。
- Brave。
- Startpage，仅在服务器真实访问稳定时启用。

自动补全需要：

- 300 至 500ms 独立超时。
- 短 TTL 缓存。
- 去重和最多 10 条限制。
- 失败不影响正式搜索。
- 自动入库默认不调用，只供人工浏览器搜索使用。

### 结构化结果类型

统一结果类型：

```js
type: "web" | "news" | "image" | "paper" | "file"
```

首批只完成：

- `web`
- `news`
- `file`
- `paper`

企业证据检索中，PDF、监管文件和论文优先于图片、视频。建议字段：

- `publishedDate`
- `author`
- `source`
- `mimeType`
- `fileSize`
- `thumbnail`
- `doi`
- `metadata`

图片和视频保留在后续扩展，不进入首批验收。

## 实施顺序与提交边界

1. `docs(search): add Chromium search reliability EWIP`
2. `feat(search): add engine capability and failure contracts`
3. `feat(search): add engine circuit breaker and request budgets`
4. `feat(search): add result processing pipeline`
5. `feat(search): add weighted result fusion`
6. `feat(search): add per-engine metrics`
7. `feat(admin): add dynamic Chromium engine settings`
8. `feat(search): add query cache and request coalescing`
9. `feat(search): add anonymous engine token cache`
10. `feat(search): add autocomplete providers`
11. `feat(search): add typed evidence search results`

里程碑 1 至 3 完成并在线观察后，再进入缓存和扩展结果类型。每个提交必须能够独立测试和回滚，禁止在一个提交中同时替换排序、配置和运行状态模型。

## 配置与迁移策略

- 新结构化配置和旧环境变量并行读取一个迁移周期。
- 旧 `CHROMIUM_SEARCH_DEFAULT_ENGINES` 继续决定默认引擎，直到动态引擎配置稳定。
- `rankingMode` 首次上线默认保持 `interleave`，在线对比后再显式切换到 `rrf`。
- 熔断首次上线可以记录状态但保守暂停；确认错误分类准确后启用长时间 CAPTCHA 暂停。
- `/search` 现有字段不删除，新字段均为向后兼容扩展。
- 生产环境只从干净且与 `origin/main` 精确一致的提交部署。

## 测试、发布与参考资料

详细测试矩阵、真实网络烟测和发布回滚规则见 [EWIP-1 验证附录](ewip-1-chromium-search-reliability-validation.md)。

## 影响范围

- `browser-search/`：引擎契约、错误、熔断、预算、Pipeline、排序、指标和缓存。
- `scripts/chromium-search-server.mjs`：启动层读取新配置并装配依赖。
- `shared/runtime-config/`：新配置读取、规范化、持久化和一致性检查。
- `routes/` 与主服务装配：状态、指标、测试和配置热更新接口。
- `frontend/`：1234 设置页的动态引擎配置和状态面板。
- `tests/`：单元、契约、状态机、并发和设置页测试。
- `docs/`：运行配置、接口、指标和运维说明。

不影响：

- `us-company/` 的独立英文 Bing 搜索。
- 中文企业继续使用通用搜索 Provider 的选择边界。
- Entry、Draft、融资雷达和 Wiki Lint 的领域状态机。

## 验收标准

- [x] 每个引擎具有统一 capabilities、错误和健康状态。
- [x] CAPTCHA、403、429、timeout 和解析失败能够分类、暂停并自动探测恢复。
- [x] 搜索请求具有全局截止时间、队列上限和每引擎请求预算。
- [x] 不支持的分类或查询能力不会被计为引擎故障。
- [x] 结果通过显式 Pipeline 完成清洗、过滤、去重和排序。
- [x] RRF 排序可解释并可回滚到旧交错排序。
- [x] `/health`、`/stats` 和 1234 设置页能查看每个引擎的健康和指标。
- [x] 1234 设置页能独立配置引擎开关、权重、超时、并发和速率。
- [x] 相同并发查询只执行一次真实搜索，短期缓存有 TTL 和容量边界。
- [x] 匿名引擎令牌缓存不保存个人 Cookie、身份或原始搜索历史。
- [x] 自动补全失败不会影响正式搜索和自动入库。
- [x] `web`、`news`、`file`、`paper` 结果类型保持旧客户端兼容。
- [x] US 雷达仍只使用独立英文 Bing 直连。
- [x] `npm run check:syntax`、`npm run lint`、`npm test` 全部通过。
- [x] 发布验收使用 required-engine smoke；至少一个 required engine 可用时主链路继续，
  optional engine 失败保留 warning、熔断状态和恢复探测。
- [ ] 真实 Bing、Brave、Startpage 烟测符合各自声明能力。
- [x] 部署版本与 GitHub `origin/main` 精确一致。

## Review 意见

- @codex: 初稿覆盖可靠性、能力分发、请求预算、融合排序、结果 Pipeline、指标、动态配置、缓存、自动补全和结构化结果；等待 review 后再将状态更新为 `InProgress`。

## 2026-07-19 收尾

- 新增 `search-engine-token-cache.js`，只有引擎显式白名单中的匿名 Cookie 才能进入内存缓存；
  身份、登录、会话、用户资料类 Cookie 会被二次拒绝，不保存 localStorage、个人 Profile 或查询历史。
- 新增 `npm run chromium-search:smoke`，逐个指定 Bing、Brave、Startpage 发起真实请求，
  任一引擎无结果、超时或返回结构化失败都会以非零状态退出。
- 2026-07-19 本地真实烟测中 Bing、Startpage 分别返回 5 条结果；Brave 在服务端
  `page.goto` 的 15 秒预算内不可达，单引擎客户端预算延长到 60 秒后仍返回结构化 502。
  三引擎验收继续保持未完成，待目标生产网络复测 Brave。

## 2026-07-27 生产复测与门禁收敛

- 生产部署版本与 `origin/main` 均为 `b731b04`。
- Bing 独立 smoke 返回 5 条结果。
- Brave 因 `rate_limited` 连续失败进入熔断；Startpage 返回 challenge/CAPTCHA。
- 三引擎 smoke 保持严格，不把 optional engine 失败改写为成功。
- 新增 `--gate required` 和 `CHROMIUM_SEARCH_REQUIRED_ENGINES`。发布验收只探测
  required engine；默认 required 为 Bing。
- required engine 全部失败时部署验收失败；optional engine 失败不阻断已有搜索结果，
  但继续通过严格 smoke、健康状态和指标暴露。

## 2026-07-29 发布探针误报修复

- 生产部署中，旧默认查询 `OpenAI enterprise AI` 的 Bing 前五条结果全部指向
  `microsoft.com`，被既有公开来源噪声规则过滤后形成 HTTP 200、0 可用结果。
- required-engine smoke 改用稳定的公司融资查询，并由远端验收脚本显式传递。
- smoke 样本分别报告请求、引擎执行和可用外部结果状态；过滤后为空不再显示成
  “无错误的未知失败”，但仍继续阻断发布。
