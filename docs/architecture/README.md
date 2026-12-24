---
Status: Reference
---

# 架构文档索引

本目录保存子系统和专项架构说明。顶层 `docs/README.md` 负责告诉读者是否应该进入这里。

## 公司和研究

- [company-deep-research.md](company-deep-research.md) — 公司 Deep Research 架构。
- [content-relation-layer.md](content-relation-layer.md) — 当前统一内容关系层架构契约。

## 前端

- [mvvm-frontend.md](mvvm-frontend.md) — MVVM 前端结构。
- [sidebar-navigation.md](sidebar-navigation.md) — 左侧首屏导航结构、水合边界和静态资源版本规则。

## 人物

- [person-code-architecture.md](person-code-architecture.md) — 当前人物代码架构。
- [person-code-refactor-plan.md](person-code-refactor-plan.md) — 人物代码后续重构计划。
- [person-ceo-enrichment-queue-plan.md](person-ceo-enrichment-queue-plan.md) — CEO 补全队列设计。
- [person-ceo-ingest-display-fix-plan.md](person-ceo-ingest-display-fix-plan.md) — CEO 入库展示修复计划。
- [person-ingest-deep-research-plan.md](person-ingest-deep-research-plan.md) — 人物入库 Deep Research 方案。
- [person-public-enrichment-plan.md](person-public-enrichment-plan.md) — 人物公开资料补全方案。

## 状态架构

- [system-service-decomposition-detailed-design.md](system-service-decomposition-detailed-design.md) — 全系统逻辑领域、六运行单元、契约、事务、时序和迁移的详细设计。
- [system-service-decomposition-implementation-design.md](system-service-decomposition-implementation-design.md) — 模块依赖矩阵、公开接口、运行单元装配、故障恢复、迁移批次和验收用例。
- [system-maintainability-architecture-audit-2026-10-07.md](system-maintainability-architecture-audit-2026-10-07.md) — 当前代码边界、模块碎片化、聚合 Store、运行配置和后续可维护性改造的量化审计。
- [system-maintainability-development-plan-2026-10-07.md](system-maintainability-development-plan-2026-10-07.md) — 已完成的可维护性首轮实施、量化结果、验收证据和持续收敛基线。
- [domain-boundaries.json](domain-boundaries.json) — 物理模块到十个逻辑领域的映射、允许依赖方向、公开入口和例外清单。
- [research-generation-pipeline-inventory.md](research-generation-pipeline-inventory.md) — Research、Generation、Evidence Bundle 与高成本 Pipeline 的全系统迁移台账。
- [runtime-unit-deployment-manifest.md](runtime-unit-deployment-manifest.md) — 六类生产运行单元、Job 唯一 owner 与逐类型灰度切换协议。
- [service-boundary-ownership-inventory.md](service-boundary-ownership-inventory.md) — 领域服务、PostgreSQL 表、运行入口和公共契约的唯一所有权台账。
- [state-architecture-issues.md](state-architecture-issues.md) — 状态架构问题清单。
- [state-architecture-redesign.md](state-architecture-redesign.md) — 状态架构重设计。
- [state-architecture-task-breakdown.md](state-architecture-task-breakdown.md) — 状态架构任务拆分。

## 运行边界与事故复盘

- [wiki-lint-full-state-write-feishu-duplication.md](wiki-lint-full-state-write-feishu-duplication.md) — Wiki Lint 全量状态回写引发重复通知的根因和修复。
- [../architecture-boundary-guards.md](../architecture-boundary-guards.md) — 源码、依赖和状态访问的架构守卫。
- [../storage-fallback-boundaries.md](../storage-fallback-boundaries.md) — Postgres 与文件状态降级边界。
