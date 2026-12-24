---
Author: "@codex"
Created: 2026-09-29
Updated: 2026-09-30
Status: InProgress
---

# 中文雷达旧路径退出核对表

对应 R2-3、R5-1、D7/D8，核对开发分支的正式存储与运行入口。表内说明代码边界及本地证据，不表示生产迁移、全部历史任务或整站混合存储验收已经完成。

| 入口 | 当前权威边界与旧路径处置 | 已核对证据 |
| --- | --- | --- |
| `postgres-radar-store.js`：状态、状态分页 | 候选和扫描从专用表读取；空集合不借用旧数组。仅有旧快照且专用表全空时要求显式迁移；数据库不可用不返回旧状态冒充成功 | `postgres-radar-legacy-read-boundary.test.js` |
| `postgres-state-read-store.js`：全量、摘要读取 | 全量读取要求雷达权威查询接口；摘要只带去除数组的元数据。旧 app-state 不反向填入专用候选 | `postgres-state-read-store-radar.test.js` |
| `financing-radar-state-access.js`：worker | Postgres 缺少正式方法则报错，不回退旧快照；扫描走增量事务，候选对账走条件 patch；整批回写明确拒绝 | `financing-radar-state-access.test.js` |
| `financing-radar-admin-state-updater.js`：管理动作 | 捕获预期快照，通过 `commitFinancingRadarMutation` 条件提交，缺能力或本地模式拒绝 | `financing-radar-admin-state-updater.test.js` |
| Postgres Store 公开 API：旧整库同步 | 移除 syncState 公开方法、整库 SQL 同步实现及专用串行队列/旧快照协调器；正常领域提交、版本与任务接口保留 | `postgres-wiki-store-job-contract.test.js`、`postgres-entry-commit-store.test.js` |
| `postgres-app-state-access.js`：通用键值写入 | 拒绝 `financingRadar`、`financingRadarCandidates`、`financingRadarRuns`、迁移标记和原始快照键；允许只读检查及其他设置 | `postgres-app-state-access.test.js`；本轮新增保护 |
| `postgres-radar-scan-store.js`、`postgres-radar-mutation-store.js`、`postgres-radar-entry-deletion-store.js` | 保留内部事务元数据写入；扫描及管理动作使用条件更新，删除/解除关联使用专用事务。内部 `writeAppStateValueWithClient` 不是通用公开写入口，不由上述保护禁止 | 代码检查；既有隔离恢复验收回归，不以此宣称全部发布/删除交错已覆盖 |
| `postgres-radar-legacy-migration-store.js` | 唯一显式旧快照导入；指纹确认、冲突检查、锁、原始快照和完成凭证同事务。完成后重放凭证，不因候选已删除重新导入 | `postgres-radar-legacy-migration-store.test.js`、`radar-legacy-migration-checks.cjs` |
| `financing-radar-legacy-inspection.js` / `inspectFinancingRadarLegacyState` | 保留只读检查；报告拆分投影与嵌套数组冲突、重复身份及来源，不隐式写入 | `financing-radar-legacy-inspection.test.js`、读取边界测试；本轮专项直接运行后者 |
| `storage/local/financing-radar-state-adapter.js` | 保留只读展示及来源/草稿查询；写雷达和写草稿直接拒绝 | `local-financing-radar-state-adapter.test.js` |
| `radar-readonly-state-write-guard.js` / `financing-radar-storage-capabilities.js` | 本地整状态写入先复制输入，再核对雷达未变；worker 要求 Postgres 必要原子能力 | 同名测试；不将本地文件适配器声明为并发写安全 |
| `wiki-lint-research-action.js`：普通 finding 补检索 | PostgreSQL 模式在新草稿可见后按原 finding 完整快照条件更新单条记录；旧 finding、删除或并发变化返回冲突并保留草稿，不再调用整状态 `writeState`。雷达 finding 仍走独立持久修复队列；只有本地模式保留受保护文件写入 | `postgres-lint-research-store.test.js`、`wiki-lint-remediation-routing-service.test.js`、`lint-research-commit-checks.cjs` |
| `entry-regeneration-*`：条目再生成 | PostgreSQL 模式先读取 `entryRevision`，模型完成后以该 revision 锁定提交。匹配时保存 entry、来源、草稿和流水线后再走独立批准 Repository；冲突或删除时不覆盖当前 entry 或已有来源，只保存新来源、可见草稿及“待重试”流水线，并返回 `ENTRY_REVISION_CONFLICT`，不进入自动批准。本地模式继续使用带 stale replay 的文件适配器 | `postgres-entry-regeneration-commit-service.test.js`、`postgres-entry-commit-store.test.js`、`entry-regeneration-repository-auto-approval.test.js`、`entry-regeneration-commit-checks.cjs` |
| `person-source-enrichment-*`：人物来源、事实和证据补充 | PostgreSQL 模式先读取目标人物和公司轻量身份，只加载新关联目标及已存在人物反向关联的完整公司。人物与实际变更公司在同一事务中按各自行 revision 锁定提交；第二阶段读取前的公司更新以最新行合并，读取后的并发更新或删除使整批回滚。缺少专用能力时人物接口惰性失败，不回退整状态；本地模式保留受保护文件适配器 | `postgres-person-enrichment-store.test.js`、`person-source-enrichment-repository-adapter.test.js`、`api-route-runtime-person-enrichment.test.js`、`person-enrichment-commit-checks.cjs` |

## 保留数据与退出条件

`wiki_app_state.financingRadar` 仍承担元数据职责，不能整键删除。旧嵌套数组、拆分快照和 `financingRadarLegacySnapshot:v1` 可作为迁移来源证据保留，但不作为运行候选回退。`financingRadarLegacyMigration:v1` 是防止重复导入/删除后复活的凭证，不能通过通用写口重置。

显式迁移当前限制 16 MiB / 5,000 条，冲突或指纹变化要求先对账；这不新增内容发布的固定人工审批。未知历史预算不被解释为零消耗，原尝试次数与任务关联保持。生产执行前仍须重新检查快照、专用表和迁移标记，确认备份、操作范围及精确 main 部署版本。尚未给旧快照设自动删除条件，不把“专用表已有数据”当作可删除来源证明。

## 本轮验证与剩余范围

针对通用写口、旧读取、迁移、全量同步、worker/admin 和本地只读边界的 54 项测试通过。隔离 PostgreSQL 的 `radar-job-recovery-postgres.cjs /tmp 55439` 回归通过，其中显式迁移验证并发导入、凭证失败回滚、响应丢失重试、删除后不复活。日志 `/tmp/radar-legacy-write-boundary-targeted.log`、`/tmp/radar-legacy-write-boundary-postgres.log`；临时 schema 清理、数据库停止。

本表基于读取实现、调用方核对和行为测试，不以搜索无命中证明完备。低层 SQL helper 仍供领域事务使用；未证明所有维护脚本、插件或运行时注入方都不能绕过边界。普通 Lint 补检索、条目再生成及人物来源补充的旧状态覆盖已经退出，其他兼容 facade 仍需按真实分支继续核对。生产快照与真实迁移、完整混合存储装配、历史 32 项、整站负载及部署观察仍未验收，R2/R5/D7 不整体关闭。后续新增写入口应补入此表及对应行为证据。


## 外置维护脚本的旧写入退出（2026-09-30）

externalize-job-results.mjs 的旧 wiki_app_state.jobs 整数组 SQL 写回已删除；externalize-source-content.mjs 的全量 syncState 已删除。两者通过 maintenance-state-access 在 Postgres 模式拒绝非 --dry-run 执行，预览严格读取权威数据，读取失败不使用本地镜像。不依赖本地 state.json 存在即可预览；运行限制先于文件或对象 IO。

专项 17 项和真实 CLI 拒绝验证通过，完整 CI 8,011 项通过、3 项跳过，验收矩阵第 159 节记录日志。这是两条旧写入口退出，尚未实现安全的在线外置替代；恢复执行需逐记录条件更新、不可变对象和引用确认。状态规范化等其余维护路径、完整混合存储与生产迁移继续开放。
