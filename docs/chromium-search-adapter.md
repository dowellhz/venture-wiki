---
Status: Reference
Updated: 2026-10-06
---

# Chromium 搜索适配器

## 目标

Chromium Search Adapter 是独立于 Enterprise Wiki 主服务的浏览器搜索进程。Bing 默认由 Playwright 通过 CDP 驱动 Lightpanda，遇到协议、解析、网络或超时类兼容故障时自动回退 Chromium；Brave 和 Startpage 继续使用 Chromium。验证码、403 和 429 属于上游访问策略，不会触发第二个浏览器重复请求。该边界避免把浏览器生命周期、并发控制和搜索引擎 DOM 解析耦合进公司入库流程。

当前支持 Bing、Brave 的网页和新闻结果，以及 Startpage 的网页结果，并按相同排名位置交错聚合，避免单一引擎占满结果上限。Startpage 默认不启用，可在 1234 设置页显式加入默认引擎。聚合服务按引擎声明的分类能力分发任务，不会把 Startpage 网页结果伪装成新闻。新增搜索引擎时，应实现独立 engine adapter，并注入 `ChromiumSearchService`，不得在 HTTP 路由或 Wiki 业务服务中增加引擎专用解析。

DuckDuckGo 在服务器访问中会返回图片验证码，因此没有作为默认浏览器引擎接入；Google 同样不作为默认能力，以避免验证码导致间歇失败。

## 模块边界

- `chromium-browser-runtime.js`：复用浏览器进程、限制并发、为每次搜索创建隔离 Context。
- `cdp-browser-runtime.js`：通过本机 CDP 接口连接独立 Lightpanda 服务。
- `fallback-browser-runtime.js`：根据结构化错误类别决定是否回退 Chromium，并记录回退次数与原因。
- `bing-browser-search-engine.js`：构造 Bing 请求、驱动页面、抽取结构化结果。
- `brave-browser-search-engine.js`：构造 Brave Search 请求并抽取网页、新闻结果。
- `startpage-browser-search-engine.js`：抽取 Startpage 网页结果；当前服务器地区的 Startpage News 返回空结果，因此不声明新闻能力。
- `chromium-search-service.js`：并行执行引擎和分类、聚合、去重、生成故障诊断。
- `chromium-search-http-server.js`：提供 `/health` 和 `/search` HTTP 契约。
- `scripts/chromium-search-server.mjs`：唯一的启动配置读取和进程生命周期入口。

## 启动

首次部署需要安装 Playwright Chromium Headless Shell 和固定版本的 Lightpanda：

```bash
npx playwright install --with-deps chromium --only-shell
npm run lightpanda:install
npm run chromium-search:start
```

线上由两个独立 systemd 服务运行，部署脚本会安装并重启
`enterprise-wiki-lightpanda.service` 和 `enterprise-wiki-chromium-search.service`。Lightpanda 仅监听回环地址，搜索适配器通过 CDP 接口连接。也可手动预览或安装服务：

```bash
npm run chromium-search:systemd
node scripts/lightpanda-systemd.mjs --install --project-dir /path/to/enterprise-wiki
node scripts/chromium-search-systemd.mjs --install --project-dir /path/to/enterprise-wiki
```

进程启动时会读取仓库 `.env`，因此主服务设置页保存的配置在独立搜索服务重启后仍然生效。
远端部署会校验 Lightpanda 官方发行物的 SHA-256，并执行 `playwright install chromium --only-shell`，保证两个浏览器运行时存在后再启动服务。

默认监听 `http://127.0.0.1:8090`。健康检查：

```bash
curl http://127.0.0.1:8090/health
```

搜索示例：

```bash
curl 'http://127.0.0.1:8090/search?q=人工智能融资&format=json&language=zh-CN&categories=general,news&results=10'
```

启动主服务后，在 `http://127.0.0.1:1234` 的设置页展开“搜索参数”，将“通用搜索来源”设为 `Chromium Search`，并填写 Chromium Search URL。保存时主服务会持久化配置，并调用独立搜索进程的内部配置接口热更新引擎、地址、语言、分类、超时、重试和结果上限。US/海外雷达仍使用独立 `BingDirect`，不得切换到本服务。

运行摘要通过 `GET /health` 查看；每引擎成功率、错误分类、延迟分位数和结果贡献通过 `GET /stats` 查看。延迟仅保留固定容量样本，不记录查询文本。`GET /metrics` 输出 OpenMetrics 1.0 文本，包含每引擎请求、失败分类、延迟、结果贡献、熔断和缓存计数；该接口使用管理鉴权，设置 Token 时需发送 `Authorization: Bearer <token>`，未设置时只允许本机回环地址访问。

## 运行配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `CHROMIUM_SEARCH_HOST` | `127.0.0.1` | 监听地址 |
| `CHROMIUM_SEARCH_PORT` | `8090` | 监听端口 |
| `CHROMIUM_SEARCH_HEADLESS` | `1` | 是否无头运行 |
| `CHROMIUM_SEARCH_CHANNEL` | 空 | 可设为 `chrome` 使用系统 Chrome |
| `CHROMIUM_SEARCH_EXECUTABLE_PATH` | 空 | 自定义浏览器路径 |
| `CHROMIUM_SEARCH_LIGHTPANDA_CDP_URL` | systemd 中为 `http://127.0.0.1:9222` | Bing 主浏览器的本机 CDP 地址；为空时直接使用 Chromium |
| `CHROMIUM_SEARCH_LIGHTPANDA_CONNECT_TIMEOUT_MS` | `3000` | Lightpanda CDP 建连超时 |
| `CHROMIUM_SEARCH_LIGHTPANDA_MAX_CONCURRENT_CONTEXTS` | `1` | Lightpanda Context 并发上限 |
| `CHROMIUM_SEARCH_PROXY_SERVER` | 空 | Playwright 代理地址 |
| `CHROMIUM_SEARCH_USER_AGENT` | Chrome 140 macOS UA | 覆盖默认 HeadlessChrome 标识 |
| `CHROMIUM_SEARCH_BING_BASE_URL` | `https://www.bing.com` | Bing 根地址 |
| `CHROMIUM_SEARCH_BRAVE_BASE_URL` | `https://search.brave.com` | Brave Search 根地址 |
| `CHROMIUM_SEARCH_STARTPAGE_BASE_URL` | `https://www.startpage.com` | Startpage 根地址 |
| `CHROMIUM_SEARCH_DEFAULT_ENGINES` | `bing,brave` | 默认引擎，可组合 `bing`、`brave`、`startpage` |
| `CHROMIUM_SEARCH_ENGINE_CONFIG` | `{}` | 结构化引擎设置 JSON；可配置 `enabled`、`defaultEnabled`、`weight`、`timeoutMs`、`maxConcurrency`、`minimumIntervalMs`，未设置项继续继承旧变量和运行默认值 |
| `CHROMIUM_SEARCH_DEFAULT_LANGUAGE` | `zh-CN` | 默认搜索语言 |
| `CHROMIUM_SEARCH_DEFAULT_CATEGORIES` | `general` | 默认分类，可设为 `general,news` |
| `CHROMIUM_SEARCH_TIMEOUT_MS` | `15000` | 单次页面超时 |
| `CHROMIUM_SEARCH_MAX_ATTEMPTS` | `2` | 外部请求最大尝试次数 |
| `CHROMIUM_SEARCH_MAX_RESULTS` | `20` | 单次聚合结果上限 |
| `CHROMIUM_SEARCH_MAX_CONCURRENT_CONTEXTS` | `2` | 浏览器 Context 并发上限 |
| `CHROMIUM_SEARCH_MAX_QUEUED_CONTEXTS` | `20` | 等待浏览器 Context 的请求上限 |
| `CHROMIUM_SEARCH_REQUEST_TIMEOUT_MS` | `35000` | 聚合搜索全局截止时间 |
| `CHROMIUM_SEARCH_CIRCUIT_BREAKER_ENABLED` | `1` | 设为 `0` 禁止自动暂停，但继续记录错误、degraded 状态和指标 |
| `CHROMIUM_SEARCH_CACHE_ENABLED` | `1` | 设为 `0` 关闭结果缓存；相同并发请求合并不受影响 |
| `CHROMIUM_SEARCH_CACHE_MAX_ENTRIES` | `200` | 短期结果缓存最大条目数 |
| `CHROMIUM_SEARCH_CACHE_TTL_MS` | `180000` | 非空结果缓存时间 |
| `CHROMIUM_SEARCH_CACHE_EMPTY_TTL_MS` | `30000` | 正常空结果缓存时间 |
| `CHROMIUM_SEARCH_INFLIGHT_MAX_ENTRIES` | `100` | 可合并的不同并发查询上限 |
| `CHROMIUM_SEARCH_AUTOCOMPLETE_PROVIDERS` | `bing,brave,startpage` | 自动补全 Provider 列表 |
| `CHROMIUM_SEARCH_AUTOCOMPLETE_TIMEOUT_MS` | `500` | 自动补全独立超时，限制为 300–500ms |
| `CHROMIUM_SEARCH_AUTOCOMPLETE_MIN_QUERY_LENGTH` | `2` | 触发自动补全的最短查询长度 |
| `CHROMIUM_SEARCH_AUTOCOMPLETE_CACHE_MAX_ENTRIES` | `300` | 自动补全短期缓存容量 |
| `CHROMIUM_SEARCH_RANKING_MODE` | `interleave` | 聚合排序，可设为 `interleave` 或 `rrf` |
| `CHROMIUM_SEARCH_ENGINE_WEIGHTS` | `{}` | RRF 引擎权重 JSON，例如 `{"bing":1,"brave":1.2}` |
| `CHROMIUM_SEARCH_MAX_RESULTS_PER_HOST` | `3` | RRF 模式下单一域名最大结果数 |
| `CHROMIUM_SEARCH_ADMIN_TOKEN` | 空 | 跨主机热更新配置时使用的内部令牌；本机回环调用可留空 |

## 契约与限制

- `GET /search` 支持 `q`、`format`、`language`、`categories`、`engines`、`pageno`、`results`。
- `GET /health` 返回浏览器、队列、引擎健康和排序摘要；`GET /stats` 返回固定容量窗口的每引擎指标。
- `GET /metrics` 返回受管理鉴权保护的 OpenMetrics 1.0 指标。
- `GET /autocomplete?q=...` 聚合 Bing、Brave、Startpage 自动补全；Provider 失败不会影响正式搜索。
- `PUT /admin/config` 供 1234 设置页后端同步可热更新配置；配置了管理令牌时必须使用 Bearer Token，否则仅允许回环地址。
- `POST /admin/engines/:engine/probe` 执行受控真实探测；只有探测成功才恢复引擎健康状态，同样受管理鉴权保护。
- `format=json` 返回 `results`、`suggestions` 和 `unresponsive_engines`。
- 每条结果兼容保留旧字段，并统一增加 `type`（`web/news/image/paper/file`）及可选 `thumbnail`、`doi`、`metadata`；`paper/file` 必须由 Provider 显式声明。
- `format=html` 只提供轻量人工诊断页，不是完整搜索 UI。
- 浏览器会执行页面 JavaScript；Bing 主路径使用 Lightpanda 网络指纹，Brave、Startpage 和兼容性回退使用 Chromium 指纹。每次请求均使用隔离 Context，不持久化个人 Cookie 或登录态。
- Lightpanda 失败时保留 Chromium 回退；不得因为轻量浏览器单点异常而让中文企业搜索主链路失去可见产出。
- 搜索引擎 DOM、验证码和访问策略可能变化；生产环境必须监控空结果率、搜索耗时和 `unresponsive_engines`。
