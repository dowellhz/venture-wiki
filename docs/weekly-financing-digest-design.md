---
Status: InProgress
Updated: 2026-07-30
---

# Weekly Financing Digest Design

## 背景

系统已经有国内融资雷达、US 公司雷达、公司入库、飞书通知、Open Deep Research 行业报告等能力。下一步要把这些能力组合成一个“每周中美投融资邮件列表”：

- 自动汇总一周内国内和美国融资公司。
- 邮件正文给出短摘要、重点公司和行业观察。
- 把结构化融资事件和公司材料提交给 Open Deep Research，生成一份可附在邮件里的深度报告。
- 后续可以支持定时发送、手动预览、重发和归档。

## 目标

- 生成一封可以直接发送的中文 HTML/Markdown 周报邮件。
- 同时生成一份 Open Deep Research 输入 prompt 和最终研究报告。
- 国内融资数据复用融资雷达与公司条目。
- 美国融资数据复用 US 公司雷达与 US 公司条目。
- 邮件内容短、清晰、可读；深度分析放到单独报告。
- 所有公司和融资事件都保留来源链接，缺少来源的内容明确标记为待核验。

## 非目标

- 第一版不做复杂订阅管理、退订页、用户分组。
- 第一版不把邮件发送做成核心依赖；没有邮件供应商配置时仍可生成草稿和报告。
- 不让 Open Deep Research 从零发现“本周融资事件”；融资事件由本系统先聚合、去重、筛选，再交给它分析。
- US 雷达搜索仍走独立英文 Bing 直连流程，不受中文融资雷达的 Chromium Search 配置影响。

## 产品形态

第一版产出两个文件：

1. `weekly-financing-digest.md/html`
   - 用于邮件正文。
   - 读者 3-5 分钟内读完。
   - 包含本周摘要、重点公司、国内/美国融资列表、短行业观察、深度报告入口。

2. `weekly-financing-research.md/pdf`
   - Open Deep Research 生成的完整报告。
   - 用于邮件链接、附件或 Wiki 条目。
   - 包含行业分析、重点公司观察、投资启发和风险。

后续可以新增：

- 管理台预览与一键发送。
- 邮件发送历史。
- 收件人列表与发送状态。

## 数据来源

### 国内融资

主要来源：

- `wiki_financing_radar_candidates`
- `wiki_financing_radar_runs`
- 已入库公司条目 `wiki_entries`
- 关联来源 `wiki_sources_core`

纳入条件：

- `financingDate` 或候选创建时间落在本周窗口内。
- 状态为已生成、入库中、已入库、已发布，或人工明确保留。
- 有来源 URL 或可追溯来源记录。

排除条件：

- 明确失败、忽略、抓错、非公司。
- 公司名质量门失败且未人工保留。
- 只有标题、没有有效公司信息和来源。

### US/海外融资

主要来源：

- US 公司雷达候选表。
- US 公司记录、版本和来源。

纳入条件：

- 本周新发现、已发布或融资信息在本周更新。
- 有英文来源、官网、投资方或融资事件来源。

排除条件：

- 高置信度中国公司、非公司、非目标融资主体、抓错、实体混淆或证据不足并已归档。
- 只有模糊名称，没有公司官网或融资来源。

欧洲、以色列、新加坡等其他海外公司不会仅因总部或注册地不在美国而排除；高置信度
中国公司候选也不会自动转交中文企业流程。

## 周期定义

自动周报默认在周一发送，统计窗口为上周一到上周日：

```text
from = 上周一 00:00:00
to = 上周日 23:59:59
timezone = Asia/Shanghai
```

支持参数覆盖：

```bash
node scripts/weekly-financing-digest.mjs --from=2026-06-26 --to=2026-07-02
node scripts/weekly-financing-digest.mjs --week=2026-W27
```

## 数据模型

### WeeklyFinancingEvent

```js
{
  id: "weekly_event_cn_candidate_x",
  region: "CN", // CN | US
  companyName: "可立点科技",
  displayName: "可立点科技",
  aliases: ["ClickMobot"],
  industry: "机器人",
  tags: ["具身智能", "银发经济"],
  financingDate: "2026-07-02",
  financingRound: "战略融资",
  financingAmount: "未披露",
  investors: ["力合科创", "江苏中科智能院"],
  summary: "面向银发经济的具身智能机器人公司。",
  business: "家庭主动陪伴机器人、康复助行转运机器人。",
  whyItMatters: "机器人产品进入康复护理等刚需场景。",
  sourceUrls: ["https://..."],
  sourceTitles: ["..."],
  entryId: "entry_x",
  radarCandidateId: "candidate_x",
  evidenceLevel: "strong", // strong | medium | weak | pending
  qualityScore: 78,
  status: "published", // discovered | generated | published | archived
  createdAt: "2026-07-02T00:00:00.000Z",
  updatedAt: "2026-07-02T00:00:00.000Z"
}
```

### WeeklyDigest

```js
{
  id: "weekly_financing_2026-06-26_2026-07-02",
  from: "2026-06-26",
  to: "2026-07-02",
  title: "本周投融资观察｜AI 应用、机器人与生命科学继续活跃",
  summaryBullets: [],
  keyCompanies: [],
  cnEvents: [],
  usEvents: [],
  industryGroups: [],
  research: {
    enabled: true,
    prompt: "",
    threadId: "",
    reportMarkdown: "",
    sourceCount: 0,
    status: "draft" // draft | running | completed | failed
  },
  email: {
    subject: "",
    markdown: "",
    html: "",
    status: "draft" // draft | sent | failed
  },
  generatedAt: "2026-07-02T00:00:00.000Z"
}
```

## 模块设计

### 1. 数据聚合

新增：

- `weekly-financing/weekly-financing-data-service.js`

职责：

- 读取国内融资雷达候选。
- 读取 US 雷达候选和 US 公司记录。
- 读取已入库公司条目并补齐摘要、行业、融资历史。
- 转成统一 `WeeklyFinancingEvent`。
- 做基础过滤、去重、排序。

关键函数：

```js
async function collectWeeklyFinancingEvents({ from, to, region = "all" })
function normalizeCnFinancingCandidate(candidate, context)
function normalizeUsFinancingCandidate(candidate, context)
function dedupeWeeklyEvents(events)
function rankWeeklyEvents(events)
```

去重优先级：

1. 已入库 `entryId` 相同。
2. 官网域名相同。
3. 来源 URL 相同。
4. 公司名标准化后相同，并且融资日期/投资方高度相似。

排序规则：

- 重点行业优先：AI、机器人、半导体、生命科学、新能源、先进制造、国防科技。
- 金额可解析且更大优先。
- 投资方质量更高优先。
- 来源更完整优先。
- 已发布条目优先。
- 公司选择先取日期窗口内最近融资事件；不足 10 条时，从最近入库且融资信息较多的公司条目中补足，并标记 `isBackfill`，邮件中单独放入“补充最近入库公司”。

### 2. 邮件摘要生成

新增：

- `weekly-financing/weekly-financing-digest-service.js`
- `weekly-financing/weekly-financing-email-renderer.js`

职责：

- 从事件列表生成周报结构。
- 选择重点公司。
- 按行业和地区分组。
- 生成 Markdown 和 HTML 邮件。

重点公司选择：

- 总数 5-8 家。
- 国内和美国都要有代表，默认国内最多 4 家、美国最多 4 家。
- 同一细分行业最多 2 家，避免一封邮件全是一个赛道。
- 金额大、投资方强、业务清晰、来源完整优先。

邮件 HTML 第一版保持简单，不引入复杂样式：

- 单栏布局。
- 标题、摘要、列表、公司卡片、来源链接。
- 移动端可读。
- 邮件客户端安全 CSS。

### 3. Deep Research

新增：

- `weekly-financing/weekly-financing-research-service.js`

职责：

- 构造 Open Deep Research prompt。
- 调用 `ai/open-deep-research-client.js`。
- 验证报告质量。
- 把报告保存为周报产物。

Deep Research 不负责发现融资事件，只负责研究和分析：

- 本周融资总览。
- 国内和美国融资结构差异。
- 热点行业研究。
- 重点公司观察。
- 投资启发。
- 风险与待核验信息。

报告质量门：

- 必须包含指定一级标题。
- 必须包含 `# 参考来源`。
- 重点判断必须能追溯到输入事件或来源 URL。
- 没有来源的信息必须出现在 `# 待核验信息`。
- 不允许输出“根据公开资料”等空泛表述但不给来源。

### 4. 存储

第一版可以先写文件，便于快速上线：

```text
data/weekly-financing/
  2026-06-26_2026-07-02/
    events.json
    digest.json
    email.md
    email.html
    email-summary.md
    email-summary.html
    weekly-financing-digest.pdf
    research-prompt.md
    research-checkpoint.json
    research-trace.json
    research-report.raw.md
    research-sources.raw.json
    research-result.raw.json
    research-report.md
    research-sources.json
    research-result.json
```

`research-checkpoint.json` 保存 ODR 的 thread/run 状态，用于进程重启后续跑；`research-report.raw.md` 与配套 raw 元数据保存首次真实检索产物，后续事实修复和内容改写不得覆盖它。`research-trace.json` 按运行记录研究启动、恢复、原稿完成、结构检查、事实审计、低价值内容检测、实体隔离、定点改写和最终发布判断，只保存诊断摘要，不保存密钥或完整提示词。输入内容版本变化后，旧 checkpoint 和 raw 产物自动失效；显式传入 `forceResearch` 或 CLI `--force-research` 时重新发起研究。

第二版再加 Postgres 表：

```text
wiki_weekly_financing_digests
  id text primary key
  from_date date
  to_date date
  status text
  email_status text
  research_status text
  data jsonb
  created_at timestamptz
  updated_at timestamptz
```

第一版不阻塞在 schema 迁移上。

### 5. 脚本入口

新增：

- `scripts/weekly-financing-digest.mjs`

命令：

```bash
node scripts/weekly-financing-digest.mjs --from=2026-06-26 --to=2026-07-02 --dry-run
node scripts/weekly-financing-digest.mjs --from=2026-06-26 --to=2026-07-02 --run-research
node scripts/weekly-financing-digest.mjs --from=2026-06-26 --to=2026-07-02 --send-email
node scripts/weekly-financing-digest.mjs --from=2026-06-26 --to=2026-07-02 --send-test
```

参数：

- `--from`
- `--to`
- `--week`
- `--region=all|cn|us`
- `--max-companies=30`
- `--key-companies=10`
- `--min-companies=10`
- `--run-research`
- `--send-email`
- `--dry-run`
- `--output-dir`

默认行为：

- 不发送邮件。
- 不自动跑 Deep Research，除非传 `--run-research`。
- 始终生成 `events.json`、`email.md`、`research-prompt.md`。
- 同时生成 `email-summary.md/html` 作为邮件正文，以及 `weekly-financing-digest.pdf` 作为完整速递附件。

### 6. 邮件发送

第一版预留接口，不强依赖供应商：

- `weekly-financing/email-sender.js`

接口：

```js
async function sendWeeklyDigestEmail({
  subject,
  html,
  markdown,
  recipients,
  attachments = []
})
```

已支持实现：

- SMTP
- Resend

备选实现：

- Postmark
- SendGrid

当前线上推荐使用 Resend，免费档足够覆盖低频周报发送。开启 Resend：

```text
WEEKLY_FINANCING_EMAIL_ENABLED=1
WEEKLY_FINANCING_EMAIL_PROVIDER=resend
WEEKLY_FINANCING_EMAIL_FROM=
WEEKLY_FINANCING_EMAIL_TO=
RESEND_API_KEY=
RESEND_API_URL=https://api.resend.com
```

SMTP 仍作为兼容实现：

```text
WEEKLY_FINANCING_EMAIL_PROVIDER=smtp
SMTP_HOST=
SMTP_PORT=
SMTP_USER=
SMTP_PASS=
```

邮件发送必须显式开启：

```text
WEEKLY_FINANCING_EMAIL_ENABLED=1
```

订阅入口：

- 速递目录页右上角支持输入 email 添加速递订阅。
- `GET /api/weekly-financing/subscriptions`
- `POST /api/weekly-financing/subscribe`
- `POST /api/weekly-financing/unsubscribe`

发送规则：

- `--send-email` 和后台报告生成会读取活跃订阅邮箱；`WEEKLY_FINANCING_EMAIL_TO` 仍作为固定收件人配置一起合并。
- 邮件正文使用 `email-summary.md/html` 的短摘要。
- 完整速递内容生成到 `weekly-financing-digest.pdf`，以 PDF 附件随邮件发送。
- `--send-test` 不读取订阅列表，只使用测试收件配置。

## 邮件结构

### Subject

```text
本周投融资观察｜AI、机器人与生命科学继续活跃（2026-06-26 至 2026-07-02）
```

### Preheader

```text
本周中美重点融资公司、热点行业和投资观察。
```

### 正文结构

```markdown
# 本周投融资观察

2026-06-26 至 2026-07-02

## 本周摘要

- 本周共跟踪到 32 起值得关注的中美融资事件，其中国内 18 起，美国 14 起。
- AI 应用、机器人、生命科学工具和新能源基础设施是最活跃方向。
- 美国融资集中在 AI 基础设施和垂直软件，国内更集中在机器人、先进制造和医疗健康。

## 值得重点关注

### 可立点科技｜中国｜机器人｜战略融资｜金额未披露

投资方：力合科创、江苏中科智能院

一句话：面向银发经济的具身智能机器人公司，产品覆盖家庭陪伴和康复助行场景。

为什么值得关注：老龄化需求明确，机器人从展示型产品向康复、护理等刚需场景迁移。

来源：...

## 国内融资概览

### AI / 机器人

- 公司 A：轮次、金额、投资方、核心业务。
- 公司 B：轮次、金额、投资方、核心业务。

## 美国融资概览

### AI Infrastructure / Enterprise AI

- Company A：Series A, $xxM, investors, business summary.
- Company B：Seed, $xxM, investors, business summary.

## 本周行业观察

1. AI 应用融资从通用工具转向垂直场景。
2. 机器人融资更关注真实交付场景。
3. 美国 AI 基础设施仍在吸收大额资本。

## 投资含义与反向证据

- 具身智能的价值可能向掌握场景数据、客户验收和稳定交付能力的厂商集中；反向证据是当前样本仍缺少规模出货与单位经济性数据。
- AI Agent 的融资共性只有在持续付费、工作流嵌入和交付毛利得到验证时，才支持应用层价值迁移判断。
- 医疗 AI 与生物工具仍受监管、支付和长销售周期约束，单期融资活跃不能直接推出商业化加速。

## 深度报告

完整报告：《2026-06-26 至 2026-07-02 中美投融资趋势研究》
```

## Open Deep Research Prompt

模板：

```text
请基于以下中美投融资事件，生成中文 Markdown 深度研究报告。

重要限制：
- 不要从零发现本周融资事件；只能基于输入事件做分析。
- 可以补充行业背景和公开信息，但必须提供来源 URL。
- 无法公开确认的信息标记为「待核验」。
- 不要把单家公司融资新闻直接当成行业规模证据。

目标：
1. 总结本周中美融资热点行业。
2. 分析国内和美国融资结构差异。
3. 找出值得持续跟踪的 5-10 家公司。
4. 提炼 3-5 条投资观察。
5. 对 AI、机器人、生命科学、先进制造等赛道做趋势判断。
6. 所有判断必须引用输入中的公司、融资事件或公开来源。

必须包含以下一级标题，标题文本必须完全一致：
# 摘要
# 本周融资总览
# 国内融资分析
# 美国融资分析
# 热点行业研究
# 重点公司观察
# 投资启发
# 风险与待核验信息
# 参考来源

以下是结构化融资事件：
...
```

## 后台任务与调度

第一版：

- 手动运行脚本。
- 可在部署后 SSH 触发。
- 生成文件用于人工预览。

第二版：

- `start.sh` 增加可选 weekly worker。
- 每周五或周日固定运行。
- 支持失败重试和运行锁。

建议环境变量：

```text
WEEKLY_FINANCING_DIGEST_ENABLED=0
WEEKLY_FINANCING_DIGEST_CRON=0 9 * * FRI
WEEKLY_FINANCING_DIGEST_TIMEZONE=Asia/Shanghai
WEEKLY_FINANCING_RESEARCH_ENABLED=0
WEEKLY_FINANCING_EMAIL_ENABLED=0
```

## 前端管理台

第一版不做前端。

第二版新增“周报”页面：

- 选择日期范围。
- 预览事件列表。
- 手动排除/置顶公司。
- 生成邮件草稿。
- 启动 Deep Research。
- 预览报告。
- 发送测试邮件。
- 发送正式邮件。

API 预留：

```text
GET  /api/weekly-financing/status
POST /api/weekly-financing/generate
POST /api/weekly-financing/research
POST /api/weekly-financing/send-test
POST /api/weekly-financing/send
GET  /api/weekly-financing/:id
```

状态：后端 API 已完成第一版。`generate` 支持日期窗口、`minCompanies`、`runResearch`、`sendEmail`、`sendTest` 等参数；`status` 返回已生成周报列表。

## 错误处理

- 数据不足：仍生成邮件草稿，但摘要说明“本周可确认事件较少”。
- Open Deep Research 未配置：跳过深度报告，保留 prompt。
- Open Deep Research 超时：邮件仍可生成，报告状态为 failed。
- 邮件发送失败：保留 HTML/Markdown 和错误原因，允许重发。
- 来源不足：公司保留在列表中但标记“待核验”，不进入重点公司。

## 开发计划

### Phase 1：离线周报生成

- 新增 weekly-financing 数据聚合服务。
- 新增 digest 结构生成服务。
- 新增 Markdown/HTML renderer。
- 新增 `scripts/weekly-financing-digest.mjs`。
- 输出 `events.json`、`email.md`、`email.html`、`research-prompt.md`。
- 测试覆盖去重、排序、邮件结构、prompt 结构。

### Phase 2：Open Deep Research 集成

- 新增 research service。
- 接入 `createOpenDeepResearchClient`。
- 支持 `--run-research`。
- 校验报告标题和来源。
- 输出 `research-report.md`。

### Phase 3：邮件发送

- 新增 email sender 抽象。
- 支持 SMTP 与 Resend。
- 支持 `--send-email` 和 `--send-test`。
- 记录发送结果。

状态：已完成第一版。默认 `WEEKLY_FINANCING_EMAIL_ENABLED` 未开启时不会真实发送，只写 `email-result.json` 和 `digest.json.email.status=skipped`。

### Phase 4：线上自动化

- 增加运行锁。
- 增加 systemd/start.sh 可选 worker。
- 增加管理 API。
- 增加前端预览和发送按钮。

## 第一版验收标准

- 可以在本地和线上用脚本指定日期范围生成周报文件。
- 邮件 Markdown 至少包含：摘要、重点公司、国内融资、美国融资、行业观察、深度报告入口。
- `research-prompt.md` 包含结构化事件列表和固定报告大纲。
- 未配置 Open Deep Research 时脚本不失败。
- 未配置邮件发送时脚本不失败。
- 国内和 US 数据不会互相污染搜索/归档规则。
- 所有重点公司都有至少一个来源 URL 或明确标记待核验。
