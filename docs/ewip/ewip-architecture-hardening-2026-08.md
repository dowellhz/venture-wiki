---
Status: Reference
Updated: 2026-08-11
---

# 架构与运维安全加固（2026-08）

## 动机

上一轮架构拆分完成后，仍有八类跨模块风险：保留命令可能被环境变量意外切到删除模式、部署 release/dependency 无生命周期、高成本流程 checkpoint 粒度不足、生产 full-state 兼容层过宽、运行配置与网络依赖注入不彻底、热点函数复杂度偏高、Postgres repository 职责混杂，以及拆分测试复制大段 fixture。

## 方案

1. 人工执行保留命令固定默认 dry-run；定时任务使用独立的 configured 入口。
2. 为 release/dependency 增加只允许操作版本目录的保留计划，保护 current、previous 和最近版本，并设置删除数量与字节上限。
3. 公开资料丰富和行业研究在每个可复用外部调用后持久化阶段 checkpoint，失败保留当前最佳产出。
4. Postgres 生产路径停止把 full-state 读写作为普通 fallback，只保留迁移或显式兼容入口。
5. 将模型重试配置、网络客户端与雷达同步开关改为组合层注入。
6. 拆分公开资料、前端路由和 US 路由热点，并收紧复杂度门禁。
7. 将雷达和内容关系 repository 拆成持久化、投影与查询职责模块。
8. 提取高重复测试 fixture，并阻止拆分工具继续复制超长 support preamble。

## 自动闭环与失败保留

安全清理只有在模式为 apply、保护集合完整且删除上限通过时自动执行；任何校验失败都保留原目录并输出可重试计划。内容流程恢复时复用版本兼容的阶段产物，失败时保留已有正文、来源、warning、预算与下一步骤；只有正文为空、严重截断或仍存在 critical/high 事实冲突才进入人工兜底。

## 验收

- 默认 CLI 即使环境配置为 apply 也不删除。
- 部署产物计划不会包含 current、previous、共享 data 或 backups。
- 中断后已完成的外部检索与生成阶段不重复执行。
- 生产普通请求不再依赖 Postgres full-state fallback。
- 新增模块具有注入式单元测试，全量 `npm run check` 通过。
