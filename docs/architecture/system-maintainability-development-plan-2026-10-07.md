---
Status: Reference
Updated: 2026-10-08
Owner: Architecture
Related-Audit: system-maintainability-architecture-audit-2026-10-07.md
Related-EWIP: ../ewip/ewip-system-service-boundary-evolution.md
---

# 系统可维护性改造开发计划（2026-10-07）

## 1. 计划目标与交付边界

本计划把系统可维护性审计中的五个阶段转换为可独立评审、测试、合并和回滚的开发批次。目标是在保持模块化单体、六个生产运行单元和共享 PostgreSQL 的前提下，把领域所有权、公开接口、依赖方向、数据访问能力和运行 owner 变成代码与 CI 的强约束。

本计划是现有[领域服务边界 EWIP](../ewip/ewip-system-service-boundary-evolution.md)的执行台账，不建立新的目标架构。领域职责、数据 owner、契约和一致性规则继续以 EWIP、[实施详细设计](system-service-decomposition-implementation-design.md)和[所有权台账](service-boundary-ownership-inventory.md)为准。

首轮完整收口预计需要 10–15 个工程师周。阶段二与阶段三可以在阶段一完成后并行，阶段五在首轮治理完成后转为持续工作。时间估算用于控制批次规模，不是发布日期承诺。

### 1.1 必须达成的结果

- 跨领域导入有机器可读映射、允许方向、公开入口规则和只减不增基线；
- Company、CN Radar、Research Gateway、Model Gateway 和 Weekly Financing 具备明确公开入口；
- `entry ↔ ingest`、`ai ↔ company/us-company`、`industry-prospectus ↔ report`、`company ↔ quality/entry` 四组高价值双向依赖被切断；
- worker、审计、修复和回填入口逐步只获得所需 Repository 或 Command 能力；
- `core/production-runtime-units.js` 成为 owner、配置、健康和部署验收的单一运行清单；
- Result、Retry、Audit、Cache 和本地文件模式形成分类明确的非增长门禁；
- 所有迁移继续满足可见产出、持久 checkpoint、终态不可回退、幂等副作用和单 owner 约束。

### 1.2 本轮不做的事项

- 不拆新的 HTTP/RPC 服务，不引入 Kafka、Kubernetes、服务网格或多数据库；
- 不一次性搬迁目录、重写 Store 或机械替换全部返回对象；
- 不合并中文 Chromium Search 与海外英文 Bing Direct 的 Provider、配置和候选政策；
- 不改变现有自动发布标准，不新增无风险依据的人工审批；
- 不在边界尚未稳定前删除兼容入口或移动数据库 owner；
- 不用扩大 baseline、长期 allowlist 或忽略扫描目录来换取门禁通过。

## 2. 实施原则与批次规则

每个 Pull Request 只完成一个守卫或一个纵向迁移，必须能独立回滚。一个纵向迁移至少包含目标公开契约、调用方改造、旧入口删除或收窄、基线缩小和对应测试；只增加新抽象但保留所有旧旁路不算完成。

实施顺序遵循以下规则：

1. 先建立可复现基线，再迁移调用方；
2. 先建立目标领域公开入口，再禁止内部导入；
3. 先迁移读路径，再迁移带 revision、Audit、Outbox 的写路径；
4. 先在组合根收窄注入能力，再删除聚合 Store 调用；
5. 先让现有运行清单驱动一项真实验收，再扩大它的职责；
6. 先区分协议 DTO、算法集合和基础设施生命周期，再治理 Result、Map 等词形；
7. 任何失败都保留当前最佳正文、来源、checkpoint、warning、阻断原因和重试入口。

## 3. 基线与阶段目标

计划基线为审计提交 `f8c33801`。开始实施前由阶段一工具重新生成一次，生成值必须与审计口径一致；如果扫描口径需要修正，必须在同一 PR 中说明差异并保留旧口径对照，不能静默重置基线。

| 指标 | 当前基线 | 阶段二目标 | 首轮收口目标 |
| --- | ---: | ---: | ---: |
| 跨领域内部文件依赖 | 373 | 少于 200 | 仅剩有期限的获批例外 |
| 双向领域依赖 | 19 对 | 少于 5 对 | 0 |
| 正式 Application Module | 13 个 | 覆盖十个逻辑领域关键能力 | 跨领域调用全部经过公开入口 |
| 聚合 Wiki Store 非测试调用方 | 65 | 仅迁移工具和未迁移组合根 | 仅基础设施和灾备专用入口 |
| 所有权 `adapting` | 14 项 | 每个纵切至少减少 1 项 | 0 或有明确期限的例外 |
| 所有权 `legacy` | 3 项 | 不新增 | 0 |
| 直接审计调用文件 | 48 | 只减不增 | 仅审计 Adapter 和获批低频边界 |
| 自定义错误结果文件 | 94 | 新流程不增加 | 可失败流程使用稳定领域 code |

## 4. 工作流与依赖顺序

| 工作流 | 预计投入 | 前置条件 | 可并行项 | 完成标志 |
| --- | ---: | --- | --- | --- |
| A 领域边界可见化 | 1 周 | 无 | 无 | manifest、CI 非增长门禁和报告同时生效 |
| B 高价值双向依赖切断 | 3–5 周 | A | C 的只读能力清点 | 四个纵切完成，目标边显著下降 |
| C Data Access 收窄 | 2–4 周 | A | B 的第二至第四纵切 | worker 不再接收无关写能力，聚合 Store 基线缩小 |
| D Runtime Manifest 收口 | 2 周 | A；生产 owner 台账已对齐 | B、C 后半段 | 同一代码清单驱动冲突、健康和部署验收 |
| E 横切能力与文件模式治理 | 首轮 2–3 周，之后持续 | A；B 至 D 可逐批提供样本 | B、C、D | 分类基线生效，高频生产路径完成首轮迁移 |

推荐关键路径是 `A → B1 Entry/Ingest → B2 AI/Company → B3 Prospectus/Report → B4 Company/Quality → D`。工作流 C 在 B1 完成后开始，优先迁移目标 worker；工作流 E 从 A 完成后建立分类报告，但只在真实纵切中迁移代码。

### 4.1 当前实施状态

| 工作流 | 状态 | 当前证据 |
| --- | --- | --- |
| A 领域边界可见化 | 已完成 | `domain-boundaries.json`、逐边内部旁路基线、Madge 报告 CLI 和 `deps:check` 非增长门禁已生效；当前为 233 条跨域边、136 条公开入口边、97 条有期限内部旁路和 0 对双向依赖，旁路基线最晚于 2027-03-31 复核 |
| B 高价值双向依赖切断 | 已完成 | B1 至 B4 的目标双向边及随后识别的剩余双向边全部切断；Entry/Ingest、AI/Company/US Company、Prospectus/Report、Company/Quality/Entry 均改走公开契约、Shared Kernel 或组合注入，领域双向依赖为 0 |
| C Data Access 收窄 | 已完成 | 六组运行单元及任务专用 Data Access、只读 Audit Query Port 和专用 Migration/Maintenance Store 已落地；聚合 Store 调用方由 65 降至 2，且只剩两个基础设施组合根，worker、audit/query、repair/backfill、migration 均为 0 |
| D Runtime Manifest 收口 | 已完成 | 六运行单元的配置、冲突、健康、兼容退出、contract/capability version、启动入口、systemd、部署 readiness 和 As-built 漂移检查均由 `core/production-runtime-units.js` 驱动；兼容退出命令与 owner 切换/回滚演练会拒绝双 owner、版本漂移、重复 effect、终态回退和产物丢失 |
| E 横切能力与文件模式治理 | 首轮已完成，转持续治理 | Result、Retry、Audit、Map 分类基线及非增长门禁已生效，两个跨请求缓存已迁移到共享 Cache；Postgres 权威状态 fail closed，Presentation 的 Postgres/文件 Adapter 共用契约测试；业务层直接审计由首轮实施时 61 降至 47，低于审计基线 48，旧领域失败协议由 94 降至 61，剩余项继续受精确基线约束 |

## 5. 工作流 A 领域边界可见化

### A1 建立领域边界清单

新增 `docs/architecture/domain-boundaries.json`，至少包含：

- 物理目录到十个逻辑领域及 Shared Kernel 的映射；
- 每个领域允许依赖的目标领域；
- 目标领域允许被跨域导入的 `public.js`、`module.js` 和 `contracts/` 路径；
- composition root、adapter、migration 和测试工具的单独分类；
- 临时例外的 owner、原因、创建日期、退出条件和最晚复核日期。

清单不得把 `shared/`、`core/` 或 `scripts/` 整体视为 Shared Kernel。共享项必须按文件或职责登记，组合根也不能借分类绕过领域写约束。

### A2 实现依赖分析与非增长门禁

新增单职责分析模块和 CLI，复用 Madge 的已解析依赖图，不再维护第二套正则 import 解析器。输出至少包括：

- 跨领域总边数、公开入口边数和内部文件边数；
- 按领域对聚合的有向边和双向领域对；
- 每个领域的公开入口覆盖率；
- 新增旁路、已删除旁路和过期例外；
- 无法映射的生产源文件和无法解析的内部依赖。

`npm run deps:check` 必须执行该门禁。CI 发现新增内部文件依赖、已删除边仍留在基线、例外过期或目录未映射时失败。普通功能开发不得通过扩大 baseline 修复失败。

### A3 固化当前基线和报告

新增机器可读旁路基线，逐边记录来源、目标、领域对和退出批次。报告命令生成稳定排序的 Markdown 或 JSON 摘要，供审计和 PR diff 使用；生成报告不是新的手工权威文档。

阶段一验收：

- 当前扫描结果可复现 384 条跨领域边、373 条内部文件边和 19 对双向依赖，或对口径差异给出逐项可审查解释；
- 人为新增一个跨域内部 import 时测试失败，删除一条基线边但不缩基线时测试失败；
- 现有 `npm run deps:check`、`npm run test:architecture` 和 `npm run docs:check` 通过；
- 不移动文件、不改变运行配置、不改变数据库 owner 和生产行为。

## 6. 工作流 B 高价值双向依赖切断

每个纵切先由 A 的报告列出精确边集合，再按“公开契约 → 适配器 → 调用方 → 删除旁路 → 缩小基线”完成。四个纵切不共享一个大 PR。

### B1 切断 Entry 与 Ingest

目标边界：Entry 只拥有 Draft、Entry、Version、Source Link 和 Publish 状态；材料准备、检索补充和正文再生成编排归 Content Generation。Entry 可以接收版本化的再生成请求 Command，但不得反向导入 Ingest 的流水线实现。

开发任务：

- 盘点 `entry → ingest` 与 `ingest → entry` 的全部静态边并按 Command、Query、DTO、内部工具分类；
- 在现有 `entry/module.js`、`ingest/module.js` 和 Catalog Adapter 上补齐所需稳定契约；
- 把再生成和来源补充编排迁移到 Content Generation 所属入口；
- Ingest 只通过 Entry Command 提交草稿、来源关联和发布请求；
- 删除反向内部 import，缩小领域旁路和 Entry write callsite 基线；
- 增加内存 Adapter contract test、stale revision、阻断草稿保留和 checkpoint 恢复测试。

完成条件：`entry ↔ ingest` 不再形成领域级双向依赖；入库、再生成、质量阻断和自动发布的行为基线不变；非空产物保存率仍为 100%。

### B2 切断 AI 与 Company 和 US Company

目标边界：AI 只提供 Model Gateway、请求执行、预算、观察和 checkpoint 基础能力。公司专属 prompt、14 栏 schema、字段 normalizer、融资政策和地区判断由 Company 或 US Company 拥有。

开发任务：

- 建立 Model Gateway 的公开 Port，复用 `ai/model-request-executor.js`、`shared/result.js` 和统一预算能力；
- 为 Company 与 US Company 建立各自公开入口，不从 AI 导出领域 Service 工厂；
- 把公司专属 prompt、schema、normalizer 和质量解释从 AI 目录迁回领域；
- 调用方只依赖 Model Gateway Port 和领域 DTO，不依赖模型 HTTP、配置或内部执行器；
- 保持中文与海外 Provider、预算和搜索路径隔离；
- 为 14 个海外核心栏目、预算耗尽、checkpoint 复用和模型不可用保留测试。

完成条件：AI 不再导入 Company 或 US Company 的领域实现，两个公司领域也不再穿透 AI 内部文件；海外详情的 14 个核心栏目没有减少。

### B3 切断 Industry Prospectus 与 Report

目标边界：招股书领域拥有事实、立场、估值和质量规则；通用渲染只处理经过验证的文档模型，不解释招股书业务语义。

开发任务：

- 把招股书事实抽取、风险判断和质量规则留在 `industry-prospectus/`；
- 复用并收敛现有 `presentation/index.js`、`presentation/presentation-module.js` 和通用 Markdown/PDF 能力；
- 定义领域输出到渲染输入的稳定 DTO，禁止 renderer 回读招股书内部状态；
- 删除 Report 对招股书内部 Service 的反向调用和招股书对 Report 业务编排的依赖；
- 保留数值、引用、章节、可见草稿和渲染失败 Artifact 的基线测试。

完成条件：`industry-prospectus ↔ report` 不再双向依赖；渲染失败不删除 dossier、草稿、来源或已完成 checkpoint。

### B4 切断 Company 与 Quality 和 Entry

目标边界：Quality 消费稳定审计 DTO 并返回 revision-bound decision；Company 提供领域质量策略插件；Entry 只在提交时验证 decision 和内容 revision，不执行公司专属事实推理。

开发任务：

- 定义公司审计输入、finding、decision 和 repair plan 契约；
- 通过组合根向 Quality 注入 Company policy，不允许 Quality 导入公司正文构建器；
- Company 通过 Entry Command 提交草稿或发布请求，不直接修改 Entry 状态；
- 保持 blocking finding 与 warning 分离，medium/low warning 不阻止自动发布；
- 增加 revision 冲突、一次有界定点修复、预算耗尽转人工和最佳草稿保留测试。

完成条件：Company、Quality、Entry 之间只通过公开契约协作；质量失败只影响自动发布资格，不影响产物保存和可见性。

## 7. 工作流 C 运行单元 Data Access 收窄

### C1 建立聚合 Store 调用方非增长清单

把 `createPostgresWikiStore` 的 65 个非测试调用方纳入机器可读基线，按以下类型标注：

- 生产组合根；
- worker；
- audit/query；
- repair/backfill；
- migration/disaster recovery；
- 测试或本地显式 Adapter。

新增调用方直接失败；已删除调用方必须同步缩小基线。工厂定义自身不计入调用方。

### C2 建立六组窄 Data Access

在基础设施组合层建立并测试：

- `createWikiApiDataAccess()`；
- `createContentWorkerDataAccess()`；
- `createMaintenanceDataAccess()`；
- `createCnRadarDataAccess()`；
- `createOverseasRadarDataAccess()`；
- `createReportingDataAccess()`。

这些工厂只组合既有 Repository Port，不复制 SQL、不进入领域层，也不把完整 Wiki Store 作为隐藏字段返回。测试必须证明每组对象不暴露未声明的写能力。

### C3 按风险迁移调用方

迁移顺序为 worker、audit/query、repair/backfill、生产组合根、migration/disaster recovery：

- worker 接收与其 manifest capability 对应的窄 Port；
- audit 只接收只读 Query Port；
- repair/backfill 改走带 revision、Audit 和 Outbox 的领域 Command；
- migration 使用专用 Migration Store，显式声明允许写入的表；
- 灾备工具保持独立入口和人工确认，不成为运行时 fallback。

完成条件：所有已迁移调用方不再持有无关写能力；跨领域事务仍由权威 owner 的 Repository 和 Unit of Work 管理；失败不通过全量 state 或裸 SQL 旁路补写。

## 8. 工作流 D Runtime Manifest 收口

仓库已经存在 `core/production-runtime-units.js`、`core/runtime-unit.js` 和 owner 校验。本工作流扩展现有清单，不新增第二份运行 manifest。

### D1 扩展声明模型

为每个运行单元补充并校验：

- `requiredConfig`：启动必须存在的配置名及是否为 secret；
- `conflictsWith`：不能同时启用的兼容 owner 或 capability；
- `healthChecks`：readiness 必须验证的 owner、Provider 和队列；
- `compatibilityExit`：兼容入口的退出条件、观测窗口和回滚 owner；
- contract/capability version。

配置清单只声明依赖，不读取或伪造 env 值；真实值仍由 `shared/runtime-config.js` 和启动层提供。

### D2 驱动真实运行环节

按以下顺序替换手写重复清单：

1. 启动冲突与双 owner 校验；
2. 健康和状态输出；
3. `start.sh` 与 systemd 安装参数生成或验证；
4. remote acceptance 的 owner、commit 和 capability 检查；
5. `runtime-unit-deployment-manifest.md` 的 As-built 表格生成；
6. 兼容入口退役判断。

每替换一处必须删除旧清单或让旧 wrapper 只读取 Catalog，不能让两个清单同时成为权威来源。

完成条件：新增 Job、Schedule 或 capability 只需在一个代码清单登记；重复 owner、缺少必需配置、commit 不一致或不兼容 contract 会使 readiness/部署验收失败；回滚只能把 owner 切回上一个单 owner，不能同时启动新旧 owner。

## 9. 工作流 E 横切能力与文件模式治理

### E1 建立语义分类报告

扫描结果先分类再门禁：

- `{ ok: false }` 区分 HTTP DTO、稳定领域 DTO、测试 fixture 和应迁移的领域失败；
- retry/attempt 区分持久 Job attempt、领域字段和手写重试循环；
- `appendAuditEvent` 区分 Audit Adapter、低频组合边界和业务 Service 直调；
- `Map` 区分算法索引、request-scope memoization 和跨请求 TTL/LRU cache。

分类结果纳入带 owner 与退出条件的非增长基线。不得把算法 Map 机械替换为 Cache，也不得把外部协议 DTO 强制包装为领域 Result。

### E2 迁移高频生产路径

- 可失败领域流程复用 `shared/result.js`，失败包含稳定 `code`、`retryable` 和必要 `details`；
- 外部 API 调用复用 `shared/retry.js` 或 Workflow Runtime 的持久 attempt，不再写局部 retry loop；
- 高频 Service 复用 `shared/service-decorators.js` 的 recorder/decorator；
- 跨请求 TTL/LRU 缓存复用 `shared/cache.js`，局部算法索引继续使用原生 `Map`；
- 每个迁移 PR 同时减少对应基线，优先覆盖 Content、Radar、Reporting 和 Maintenance 的高频路径。

### E3 收敛文件模式

- PostgreSQL 继续是生产权威状态；
- 文件 Adapter 只覆盖开发、测试和显式灾备导入所需契约；
- PostgreSQL 与文件 Adapter 对共同契约运行 conformance test；
- 生产运行时缺少 PostgreSQL 能力时 fail closed，不静默回退文件；
- 对象清理只使用 dry-run、可恢复隔离和保留期，并按引用和 checkpoint 保护当前最佳产物。

完成条件：新流程不增加自定义错误协议、手写重试、直接审计和无界缓存；本地文件模式不再复制新生产能力，也不会在生产故障时成为隐式第二权威状态。

## 10. Pull Request 与发布策略

### 10.1 Pull Request 模板要求

每个迁移 PR 描述中必须回答：

1. 移除了哪些静态边、Store 能力或兼容 owner；
2. 新的公开 Command、Query、Event、Port 或 DTO 由谁拥有；
3. 事务、revision、Audit、Outbox 和幂等边界是否变化；
4. 自动通过、自动修复、人工介入和失败保留行为是否变化；
5. 哪个 baseline 被缩小，为什么没有扩大其他 allowlist；
6. 如何回滚，回滚是否保留 Draft、Artifact、checkpoint 和已提交数据。

### 10.2 分层验收命令

开发中先运行目标测试，合并前至少运行：

```text
npm run check:syntax
npm run lint
npm run check:types
npm run deps:check
npm run complexity:check
npm run test:architecture
npm test
```

涉及迁移、真实 Repository 或事务边界时，增加对应 PostgreSQL integration test。准备发布时运行 `npm run check:ci`；只有干净工作区的 `origin/main` 精确提交可以执行 `npm run deploy:remote`，部署后核对 `.deployment-version.json` 的 `ref=main` 且 commit 等于部署时的 `origin/main`。

### 10.3 灰度与回滚

- 纯边界守卫 PR 不改变生产行为，回滚仅撤销守卫代码和同批文档；
- 同进程接口迁移先保留一层薄 Adapter，观察一个发布周期后删除，Adapter 不得暴露目标领域内部对象；
- worker owner 切换一次只切一个 Job 或 Schedule，切换前排空或安全续租已有任务；
- 回滚恢复上一个单 owner，不删除新 schema、Job、Outbox、Artifact、Draft 或 checkpoint；
- 发现重复 effect、终态回退、产物丢失或中外搜索串路时立即停止后续批次并回滚当前纵切；
- baseline 数字反弹、例外无退出条件或健康检查依赖第二份清单时不得进入灰度。

## 11. 首个开发迭代

首个迭代只完成工作流 A，不改变业务行为，建议拆为五个连续 PR：

| PR | 交付物 | 主要测试 | 完成条件 |
| --- | --- | --- | --- |
| A-01 | `domain-boundaries.json` schema、目录映射与校验器 | manifest schema、重复/未映射目录测试 | 十个领域、Shared Kernel 和组合根均可唯一分类 |
| A-02 | Madge 图到领域边的分析模块 | import 解析、领域聚合、公开入口分类 fixture | 结果稳定排序且不重复解析源码 import |
| A-03 | 当前旁路基线与 no-growth 守卫 | 新增边失败、删除边要求缩基线、例外到期测试 | 当前边集合完全进入机器基线 |
| A-04 | 报告命令与 `deps:check` 集成 | 指标摘要和错误输出测试 | 本地与 CI 使用同一分析入口 |
| A-05 | owner/capability 文档对齐 | `docs:check`、生成内容漂移测试 | 当前生产事实与清单一致 |

首个迭代完成后再创建 B1 的精确边清单和接口设计。未通过阶段一验收前，不并行移动 Company、AI、Entry 或 Store 文件。

## 12. 整体完成定义

首轮开发计划只有同时满足以下条件才算完成：

- 工作流 A 至 E 的完成条件都有代码、测试和当前报告作为直接证据；
- 领域内部文件依赖、双向依赖、聚合 Store 调用方和横切旁路均低于基线且没有通过扩大例外实现；
- 十个逻辑领域的关键跨域能力都能从公开入口发现，普通业务文件不能穿透目标领域内部实现；
- 六运行单元的 Job、Schedule、配置、健康和兼容入口只有一个机器可读事实来源；
- 所有权台账中没有新增 `legacy`，每个剩余 `adapting` 都有 owner、期限和下一迁移批次；
- 关键行为基线证明非空产物保存率 100%、重复外部 effect 为 0、终态回退为 0、同一生产 owner 为 1；
- 中文 Chromium Search 与海外英文 Bing Direct 继续隔离；
- 全量工程门禁通过，并完成至少一次 owner 切换回滚演练；
- As-built 文档由当前 contract、owner 和 Runtime Manifest 生成或校验，已完成计划归档，未完成项继续保留在本台账。

## 13. 完成归档与直接证据

本计划于 2026-10-08 完成首轮实施并归档为当前参考。这里的“完成”表示 A 至 E 的首轮目标和整体完成定义均已有代码、机器门禁和行为测试；剩余 97 条内部旁路、47 个业务直接审计文件、61 个旧领域失败协议及 13 个 `adapting` 数据范围不是无主尾项，分别受带 owner、退出条件和复核期限的精确基线约束，后续只能缩小。

| 验收项 | 当前结果 | 直接证据 |
| --- | --- | --- |
| A 领域边界 | 233 条跨域边、97 条有期限内部旁路、0 对双向依赖；公开入口覆盖率 58.4% | `scripts/domain-boundary-analysis.js`、`tests/domain-boundary-architecture.test.js`、`npm run deps:check` |
| B 公开契约与依赖方向 | 十个逻辑领域均有版本化 Application Module；目标双向边及全部剩余双向边归零 | `core/application-domain-manifest.js`、各领域 `module.js`/`public.js`、`tests/logical-domain-module-coverage.test.js` |
| C Data Access | 聚合 Store 调用方从 65 降至 2，且仅为基础设施组合根 | `tests/aggregate-store-callsite-architecture.test.js`、`storage/data-access/runtime-data-access.js`、`npm run deps:check` |
| D Runtime Manifest | 恰好六个运行单元；Catalog 驱动启动、健康、systemd、部署版本、兼容退出和 As-built | `core/production-runtime-units.js`、`scripts/runtime-unit-compatibility-exit.mjs`、`tests/runtime-unit-compatibility-exit.test.js`、`npm run architecture:runtime` |
| E 横切与文件模式 | 业务直接审计 47，旧领域失败协议 61；无手写外部重试分类；生产 Postgres 故障不回退文件 | `tests/crosscut-patterns.baseline.json`、`tests/postgres-backed-state-access.test.js`、`tests/presentation-metadata-store.test.js` |
| 行为不变量 | 非空草稿/Artifact/checkpoint 在失败时保留；owner 回滚不双开；重复 effect、终态回退和产物丢失必须为 0 | `tests/durable-pipeline-service.test.js`、`tests/ingest-checkpoint.test.js`、`tests/runtime-unit-compatibility-exit.test.js`、`tests/outbox-dispatcher-service.test.js` |
| 搜索隔离 | 中文 Chromium Search 与海外 Bing Direct 使用不同契约，禁止同一 Provider 同时承担两种策略 | `tests/research-module.test.js`、`tests/server-srp-architecture.test.js` |
| 所有权 | `legacy` 为 0；13 个 `adapting` 范围都有 owner、下一批次和 2027-01-31 至 2027-03-31 的期限 | `service-boundary-migration-exceptions.json`、`tests/service-boundary-ownership.test.js` |
| 工程门禁 | 9057 个单元测试 0 失败（5 个真实 PostgreSQL 集成用例按环境跳过）；语法、Lint、类型、审计、依赖、复杂度与覆盖率通过 | `npm test`、`npm run check`、`npm run test:architecture`、`npm run docs:check` |

未授权执行生产部署或真实 owner 切换；生产切换仍必须遵守干净 `origin/main`、单 owner、canary、观察窗口和回滚协议。该发布动作不属于本计划代码实施完成条件，也不能用本地结果替代生产验收。

### 13.1 P0–P2 后续收口（2026-10-08）

- 六个生产 Runtime Storage 改用严格能力契约，组合时缺少任一声明能力即以稳定错误码失败；真实 PostgreSQL 组合工厂已有契约测试。
- Content 与 Maintenance 入口按 Runtime Unit 选择各自 Data Access，不再默认把 Content 的写能力注入 Maintenance；Worker 基础设施启动与业务 Service 组合已拆成独立模块，Maintenance 与 CN Radar 的生产能力清单不再暴露全量 `readState`。
- 通用 `writeEntryRecord` 与 `commitEntryRecords` 已从聚合 Store 公共 API、Server/Content Runtime Data Access 和 `WikiRepositoryV2` 删除，调用方保留领域 Command 与原子提交入口。
- Research Graph 业务层不再接收裸 `query`/`withClient`，SQL 和事务细节归入 PostgreSQL Adapter；调度器失败保留 owner 名称并汇总全部失败，不再丢失失败来源。
- 兼容 worker 的物理删除仍以 `compatibilityExit` 的一个发布窗口证据为硬门：单目标 owner、健康检查通过、版本一致，且重复 effect、终态回退和产物丢失均为 0。在该证据形成前，代码只允许收窄与停用兼容入口，不得提前删除回滚 owner。

### 13.2 生产观察后的 P0–P2 修复（2026-10-08）

- P0：Split Runtime 的任务选择改为直接读取 Runtime Unit Catalog，不再维护第二份候选清单；Maintenance 因此能够领取 `entry-publication-effects`，共享 Job Runtime 同时补齐该任务的显式执行分支。
- P0：Maintenance Data Access 补齐其已拥有任务实际需要的入库恢复、索引、人物、分类、质量修复和持久化预算能力；严格能力契约与真实组合工厂测试会在启动前暴露缺口。Maintenance 重型 Service 组合已使用无数据库临时运行环境完成初始化验证。
- P0：融资保留草稿在当前策略下进入 `retry-exhausted` 后成为稳定终态。草稿内容或 fingerprint 后续变化不会自动重置预算；只有策略版本变化或显式人工重开才能再次执行，现有草稿、来源、审计和重试轨迹继续保留。
- P1：部署验收新增 worker 数据面检查。它汇总部署后新增失败，阻断能力契约错误、未登记活跃任务和超时未领取的发布联动任务；HTTP 403 等普通外部来源失败仅输出摘要，不冒充服务健康失败。
- P1：域健康策略对 401、403、405、419、451、999 首次失败立即进入有界冷却，429 保持更长冷却；URL 级失败仍保留重试和可见产出，不通过无限抓取消耗预算。
- P2：任务所有权、选择和测试统一以 Catalog 为唯一事实来源；Maintenance Job Execution 能力形成具名契约，避免再次由单个构造函数在生产任务执行时偶然发现缺失。

磁盘安全线保持 5 GiB，三个最新恢复点的最低保留数不变。当前根盘与备份共盘属于基础设施容量问题，代码不会通过降低安全阈值或删除受保护恢复点掩盖；后续容量扩展或把 `backups/` 挂载到独立卷需作为独立、可回滚的运维变更执行。
