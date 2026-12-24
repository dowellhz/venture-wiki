---
Status: Reference
Decision: Accepted
Updated: 2026-07-19
---

# ADR-002：Postgres 存储采用渐进迁移

## 背景

系统最初使用 `state.json`，随后为高频读取、任务、Lint、雷达、向量和 US 公司引入了 Postgres Store。一次性切换会增加回退难度，并把互不相关的领域迁移绑定在一起。

## 决策

按领域渐进迁移到 Postgres。生产以 Postgres 为主存储；文件状态只保留为受控的本地模式、兼容快照和灾备输入。每个领域完成迁移和验证后，应删除对应业务 fallback。

## 影响

系统可以逐步发布存储改进并保持清晰回退边界。代价是迁移期存在兼容分支。新代码必须通过 Repository/Store 和集中 Feature Flag 进入存储层，不能在业务模块中散落 `isEnabled()` 或新增完整 state 读写。
