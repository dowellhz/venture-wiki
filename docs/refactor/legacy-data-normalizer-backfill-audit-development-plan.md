---
Status: Reference
Updated: 2026-07-19
---

# Legacy Data Normalizer、Backfill 与 Audit 开发计划

## 目标

基于 `docs/refactor/legacy-data-normalizer-backfill-audit-design.md`，第一轮只完成 `report-entry` 域的历史数据治理闭环：

1. 运行时能统一读取旧行业/速递报告数据。
2. audit 能只读发现线上历史数据问题。
3. backfill 能 dry-run 和幂等写回确定性元数据。
4. 全流程不引入 state fallback，不在前端做兼容修复。

## 开发顺序

### 阶段 0：准备和边界确认

范围：

- 确认当前详情读路径：
  `readEntryById -> hydrateEntryContent -> hydrateIndustryReportEntry -> normalizePersonEntryDerivedFields`。
- 确认第一轮只覆盖 `report-entry` 域。
- 确认不修改前端、不读取 `state.json`、不自动修复语义字段。

产出：

- 本开发计划文档。

验收：

- 文档列出每阶段文件、测试和停止条件。
- `git diff --check` 通过。

停止条件：

- 如果发现报告正文读取不再走 Postgres repository，而是存在另一个线上入口，需要先更新设计再开发。

### 阶段 1：建立测试 fixture 和 code 清单

新增文件：

- `tests/fixtures/legacy-report-entries.js`

修改文件：

- 无业务代码修改。

fixture 覆盖：

- 旧行业报告缺 `renderMode`。
- 旧行业报告缺 `industryReportId`。
- 旧速递报告缺 `industryReportId`。
- Entry `companyIntroRef` 断链，但报告表 `report_ref` 可读。
- 报告表 `report_ref` 断链，只能用 preview。
- `sourceIds` 为 `null`、字符串、空数组。

code 清单：

- `entry.report.render_mode_missing`
- `entry.report.id_missing`
- `entry.content.source_ids_invalid`
- `entry.content.preview_missing`
- `report.ref.entry_fields_missing`
- `report.ref.broken`
- `report.data.source_ids_available`

测试：

- 这一阶段只新增 fixture，可先不接入测试。

验收：

- fixture 不依赖真实数据库、网络或文件系统。
- fixture 数据能表达 before/after，不包含线上真实敏感数据。

停止条件：

- 如果 fixture 需要真实对象文件才能表达场景，先抽象 content reader mock，不直接读取 `data/`。

### 阶段 2：实现纯函数 normalizer

新增文件：

- `entry/entry-legacy-normalizer.js`
- `report/report-entry-legacy-normalizer.js`
- `tests/entry-legacy-normalizer.test.js`
- `tests/report-entry-legacy-normalizer.test.js`

实现要求：

- normalizer 是纯函数，不访问数据库、不访问文件系统、不读 env。
- 返回结构固定为 `{ value, repairs, issues }`。
- `repairs/issues` 使用统一字段：
  `code`、`severity`、`path`、`before`、`after`、`source`、`message`。
- severity 只允许：
  `info`、`repairable`、`blocking`。
- 对 DTO 做运行时兼容，但不把 `repairs/issues` 混入最终 API 响应，除非调用方显式读取。

测试重点：

- 缺 `renderMode` 的行业/速递报告补成 `markdown`。
- 缺 `industryReportId` 时基于报告表 id 或 `industry_report_<entryId>` 补齐。
- Entry 缺 `companyIntroRef/companyIntroBytes/companyIntroPreview` 时，从 report record 映射到 DTO。
- `sourceIds` 非数组时规范为数组。
- 断 ref 只产生 `blocking issue`，不伪造完整正文。

命令：

- `node --test tests/entry-legacy-normalizer.test.js`
- `node --test tests/report-entry-legacy-normalizer.test.js`
- `npm run check:syntax`

验收：

- normalizer 单测通过。
- normalizer 不引入任何 Postgres、fs、runtime-config 依赖。

停止条件：

- 如果需要读取报告正文才能判断字段，应把读取放到 repository/audit bundle，不放进 normalizer。

### 阶段 3：接入详情读路径

修改文件：

- `storage/postgres/postgres-core-data-store.js`
- `storage/postgres/postgres-industry-report-store.js`
- `tests/postgres-wiki-store.test.js`

实现要求：

- 在 `readEntryById` 的详情读路径中接入 normalizer。
- 保持目录、搜索、`readEntriesByNames` 等轻量读路径不额外读取大正文。
- `hydrateIndustryReportEntry` 可以返回用于 normalizer 的 report context，但不要把内部审计字段暴露给 API。
- 现有 `normalizePersonEntryDerivedFields` 继续保留在 domain derived-field 层。

测试重点：

- 旧行业报告通过 `readEntryById` 能返回完整 `companyIntro`。
- 旧速递报告通过 `readEntryById` 能返回完整 `companyIntro`。
- 缺 `renderMode` 的旧记录仍能进入 markdown hydration。
- 列表读不新增报告正文读取。

命令：

- `node --test tests/postgres-wiki-store.test.js`
- `npm run check:syntax`

验收：

- 详情 DTO 满足 canonical report entry shape。
- API 层不需要新增兼容判断。
- 前端无需修改。

停止条件：

- 如果接入导致列表页读取大正文，必须先拆详情读和列表读，不继续扩大兼容逻辑。

### 阶段 4：实现 audit store 和 audit 脚本

新增文件：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`
- `scripts/audit-legacy-data.mjs`
- `tests/legacy-data-audit-store.test.js`
- `tests/audit-legacy-data-script.test.js`

实现要求：

- audit store 只提供查询和 bundle 组装，不承载业务修复规则。
- script 默认只读，不执行任何 UPDATE/INSERT/DELETE。
- 支持参数：
  `--domain report-entry`
  `--entry-id <id>`
  `--limit <n>`
  `--json`
  `--strict`
- `--strict` 在存在 blocking issue 时返回非 0。
- 输出包含 checked、summary、issues、repairable count。

测试重点：

- 默认模式不调用写方法。
- broken ref 产生 blocking。
- 缺 `renderMode`、缺 `industryReportId` 产生 repairable。
- `--strict` 行为正确。
- JSON 可解析且字段稳定。

命令：

- `node --test tests/legacy-data-audit-store.test.js`
- `node --test tests/audit-legacy-data-script.test.js`
- `npm run check:syntax`

验收：

- 本地 mock store 能完整跑 audit。
- audit 输出能直接指导 backfill dry-run。

停止条件：

- 如果 audit 需要线上数据库才能测试，先抽出 script core，使测试只依赖 mock client。

### 阶段 5：实现 backfill 脚本

新增文件：

- `scripts/backfill-legacy-data.mjs`
- `tests/backfill-legacy-data-script.test.js`

修改文件：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`

实现要求：

- 默认 dry-run。
- 只有 `--apply` 才写库。
- 支持参数：
  `--domain report-entry`
  `--entry-id <id>`
  `--limit <n>`
  `--apply`
  `--json`
  `--backup-note <text>`
- 只写确定性元数据：
  `renderMode`
  `industryReportId`
  `companyIntroRef`
  `companyIntroBytes`
  `companyIntroPreview`
  `sourceIds`，仅当可确定。
- 不写完整 `companyIntro` 大正文。
- 不写 AI 语义字段。
- apply 后自动运行 focused audit。

测试重点：

- dry-run 不写库。
- apply 写入字段级 patch。
- 重复 apply 幂等。
- broken ref 不写库，只输出 blocking。
- before/after 输出稳定。

命令：

- `node --test tests/backfill-legacy-data-script.test.js`
- `npm run check:syntax`

验收：

- dry-run 和 apply 输出结构一致。
- 对同一 fixture 重复 apply 不产生新 patch。

停止条件：

- 如果 patch 需要覆盖非元数据字段，先回到设计评审，不继续实现。

### 阶段 6：全量测试与本地审计演练

命令：

- `npm run check:syntax`
- `npm run lint`
- `npm test`

可选本地演练：

- `node scripts/audit-legacy-data.mjs --domain report-entry --limit 20 --json`
- `node scripts/backfill-legacy-data.mjs --domain report-entry --limit 20 --json`

验收：

- 全量测试通过。
- dry-run 不产生写入。
- 输出中 blocking、repairable、info 的数量清晰。

停止条件：

- 任一全量测试失败必须先修复或明确与本改动无关，不能进入部署。

### 阶段 7：提交

提交范围：

- normalizer。
- audit store。
- audit/backfill scripts。
- tests。
- 设计文档和开发计划文档。

提交信息：

- `feat(entry): add legacy report data audit and backfill`

提交前命令：

- `npm run check`

验收：

- 工作区只包含本任务相关变更。
- commit message 符合 Conventional Commits。

### 阶段 8：部署和线上执行

部署前：

- 确认数据库最近备份可用。
- 确认本地 `npm run check` 通过。

部署：

- `npm run deploy:remote`

线上只读检查：

- `node scripts/audit-legacy-data.mjs --domain report-entry --json`

线上 dry-run：

- `node scripts/backfill-legacy-data.mjs --domain report-entry --json`

线上 apply：

- `node scripts/backfill-legacy-data.mjs --domain report-entry --apply --json`

apply 后：

- `node scripts/audit-legacy-data.mjs --domain report-entry --strict --json`
- 抽查行业/速递详情页正文完整加载。

验收：

- `blocking = 0`。
- report-entry 相关 repairable 数量明显下降或为 0。
- 详情页不依赖 state fallback。

停止条件：

- dry-run 输出存在未知字段写入。
- broken ref 数量异常。
- audit 显示正文对象缺失，需要先人工确认数据备份或对象存储状态。

## 执行检查表

- [x] 阶段 0：准备和边界确认。
- [x] 阶段 1：fixture 和 code 清单。
- [x] 阶段 2：纯函数 normalizer。
- [x] 阶段 3：详情读路径接入。
- [x] 阶段 4：audit store 和 audit 脚本。
- [x] 阶段 5：backfill 脚本。
- [x] 阶段 6：全量测试与本地演练。
- [x] 阶段 7：提交。
- [x] 阶段 8：部署和线上执行。

## 执行记录

- 本地定向回归通过：
  - `node --test tests/entry-legacy-normalizer.test.js tests/report-entry-legacy-normalizer.test.js tests/postgres-wiki-store.test.js tests/legacy-data-audit-store.test.js tests/audit-legacy-data-script.test.js tests/backfill-legacy-data-script.test.js`
  - `node --test tests/report-entry-legacy-normalizer.test.js tests/audit-legacy-data-script.test.js tests/backfill-legacy-data-script.test.js tests/legacy-data-audit-store.test.js`
- 本地完整回归通过：
  - `npm run check:syntax`
  - `npm run lint`
  - `npm test`
  - `npm run check`
- 本地演练通过：
  - `node scripts/audit-legacy-data.mjs --domain report-entry --limit 5 --json`
  - `node scripts/backfill-legacy-data.mjs --domain report-entry --limit 5 --json`
- 线上部署通过：`npm run deploy:remote`。
- 线上只读 audit：`checked=50`，`blocking=0`，`repairable=215`。
- 线上 dry-run：`checked=50`，`changed=0`，`canApply=43`，写入字段仅包含 `renderMode`、`industryReportId`、`companyIntroRef`、`companyIntroBytes`、`companyIntroPreview`。
- 线上 apply：`checked=50`，`changed=43`，apply 后 focused audit `blocking=0`、`repairable=0`。
- 线上 strict audit：`checked=50`，`blocking=0`、`repairable=0`。
- 线上详情抽查通过：行业报告和速递均返回 `renderMode=markdown`、`industryReportId`、正文 ref、完整正文 bytes。
- 部署后 full-state fallback 审计通过：`stateReadFallback=0`、`stateWriteFallback=0`。

## 最大风险

最大风险是 backfill 对线上数据做了错误写入。控制方式是：

- audit 先行。
- dry-run 默认。
- `--apply` 显式开启。
- 只写确定性元数据。
- 输出字段级 before/after。
- apply 后立即 focused audit。

第二大风险是 normalizer 掩盖新写入路径 bug。控制方式是：

- normalizer 记录 code 和计数。
- 新写入路径必须写 canonical shape。
- audit 区分历史数据和新近数据。
- 连续两周命中为 0 后删除兼容规则。
