---
Status: InProgress
Updated: 2026-07-19
---

# Full-State 清理开发计划

## 背景

当前项目仍有部分业务模块通过 `readState()`、`writeState()`、`readFullStateFallback()` 或 `appendFullStateReadFallback()` 读写整份 Wiki 状态。

这类 full-state 通常包含：

```js
{
  entries: [],
  drafts: [],
  sources: [],
  pipeline: []
}
```

full-state 的问题：

- 读取慢：只需要一个条目或几个来源，却读取整份状态。
- 写入风险高：多个流程并发写整份 state，容易发生覆盖。
- 前端容易闪烁：轻量 state、full state、缓存补渲染的时机不一致。
- 领域边界不清晰：业务服务不知道自己真正依赖的是 entry、source、draft 还是 pipeline。
- 不利于 Postgres 化：数据库已经支持按 ID 精确读写，但 fallback 会绕回旧的整库 JSON 模式。

## 总目标

普通线上路径不再触发 full-state read/write。

最终完成口径：

- `tests/architecture-boundaries.baseline.json` 的 `stateFallbackFiles` 从当前数量逐步清零。
- 如果必须保留 fallback，只允许保留在明确的 local/disaster recovery adapter。
- 业务目录禁止直接使用：
  - `readState(`
  - `writeState(`
  - `readFullStateFallback`
  - `writeFullStateFallback`
  - `appendFullStateReadFallback`
  - `appendFullStateWriteFallback`
- 线上 24 小时内：
  - `state.full_state_read_fallback = 0`
  - `state.full_state_write_fallback = 0`
- 核心页面 Playwright 验收通过。

## 当前基线

当前 `stateFallbackFiles` 已清零。历史清理范围主要集中在：

- Auth
- Feishu / QA
- Entry workflow
- Person
- Wiki lint
- Radar
- Weekly financing
- PDF/report bundle
- Route-level compatibility fallback

仍保留的 full-state 兼容逻辑必须位于明确的 `storage/local`、启动/迁移、worker 启动或 disaster recovery adapter 边界内；业务目录不得直接调用 `readState()` / `writeState()`。

## 实施原则

- 不能直接删除 fallback。必须先补 targeted repository/query service。
- 每清理一个模块，都要补测试证明主路径不再调用 full-state。
- 测试中应把 `readState`、`writeState`、`readFullStateFallback` mock 成 `throw`。
- 每个阶段都必须减少 baseline 或明确说明为何不能减少。
- 所有 mutation 应通过 repository command 或 Unit of Work 完成。
- full-state 只能作为 local/disaster adapter，不允许作为普通业务兼容路径。

## 阶段 0：防线与观测

### 范围

- `tests/architecture-boundaries.test.js`
- `tests/architecture-boundaries.baseline.json`
- `docs/storage-fallback-boundaries.md`
- 状态页或审计统计

### 工作内容

1. 强化架构测试。
   - 新业务文件出现 `readState(`、`writeState(`、`readFullStateFallback` 直接失败。
   - 允许列表只能来自 baseline。
   - baseline 只能减少，不能增长。

2. 增加 full-state 审计统计。
   - 最近 1 小时 fallback 次数。
   - 最近 24 小时 fallback 次数。
   - 按 scope 聚合，例如 `api.entries.detail`、`qa.context`、`feishu.intent`。

3. 更新文档。
   - 定义 full-state。
   - 定义允许存在的位置。
   - 定义每类 fallback 的退出路径。

### 验收标准

- `npm run test:architecture` 通过。
- 新增一个业务模块 `readState()` 会被架构测试拦住。
- 状态页或日志能看到 fallback 统计。
- baseline 文件数量不增加。
- 文档明确写出 local/disaster adapter 的例外范围。

## 阶段 1：报告、详情、PDF 读取路径

### 范围

- `routes/entry-read-routes.js`
- `report/entry-pdf-bundle-reader.js`
- `report/entry-pdf-service.js`
- `routes/api-router.js`
- `routes/api-route-registry.js`
- `storage/postgres/*`
- `tests/api-router.test.js`
- `tests/entry-pdf-service.test.js`

### 目标

行业报告、速递、详情页、Markdown 下载、PDF 导出都通过 targeted bundle reader 读取，不再依赖 full-state。

### 需要补的服务

`EntryDetailBundleReader`：

- `readEntryById(entryId)`
- `readSourcesByIds(sourceIds)`
- `readEntryDetailBundle(entryId)`

`EntryPdfBundleReader`：

- 复用 `EntryDetailBundleReader`
- 不再读整份 state

必须保留字段：

- `id`
- `title`
- `type`
- `renderMode`
- `companyIntro`
- `sections`
- `sourceIds`
- `sources`
- `researchPlan`
- `fieldEvidence`
- `citations`

### 开发步骤

1. 梳理入口：
   - `/api/entries/detail`
   - `/api/entries/pdf`
   - `/api/entries/markdown`

2. 新增 targeted bundle reader。

3. 确认 Postgres store 能返回完整 entry JSON。

4. 替换 `readFullStateFallback("api.entries.detail")`。

5. 替换 `report/entry-pdf-bundle-reader.js` 的 full-state fallback。

6. 移除对应 baseline。

### 单元验收

- `api router hydrates industry report detail through repository without state fallback`
- `api router entry markdown endpoint downloads industry report body`
- `api router entry pdf endpoint uses targeted bundle reader`
- `entry pdf service can render from targeted bundle without full state read`
- 上述测试中 `readState/readFullStateFallback` mock 为 `throw`，仍通过。

### Playwright 验收

- 打开一个行业报告详情页。
- 页面显示 Markdown 正文。
- 页面不是空白。
- 页面不会 loading 完成后再次回到 loading。
- 点击下载 Markdown 成功。
- 点击导出 PDF 成功。
- 关系图、引用来源仍显示。

### 线上验收

- 连续访问行业详情页 5 次。
- 审计无 `api.entries.detail` full-state fallback。
- 服务日志无 PDF/Markdown 相关异常。

## 阶段 2：QA 与飞书上下文

### 范围

- `qa/qa-service.js`
- `connectors/feishu-connector.js`
- `connectors/feishu/feishu-intent-router-service.js`
- `connectors/feishu/qa-router.js`
- `connectors/feishu/selection-handler.js`
- `tests/qa-service.test.js`
- `tests/feishu-connector.test.js`
- `tests/feishu-intent-router-service.test.js`

### 目标

QA 和飞书问答不再通过 full-state 构造上下文。

### 需要补的服务

`QaContextRepository`：

- `searchEntries(query, limit)`
- `readEntryWithSources(entryId)`
- `readSourcesByEntryId(entryId)`

`FeishuConversationStore`：

- active company
- last selection list
- pending creation state
- pending material state

`CompanyLookupService`：

- 通过 repository 查公司
- 不扫 full-state

### 开发步骤

1. `qa-service` 改为通过 entry/source query 构造上下文。

2. `feishu-intent-router-service` 改为通过 `CompanyLookupService` 生成公司 hint。

3. `selection-handler` 使用 last selection item 的 `entryId/companyName`，需要详情时走 repository。

4. `qa-router` active company 上下文改为 conversation store + repository。

5. 移除 QA/Feishu baseline。

### 单元验收

- QA 问答时 `readState` mock 为 `throw`。
- 飞书问公司详情不触发 full-state。
- 飞书编号选择能返回对应公司详情。
- 飞书 active company 连续追问可用。
- 公司不存在时返回明确提示。

### 集成验收

- `tests/qa-service.test.js` 增加 repository-only 场景。
- `tests/feishu-connector.test.js` 中 QA、selection、source command 主路径不读 full-state。
- 审计不出现 `qa.*`、`feishu.*` full-state scope。

## 阶段 3：Entry 工作流写路径

### 范围

- `entry/entry-approval-command.js`
- `entry/entry-approval-finalize-service.js`
- `entry/entry-approval-quality-gate-service.js`
- `entry/entry-auto-fix-draft-service.js`
- `entry/entry-delete-action-service.js`
- `entry/entry-reject-draft-action-service.js`
- `entry/entry-source-ref-action-service.js`
- `entry/entry-regeneration-auto-approval-service.js`
- `entry/entry-regeneration-persistence-service.js`
- `entry/entry-regeneration-source-hydration-service.js`
- `entry/entry-workflow-service.js`
- `tests/entry-workflow-service.test.js`

### 目标

发布、退回、删除、source ref、再生成不再写整份 state。

### 需要补的 repository/command

`EntryWorkflowRepository`：

- `readDraftById`
- `readEntryById`
- `readSourcesByIds`
- `writeDraft`
- `writeEntry`
- `deleteEntry`
- `updateSourceRefs`
- `updatePipelineItems`
- `commitApproval`

Commands：

- `ApproveDraftCommand`
- `RejectDraftCommand`
- `DeleteEntryCommand`
- `RegenerateEntryCommand`
- `UpdateSourceRefCommand`

### 开发步骤

1. 保留旧 `approveDraftInState(state)`，新增 repository command。

2. 发布流程迁移到 Unit of Work。
   - draft -> entry
   - source usedBy 更新
   - pipeline 更新
   - audit/event emit
   - version record

3. 退回流程迁移。

4. 删除流程迁移。

5. 再生成流程迁移。

6. 移除 entry workflow baseline。

### 单元验收

- approve/reject/delete/source-ref/regenerate 测试中 `readState/writeState` mock 为 `throw`。
- 发布后 entry 存在。
- draft 状态正确。
- source refs 正确。
- pipeline 状态正确。
- version 记录正确。
- 失败时事务回滚。

### Playwright 验收

- 发布草稿成功。
- 退回草稿成功。
- 删除条目成功。
- 重新生成并发布成功。
- 页面不出现二次 loading。

## 阶段 4：Person

### 范围

- `person/ceo/person-ceo-enrichment-service.js`
- `person/services/person-duplicate-judge-worker-service.js`
- `person/services/person-duplicate-merge-service.js`
- `person/services/person-source-enrichment-service.js`
- `tests/person-*.test.js`

### 目标

人物 enrichment、重复判断、人物合并不再扫 full-state。

### 需要补的 repository

`PersonRepository`：

- `readPersonById`
- `readPeopleForDuplicateScan`
- `readCompanyById`
- `readCompaniesByPersonId`
- `writePerson`
- `mergePerson`
- `updateCompanyPersonLinks`
- `writePersonSourceEnrichment`

`PersonDuplicateRepository`：

- duplicate queue
- resolved decisions
- review queue

### 开发步骤

1. CEO enrichment 按 `personId/companyId` 精确读取。

2. duplicate judge 使用人物 query，不再扫 entries。

3. duplicate merge targeted read survivor/duplicate/affected companies。

4. source enrichment targeted read person/sources。

5. 移除 person baseline。

### 单元验收

- CEO enrichment 不读 full-state。
- duplicate scan 不读 full-state。
- merge 不读 full-state。
- merge 后 survivor 保留。
- duplicate 删除。
- 公司关系去重。
- version 记录存在。

### Playwright 验收

- 人物详情打开。
- 人物页点击关联公司可打开公司。
- 人物合并审核队列可操作。
- 页面不二次 loading。

## 阶段 5：Radar、Weekly、Auth、Wiki Lint

### Radar 范围

- `radar-company/admin-service.js`
- `radar-company/financing-auto-ingest-job-store.js`
- `radar-company/financing-radar-state-access.js`
- `radar-company/radar-ingest-admission-service.js`
- `us-company/radar-state-service.js`

### Radar 验收

- 雷达状态页可打开。
- retry/archive/enrich/publish 不读 full-state。
- worker startup 不读 full-state。

### Weekly 范围

- `weekly-financing/weekly-financing-service.js`

### Weekly 验收

- 订阅不读 full-state。
- 退订不读 full-state。
- 发送周报不读 full-state。
- 重发周报不读 full-state。
- 邮件附件可生成。

### Auth 范围

- `auth/auth-service.js`
- `auth/auth-state-access.js`

### Auth 验收

- 登录不读业务 full-state。
- 登出不读业务 full-state。
- 创建用户不读业务 full-state。
- 修改密码不读业务 full-state。
- 文件 fallback 只在 local/disaster adapter。

### Wiki Lint 范围

- `quality/wiki-lint-service.js`
- `routes/wiki-lint-routes.js`

### Wiki Lint 验收

- lint run 不读 full-state。
- lint apply 不读 full-state。
- lint status 不读 full-state。
- remediation worker 可用。
- stale findings flush 正确。

## 阶段 6：最终封口

### 工作内容

1. `stateFallbackFiles` 清零，或只保留明确 local/disaster adapter。

2. 业务目录完全禁止 full-state API。

3. 删除不再使用的 fallback audit scope。

4. 更新文档和 `CHANGELOG.md`。

5. 部署后观察 24 小时。

### 最终验收

- `npm run check` 通过。
- `npm run test:e2e` 通过。
- Playwright 验收通过：
  - 公司/人物/行业/速递切换
  - 行业报告打开
  - Markdown 下载
  - PDF 导出
  - 人物点击公司
  - 证据引用跳转
  - QA 搜索
- 线上 24 小时：
  - `state.full_state_read_fallback = 0`
  - `state.full_state_write_fallback = 0`
- 状态页无 fallback 告警。
- 主要页面无加载完成后再次 loading。

## 每阶段交付标准

每个阶段必须交付：

- 代码改动。
- 对应测试。
- baseline 减少。
- `npm run check` 通过。
- 关键路径 Playwright 或 API smoke。
- `CHANGELOG.md` 更新。
- 一个 Conventional Commit。

## 推荐执行批次

第一批：

- `report/entry-pdf-bundle-reader.js`
- `routes/entry-read-routes.js`
- 行业报告/PDF/Markdown 验收

第二批：

- `qa/qa-service.js`
- `connectors/feishu/qa-router.js`
- `connectors/feishu/selection-handler.js`

第三批：

- entry approval/reject/delete/source-ref/regeneration

第四批：

- person enrichment/duplicate/merge

第五批：

- radar/weekly/auth/wiki-lint

## 风险控制

- 不允许只删 fallback。
- 不允许为了减少 baseline 牺牲本地或线上功能。
- 每次迁移只动一个领域。
- 每次迁移都要补“repository-only”测试。
- 用户可见路径必须补 Playwright 或 API smoke。
