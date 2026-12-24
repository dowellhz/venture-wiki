---
Status: Reference
Updated: 2026-07-19
---

# Legacy Data Normalizer、Backfill 与 Audit 设计方案

## 背景

线上已经出现过历史数据形态和当前读取契约不一致的问题：行业/速递报告的正文实际存在，但旧记录缺少 `renderMode`、`industryReportId` 或报告表引用信息，详情页只能显示标题、摘要，无法稳定读到正文。

这类问题如果继续通过单点 hotfix 处理，会形成三类风险：

- 读路径风险：API、前端、脚本各自猜测旧数据形态，行为不一致。
- 写路径风险：回填脚本覆盖字段时没有统一审计，无法判断线上改了什么。
- 删除风险：兼容代码没有清单和退出条件，后续重构很难知道哪些 fallback 仍然必要。

本方案先做 `legacy-data-normalizer`、`backfill` 和 `audit` 三件事，把历史数据风险收敛到一个可测试、可观测、可逐步删除的边界。

## 目标

1. 建立统一的历史数据 normalizer，所有 Entry 详情读出的 DTO 在 repository 边界完成兼容，不让 API 路由和前端继续补字段。
2. 建立只读 audit，能列出线上历史数据问题、影响范围、严重级别和可回填程度。
3. 建立幂等 backfill，默认 dry-run，只有显式 `--apply` 才写库，并输出完整变更报告。
4. 优先解决线上风险最高的报告正文读取问题，包括行业报告和投融资速递。
5. 给每条兼容规则定义删除条件，避免 legacy 层长期膨胀。

## 非目标

- 不恢复 state fallback。`state.json` 只能作为离线迁移或灾备输入，不能作为线上详情读路径兜底。
- 不在前端做历史数据修复。前端只消费服务端给出的 canonical DTO。
- 不用正则推断语义字段，例如 CEO、融资轮次、风险结论。回填脚本只做可确定的结构修复。
- 不一次性修复所有历史问题。第一轮聚焦 Entry/Report 正文可读性和审计框架。

## 现状分析

### 已有能力

- `entry/entry-content-store.js` 已支持把过长 `companyIntro` 外置到 `objects/entries/<entryId>/companyIntro.md`，并通过 `companyIntroRef` 读回。
- `storage/postgres/postgres-industry-report-store.js` 已支持 `wiki_industry_reports` 表，报告正文可通过 `report_ref` 读回。
- `storage/postgres/postgres-core-data-store.js` 的详情读路径已经集中：
  `readEntryById -> hydrateEntryContent -> hydrateIndustryReportEntry -> normalizePersonEntryDerivedFields`。
- `scripts/repair-industry-report-refs.cjs` 已能修复部分行业报告引用。
- `scripts/state-architecture-audit.mjs` 和 `scripts/check-full-state-fallback-audit.mjs` 已有审计脚本形态。

### 主要缺口

- 行业/速递报告兼容逻辑散落在 `entry-content-store`、`postgres-industry-report-store` 和一次性 repair 脚本中，没有统一 legacy contract。
- `repair-industry-report-refs.cjs` 只覆盖 `entry_type='行业'` 且 `renderMode='markdown'` 的子集，容易漏掉缺少 `renderMode` 的旧记录和 `速递` 记录。
- 读路径目前能临时兼容缺少 `renderMode` 的报告，但没有返回结构化的 `repairs/issues`，线上无法统计还有多少历史数据依赖兼容。
- backfill 没有统一 dry-run、分域执行、审计输出和 apply 后校验。
- 兼容层没有删除条件，后续很难判断某个 fallback 是否已经可以移除。

## 设计原则

1. Repository 边界统一：legacy normalizer 只在 Postgres repository 读出 DTO 前运行。
2. 写入保持 canonical：新写入、发布、回填都写当前标准形态，不写 legacy 形态。
3. 只做确定性修复：字段缺失、引用补齐、数组规范化、bytes/preview 校验可以自动处理；语义判断不在脚本里猜。
4. Audit 先行：任何 backfill 先跑 audit，明确目标集合和预期变更。
5. Dry-run 默认：backfill 默认只输出计划，`--apply` 才修改数据。
6. 幂等可回滚：同一 backfill 重复执行不会产生额外变化；apply 前输出足够信息支持人工回滚。
7. 可删除兼容：每条 normalizer 规则都有 `code`、计数和退出条件。

## 目标架构

```text
Postgres raw rows
  -> row/data mapping
  -> hydrate external content refs
  -> hydrate report table refs
  -> legacy-data-normalizer
  -> domain derived-field normalizers
  -> API DTO

audit-legacy-data.mjs
  -> read raw rows + refs
  -> run checks
  -> JSON/console report

backfill-legacy-data.mjs
  -> run audit target query
  -> produce dry-run plan
  -> --apply writes canonical fields
  -> re-run focused audit
```

## 模块设计

### `entry/entry-legacy-normalizer.js`

职责：处理 Entry 通用历史形态，不访问数据库、不访问文件系统。

建议 API：

```js
function normalizeLegacyEntry(entry, context = {}) {
  return {
    value,
    repairs,
    issues
  };
}
```

`context` 只接收已由 repository 查询到的辅助信息，例如：

- `industryReport`
- `contentRefStatus`
- `sourceLinkStatus`
- `now`

第一轮规则：

- `entry.report.render_mode_missing`：`type` 为 `行业` 或 `速递`，且存在报告表记录或正文 ref 时，补 `renderMode: "markdown"`。
- `entry.report.id_missing`：存在 `wiki_industry_reports.entry_id` 记录但 Entry 缺 `industryReportId`，补标准 id。
- `entry.content.source_ids_invalid`：`sourceIds` 不是数组时规范为空数组或从报告 data 中复制确定值。
- `entry.content.preview_missing`：有正文内容或 ref 但缺 preview 时，在 backfill 里补 preview；运行时 normalizer 只记录 repair，不写库。

不处理：

- CEO、创始人、融资轮次、行业分类等语义字段。
- 根据标题猜测正文类型。
- 读取 `state.json`。

### `report/report-entry-legacy-normalizer.js`

职责：处理行业/速递报告的表记录和 Entry 展示字段映射。

第一轮规则：

- `report.ref.entry_linked`：报告表通过 `entry_id` 能命中 Entry，Entry 返回 DTO 必须包含完整 `companyIntro` 或明确的 `companyIntroHydrateError`。
- `report.ref.entry_fields_missing`：报告表已有 `report_ref/report_bytes/report_preview`，Entry 缺 `companyIntroRef/companyIntroBytes/companyIntroPreview` 时，运行时 DTO 补齐，backfill 可写回。
- `report.ref.broken`：`report_ref` 指向对象不存在或读取失败时，返回 preview，并记录 blocking issue。
- `report.data.source_ids_available`：报告 `data.sourceIds` 存在且 Entry `sourceIds` 为空时，DTO 使用该数组；backfill 可写回。

### `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`

职责：为 audit/backfill 提供只读查询和最小写入方法，不承载业务判断。

第一轮方法：

- `findLegacyReportEntryCandidates({ limit, entryIds, types })`
- `readReportEntryAuditBundle(entryId)`
- `applyReportEntryBackfill(entryId, patch, { client })`

这些方法只访问 Postgres 和内容对象引用状态，不把回填规则写进 SQL 字符串里。

### `scripts/audit-legacy-data.mjs`

只读脚本，默认不写任何数据。

建议参数：

- `--domain report-entry`：第一轮默认域。
- `--entry-id <id>`：只审计指定条目，可重复。
- `--limit <n>`：限制扫描数量。
- `--json`：输出 JSON。
- `--strict`：存在 `blocking` issue 时返回非 0。

输出结构：

```json
{
  "domain": "report-entry",
  "checked": 120,
  "summary": {
    "blocking": 2,
    "repairable": 18,
    "info": 34
  },
  "issues": [
    {
      "entryId": "entry_x",
      "code": "report.ref.broken",
      "severity": "blocking",
      "message": "report_ref points to missing content object"
    }
  ]
}
```

### `scripts/backfill-legacy-data.mjs`

默认 dry-run，显式 `--apply` 才写库。

建议参数：

- `--domain report-entry`
- `--entry-id <id>`
- `--limit <n>`
- `--apply`
- `--json`
- `--backup-note <text>`：把本次操作说明写入 backfill 报告。

回填输出必须包含：

- 将要修改的 Entry id。
- 每个字段的 before/after 摘要。
- 是否需要人工处理。
- apply 后 focused audit 的结果。

## 数据规则

### Canonical Report Entry Shape

行业/速递 Markdown 报告在 Entry DTO 中应满足：

- `type` 为 `行业` 或 `速递`。
- `renderMode` 为 `markdown`。
- `companyIntro` 为完整 Markdown 正文，详情读路径必须可返回。
- `companyIntroRef` 指向 `objects/entries/<entryId>/companyIntro.md`，当正文外置时必须存在。
- `companyIntroBytes` 为完整正文 bytes。
- `companyIntroPreview` 为正文预览，不代替正文。
- `industryReportId` 指向 `wiki_industry_reports.id`。
- `sourceIds` 为数组。

Postgres 持久化中，大正文优先放在内容对象和 `wiki_industry_reports.report_ref`，Entry JSONB 只保存 ref、bytes、preview、id 等元数据。

### Issue Severity

- `blocking`：当前线上会影响详情页正文、来源或发布状态读取，必须优先修复。
- `repairable`：可以通过确定性 backfill 写回 canonical 字段。
- `info`：运行时已能兼容，但应统计并设置删除条件。

### Repair Record

normalizer 和 backfill 使用同一组 code：

```js
{
  code: "entry.report.render_mode_missing",
  severity: "repairable",
  path: "renderMode",
  before: "",
  after: "markdown",
  source: "wiki_industry_reports.entry_id"
}
```

## Backfill 策略

### 第一阶段：报告 Entry 元数据

目标：解决行业/速递详情页正文读取风险。

可自动回填条件：

- `wiki_entries.id = wiki_industry_reports.entry_id`。
- Entry `type` 为 `行业` 或 `速递`。
- 报告表存在 `report_ref` 或可从标准路径 `objects/entries/<entryId>/companyIntro.md` 读到正文。
- 正文 bytes 大于 0。

写回字段：

- `renderMode = "markdown"`
- `industryReportId`
- `companyIntroRef`
- `companyIntroBytes`
- `companyIntroPreview`
- `sourceIds`，仅当 Entry 为空且报告 data 中是数组时写回。

禁止写回：

- 完整 `companyIntro` 大正文。
- AI 语义字段。
- 根据标题、摘要推断出来的字段。

### 第二阶段：来源引用一致性

目标：修复 `entry.sourceIds` 和 source 反向引用不一致。

只处理确定性情况：

- `entry.sourceIds` 指向不存在的 source：记录 blocking，不自动删除。
- source 明确只属于该 Entry，但反向引用缺失：可 backfill。
- Entry 没有 `sourceIds`，但报告 data/source relation 中有确定数组：可 backfill。

### 第三阶段：人物/公司派生字段审计

目标：只审计派生字段是否缺失或旧形态，不在第一轮自动语义修复。

示例：

- 人物条目关系字段旧形态。
- 公司 `companyIntroData` 缺少当前 schema 必需容器。
- aliases 类型不稳定。

这些问题第二轮再做 domain normalizer 或 AI/领域模型重算。

## Audit 检查清单

第一轮 `report-entry` 域：

- `行业/速递` Entry 是否能命中报告表。
- 报告表命中时，Entry 是否有 `renderMode: "markdown"`。
- 报告表命中时，Entry 是否有 `industryReportId`。
- `report_ref` 是否可读取。
- `companyIntroRef` 是否可读取。
- `report_bytes/companyIntroBytes` 是否和实际正文 bytes 一致。
- `report_preview/companyIntroPreview` 是否非空。
- `sourceIds` 是否为数组。
- 详情读路径是否能返回非空完整 `companyIntro`。

后续域：

- `source-link`：Entry/source 双向引用一致性。
- `person-derived`：人物派生字段旧形态。
- `company-profile`：公司结构化字段容器旧形态。
- `legacy-job-state`：`wiki_app_state.jobs` 到 job 表迁移残留。

## 开发计划

### 步骤 1：设计落地与测试 fixture

- 新增本设计文档。
- 新增历史报告 Entry fixture，覆盖缺 `renderMode`、缺 `industryReportId`、缺 preview、断 ref、速递类型。
- 明确 normalizer code 清单。

验收：

- 文档说明边界、删除条件和 rollout。
- fixture 不依赖真实数据库、网络或线上文件。

### 步骤 2：实现 normalizer

- 新增 `entry/entry-legacy-normalizer.js`。
- 新增 `report/report-entry-legacy-normalizer.js`。
- 在 `createPostgresEntryReadStore` 详情读路径中接入。
- 保持 `readEntriesByNames` 等轻量列表读不拉取大正文。

验收：

- 单测覆盖所有第一轮规则。
- 缺字段的旧报告 Entry 读出时得到 canonical DTO。
- normalizer 返回 `repairs/issues`，但 API 默认不暴露内部字段，避免污染前端契约。

### 步骤 3：实现 audit

- 新增 `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`。
- 新增 `scripts/audit-legacy-data.mjs`。
- 支持 `--domain report-entry --entry-id --limit --json --strict`。

验收：

- audit 默认只读。
- `--strict` 在 blocking issue 时返回非 0。
- JSON 输出可作为 backfill dry-run 输入依据。

### 步骤 4：实现 backfill

- 新增 `scripts/backfill-legacy-data.mjs`。
- 默认 dry-run，`--apply` 才写库。
- 只回填第一阶段报告 Entry 元数据。
- apply 后自动运行 focused audit。

验收：

- 重复执行 `--apply` 幂等。
- dry-run 和 apply 输出字段级 before/after。
- broken ref 不自动覆盖，只输出 blocking issue。

### 步骤 5：线上执行流程

1. 本地跑 `npm run check`。
2. 部署 normalizer 和 audit 脚本。
3. 线上执行只读 audit：
   `node scripts/audit-legacy-data.mjs --domain report-entry --json`
4. 线上执行 dry-run：
   `node scripts/backfill-legacy-data.mjs --domain report-entry --json`
5. 备份数据库或确认最近备份可用。
6. 线上执行 apply：
   `node scripts/backfill-legacy-data.mjs --domain report-entry --apply --json`
7. 重新跑 audit，确认 blocking 为 0。
8. 抽查行业/速递详情页正文可完整加载。

## 测试计划

新增测试：

- `tests/entry-legacy-normalizer.test.js`
- `tests/report-entry-legacy-normalizer.test.js`
- `tests/legacy-data-audit-store.test.js`
- `tests/audit-legacy-data-script.test.js`
- `tests/backfill-legacy-data-script.test.js`

重点用例：

- 旧行业报告缺 `renderMode`，但报告表和正文对象存在。
- 旧速递报告缺 `industryReportId`，但 `wiki_industry_reports.entry_id` 存在。
- Entry `companyIntroRef` 断链，但报告表 `report_ref` 可读。
- 报告表 `report_ref` 断链，只能返回 preview，产生 blocking issue。
- `sourceIds` 为字符串或 null，被 DTO 规范为数组。
- backfill dry-run 不调用写入方法。
- backfill apply 重复执行无新增变更。

运行要求：

- `npm run check:syntax`
- `npm run lint`
- `npm test`

## 风险与缓解

### 风险 1：回填误写线上数据

缓解：

- dry-run 默认。
- `--apply` 显式开启。
- 字段级 before/after 输出。
- 只写确定性元数据，不写语义字段和大正文。
- apply 后 focused audit 立即校验。

### 风险 2：normalizer 掩盖新写入 bug

缓解：

- 每条兼容规则有 code 和计数。
- 新写入路径必须写 canonical shape。
- audit 可以区分新近数据和历史数据。
- 当同类 repair 在新数据上出现，视为写路径 bug。

### 风险 3：详情读路径变慢

缓解：

- normalizer 是纯函数，不访问数据库和文件。
- 大正文只在详情读路径 hydration，列表和目录不拉取。
- audit/backfill 分页扫描。

### 风险 4：语义字段被错误修复

缓解：

- 本轮禁止脚本推断语义字段。
- 人物、公司、融资语义字段只做 audit，不做自动 backfill。
- 后续需要修复时走 AI/领域模型和质量门禁。

## 删除条件

每条 legacy rule 都需要满足以下条件后才能删除：

- backfill 已在线上执行。
- 连续两周 audit 中该 rule 命中为 0，或只命中明确豁免数据。
- 相关写路径测试证明新数据不会再产生该旧形态。
- 删除 normalizer 规则后，回归测试仍覆盖历史 fixture 的迁移后形态。

第一批可删除候选：

- `entry.report.render_mode_missing`
- `entry.report.id_missing`
- `report.ref.entry_fields_missing`
- `entry.content.source_ids_invalid`

## 第一轮交付边界

第一轮只交付：

- legacy normalizer 的报告 Entry 规则。
- report-entry audit。
- report-entry backfill。
- 对应单测和脚本测试。

不在第一轮交付：

- source 双向引用自动修复。
- 人物/公司语义字段重算。
- job state 迁移。
- 前端兼容逻辑新增。

这个边界能直接解决当前线上历史报告正文风险，同时为后续历史数据治理提供统一框架。
