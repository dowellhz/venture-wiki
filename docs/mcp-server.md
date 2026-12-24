---
Status: Reference
Updated: 2026-09-20
---

# Enterprise Wiki MCP / Memory 服务

网站提供无状态 Streamable HTTP 入口 `POST /mcp`。ChatGPT 和 Claude 通过连接器调用它检索站内知识、读取正文并引用原网页。这是外部知识服务，不会写入或同步两家产品的个人 Memory。

## ChatGPT / Claude 接入

在已配置的 `MCP_PUBLIC_URL` 后加上 `/mcp` 即可获得生产连接地址。

1. 在 ChatGPT 的开发者模式中添加远程 MCP 应用，认证选择 OAuth；支持自定义连接器的 Claude 账号在连接器设置中添加同一个地址。
2. 自动发现授权服务并注册客户端，无须填写网站内部 Token 或手工创建 client secret。
3. 跳转到网站授权页面，登录网站账号并确认只读权限，再返回 ChatGPT / Claude。
4. 在对话中启用连接器，例如：“使用企业知识库查找智谱 AI 的融资情况，读取相关条目并引用来源。”

具体入口和账号权限取决于客户端套餐及组织设置。接口实现依据 [OpenAI MCP 文档](https://developers.openai.com/api/docs/mcp) 与 [Claude 自定义连接器文档](https://claude.com/docs/connectors/building)、[Claude 授权要求](https://claude.com/docs/connectors/building/authentication)。协议测试不能替代用户在各产品账号内完成首次授权。

## 外部工具与数据范围

| 工具 | 输入 | 输出 |
| --- | --- | --- |
| `search` | `query`：2–300 字符的关键词 | `results` 数组，每项包含 `id`、`title`、`url` |
| `fetch` | `id`：搜索返回的文档 ID | `id`、`title`、`text`、`url`、`metadata` |
| `search_entities` | 可选 `query`、`type`、`library`、`limit`、`after` | 按标题/摘要查询已发布记录，返回下一页游标 |
| `batch_fetch` | `ids`：1–20 个文档 ID | 逐项正文或错误，整批正文最多 120,000 字符 |
| `get_company` | `id` | 中外公司已发布简介及各栏目，正文超限标记 `truncated` |
| `get_evidence` | `id`、可选 `limit`（最多 20） | 来源标题及网页链接，不返回上传原文或内部路径 |
| `list_reports` | 可选 `query`、`limit`、`after` | 已发布融资周报/月报条目，不含独立文件和未发布产物 |
| `list_financing_events` | `start_date`、`end_date`、可选 `library`、`limit`、`after` | 已发布融资投影中的逐日融资轮次记录 |
| `aggregate_financing` | `start_date`、`end_date`、可选 `library` | 同口径事件总数、各轮次事件数及公司数；不计算金额总额 |
| `get_related_companies` | `id`、可选 `limit`（最多 10） | 已发布相似公司及引用链接 |

工具返回 `structuredContent`，同时在 `content[0].text` 中返回相同 JSON，并声明输出 schema 与只读提示，兼容 ChatGPT 搜索/研究和 Claude MCP 调用。

默认只检索已发布条目及已发布海外公司：公司、人物、行业、存储为 Wiki 条目的报告等。网站里未存为这两类记录的独立法律文件、论文原件不在本次范围。草稿、上传原始材料、审计轨迹、配置及密钥不对外开放。搜索和按 ID 读取都会在 SQL 中检查发布状态，不能通过猜测 ID 读取未发布内容。

搜索使用轻量持久化搜索表，最多返回 12 项；不触发 AI 研究或重新生成内容。建议使用简短关键词，多词以空格分隔。`fetch` 返回已发布展示字段，最多 60,000 字符，超长时明确设置 `metadata.truncated=true`，完整内容通过引用链接查看。源网页仍需要网站登录权限。

### 新增研究工具的口径

新增工具复用同一 `wiki.read` 授权，仍然只读，不调用生成模型。`library` 为 `entry` 或 `us_company`；后者代表海外公司库，不能解释为总部国家是美国。ID 沿用 `entry:<id>` 和 `us_company:<id>`。

目录和事件列表默认每页 20 条、最多 50 条；`has_more=true` 时将 `next_cursor` 原样传入下一次的 `after`。这是实时 keyset 分页，不是跨请求冻结快照；修改档案可能改变后续页面。事件 ID 为档案内投影位置，修正历史后可能变化，不适合作为外部永久事件主键或删除同步依据。

融资日期区间为包含首尾的 `YYYY-MM-DD`。只读取 `fundingProjection.formattedSections.融资历史.rounds` 中 `type=financing_round` 且日期精确到日的记录；没有兼容结构化投影的旧档案、年月日期、未公开候选、IPO 等不计入。日期是领域投影保存的事件日期，不承诺是公告日期，也不会以抓取/入库日期填补。`coverage` 随结果返回，零条只表示当前收录范围内无匹配记录。

列表保留 `amount_text` 原文，缺失为 `null`。统计目前只计数，`amount_total=null` 并说明金额不可安全加总；不使用固定汇率换算、不把“未披露”当成零金额。同一库、日期条件下，清单与统计使用相同 SQL 事件集合，但并发修改可能使两次查询结果不同。

`list_reports` 只列出带 `weeklyFinancing` 或 `financingTrend` 标记的已发布“速递”条目，可继续用 `fetch` 读取；它不是后台任务或订阅管理接口。`get_company` 返回已有展示栏目，不重新抽取事实；融资历史包含在栏目中。`get_related_companies` 调用已有相似公司服务，并逐项复核发布状态；相似不等于竞争或上下游关系。

例如：先用 `list_financing_events({"start_date":"2026-09-14","end_date":"2026-09-20"})` 翻页读取，再调用相同日期的 `aggregate_financing` 核对条数，使用 `get_company` 和 `get_evidence` 读取公司及来源。历史投影覆盖不足时应明确报告缺口，不能称为该周全市场融资清单。

## 授权、撤销与持久化

- OAuth 授权码 + S256 PKCE，动态客户端注册采用 public client，无共享 client secret。
- 权限为 `wiki.read` / `offline_access`；访问 Token 1 小时，授权及刷新 Token 最长 30 天。刷新 Token 每次轮换，旧值不能重用。
- 授权请求、授权码、访问及刷新凭据持久化到 PostgreSQL，重启不会丢失。凭据以 SHA-256 摘要作为键存储；一次性消费与新凭据写入在同一事务内完成。
- 授权页面校验同源 Origin 和 CSRF，显示客户端与回调地址；认证入口及注册接口有限流。网站账号删除或禁用后，连接凭据立即不可用。
- 登录网站后打开 `/mcp/connections`，可以撤销本账号全部连接授权。标准 `/revoke` 也会撤销相应授权下的访问和刷新凭据。
- 过期记录在写入时分批清理，每次最多 1,000 条；客户端注册保留最长 90 天。
- MCP 最多 2 个并发请求，与普通 API、认证、后台搜索分别分配容量；保留现有总并发上限 32。

## 部署配置

在 `.env` 中配置实际公网源站地址后重启服务：

```dotenv
MCP_PUBLIC_URL=https://wiki.example
```

不配置时不启用 OAuth 服务。只接受 HTTPS origin；本地开发允许 loopback HTTP。不得根据请求的 Host 或转发头动态生成 issuer、回调或资源地址。

部署必须先执行注册迁移 `202609200001_mcp_authorization`。现有部署脚本会备份、迁移、切换并验证 main 的精确提交。反向代理须转发以下路径到同一服务，不能把 `/.well-known/` 拦成静态 404：

```text
/mcp
/mcp/consent
/mcp/connections
/.well-known/oauth-protected-resource/mcp
/.well-known/oauth-authorization-server
/authorize
/register
/token
/revoke
```

未认证访问 `/mcp` 应返回 HTTP 401，并包含指向 protected-resource metadata 的 `WWW-Authenticate`。元数据及注册不需要登录；工具调用必须携带有效 Bearer Token。

## 现有内部 MCP 兼容

内部 `INTERNAL_API_TOKEN` / `X-Internal-Worker-Token` 调用保留原有六个工具：`search_companies`、`search_industries`、`search_persons`、`search_wiki`、`get_entry`、`get_entry_sources`。这组工具服务内部维护用途，范围与外部 OAuth 工具有区别，不应把内部 Token 配给外部 ChatGPT / Claude 客户端。

未启用 OAuth 的旧部署仍保持原有网站会话访问方式。启用后，外部 `/mcp` 必须完成 OAuth；网站会话用于授权和撤销页面。

## 浏览器授权回归

`node scripts/smoke-mcp-oauth-browser.mjs` 使用临时回环 HTTP 服务、内存存储和模拟账号，在 Chromium 中验证取消、登录授权、PKCE 换取凭据、撤销以及跨来源回调不泄露 Referer。无需生产账号或数据库。

授权页使用 `Referrer-Policy: same-origin`，保留同源表单 POST 的 Origin；不能改成 `no-referrer`，否则 Chromium 会发送 `Origin: null`，被 CSRF 校验拒绝。`form-action` 除本站外仅允许当前已注册回调的 origin，因为 Chromium 也检查提交后的 303 跳转。撤销页面仍只允许本站。缺失/不匹配 Origin 或 CSRF Cookie 的请求仍被拒绝。
