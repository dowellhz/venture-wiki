---
Status: Reference
Updated: 2026-09-28
---

# 文档索引

本文是 `docs/` 的入口。新同事先从这里判断要读哪份文档；迁移计划、历史计划和被 issue backlog 取代的方案不要从顶层随机打开。文档状态以 front matter 为准：`InProgress` 表示仍在实施，`Draft` 表示尚未进入实施，`Reference` 表示当前约束或已完成方案，`Superseded` 只用于历史追溯。

## 项目级文档

- [AGENTS.md](../AGENTS.md) — AI 和人类协作时必须遵守的项目规则。
- [ARCHITECTURE.md](../ARCHITECTURE.md) — 当前系统架构入口。
- [DEVELOPMENT_STATUS.md](../DEVELOPMENT_STATUS.md) — 开发状态和未完成功能。

## 当前设计和流程

- [system-design-overview.md](system-design-overview.md) — Enterprise Wiki 总体设计思路。
- [wiki-operational-flows.md](wiki-operational-flows.md) — Wiki 主要运行流程和边界。
- [ewip/ewip-autonomous-knowledge-learning-loop.md](ewip/ewip-autonomous-knowledge-learning-loop.md) — Candidate、引用写入门、知识缺口、Corpus Frontier 与维护证据闭环。
- [operations-retention-runbook.md](operations-retention-runbook.md) — journald、部署备份自动保留和磁盘门禁运维手册。
- [radar-legacy-path-exit-inventory.md](radar-legacy-path-exit-inventory.md) — 旧读取、写入和迁移入口的退出边界、保留理由及验证清单。
- [radar-legacy-migration-runbook.md](radar-legacy-migration-runbook.md) — 雷达旧快照检查、显式迁移、冲突处置与幂等恢复。
- [radar-historical-recovery-runbook.md](radar-historical-recovery-runbook.md) — 历史候选单项核对、快照校验和一次性有界恢复额度。
- [radar-service-recovery.md](radar-service-recovery.md) — 中英文雷达模型故障续跑、租约恢复及实际新增档案告警。
- [radar-budget-retention-runbook.md](radar-budget-retention-runbook.md) — 预算及来源恢复账本退役配置、只读预览、持久化游标和累计消耗保护。
- [radar-model-budget-coverage.md](radar-model-budget-coverage.md) — 高成本调用预算覆盖证据、自动审批上下文契约和待接入入口。
- [radar-local-storage-boundaries.md](radar-local-storage-boundaries.md) — 中文雷达本地运行限制、共用写入保护及恢复/镜像边界。
- [system-improvement-review-2026-09-07.md](system-improvement-review-2026-09-07.md) — 线上运行与程序审查统一改进台账，包含优先级、代码证据、实施顺序和验收标准。
- [ingest-programs-overview.md](ingest-programs-overview.md) — 公司入库相关程序族说明。
- [industry-column.md](industry-column.md) — 行业栏目、行业报告和入库规则。
- [weekly-financing-digest-design.md](weekly-financing-digest-design.md) — 每周中美融资邮件摘要设计。
- [presentation-generation-playbook.md](presentation-generation-playbook.md) — 投研 PPT 的内容取舍、图表选择、三段式叙事、视觉系统和程序学习方式。
- [frontend-performance-interaction-project.md](frontend-performance-interaction-project.md) — 当前前端分页、局部渲染和按需水合边界。

## 搜索与法律

- [entry-search-document.md](entry-search-document.md) — 条目检索文档、后台向量索引和更新降级策略。
- [wiki-search-ranking-evaluation.md](wiki-search-ranking-evaluation.md) — 站内全文、US 与向量结果的 RRF 融合、基线和前后评测。
- [external-search-p0-observability.md](external-search-p0-observability.md) — 外部搜索统一契约、URL 提前排除、固定基线和观察模式预算。
- [external-search-shadow-rerank-p1.md](external-search-shadow-rerank-p1.md) — 历史来源自动排除、Reranker 缓存和不改变生产结果的 Shadow 排序观测。
- [external-search-field-coverage-p0.md](external-search-field-coverage-p0.md) — 公司 14 栏目结构化证据覆盖、缺口查询调度和自动停止闭环。
- [ewip/ewip-web-content-retrieval-pipeline.md](ewip/ewip-web-content-retrieval-pipeline.md) — 搜索结果 URL 之后的静态优先抓取、浏览器升级、内容审计、缓存和全局语料复用。
- [chromium-search-adapter.md](chromium-search-adapter.md) — 独立 Chromium Search 服务及搜索引擎适配边界。
- [legal-document-qa-design.md](legal-document-qa-design.md) — 法律文档存储、检索、问答和引用定位设计。

## US 模块

- [us-company-independent-module-design.md](us-company-independent-module-design.md) — US 公司独立模块长期设计。
- [us-company-radar-design.md](us-company-radar-design.md) — US 公司雷达目标设计。
- [us-company-radar-english-matching.md](us-company-radar-english-matching.md) — US 雷达英文匹配和中文生成边界。
- [us-company-financing-v3-migration-playbook.md](us-company-financing-v3-migration-playbook.md) — US 融资 v3 从设计、历史迁移到关闭兼容的完整复盘，以及中文融资复用边界。

## 架构细分

- [adr/README.md](adr/README.md) — 架构决策记录。
- [architecture/README.md](architecture/README.md) — 子系统和专项架构文档索引。
- [ewip/README.md](ewip/README.md) — EWIP 提案、状态和实施记录索引。
- [refactor/README.md](refactor/README.md) — 数据契约和遗留数据治理设计索引。
- [ewip/ewip-0-ewip.md](ewip/ewip-0-ewip.md) — 大型改动的 EWIP 提案规则。
- [ewip/ewip-1-chromium-search-reliability.md](ewip/ewip-1-chromium-search-reliability.md) — Chromium Search 可靠性、聚合质量、指标、缓存和扩展能力计划。
- [ewip/ewip-1-chromium-search-reliability-validation.md](ewip/ewip-1-chromium-search-reliability-validation.md) — EWIP-1 测试、真实烟测、发布回滚与参考资料附录。
- [ewip/ewip-2-ai-industry-research-planning.md](ewip/ewip-2-ai-industry-research-planning.md) — AI 行业研究规划、分题搜索、章节级来源审计和自动发布分级。
- [ewip/ewip-investor-financing-theme-research.md](ewip/ewip-investor-financing-theme-research.md) — 面向投资人的融资共性、候选方向、定向行业研究与证伪闭环。
- [ewip/ewip-4-radar-workflow-kernel.md](ewip/ewip-4-radar-workflow-kernel.md) — 中英文雷达共享状态语义、候选闭环、任务结果与可观测迁移。
- [ewip/ewip-content-relation-layer.md](ewip/ewip-content-relation-layer.md) — 公司、人物、行业、报告、论文、来源和融资之间的统一内容关系层设计。
- [ewip/ewip-industry-prospectus-quality-contract.md](ewip/ewip-industry-prospectus-quality-contract.md) — 招股书结构化报告契约、确定性装配、AI 语义审计和自动发布分级设计。
- [ewip/ewip-industry-prospectus-autonomous-reconciliation.md](ewip/ewip-industry-prospectus-autonomous-reconciliation.md) — 招股书公司自动识别、权威估值重建和事实修复闭环。
- [ewip/ewip-unified-operation-console.md](ewip/ewip-unified-operation-console.md) — 通用任务、Wiki Lint、中英文融资雷达、批量入库和内容关系投影的统一运行控制台。
- [ewip/ewip-production-retention-guardrails.md](ewip/ewip-production-retention-guardrails.md) — 生产日志、部署备份生命周期与磁盘风险门禁。
- [architecture/content-relation-layer.md](architecture/content-relation-layer.md) — 统一内容关系层的领域模型、存储、投影、API、前端和迁移契约。
- [mcp-server.md](mcp-server.md) — Enterprise Wiki MCP 入口、鉴权、工具与传输约束。
- [content-relation-production-rollout.md](content-relation-production-rollout.md) — 内容关系功能的生产灰度、发布开关、备份和回退步骤。
- [ewip/ewip-template.md](ewip/ewip-template.md) — 新 EWIP 模板。

## 正在推进

完整清单和状态见 [ewip/README.md](ewip/README.md)，这里仅保留跨领域入口。

- [weekly-financing-digest-design.md](weekly-financing-digest-design.md) — 周报模块已有第一版，自动化和管理台仍在演进。
- [ewip/ewip-entry-pptx-export.md](ewip/ewip-entry-pptx-export.md) — 发布条目到可编辑企业 PPTX 的结构化规划、渲染和质量门。
- [ewip/ewip-1-chromium-search-reliability.md](ewip/ewip-1-chromium-search-reliability.md) — 搜索可靠性和生产网络验证。
- [ewip/ewip-smoke-e2e-layered-coverage.md](ewip/ewip-smoke-e2e-layered-coverage.md) — 分层 Smoke/E2E 与外部 Nightly 验证。
- [ewip/ewip-2-ai-industry-research-planning.md](ewip/ewip-2-ai-industry-research-planning.md) — 正在推进 AI 行业研究规划和证据闭环。
- [ewip/ewip-meeting-sum-company-research.md](ewip/ewip-meeting-sum-company-research.md) — 会议材料驱动的公司研究报告和自动质量闭环。
- [ewip/ewip-shared-company-profile-v2.md](ewip/ewip-shared-company-profile-v2.md) — 中英文公司共享结构化档案和定点补证。

## 测试与治理

- [testing-strategy.md](testing-strategy.md) — 当前测试分层、边界与新增测试规则。
- [model-evaluation-workbench.md](model-evaluation-workbench.md) — 固定案例、重复运行、稳定性、Token 成本和基线回归的统一模型评测入口。
- [archive/testing-audit-2026-07-08.md](archive/testing-audit-2026-07-08.md) — 2026-07-08 测试规模历史快照。
- [archive/testing-governance-backlog-2026-07-08.md](archive/testing-governance-backlog-2026-07-08.md) — 第一轮测试膨胀治理归档记录。
- [full-state-cleanup-plan.md](full-state-cleanup-plan.md) — Full-state 兼容路径清理计划。
- [storage-fallback-boundaries.md](storage-fallback-boundaries.md) — Postgres 与文件状态降级规则。
- [architecture-boundary-guards.md](architecture-boundary-guards.md) — 架构债务只减不增守卫。
- [ewip/ewip-release-quality-security-hardening.md](ewip/ewip-release-quality-security-hardening.md) — 复杂度、PR 质量门、原子发布、依赖边界与供应链安全加固。

## 已归档

- [archive/README.md](archive/README.md) — 已完成、过期或被 GitHub issue backlog 取代的计划。

## 选文档规则

- 查当前系统怎么运行：先读 `system-design-overview.md` 和 `wiki-operational-flows.md`。
- 查入库链路：读 `ingest-programs-overview.md`，再按需进入 `architecture/`。
- 查 US 雷达：读 `us-company-radar-design.md` 和 `us-company-radar-english-matching.md`。
- 规划中文融资事实迁移：先读 `us-company-financing-v3-migration-playbook.md`，再为中文领域单独创建 EWIP。
- 做超过 1 天或跨模块的大型改动：先从 `ewip/ewip-template.md` 创建 EWIP。
- 查历史迁移为什么这么做：去 `archive/`，不要把 archive 里的计划当作当前任务来源。
