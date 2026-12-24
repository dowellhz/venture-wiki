---
Status: Done
Archived: 2026-07-19
---

# 前端性能交互项目实施记录

## 目标

减少前端小交互触发的大范围重绘，避免输入框、分页、筛选、展开收起等操作隐式扫描大列表或重建整页。

## 原则

- 高频输入不直接驱动目录或详情重绘。
- 列表翻页只更新列表页片段。
- 筛选变更才重算筛选结果；翻页复用缓存。
- 详情页重区块延迟渲染，不阻塞点击响应。
- 每个阶段必须有回归测试。

## 阶段计划

### 阶段一：搜索框提交语义

状态：已完成

- 搜索框只在 Enter 时提交搜索。
- 输入、删除、粘贴不触发右侧内容变更。
- 目录模型不再读取搜索框当前值作为隐式过滤条件。
- 已提交搜索态由 `GlobalSearchController` 持有。
- 输入事件不再绑定搜索处理；只有 Enter 触发提交。

验收：

- 输入事件不会调用搜索或重绘。
- Enter 触发搜索。
- 目录翻页/筛选不会因为搜索框里有字而过滤目录。

### 阶段二：高频事件审计

状态：已完成

- 审计 `input`、`change`、`keyup`、`selectionchange`、`mouseup`、`focusout`。
- 标出会调用 `render()`、`renderWikiRoute()`、`renderEntryDetail()` 的路径。
- 将无必要的全局 flush 改成目标区域 flush。

审计结论：

| 触发源 | 原行为 | 处理结论 |
| --- | --- | --- |
| `#globalSearch input` | 曾隐式驱动搜索和目录过滤 | 已在阶段一移除，只保留 Enter 提交 |
| `document selectionchange` | 无目标区域，只用于选区结束后的延迟渲染恢复 | 保留；选区事件本身没有可靠 target，内部 controller 继续守卫 |
| `document mouseup/keyup` | 全局调用详情、应用、批量结果三个延迟 flush | 已收窄；只在 `#entryDetail`、`.view.active`、`#batchIngestResults` 内触发对应 flush |
| `document focusout` | 全局调用详情、应用、批量结果、用户管理、管理配置 flush | 已收窄；只在相关容器内触发对应 flush |
| `document input` | QA 草稿、来源 URL 补行、文本计数 | 保留；不直接触发页面重绘 |
| `document change` | 运行配置、公司筛选、文件输入 | 保留；配置和筛选是明确提交型变更，文件输入只更新上传状态 |
| 富文本编辑器 `input` | 同步隐藏字段和编辑草稿 | 保留；不调用全局 render |
| 目录分页 action | 公司目录已局部刷新；人物/行业仍刷新目录文章 | 阶段三继续拆局部刷新 |
| 详情页异步 hydrate | 数据回来后 `renderEntryDetail()` | 非高频输入；阶段四按重区块继续拆分 |

验收：

- 形成清单。
- 每个高风险路径有处理结论：保留、收窄、拆局部刷新。

### 阶段三：目录和列表局部化

状态：已完成

- 公司目录翻页已拆成 `CompanyDirectoryPageController` 局部更新。
- 人物目录、行业目录和通用类型目录分页已走 `renderDirectoryPageRoute()`。
- 非公司目录分页只替换 `.company-list-meta`、`.company-list-report`、`.company-pagination`，保留目录头、筛选提示、图谱等稳定区域。

验收：

- 翻页不调用全局 shell render。
- 分页测试覆盖公司和通用目录局部替换，actions 测试覆盖非公司目录分页入口。

### 阶段四：详情页重区块按需渲染

状态：已完成

- 公司详情来源依据、时间线、来源引用已延迟。
- 条目 QA 浮层已局部更新，打开/收起、提交中、进度消息、最终答案不再重建整篇详情。
- 版本面板和字段版本保留整详情刷新；它们会改变编辑/恢复状态，后续如需优化应单独拆状态面板。

验收：

- 打开详情先渲染主体。
- 大区块用空闲时段或按需展开渲染。
- QA 交互测试覆盖浮层局部替换。

### 阶段五：性能回归测试与部署检查

状态：已完成

- 增加 jsdom 初始化烟测，防止脚本初始化顺序问题导致右侧空白。
- 增加关键交互回归测试：搜索、翻页、筛选、打开详情。
- 部署前从干净提交或干净 worktree 发布，避免混入无关未提交改动。

验收：

- `npm test` 通过：835 个测试。
- `npm run check:syntax` 通过：360 个 JavaScript 文件。
- 本项目已完成本地开发闭环；远端部署需从已提交版本发布，避免混入当前 worktree 里的无关未提交改动。

### 阶段六：目录数据服务端分页和轻量索引

状态：待开发

问题判断：

- 当前前端启动后仍会通过 `/api/state/core` 获取所有 compact entries。
- 公司目录、行业目录和人物目录在前端用 `state.entries` 做分类、计数、筛选、排序和分页。
- 公司数量 246 本身不大，但每个 entry 仍包含摘要、正文片段、sections、分类、人物派生所需字段等。前端反复扫描这些对象会让目录切换、分页和搜索后的恢复变慢。
- 前面阶段已经减少了 DOM 全局刷新，但数据层仍是“全量列表下发 + 浏览器分页”，这是继续卡顿的主要架构负担。

目标：

- 首页和目录页不再依赖完整 `entries` 扫描。
- 前端只拿当前目录所需的轻量数据和当前页数据。
- 点击条目时再按 `entryId` 拉完整详情。
- 公司、行业、人物三类目录都走统一的目录查询接口，但各自保留领域排序和筛选规则。

#### 6.1 数据契约

新增目录专用 API：

```text
GET /api/wiki-directory/summary
GET /api/wiki-directory/entries?type=公司&page=1&pageSize=10&level1=&level2=&layout=list
GET /api/wiki-directory/entries?type=行业&page=1&pageSize=10&graphType=&graphKey=
GET /api/wiki-directory/entries?type=人物&page=1&pageSize=15&level1=&level2=
```

`summary` 返回：

```js
{
  counts: {
    公司: 246,
    行业: 31,
    人物: 209
  },
  companyTaxonomy: [
    { level1: "AI", count: 100, level2: [{ name: "模型", count: 20 }] }
  ],
  personTaxonomy: [
    { level1: "AI", count: 80, level2: [{ name: "模型", count: 15 }] }
  ]
}
```

`entries` 返回：

```js
{
  type: "公司",
  route: { level1: "", level2: "", page: 1, pageSize: 10 },
  total: 246,
  totalPages: 25,
  currentPage: 1,
  entries: [
    {
      id: "entry_...",
      title: "公司名",
      type: "公司",
      summary: "一句话摘要",
      aliases: ["XSKY"],
      categoryText: "AI / 基础设施",
      stage: "B轮",
      updatedAt: "2026-06-28T..."
    }
  ]
}
```

原则：

- 目录 API 只返回列表需要的字段，不返回完整 `companyIntro`、长 `sections`、source 全量内容。
- 详情页继续使用现有 `/api/entries/detail?entryId=...`。
- 搜索继续使用 `/api/search`，搜索结果点击后进入详情接口。

#### 6.2 后端实现步骤

1. 新增目录查询服务

   文件建议：

   - `entry/wiki-directory-query-service.js`
   - 或按领域拆为 `company/directory/company-directory-query-service.js`、`person/directory/person-directory-query-service.js`

   职责：

   - 从 Postgres store 优先读取轻量 entry row。
   - 文件状态 fallback 时从 state 构造同样的轻量返回。
   - 统一排序、分页、分类计数。

2. 扩展 Postgres store 读取能力

   需要支持：

   - 按 type 读取分页 entry summary。
   - 按公司 taxonomy 计算一级/二级计数。
   - 按人物 taxonomy 计算一级/二级计数。
   - 行业按 research graph filter 查询时保留现有过滤能力。

   如果短期不想改 SQL 过深，第一版可以服务端读取 compact entries 后在 Node 端分页；这仍然比前端全量扫描更好，因为浏览器不用持有和反复计算。

3. 新增 API 路由

   在 `routes/api-router.js` 增加：

   - `GET /api/wiki-directory/summary`
   - `GET /api/wiki-directory/entries`

   测试覆盖：

   - 公司分页只返回当前页。
   - 公司分类计数正确。
   - 人物目录继承公司分类。
   - 行业目录支持 graph filter。
   - fallback 不读取敏感 runtime 字段。

#### 6.3 前端实现步骤

1. 新增目录 API client

   文件建议：

   - `frontend/wiki-directory-client.js`

   职责：

   - 读取 summary。
   - 读取当前 route 对应 page。
   - 提供内存缓存，key 包括 `type/page/pageSize/level1/level2/layout/filter`。

2. 改造 `wiki-directory-view-model.js`

   第一阶段不要一次性删掉本地计算逻辑，先做双轨：

   - 有远端 page payload 时，优先使用远端 payload。
   - 没有远端 payload 时，回退现有本地 `state.entries` 逻辑。

   这样可以降低上线风险。

3. 改造 `CompanyDirectoryPageController`

   当前分页只替换 DOM 片段，但数据来自本地全量缓存。改成：

   ```text
   用户点页码
     -> route selector 更新 page
     -> 调目录 API 取当前页
     -> 替换列表 meta/report/pagination
   ```

   失败时回退到现有本地分页，并显示轻量错误提示或静默回退。

4. 启动加载优化

   当前 `hydrateServerCoreBundle()` 仍拿所有 compact entries。阶段六后目标是：

   - 首屏只需要 summary + 当前目录第一页。
   - `state.entries` 可以只保留已打开过的详情或当前页轻量 entry。
   - 详情点击再补完整 entry。

   第一版可以保留 `/api/state/core`，但目录优先走新 API；等稳定后再减少 core entries 下发。

#### 6.4 分批开发计划

第一批：后端目录只读 API

- 增加 `wiki-directory-query-service`。
- 增加 summary 和 entries 两个 API。
- fallback 先从现有 state 计算，保证不阻塞。
- 测试：API 返回当前页、总数、分类计数。

第二批：前端目录 client 和公司目录接入

- 新增 `frontend/wiki-directory-client.js`。
- 公司目录首页、列表页、翻页改用远端 page payload。
- 保留本地回退。
- 测试：点击公司翻页只请求当前页，DOM 只替换列表片段。

第三批：人物目录接入

- 人物目录使用服务端分页。
- 人物分类计数由 summary 提供。
- 测试：人物一级/二级分类和分页稳定。

第四批：行业目录接入

- 行业普通列表服务端分页。
- research graph filter 参数下推到目录 API。
- 测试：行业 graph filter 不再前端扫全部行业正文。

第五批：首屏 hydration 瘦身

- 首屏从 `/api/state/core` 改成 `summary + current page + auxiliary bundle`。
- 只在需要离线 fallback 或管理功能时读取完整 core entries。
- 测试：首屏 payload 不包含全量 entries，打开详情仍能按 entryId 拉完整条目。

#### 6.5 验收标准

- 公司目录翻页不再依赖前端全量 `state.entries`。
- 首页目录卡片计数来自 summary，不前端扫描全部 entries。
- 点击公司详情时才拉完整 entry。
- 搜索结果页不受目录 payload 影响。
- 保留本地 fallback，接口失败时页面不空白。
- `npm run check` 通过。

#### 6.6 风险和注意点

- 人物目录目前会从公司 CEO 派生 seeded persons，服务端 summary 必须复用同样规则，否则前后端计数不一致。
- 公司分类依赖 `companyTaxonomy` 和正文/sections 里的投资领域，服务端轻量索引要保留分类依据，不能只返回 title。
- 行业 graph filter 目前会扫描标题、summary、companyIntro、sections，服务端下推时要确认过滤语义一致。
- 本地开发无 Postgres 时必须有 state fallback。
- 不要一次性删除前端本地目录计算；先双轨、再收敛。
