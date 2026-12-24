---
Status: InProgress
Updated: 2026-07-19
---

# Legacy Data Governance 后续开发计划

## 背景

`report-entry` 第一轮历史数据治理已经完成：线上 audit/backfill 后 `blocking=0`、`repairable=0`。后续还剩四个历史数据风险域：

- `source-link`：Entry `sourceIds` 与 Source `usedBy` 双向引用不一致。
- `person-derived`：人物 `personFacts`、`personProfile`、`sections` 派生字段旧形态。
- `company-profile`：公司 `companyIntroData`、`companyAliases/aliases`、结构化容器旧形态。
- `legacy-job-state`：`wiki_app_state.jobs` 到 `wiki_jobs` 表的残留兼容。

本计划延续第一轮原则：先 audit，后 dry-run，再只对确定性字段 backfill；语义字段不通过脚本猜测。

## 总目标

1. 四个域都有可独立运行的 audit。
2. 可确定结构问题支持 dry-run 和幂等 backfill。
3. 不新增 state fallback，不在前端做兼容修复。
4. 每条 legacy 规则都有 code、严重级别、删除条件。
5. 完成后线上 audit 的 `blocking=0`，确定性 `repairable=0`。
6. 退场条件由 `shared/legacy-data-governance-manifest.js` 和 `scripts/legacy-data-governance-check.mjs --exit-readiness` 机器判断。

## 优先级

1. `source-link`
   影响详情页来源、问答检索、引用核验和 vector search 范围，且大部分问题可确定修复。
2. `legacy-job-state`
   当前 `postgres-job-store` 仍会从 `wiki_app_state.jobs` 读旧 job 并写入 job 表，属于明确可迁移兼容。
3. `person-derived`
   影响人物目录、人物详情和公司-人物关系，但要谨慎区分确定性派生和语义重算。
4. `company-profile`
   影响公司展示、质量审计和检索，但语义字段最多，第一轮应以 audit 为主。

## 统一实现策略

### 复用现有脚本入口

扩展现有脚本，而不是新增四套脚本：

- `scripts/audit-legacy-data.mjs`
- `scripts/backfill-legacy-data.mjs`

新增 domain：

- `--domain source-link`
- `--domain legacy-job-state`
- `--domain person-derived`
- `--domain company-profile`

### 复用 audit store 边界

扩展：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`

新增方法按 domain 分组，例如：

- `findSourceLinkCandidates`
- `readSourceLinkAuditBundle`
- `applySourceLinkBackfill`
- `readLegacyJobStateBundle`
- `applyLegacyJobStateBackfill`
- `findPersonDerivedCandidates`
- `readPersonDerivedAuditBundle`
- `applyPersonDerivedBackfill`
- `findCompanyProfileCandidates`
- `readCompanyProfileAuditBundle`
- `applyCompanyProfileBackfill`

如果文件接近 500 行，拆到子目录：

```text
storage/postgres/legacy-data/
  postgres-legacy-data-audit-store.js
  source-link-audit-store.js
  legacy-job-state-audit-store.js
  person-derived-audit-store.js
  company-profile-audit-store.js
```

### 新增纯函数 normalizer

按领域新增纯函数，不访问数据库、不访问文件系统：

- `entry/source-link-legacy-normalizer.js`
- `storage/jobs/legacy-job-state-normalizer.js`
- `person/person-derived-legacy-normalizer.js`
- `company/company-profile-legacy-normalizer.js`

输出统一为：

```js
{
  value,
  repairs,
  issues
}
```

字段统一：

- `entryId` 或 `sourceId/jobId`
- `code`
- `severity`: `info`、`repairable`、`blocking`
- `path`
- `before`
- `after`
- `source`
- `message`

## 阶段 1：source-link

### 目标

修复 Entry `sourceIds` 和 Source `usedBy` 的确定性不一致，保证详情页来源、QA 检索和引用核验使用同一来源集合。

### 检查规则

建议 code：

- `source_link.entry_source_ids_invalid`
- `source_link.entry_source_missing`
- `source_link.source_used_by_invalid`
- `source_link.source_used_by_missing_entry`
- `source_link.reverse_link_missing`
- `source_link.orphan_reverse_link`
- `source_link.ambiguous_reverse_link`

严重级别：

- `blocking`：
  - Entry `sourceIds` 指向不存在的 source。
  - Source `usedBy` 指向不存在的 Entry，且不能确定来源。
- `repairable`：
  - Entry `sourceIds` 是字符串/null，可规范为数组。
  - Entry `sourceIds` 包含 source，但 source `usedBy` 缺该 Entry。
  - Source `usedBy` 包含 Entry，但 Entry `sourceIds` 缺该 source，且 source 只明确归属该 Entry。
- `info`：
  - 重复 id、顺序不稳定、空值。

### Backfill 规则

允许写：

- Entry JSONB 的 `sourceIds`。
- Source JSONB 的 `usedBy`。

禁止写：

- 删除无法确认的 source。
- 根据标题、正文或摘要猜测 source 属于哪个 Entry。
- 改 source 正文、verified 状态、引用文本。

### 文件计划

新增：

- `entry/source-link-legacy-normalizer.js`
- `tests/source-link-legacy-normalizer.test.js`

修改：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`
- `scripts/audit-legacy-data.mjs`
- `scripts/backfill-legacy-data.mjs`

新增测试：

- `tests/source-link-legacy-audit-store.test.js`
- `tests/source-link-legacy-backfill-script.test.js`

### 验收

- `node scripts/audit-legacy-data.mjs --domain source-link --json` 可只读运行。
- `node scripts/backfill-legacy-data.mjs --domain source-link --json` 默认不写库。
- `--apply` 重复执行幂等。
- 存在 ambiguous link 时不写库，只输出 issue。

## 阶段 2：legacy-job-state

### 目标

清理 `wiki_app_state.jobs` 到 `wiki_jobs` 的残留兼容，降低 job 读取路径的隐式迁移风险。

### 当前风险

`storage/postgres/postgres-job-store.js` 目前仍有：

- `readJobs()`：`wiki_jobs` 为空时读取 `wiki_app_state.jobs` 并写入 job 表。
- `findJob()`：job 表找不到时继续查 `wiki_app_state.jobs`。

这是明确的 legacy fallback，适合第二阶段处理。

### 检查规则

建议 code：

- `legacy_job_state.app_state_jobs_present`
- `legacy_job_state.job_table_missing_legacy_job`
- `legacy_job_state.job_payload_invalid`
- `legacy_job_state.job_duplicate_id`
- `legacy_job_state.legacy_fallback_still_needed`

严重级别：

- `blocking`：
  - legacy job payload 不是数组或 job id 缺失，无法安全迁移。
- `repairable`：
  - `wiki_app_state.jobs` 有合法 jobs，但 `wiki_jobs` 缺对应记录。
  - job 表已有记录但旧 state 未清空。
- `info`：
  - 旧 state 为空数组。

### Backfill 规则

允许写：

- 将合法 `wiki_app_state.jobs` upsert 到 `wiki_jobs`。
- 在确认 job 表完整后，把 `wiki_app_state.jobs` 写为空数组或标记 migrated。

禁止写：

- 删除 `wiki_jobs` 里的新 job。
- 修改 job 状态语义，例如 running -> failed。
- 根据 job result 外部对象重建 job 内容。

### 文件计划

新增：

- `storage/jobs/legacy-job-state-normalizer.js`
- `tests/legacy-job-state-normalizer.test.js`

修改：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`
- `scripts/audit-legacy-data.mjs`
- `scripts/backfill-legacy-data.mjs`
- 第二轮完成后再修改 `storage/postgres/postgres-job-store.js`，移除 read fallback。

新增测试：

- `tests/legacy-job-state-audit-store.test.js`
- `tests/legacy-job-state-backfill-script.test.js`
- `tests/postgres-job-store.test.js`

### 验收

- audit 能报告 legacy jobs 是否仍存在。
- backfill apply 后 `wiki_jobs` 有完整记录。
- post-audit `legacy_job_state.app_state_jobs_present=0`。
- 移除 `postgres-job-store` fallback 后全量测试通过。

## 阶段 3：person-derived

### 目标

审计并修复人物派生字段旧形态，保证 `personFacts` 是权威事实来源，`personProfile` 和 `sections` 是可重建派生结果。

### 检查规则

建议 code：

- `person_derived.profile_missing`
- `person_derived.facts_invalid`
- `person_derived.current_companies_stale`
- `person_derived.company_relations_stale`
- `person_derived.section_related_company_stale`
- `person_derived.fact_company_entry_missing`
- `person_derived.semantic_rebuild_required`

严重级别：

- `blocking`：
  - `personFacts` 结构无效，无法通过模型重建。
  - fact 指向不存在 companyEntryId，且没有可确定映射。
- `repairable`：
  - `personProfile.currentCompanies` 可由 accepted facts 确定重建。
  - `companyRelations` 可由 accepted current_role facts 确定重建。
  - `sections.关联公司` 与重建后的 currentCompanies 不一致。
- `info`：
  - profileText 缺失但 summary/sections 可展示。

### Backfill 规则

允许写：

- 使用已有 `personFactModel.rebuildPersonDerivedFields(entry)` 的确定性结果更新：
  - `personProfile.currentCompanies`
  - `personProfile.companyRelations`
  - `personProfile.workHistory`
  - `sections.关联公司`

禁止写：

- 新增事实。
- 判断谁是 CEO、创始人、当前任职。
- 用公司名模糊匹配填 companyEntryId。

需要 AI 或人工处理：

- fact 本身缺失。
- 同名公司无法确定。
- 人物关系存在冲突。

### 文件计划

新增：

- `person/person-derived-legacy-normalizer.js`
- `tests/person-derived-legacy-normalizer.test.js`

修改：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`
- `scripts/audit-legacy-data.mjs`
- `scripts/backfill-legacy-data.mjs`

新增测试：

- `tests/person-derived-legacy-audit-store.test.js`
- `tests/person-derived-legacy-backfill-script.test.js`

### 验收

- audit 能列出 stale derived person entries。
- backfill 只更新可由 `personFacts` 确定重建的派生字段。
- 不新增 `personFacts`。
- post-audit repairable 归零，blocking 留给人工/AI 队列。

## 阶段 4：company-profile

状态：已完成本地实现。已接入 `company-profile` normalizer、audit、dry-run/backfill 和脚本测试；只修复结构化容器、别名和可确定字段，不补语义字段。

### 目标

审计公司结构化字段旧形态，优先修复容器、别名和确定性 schema 形态，不做语义补全。

### 检查规则

建议 code：

- `company_profile.intro_data_invalid`
- `company_profile.basic_info_container_missing`
- `company_profile.aliases_invalid`
- `company_profile.company_aliases_invalid`
- `company_profile.aliases_drift`
- `company_profile.basic_info_company_name_missing`
- `company_profile.semantic_rebuild_required`

严重级别：

- `blocking`：
  - `companyIntroData` 不是对象且无法保留。
  - aliases/companyAliases 类型异常，影响 lookup。
- `repairable`：
  - `companyIntroData` 缺基础容器但可安全补 `{}` 或 `{ basicInfo: {} }`。
  - `companyAliases` 字符串可规范为数组。
  - `aliases` 与 `companyAliases` 可通过现有 `company-alias-utils` 确定同步。
  - `basicInfo.公司名称` 缺失但 entry title 可确定写入。
- `info`：
  - basicInfo 较薄，需要后续 AI/质量审计补强。

### Backfill 规则

允许写：

- `companyIntroData` 容器形态。
- `companyIntroData.basicInfo.公司名称`，仅用 entry title。
- `companyAliases` 数组规范化。
- `aliases` 与 `companyAliases` 的确定性同步。

禁止写：

- CEO、创始团队、融资、财务、风险等语义字段。
- 根据 sections 文本抽取语义字段。
- 删除已有别名，除非是空字符串或重复项。

### 文件计划

新增：

- `company/company-profile-legacy-normalizer.js`
- `tests/company-profile-legacy-normalizer.test.js`

修改：

- `storage/postgres/legacy-data/postgres-legacy-data-audit-store.js`
- `scripts/audit-legacy-data.mjs`
- `scripts/backfill-legacy-data.mjs`

新增测试：

- `tests/company-profile-legacy-audit-store.test.js`
- `tests/company-profile-legacy-backfill-script.test.js`

### 验收

- audit 能列出公司 profile 结构问题。
- backfill 不改语义字段。
- lookup 相关 aliases 类型稳定。
- post-audit 确定性 repairable 归零。

## 阶段 5：统一脚本和输出治理

状态：已完成本地实现。`audit/backfill` 已支持 `--domain all`、`--summary-only` 和 `--fail-on blocking|repairable|none`，输出按 domain 汇总，适合部署前和运维脚本调用。

### 目标

四个域完成后，让 audit/backfill 输出可用于日常运维，而不是一次性脚本。

### 工作项

- `scripts/audit-legacy-data.mjs --domain all`
- `scripts/backfill-legacy-data.mjs --domain all --json`
- 输出按 domain 分组：
  - checked
  - blocking
  - repairable
  - changed
  - skipped
- 支持 `--summary-only`，避免输出大 preview 或长 JSON。
- 支持 `--fail-on blocking|repairable`，便于部署前检查。

### 验收

- 线上可用一条命令看历史数据风险。
- backfill dry-run 不输出大正文。
- all domain 模式不会互相写错字段。

## 阶段 6：删除 runtime legacy fallback

状态：已完成本地实现。运行时读路径不再修补 `wiki_app_state.jobs`、Entry/Source 双向引用、人物派生字段或旧形态公司别名；旧数据只通过 `legacy-data` audit/backfill 工具处理。

### 删除条件

每个 domain 必须满足：

- 线上 audit 连续两周为 0，或只有明确豁免。
- backfill 已完成并记录。
- 新写入路径测试覆盖 canonical shape。
- 删除 fallback 后全量测试通过。

### 第一批删除候选

- [x] `postgres-job-store` 中读取 `wiki_app_state.jobs` 的 fallback。
- [x] Entry/source 双向引用的读时修复逻辑；保留写入/提交边界的 source usage 归一化。
- [x] person read path 中只为旧派生字段存在的兜底规则；保留写入边界的派生字段重建。
- [x] company aliases 的读模型类型兜底；compact/read model 只输出数组型 `companyAliases`。

## 阶段 7：退场条件机器化

状态：已完成本地实现。退场配置集中到 manifest，governance check 支持 exit readiness，backfill 对 retired domain 默认禁止 apply，并新增观察窗口 JSONL 记录脚本和持续观察入口。

新增/修改：

- `shared/legacy-data-governance-manifest.js`
- `scripts/legacy-data-governance-check.mjs --exit-readiness`
- `scripts/legacy-data-governance-observe.mjs`
- `scripts/legacy-data-governance-record.mjs`
- `scripts/backfill-legacy-data.mjs --allow-retired-apply`
- `docs/refactor/legacy-data-governance-exit-plan.md`

退场 gate：

- `no_blocking_debt`
- `no_repairable_debt`
- `no_dry_run_changes`
- `runtime_fallback_removed`
- `canonical_write_tests_present`
- `observation_window_satisfied`
- `backfill_apply_disabled_after_retire`

固定检查命令：

```bash
node scripts/legacy-data-governance-check.mjs --domain all --exit-readiness --summary-only --json
npm run legacy:governance:observe
node scripts/legacy-data-governance-check.mjs --domain all --exit-readiness --observation-file data/legacy-governance-observations.jsonl --summary-only --json
```

## 开发顺序总表

1. `source-link` audit + dry-run + apply。
2. `legacy-job-state` audit + dry-run + apply + 移除 job fallback。
3. `person-derived` audit + 确定性 backfill。
4. `company-profile` audit + 确定性 backfill。
5. `--domain all` 汇总模式。
6. 连续观察后删除 runtime fallback。

## 测试策略

每个 domain 至少四类测试：

- normalizer 单测：纯函数 before/after。
- audit store 测试：mock query，不连真实数据库。
- script 测试：parse args、dry-run、strict/fail-on、apply 幂等。
- repository 回归测试：确认读路径不会因为 backfill 改动而退化。

全量检查：

- `npm run check:syntax`
- `npm run lint`
- `npm test`

## 线上执行流程

每个 domain 都按同一流程：

1. 部署 audit/backfill 代码。
2. 线上只读 audit：
   `node scripts/audit-legacy-data.mjs --domain <domain> --summary-only --json`
3. 线上 dry-run：
   `node scripts/backfill-legacy-data.mjs --domain <domain> --summary-only --json`
4. 确认最近备份可用。
5. 线上 apply：
   `node scripts/backfill-legacy-data.mjs --domain <domain> --apply --summary-only --json`
6. post-audit：
   `node scripts/audit-legacy-data.mjs --domain <domain> --strict --summary-only --json`
7. 抽查相关页面和 API。

## 风险控制

- 最大风险：错误 backfill 写坏线上结构。
  - 控制：dry-run 默认、字段级 patch、只写确定性字段、apply 后 post-audit。
- 第二风险：语义字段被脚本误修。
  - 控制：所有语义字段只 audit，不 backfill；需要 AI/人工队列。
- 第三风险：audit 输出过大。
  - 控制：新增 `--summary-only`，默认截断大字段。
- 第四风险：四个 domain 同时改动过大。
  - 控制：按优先级一域一提交、一域一部署、一域一线上验收。

## 完成记录

- `source-link`、`legacy-job-state`、`person-derived`、`company-profile` 四个 domain 已接入统一 audit/backfill。
- 运行时读路径已停止旧数据修补；确定性历史修复集中到 legacy-data 脚本。
- `source-link` audit/backfill dry-run/apply、对应测试和后续运行时 cleanup 已完成。
