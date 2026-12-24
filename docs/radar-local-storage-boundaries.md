---
Author: "@codex"
Created: 2026-09-29
Updated: 2026-09-30
Status: Reference
---

# 中文雷达本地存储能力与写入边界

中文雷达的自动发现、入库、重试和候选修改需要 Postgres 原子存储。本地文件模式保留历史查看能力；运行限制返回 `RADAR_LOCAL_READ_ONLY`，不能通过增加重试次数解决。

## 共用写入保护

`storage/local/radar-readonly-state-write-guard.js` 比较待保存状态与当前文件的完整 `financingRadar` 投影。本地模式拒绝新增、修改、遗漏和清空投影；其他领域字段仍可保存。检查先复制调用方状态，文件读取失败则拒绝覆盖。`skipAfterWrite` 不绕过检查，`resetAll` 也经过检查。

| 入口 | 边界 |
| --- | --- |
| HTTP 服务器、认证、Lint、持久化任务及 Entry 的文件保存 | 服务器共用 State Store 注入保护 |
| 中文雷达 worker | 启动及调度前要求 Postgres；文件 State Store 另有保护 |
| 海外雷达与 Lint worker | 文件 State Store 注入保护；海外领域自身数据不受中文投影限制 |
| 人物质量回填、CEO 回填 | 文件 State Store 注入保护 |
| 状态规范化迁移 | 文件 State Store 注入保护；Postgres 迁移仍走原有存储能力 |
| 来源正文、任务结果外置 | 文件写回改走受保护 State Store，使用临时文件后 rename |
| 公司入库性能诊断 | 独立输出目录的 State Store 同样保护，不得据路径名推断可覆盖历史雷达 |
| 本地 Entry 删除 | 有候选 entryId/autoIngestEntryId 关联时，在向量删除及状态修改前拒绝；其他删除不重算雷达 |

这些入口使用同一比较实现；新建文件 State Store 的运行入口也必须装配保护。底层 State Store 保留注入接口，供隔离测试与专用迁移使用，不应把无保护实例交给业务服务。

## 恢复与镜像

- 启动初始化及兼容备份恢复使用 State Store 内部持久化函数。它们是文件恢复操作，不是可供业务调用的绕过参数；需要在单一启动恢复者条件下运行。
- Postgres 启用时，原有文件镜像可更新投影；权威候选仍在 Postgres Repository。本地模式不能与写同一文件的 Postgres 镜像进程混用。
- 旧雷达快照导入 Postgres 只使用[显式迁移流程](radar-legacy-migration-runbook.md)，不能靠普通整份状态保存恢复权威候选。
- `financing-report-worker-state.json` 是融资报告 worker 的独立调度记录，不是知识库 `state.json`，不套用本保护。

## 保证范围与限制

本保护保证已装配入口不能主动改变本地中文雷达投影；它不是文件事务或跨进程 CAS。多个进程并发修改其他领域仍可能丢失更新。运维直接编辑文件、备份恢复以及混合存储模式不在业务保护保证内，应停下文件写入者后操作并核对数据。

正文或任务结果外置可能在最终状态写回前已产生独立对象文件；拒绝写回不删除原状态，但可能留下未引用对象。已有 Postgres 全状态维护脚本的并发安全不由本保护证明，不能将文件投影保护当作所有维护操作已原子化。

验证见 `tests/radar-readonly-state-write-guard.test.js`、`tests/local-entry-delete-state-adapter.test.js`。整体重构仍须完成历史候选对账、生产精确版本部署与观测验收。


## 外置维护脚本的 Postgres 限制

externalize-job-results.mjs 与 externalize-source-content.mjs 在 Postgres 模式仅支持 --dry-run，非预览执行在任何状态或对象 IO 前拒绝。旧整数组 jobs 写入与来源全量同步已删除；数据库读取失败不退回本地文件。纯文件模式仍使用既有 State Store 及雷达投影保护，不因此获得跨进程 CAS。在线外置恢复执行前需另行实现逐记录条件更新及不可变对象保存，详见旧路径退出清单与验收矩阵第 159 节。
