---
Author: "@codex"
Created: 2026-09-28
Updated: 2026-09-29
Status: Reference
---

# 雷达预算与来源恢复账本保留

预算退役接入既有 `jobs:cleanup` 和对应 timer，每次清理最多执行一个预算批次，不创建新的后台调度系统。仅压缩原候选/扫描任务已不存在、没有未完成恢复记录、预算窗口已结束且调用全部结算的旧账本。未结算调用、仍有效的预算、当前归属和恢复上下文继续保留。

## 配置

通过统一 runtime config 读取安装环境，以下是运行默认值，不是设置页的已配置值：

| 环境变量 | 默认值 | 范围 |
| --- | --- | --- |
| FINANCING_RADAR_MODEL_BUDGET_RETENTION_ENABLED | true | true/false 或 1/0 |
| FINANCING_RADAR_MODEL_BUDGET_RETENTION_DAYS | 30 | 1–3650 整数天 |
| FINANCING_RADAR_MODEL_BUDGET_RETENTION_BATCH | 100 | 1–1000 整数条 |

保留时间从账本最后更新起按数据库时钟计算。非法值明确失败，不静默回退成较短保留期。关闭只停止预算退役，其他已有 jobs 清理规则继续执行。生产仍按项目的精确 main 部署与观测要求上线；本说明不表示已部署。

## 预览与执行

```sh
npm run jobs:cleanup -- --dry-run
```

查看 `preview.radarBudgets`：`scanned` 是本批已读取的旧孤立账本数，`eligible` 是符合退役条件的数量，`retained` 是仍需保留的数量，`invalid` 列出无效记录。`eligible=0` 不等于全库没有积压，也不证明候选生产正常。预览不修改账本或持久化游标，也不锁定待清理行。

正常 `npm run jobs:cleanup` 在既有任务/候选清理后执行一个预算批次；`WIKI_JOBS_CLEANUP_DRY_RUN=1` 时仍只预览。结果位于 `cleanup.radarBudgets`。实际执行会重新检查资格，不能把预览视为删除授权快照。缺少存储能力或数据库返回未确认结果时失败，不能输出“清理成功、数量为零”。

## 持久化进度与失败恢复

`wiki_app_state` 的 `radarModelBudgetRetention:v1` 保存游标和最近一个批次结果。账本变化与游标推进在同一事务提交；任一写入失败都回滚。并发维护进程按游标行串行领取下一批，不以进程内计数恢复。

扫描按稳定 task_id 前进，无效或暂不能退役的记录保留并报告；扫描到尾部后把游标复位，下一轮重新检查之前保留或因锁竞争跳过的记录。预览显示当前 `afterTaskId`、本批 `nextTaskId` 和上一次 `lastBatch`。不要手动删除或改写账本来跳过坏记录。损坏游标会明确报错，需保留现场后核验。

行锁等待最多 5 秒，单条语句最多 30 秒。锁或数据库故障由本轮清理报告失败，后续既有 timer 可从已提交游标继续；没有无限重试循环。提交响应丢失时再次执行也不能重新授予预算。

## 占用与预算证据

结果提供本批 `scannedBytes`、`eligibleBytes` 和实际退役行的 `retiredBytesBefore`/`retiredBytesAfter`，来自 PostgreSQL `pg_column_size`。这些是 JSONB 值占用，不是文件系统回收量；小账本的摘要可能比原明细更大，不能预先宣称磁盘一定减少。结果不是全库容量统计。

退役摘要保留稳定任务身份、累计计费占用、已知实际 token、未知用量次数、各阶段配额、历史保守预留和原账本指纹；已结算调用明细到期后移除。退役摘要本身不删除。新的尝试、候选重建或配置变化都不能重授额度，读取会返回 `RADAR_MODEL_BUDGET_RETIRED`。

这一保留策略不处理草稿、来源或其他阶段 checkpoint 的归档，也不替代历史 32 项候选对账和生产恢复验收。完整开发进度见 [EWIP-6](ewip/ewip-6-radar-job-lifecycle-consolidation.md)。

## 来源恢复确认与重试账本

`jobs:cleanup` 同时压缩 `radar-source-retry-v1` 中超过保留期的完成态来源回填和本地确认账本。默认配置为：

| 环境变量 | 默认值 | 范围 |
| --- | --- | --- |
| FINANCING_RADAR_SOURCE_RETRY_RETENTION_ENABLED | true | true/false 或 1/0 |
| FINANCING_RADAR_SOURCE_RETRY_RETENTION_DAYS | 30 | 1–3650 整数天 |
| FINANCING_RADAR_SOURCE_RETRY_RETENTION_BATCH | 100 | 1–1000 整数条 |

只压缩 `completed`；`waiting`、`running`、`blocked`、租约中的记录和无效历史保持原样。最小墓碑继续保存 intent、reconcile/acknowledge 阶段、累计 attempts、人工追加次数及最后一次人工核验依据，因此相同 intent 仍返回完成态，不能重新获得自动或人工次数。独立来源正文及其 `radar-evidence-source-v1` 回执不由这里删除。

dry-run 结果位于 `preview.sourceRetryLedgers`，正式结果位于 `cleanup.sourceRetryLedgers`。`wiki_app_state.manualEvidenceSourceRetryRetention:v1` 保存稳定 task ID 游标；账本压缩与游标推进在同一事务提交，锁等待、写入冲突或游标未确认会回滚整批。`scannedBytes`、`retiredBytesBefore` 和 `retiredBytesAfter` 只反映 JSONB 值，不代表数据库文件即时缩小。

## 只读用量观测

```sh
node scripts/inspect-radar-model-budgets.js --limit 100
node scripts/inspect-radar-model-budgets.js --limit 100 --after-task-id '<上一页 nextTaskId>'
```

每次只读一页（1–1000 条），按账本 ID 排序；`hasMore=false` 时停止。查询不领取租约、不初始化预算、不推进清理游标，不输出调用请求或正文。`records` 同时支持活跃账本和退役摘要；损坏记录保留 ID 与错误码，命令以非零状态退出，不能将损坏或缺失账本解释为零成本。

| 字段 | 口径 |
| --- | --- |
| limits | 已持久化的任务总上限；包含历史预留，不代表可用余额，返回副本供只读比较 |
| recordedActualTokens / knownUsageCalls | 模型返回且账本已记录的用量；明确返回 0 也属于已知用量 |
| chargedTokens / chargedCalls | 预算占用，包含已知用量及所有保守预留；不是供应商账单 |
| conservativeTokens | 占用量减去已知实际 token，包含未结算、未知用量和历史预留 |
| reservedCalls / uncertainCalls | 调用已预留但未完成结算 / 调用结果不确定 |
| succeededWithoutUsageCalls | 调用成功但没有可用 token 用量，继续按预留占用 |
| historicalReservedTokens / historicalReservedCalls | 历史迁移的保守预留，不能当成已证实调用次数或真实费用 |
| unknownUsageCalls | 未知用量调用及历史预留次数总和 |

`scope=ledger-page`、`snapshotScope=single-statement`：单页来自同一 SQL 语句，不保证多页是同一个时间点的全库快照。`observedAt` 为该页数据库语句时间，空页为 null；`updatedAt` 为每条账本最近更新时间。这是任务累计占用，不能按更新时间当作某日发生的费用，也不能直接作为生产时间窗成本基线。尚无账本的历史候选不在结果中，需结合历史对账报告核验。退役前后累计口径一致，不再叠加一份历史预留。
