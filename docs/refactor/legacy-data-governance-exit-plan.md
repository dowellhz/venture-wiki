---
Status: Reference
Updated: 2026-07-19
---

# Legacy Data Governance 退场方案

状态：2026-07-08 建立退场协议。Legacy governance 只治理历史结构债；语义质量债进入质量审计、AI 或人工流程，不阻塞 legacy 退场。

## 退场原则

1. `audit` 保留为长期健康检查。
2. `backfill` 是临时迁移工具，domain 进入 `retired` 后默认禁止 `--apply`。
3. `legacy normalizer` 只服务 audit/backfill，不作为运行时读路径兼容层继续扩张。
4. 退场状态必须由脚本输出判断，不能只靠人工阅读文档。

## 生命周期

| 状态 | 含义 |
| --- | --- |
| `active` | 仍有已知历史结构债，允许 audit/dry-run/apply。 |
| `backfilled` | 已完成确定性 backfill，等待线上观察。 |
| `observing` | 运行时 fallback 已移除，观察窗口内持续检查。 |
| `ready_to_retire` | 所有 gate 满足，可以把 domain 标记为 retired。 |
| `retired` | 只保留 audit/dry-run，默认禁止 apply。 |

## 当前登记表

| Domain | Status | Apply | Runtime Fallback | 退场重点 |
| --- | --- | --- | --- | --- |
| `report-entry` | `observing` | allowed | removed | 观察报告 metadata/sourceIds 是否持续为 0 debt。 |
| `source-link` | `observing` | allowed | removed | 重点看 Entry `sourceIds` 与 Source `usedBy` 双向关系。 |
| `legacy-job-state` | `observing` | allowed | removed | 确认 `wiki_app_state.jobs` 不再产生迁移债。 |
| `person-derived` | `observing` | allowed | removed | 只治理可由 `personFacts` 确定重建的派生字段。 |
| `company-profile` | `observing` | allowed | removed | 只治理结构容器、别名和确定性公司名字段。 |

## 退场 Gate

每个 domain 必须同时满足：

- `no_blocking_debt`：线上 audit `blocking=0`。
- `no_repairable_debt`：线上 audit `repairable + repairs = 0`。
- `no_dry_run_changes`：dry-run `planned=0`；`changed` 只表示实际写入数量。
- `runtime_fallback_removed`：运行时读路径不再修补该 domain 的旧形态。
- `canonical_write_tests_present`：新写入路径有 canonical shape 测试。
- `observation_window_satisfied`：观察窗口内持续为 0 debt。
- `backfill_apply_disabled_after_retire`：进入 `retired` 后默认禁止 `--apply`。

## 固定命令

只读风险汇总：

```bash
node scripts/audit-legacy-data.mjs --domain all --limit 5000 --fail-on repairable --summary-only --json
```

backfill dry-run：

```bash
node scripts/backfill-legacy-data.mjs --domain all --limit 5000 --summary-only --json
```

退场 readiness：

```bash
node scripts/legacy-data-governance-check.mjs --domain all --limit 5000 --fail-on repairable --max-repairable 0 --exit-readiness --summary-only --json
```

记录一次观察结果：

```bash
npm run legacy:governance:observe
```

线上部署会安装并启用 systemd timer：

```bash
npm run legacy:governance:timer -- --json
```

默认 timer 为 `enterprise-wiki-legacy-governance-observe.timer`，每天 `03:20` 后带 10 分钟随机延迟执行一次。部署验收会检查 timer 已启用且处于 active 状态。
定时任务固定使用 `limit=5000`、`failOn=repairable` 和 `maxRepairable=0`，覆盖当前完整数据量并以零确定性债务为通过条件。

带观察窗口判断退场 readiness：

```bash
node scripts/legacy-data-governance-check.mjs --domain all --exit-readiness --observation-file data/legacy-governance-observations.jsonl --summary-only --json
```

退场候选报告：

```bash
npm run legacy:governance:retirement
```

安全执行退场：

```bash
npm run legacy:governance:retire
npm run legacy:governance:retire -- --apply
```

`retire` 默认 dry-run。只要仍有缺失 gate 就返回非 0，不写 `shared/legacy-data-governance-manifest.js`；满足退场条件后，`--apply` 才会把对应 domain 改为 `retired` 并关闭 `allowApply`。

排错时也可以拆成底层两步：

```bash
node scripts/legacy-data-governance-check.mjs --domain all --exit-readiness --summary-only --json > /tmp/legacy-governance-check.json
node scripts/legacy-data-governance-record.mjs --input /tmp/legacy-governance-check.json --output data/legacy-governance-observations.jsonl
```

默认观察窗口：

- `windowDays=14`
- `minCount=7`

## 2026-07-19 执行记录

- 全量严格审计覆盖 2565 个治理对象：`report-entry=96`、`source-link=1277`、`legacy-job-state=1`、`person-derived=608`、`company-profile=583`。
- 基于 `backups/deploy/postgres-20260719-144204.dump`，补齐 50 个条目的 60 条 Source `usedBy` 反向链接。
- 回填后 `blocking=0`、`repairable=0`、`repairs=0`、dry-run `planned=0`。
- `legacy-job-state` 与 `company-profile` 已满足观察窗口；其余 domain 因窗口内仍包含历史失败记录，继续保持 `observing`，不得提前退役。

## Post-deploy Smoke 前置条件

`npm run check:post-deploy` 会运行浏览器 smoke。启用 smoke 时必须显式配置 `WIKI_SMOKE_PASSWORD` 或传 `--password`；release readiness 会在缺少密码时前置失败，避免把认证失败误判为详情页或目录数据缺失。

## 退役保护

`shared/legacy-data-governance-manifest.js` 是唯一退场配置源。某个 domain 标记为 `retired` 后：

- dry-run 仍可运行。
- `--apply` 默认失败。
- 只有显式传入 `--allow-retired-apply` 才能覆盖，且只用于人工确认后的紧急修复。

## 不纳入 Legacy 退场的债

以下问题不属于确定性历史结构债：

- CEO、创始团队、融资、财务、风险等语义字段缺失或冲突。
- 人物事实缺失、同名公司无法确定、任职关系冲突。
- 公司简介内容薄、质量不足、来源证据弱。

这些问题应进入质量审计、AI 修复或人工队列，不阻塞 legacy/backfill 体系退场。
