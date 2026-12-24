---
Author: "@codex"
Created: 2026-09-28
Updated: 2026-09-28
Status: Reference
---

# 雷达旧快照迁移操作说明

适用于旧 app-state 雷达快照到专用候选/扫描表的显式迁移。开发契约与验证记录见 [EWIP-6](ewip/ewip-6-radar-job-lifecycle-consolidation.md)。本操作不创建新的执行任务、不重置预算，也不代表历史入库断档已恢复。

## 只读检查

在目标安装目录运行：

```sh
node scripts/migrate-financing-radar-legacy.js
```

默认输出包括快照指纹、各旧来源数量、唯一持久化键数量、冲突位置及现有迁移完成记录。`--include-records` 额外输出原始快照与记录详情，适合保存为受控对账材料；默认不输出正文。配置沿用安装目录 `.env` 及统一 runtime config，未配置 Postgres 时失败退出。

检查成功只证明检查请求完成。`inspection.requiresReconciliation=true` 时仍需处置冲突；即使为 false，也不证明旧记录与当前专用表一致，执行事务会再次核对。该命令不是生产放量的自动验收门。

## 执行前置条件

- 按项目发布流程部署干净 `origin/main` 精确提交，核对线上 `.deployment-version.json`；脚本执行模式再次校验 `ref=main` 和传入的完整 commit。脚本自身不执行 Git 同步或部署。
- 保留数据库备份和只读检查报告，暂停相关雷达扫描、入库及管理写入，避免与一次性迁移竞争。普通读取不受排他表锁阻塞，写入和锁定读取会等待。
- 只对已核对的旧快照执行。快照超过 16 MiB 或候选与扫描合计超过 5,000 条时拒绝迁移；当前入口不支持分批导入，不能截断源数组绕过上限。

## 显式迁移

以下占位符须替换为部署时核对的完整 40 位 commit 和检查报告中的 64 位 `inspection.fingerprint`：

```sh
node scripts/migrate-financing-radar-legacy.js --execute \
  --expected-commit '<origin/main 完整提交>' \
  --expected-fingerprint '<检查报告快照指纹>'
```

事务锁定后重新读取快照。输入变化、内嵌/拆分投影冲突、同键内容不同或同一领域身份对应多个持久化键均拒绝执行；不得删除冲突记录或清零累计次数来让迁移通过。不同 ID 指向同一来源也可能冲突，应先核对实体与记录归属。

现有完全匹配记录保持不变，缺失记录仅插入一次。原任务绑定、尝试次数及正文/草稿引用原样保留。候选、扫描、原始快照归档和完成记录在同一事务中提交；任何写入失败都会回滚。锁等待上限为 5 秒，单条 SQL 上限为 30 秒。

## 重试与结果核验

- 成功返回 `dryRun=false`、`migration.status=completed`，记录指纹、导入数量及完成时间。再次只读检查可查询相同完成记录。
- 连接中断或提交响应丢失时，使用**同一原指纹**重试。已有完成记录会返回 `replayed=true`，不会再次导入，候选后来被删除也不会复活。
- 迁移后雷达元数据可能继续变化，当前 `inspection.fingerprint` 可与完成记录不同。确认旧迁移时使用 `migration.fingerprint`，不得自动换成新指纹发起第二次迁移。
- `RADAR_LEGACY_SNAPSHOT_CHANGED` 表示执行前源已改变：重新检查并对账后再选择指纹。`RADAR_LEGACY_MANIFEST_CONFLICT` 表示完成记录与请求不匹配或记录损坏：保留现场，不删除完成记录重试。
- `RADAR_LEGACY_RECONCILIATION_REQUIRED` 返回冲突位置/持久化键；当前入口不提供强制覆盖。实体归属不明进入人工实体核验，不自动按名称合并。
- 其他数据库失败按失败处理，不以空集合或旧快照代替成功。确认原因后可用同一输入重试，不启动全链路研究。

## 保留与恢复边界

`wiki_app_state` 中 `financingRadarLegacySnapshot:v1` 保存原始快照，`financingRadarLegacyMigration:v1` 保存轻量完成记录。当前两者必须保留；后续归档清理不能删除防止重新导入的完成记录。原有三个 app-state 来源也暂不清理。

迁移失败不删除旧快照、当前专用表记录、正文、草稿或预算。成功后应对照检查报告及实际候选/扫描验证数量和绑定，再按 EWIP 的有限批次、成本与观测门槛恢复工作。恢复写入前仍须检查未完成的整体发布前置条件；此文档不宣告完整重构已经可部署。
