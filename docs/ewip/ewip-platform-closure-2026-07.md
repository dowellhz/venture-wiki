---
Author: "@codex"
Created: 2026-07-27
Updated: 2026-07-27
Status: InProgress
---

# EWIP: 2026-07 平台收尾与生产验收闭环

## 动机

当前 `main`、生产部署和主要业务链路已经稳定，但多份 EWIP 仍停留在
`InProgress`，其中混合了三类状态：

1. 功能和生产验收均已完成，只差文档归档。
2. 功能已完成，但外部网络、真实数据或重启场景尚未验收。
3. 仍有确定的数据治理、持久化或权限能力需要实施。

如果继续按文档标题并行开发，会重复实现已经上线的能力，也会把第三方搜索引擎
的反爬故障、历史数据修复和 ODR 生产持久化混成一个不可验证的大任务。本 EWIP
只负责收敛剩余工作、规定执行顺序和退出条件；各领域设计仍以原 EWIP 为权威来源。

## 当前基线

2026-07-27 生产只读核查确认：

- 本地 `main`、`origin/main` 和生产 `.deployment-version.json` 均为
  `b731b04c5fb4736bde42d932e76253b90582d985`。
- PostgreSQL migration head 为
  `202607240001_industry_prospectus_market_inference`，与代码 registry 一致。
- Momenta 招股书解读已经发布；行业文档 Worker 为 `running`，无排队或逾期任务。
- AI 行业周报已经生成并发布，保留事件、主题分类、研究报告、来源、PDF 和邮件产物。
- 最新部署后的 full-state fallback 计数为 0。
- 生产历史数据已在
  `backups/manual/legacy-closure-20260727-145955` 完成 PostgreSQL 与 state
  双备份并校验；按领域修复后全量审计为
  `blocking=0`、`repairable=0`、`info=0`。
- Chromium Search 生产烟测中 Bing 正常；Brave 因 `rate_limited` 熔断；
  Startpage 返回 challenge/CAPTCHA。
- ODR 本地 checkpoint 止血方案已部署，生产级 PostgreSQL/Redis Agent Server
  和运行中重启恢复 smoke 尚未完成。
- 外部生产 P0 11 项、P1 5 项均通过；P2 融资雷达与周融资摘要通过，飞书在
  生产主机内以真实配置执行同机 loopback 通过。

## 执行顺序

### 阶段 1：Chromium Search 可靠降级与恢复

1. 将“业务可用性门禁”和“多引擎多样性验收”拆开：
   - required engine 至少一个健康且返回结果，才允许自动搜索链路通过。
   - optional engine 的限流、CAPTCHA 或网络失败保留为 warning，不阻断已有结果。
   - 三引擎独立 smoke 继续严格报告每个引擎，不把失败伪装成成功。
2. smoke 输出 required、optional、suspended、challenge 和恢复建议。
3. controlled probe 只允许管理员或本机调用，并受单飞和预算保护。
4. 生产默认引擎不得因一个 optional engine 被熔断而整体失败。

自动修复路径是等待冷却后 controlled probe；探测成功自动恢复，失败则按错误类型继续
冷却。只有 required engine 全部不可用、配置错误或浏览器运行时不可用时才阻断自动
搜索并进入人工运维。已抓取材料、草稿和来源必须保留，不得因搜索降级丢弃。

### 阶段 2：历史数据确定性修复

按 `report-entry`、`source-link`、`person-derived` 顺序执行：

1. audit 和 dry-run 对账。
2. 确认部署版本、数据库备份和对象存储备份。
3. 分领域 apply，不执行全域无界写入。
4. 每个领域 apply 后立即 strict audit；失败则停止下一领域。

没有 blocking 且修复结果与 dry-run 一致时自动通过。可重试的版本冲突重新读取后有界
重试；身份冲突、对象缺失或修复扩大到计划外记录时人工介入。原 entry、版本、source
和修复前备份始终保留。

### 阶段 3：ODR 生产持久化

1. 先确定 PostgreSQL/Redis Agent Server 的运行拓扑、备份和资源预算。
2. 把 checkpoint 存储从开发模式本地目录迁移到生产级持久化服务。
3. 保留现有 `threadId/runId` 恢复和一次 404 灾难恢复上限。
4. 执行“研究运行中重启 ODR，原 run 最终完成并入库”的生产 smoke。

原 run 可查询并继续时自动通过；短暂连接失败走统一 Retry；只有 checkpoint 缺失、
恢复上限耗尽、关键状态冲突或存储不可用时人工介入。报告草稿、来源、计划、远端指针
和错误记录必须保留。

### 阶段 4：外部 Nightly/E2E

1. 配置专用 smoke 用户和飞书 verification token，不复用真实群聊用户凭据。
2. 执行认证、目录、编辑/版本、QA、lint、PDF、融资雷达、周报和飞书链路。
3. 写操作仅使用带唯一 smoke 标记的 fixture，并在 `finally` 回收。
4. Nightly 失败记录到统一结果，不直接修改业务对象状态。

### 阶段 5：最小权限与来源定位

本阶段不一次性建设复杂 BPM：

1. 先建立管理动作的显式 permission contract 和角色矩阵，覆盖用户管理、配置、
   数据修复、雷达操作和敏感资料访问。
2. 多级审批只为不可逆高风险动作提供可选策略；普通自动入库继续遵循质量门自动发布。
3. 来源定位先统一页码、章节、quote 和 locator schema，再扩展表格单元格和网页快照
   位置；不为缺失定位伪造页码或句子。

### 阶段 6：归档与发布

1. 运行语法、lint、类型、依赖、复杂度、覆盖率和全量测试。
2. 从干净且等于 `origin/main` 的 `main` 部署。
3. 核对生产 deployment commit、migration head、Worker、smoke 和 fallback。
4. 将已经完成的 EWIP 改为 `Reference`，同步 `DEVELOPMENT_STATUS.md`。

## 2026-07-27 执行记录

- 阶段 1 已完成业务可用性门禁：Bing 作为 required engine 的生产 smoke 返回
  5 条结果；Brave 限流和 Startpage challenge 继续作为多样性 warning 独立报告。
- 阶段 2 已完成：`report-entry=4`、`source-link=82`、`person-derived=4`
  条记录分域修复，最终全量质量债为 0。原先的 113 是 issue 数，不等于记录数。
- 阶段 3 已完成 readiness gate，但生产部署仍缺 LangSmith key、LangGraph
  Platform license、独立 PostgreSQL、Redis、Agent Server image 和容器运行时。
  在这些外部前置条件齐全前，不将本地 checkpoint 宣称为生产级持久化。
- 阶段 4 已完成可安全执行的生产验收：P0、P1、融资雷达、周报和飞书同机
  loopback 均通过。真实生产材料入库 E2E 不自动制造业务内容；飞书密钥不下拉到
  开发机。
- 阶段 5 已完成最小契约：角色—权限矩阵统一覆盖用户管理、配置、数据修复、
  雷达与原始来源归档；普通用户保留必要只读状态。事实 claim 使用统一
  `source locator v1`，支持页码、章节、行范围、网页 fragment 和 quote，
  缺失坐标时不伪造定位。
- 全量单元测试 4782 项通过、1 项既有跳过；相关回归、语法、lint 和文档治理
  均通过。部署与 post-deploy 验收留到阶段 6。

## 影响范围

- `browser-search/`、`scripts/chromium-search-*` 和搜索管理页。
- `scripts/audit-legacy-data.mjs`、`scripts/backfill-legacy-data.mjs` 及生产数据。
- `scripts/start-open-deep-research.sh`、ODR client/runtime 和部署脚本。
- `scripts/smoke-*`、飞书连接器和认证配置。
- `auth/`、`entry/`、来源/证据 schema 和对应前端管理动作。
- 本文列出的原 EWIP、`docs/ewip/README.md` 和 `DEVELOPMENT_STATUS.md`。

## 验收标准

- [x] required Chromium Search engine 的生产 smoke 通过，optional 失败不会阻断已有结果。
- [ ] 三引擎多样性 smoke 独立报告真实状态，Brave/Startpage 恢复后均有成功记录。
- [x] 113 条 repairable 完成备份、分域修复和 strict audit，最终 blocking/repairable 均为 0。
- [ ] ODR 生产级 checkpoint 上线，运行中重启 smoke 通过。
- [ ] 外部 Nightly 所需专用配置齐全并至少成功运行一次。
- [x] 管理动作 permission contract 和来源 locator 最小契约落地并有测试。
- [ ] 全量检查、部署版本、migration head、Worker 和 post-deploy smoke 全部通过。
- [ ] 已完成功能的 EWIP 和开发状态文档不再保留过期待办。

## Review 意见

- @user 2026-07-27：要求制定开发计划并逐步完成当前未完成事项。
- @codex 2026-07-27：不采用“三个第三方引擎必须同时成功才允许主链路运行”的门禁；
  required engine 负责业务可用性，optional engine 负责来源多样性，两者分别验收。
- @codex 2026-07-27：历史数据无 blocking，仍必须按 dry-run、备份、分域 apply 和
  strict audit 执行，不直接全量写入。
