---
Status: Reference
Updated: 2026-10-07
Owner: Architecture
Related-EWIP: ../ewip/ewip-system-service-boundary-evolution.md
Related-Plan: system-maintainability-development-plan-2026-10-07.md
---

# 系统可维护性与架构边界审计（2026-10-07）

## 1. 结论

Enterprise Wiki 已经从巨型单体进入较成熟的模块化单体阶段。当前六类运行单元的拆分方向合理，现阶段不应继续把领域拆成更多网络微服务。下一阶段最有价值的工作不是继续缩小文件，而是把领域所有权、公开接口、依赖方向和运行能力清单变成代码与 CI 的强约束。

当前架构可概括为“运行单元基本收口，编译期领域边界尚未收口”：API、内容、中文雷达、海外雷达、知识维护和报告投递已经具备独立运行边界；但大量业务模块仍直接导入其他领域的内部文件，聚合 Store 和兼容入口仍扩大了修改影响范围。

本审计为只读检查。执行期间未修改生产配置、生产数据或运行进程，也未启动监控任务。

## 2. 审计范围与证据

本次检查覆盖：

- Git 工作区和当前 `main` 状态；
- 依赖图、循环依赖、运行配置访问和业务到 PostgreSQL 的边界；
- 函数复杂度和源文件尺寸；
- Application Module、公开入口及跨领域静态依赖；
- PostgreSQL Store 表面积和调用入口；
- runtime config、worker owner 开关和兼容入口；
- Result、Retry、Audit、Cache 等横切规则的采用情况；
- 状态架构、本地文件模式和对象保留预览；
- 现有架构设计、所有权台账、Pipeline 台账与 EWIP。

执行结果：

- `npm run deps:check` 通过：4,770 个模块、0 个文件级循环依赖、0 个业务层直接 `process.env` 读取、50 个受治理 runtime-config consumer、0 条业务层到 PostgreSQL 实现的直接依赖；
- `npm run complexity:check` 通过：2,456 个文件、31,095 个函数、复杂度债务基线为 0；
- `npm run test:architecture` 通过：62 项通过、0 失败；
- `npm run audit:state-architecture` 通过，未发现本地存储容量阈值告警。

## 3. 当前架构的健康部分

### 3.1 入口层已经较薄

`server.mjs` 为 27 行，`ingest/ingest-service.js` 为 34 行。主入口已经主要承担组合职责，不再是业务逻辑集中点。现有代码也具备 Application Module Catalog、版本化 Contract、Repository Port、持久 Job、checkpoint、outbox/inbox 和显式状态机等基础设施。

### 3.2 基础依赖守卫有效

业务模块不直接创建 PostgreSQL Store，不直接读取 `process.env`，文件级循环依赖为零。500 行硬上限、函数行数和圈复杂度门禁均正常工作，当前不存在需要继续扩大的复杂度例外。

### 3.3 运行单元方向合理

系统继续采用“领域模块化单体 + 六个独立运行单元 + 持久化异步协作”：

1. `wiki-api`；
2. `content-worker`；
3. `radar-cn-worker`；
4. `radar-overseas-worker`；
5. `knowledge-maintenance-worker`；
6. `report-delivery-worker`。

当前主要复杂度来自领域依赖、数据能力暴露和兼容路径，而不是网络隔离不足。没有证据支持立即增加服务发现、RPC、独立数据库或更多发布单元。

## 4. 主要结构性问题

### 4.1 领域边界尚未形成强制防火墙

静态依赖审计识别出 384 条业务领域间依赖，其中只有 11 条通过目标领域的 `module.js` 或 `public.js`，373 条直接导入目标领域内部文件，占 97.1%。现有架构测试只验证 Application Module 入口不依赖 routes、scripts、server、Postgres 和 runtime config，并未验证普通业务文件只能访问目标领域公开入口。

文件级依赖没有循环，但领域级存在 19 对双向依赖。影响最大的包括：

| 双向领域 | 静态边数量 | 主要问题 |
| --- | ---: | --- |
| `ai ↔ us-company` | 17 | AI 基础设施包含海外公司领域规则，海外领域又直接依赖 AI 内部实现 |
| `industry-prospectus ↔ report` | 15 | 招股书事实/质量规则与通用渲染职责混杂 |
| `entry ↔ ingest` | 14 | Entry 反向调用入库和再生成实现，Ingest 又直接进入 Entry 内部能力 |
| `company ↔ quality` | 13 | 通用质量层依赖公司正文构建与格式化细节 |
| `entry ↔ quality` | 13 | 发布领域和质量领域相互导入内部 Service |
| `financing-analysis ↔ weekly-financing` | 11 | 分析与报告编排所有权不够单向 |

这类依赖使“文件无环”掩盖了“领域有环”。修改一个领域仍可能要求理解多个目录的内部实现。

### 4.2 模块数量较多，但公开边界不足

排除 tests 和 vendor 后，仓库有 2,758 个 JS/MJS/CJS 源文件、约 346,245 行：

| 文件行数 | 文件数 |
| --- | ---: |
| 不超过 30 行 | 296 |
| 31–80 行 | 865 |
| 81–150 行 | 741 |
| 151–300 行 | 666 |
| 301–450 行 | 187 |
| 超过 450 行 | 3 |

文件尺寸控制良好，但 1,161 个文件不超过 80 行，说明系统存在一定的模块碎片化。碎片化本身不是缺陷；问题在于这些小文件大多没有被稳定的领域公开入口包围，调用方需要穿透目录寻找内部 Service。

目前有正式 `module.js` 的主要领域包括 Automation、Control Plane、Entry、Identity、Industry Document、Ingest、Person、QA、Quality、Report、Research、US Company 和 Workflow Runtime。Company、Radar Company、Crawler、AI 和 Weekly Financing 等高频领域仍缺少统一公开入口。

### 4.3 聚合 PostgreSQL Store 暴露过宽能力

`createPostgresWikiStore` 仍聚合 Entry、雷达、海外公司、人物、Lint、审计、Job 等多领域能力。共有 65 个非测试入口调用该工厂，主要集中在 worker、修复、回填、审计和迁移脚本。

业务模块虽然没有直接导入 `storage/postgres/`，但组合根和运维脚本拿到聚合 Store 后仍可访问与当前任务无关的写能力。这使 CLI 容易成为绕过领域 Command、revision、Audit 和 Outbox 的旁路。

### 4.4 运行配置组合复杂度偏高

静态扫描识别出约 193 个 runtime config 键和 92 个 `ENABLED`/`MODE` 类开关。当前 worker owner 校验由多组手写函数分别维护，能够防止已知双 owner，但每增加一种 capability 都要同步修改：

- runtime config；
- `start.sh`；
- worker 组合根；
- systemd 安装；
- remote acceptance；
- 架构文档和 owner 台账。

这形成了配置组合爆炸和文档漂移风险。

### 4.5 数据所有权迁移仍未完全结束

所有权台账中当前约有 15 项 `owned`、14 项 `adapting` 和 3 项 `legacy`。主要待收口对象包括 Entry/Source 关联、Research 文档、Workflow Job/Pipeline、海外 Profile、Entity Identity 存量投影、人物内嵌事实、行业数据、报告 manifest 和 Compatibility State。

`wiki_app_state` 已经退出大部分生产写路径，但本地 Adapter、灾备工具、迁移脚本和兼容读取仍构成第二套持久化语义。维护两套近似完整的权威实现会持续增加测试和修改成本。

### 4.6 横切规则尚未完全统一

静态扫描发现：

- 94 个业务文件仍包含自定义 `{ ok: false }` 结果；
- 48 个业务文件直接调用 `appendAuditEvent`；
- 11 个业务文件出现手写 retry/attempt 词形；
- 210 个业务文件创建 `Map`。

这些数字不能直接视为 363 个缺陷：部分 `{ ok: false }` 是稳定领域 DTO，部分 `Map` 是局部算法索引而不是缓存。但当前门禁对 Result、Retry、Audit 和 Cache 的语义区分不足，新增流程仍可能形成新的错误协议或生命周期旁路。

### 4.7 文档存在“目标、计划、现状”混写

核心服务拆分设计和 runtime manifest 仍标记为 Draft，部分文字仍描述兼容 owner 尚未切换，而生产已完成相应切换。状态文档、EWIP、Reference 设计和部署清单之间没有自动校验，开发者难以判断哪份文档描述当前事实。

## 5. 推荐目标架构

继续坚持模块化单体和六运行单元，不新增网络服务。逻辑领域通过以下结构建立编译期边界：

```text
<domain>/
  domain/          aggregate、value object、state machine
  application/     command/query handler、process manager
  ports/           repository、provider、clock、artifact port
  contracts/       DTO、schema、contract version
  adapters/        领域拥有的 adapter；基础设施也可集中装配
  module.js        Application Module 装配入口
  public.js        其他领域唯一允许静态导入的入口
```

允许依赖方向为：

```text
composition -> adapters -> application -> domain
application -> ports
domain A -> domain B public contract
```

远程 HTTP/RPC 只是 Port 的一种未来 Adapter。只有接口稳定、写 owner 唯一、具备两个以上调用方的 contract test，并有独立扩容、权限、发布频率或故障隔离证据时，才考虑网络化。短期最可能独立网络化的是 Model/Research Gateway，不是 Entry、Identity 或 Workflow Runtime。

## 6. 调整方案

### 6.1 P0：建立领域依赖防火墙

新增机器可读的领域边界清单，例如 `docs/architecture/domain-boundaries.json`，声明：

- 源目录到十个逻辑领域的映射；
- 允许的领域依赖方向；
- 允许导入的 `public.js`、`module.js` 和 contract 路径；
- 获批的 Shared Kernel；
- 临时旁路、owner、原因和退出条件。

新增 CI 守卫读取 Madge 图，先把当前 373 条旁路做成只减不增基线。每移除一条旁路必须同步缩小基线；不得通过扩大 allowlist 解决普通功能开发冲突。

优先切断四组边界：

1. `entry ↔ ingest`：Entry 不再调用 Ingest；再生成和来源补充编排移到 Content Generation，Entry 只暴露 Draft/Publish/Regenerate Command；
2. `ai ↔ company/us-company`：AI 只提供模型网关、预算、checkpoint 和请求执行；公司 prompt、schema、normalizer 回到领域；
3. `industry-prospectus ↔ report`：招股书事实、立场和质量规则归招股书领域；PDF、Markdown 和排版能力下沉为通用 rendering/presentation 能力；
4. `company ↔ quality/entry`：Quality 消费稳定审计 DTO；公司专属质量策略由组合根以插件注入。

### 6.2 P0：补齐领域公开入口

为 Company、CN Radar、Crawler/Research Gateway、AI/Model Gateway 和 Weekly Financing 建立 `module.js` 与 `public.js`。公开入口只导出稳定 Command、Query、Port、Contract 和少量纯领域 Value Object，不导出内部 Service 工厂。

不要机械地把文件继续拆小。对总是一起修改、合计不超过 250 行的小文件，应按业务语义合并，减少跨文件跳转。

### 6.3 P1：用运行单元级 Data Access 取代聚合 Store

逐步建立：

```text
createWikiApiDataAccess()
createContentWorkerDataAccess()
createMaintenanceDataAccess()
createCnRadarDataAccess()
createOverseasRadarDataAccess()
createReportingDataAccess()
```

每个集合只暴露该运行单元需要的领域 Repository Port。现有调用方按以下规则迁移：

- migration 使用专用 Migration Store；
- audit 使用只读 Query Port；
- repair/backfill 调用领域 Command；
- worker 接收窄 capability，不再接收完整 Wiki Store；
- PostgreSQL 事务仍保留在权威 owner 的 Repository/Unit of Work 中。

### 6.4 P1：建立声明式 Runtime Manifest

用一份 manifest 统一描述运行单元：

```js
{
  runtimeUnit: "content-worker",
  ownsJobs: [],
  ownsSchedules: [],
  capabilities: [],
  requiredConfig: [],
  conflictsWith: [],
  healthChecks: []
}
```

由同一份 manifest 驱动启动冲突检查、systemd 安装、健康输出、部署验收、owner 文档和兼容入口退役判断。旧 worker 脚本保持极薄兼容 wrapper，在满足观察和回滚条件后物理删除。

### 6.5 P2：收口 Result、Retry、Audit 与 Cache

- HTTP response DTO 与领域 `Result` 分开；
- 领域失败统一稳定 `code`、`retryable`、`details`；
- 外部调用统一 `withRetry(policy, fn)`；
- 审计统一使用 decorator/recorder；
- 真正的 TTL/LRU 缓存使用统一 Cache；
- 临时集合、算法索引和 request-scope memoization 可以继续使用原生 `Map`。

先建立只减不增基线，再迁移高频生产路径，不进行一次性全仓机械替换。

### 6.6 P2：收敛本地文件模式

- PostgreSQL 是生产权威状态；
- 文件模式定位为开发、测试和灾备导入；
- 两种 Adapter 通过 contract conformance test 验证必要语义；
- 文件模式不再复制所有生产能力；
- 灾备导入使用显式命令，禁止运行时静默 fallback；
- 本地对象清理继续使用 dry-run、可恢复隔离和保留期，不能把本地预览结果直接套用到生产。

### 6.7 P2：形成单一 As-built 架构视图

文档分成三类：

1. ADR：记录为什么选择模块化单体、六运行单元和共享 PostgreSQL；
2. As-built Architecture：由 contract、owner 和 runtime manifest 生成当前事实；
3. Migration Backlog：只记录尚未完成的迁移、负责人和退出条件。

完成或被替代的计划移入 archive，避免 Reference、Draft、EWIP 和状态文档同时描述同一事实。

## 7. 分阶段实施计划

### 阶段一：边界可见化，不改变业务行为

预计 1 周：

- 建立 domain boundary manifest；
- 建立跨领域 import 的只减不增 CI 基线；
- 生成领域依赖图、双向依赖列表和公开入口覆盖率；
- 对齐 owner/capability 文档与当前生产事实；
- 不移动数据库 owner，不改变运行开关。

### 阶段二：切断高价值双向依赖

预计 3–5 周：

- 切断 Entry/Ingest；
- 切断 AI/Company/US Company；
- 切断 Prospectus/Report；
- 切断 Company/Quality；
- 每个纵切保留 contract test、内存 Adapter 测试和现有生产行为基线。

### 阶段三：收窄持久化和运维入口

预计 2–4 周，可与阶段二交错：

- 引入运行单元级 Data Access；
- repair/backfill CLI 改走 Command；
- migration 与灾备工具使用专用 Store；
- 聚合 Wiki Store 只允许保留在尚未迁移的组合根，并维护只减不增调用方清单。

### 阶段四：配置与兼容入口收尾

预计 2 周：

- Runtime Manifest 成为 owner/config/health 的唯一事实来源；
- 合并重复的 worker 配置校验；
- 完成回滚演练和有界观察后删除兼容 worker；
- 收缩失效开关和兼容配置别名。

### 阶段五：持续治理

- 收口 Result、Retry、Audit、Cache；
- 收敛文件模式能力；
- 合并只增加跳转、不增加隔离的小文件；
- 根据生产数据评估是否需要独立 Model/Research Gateway。

## 8. 量化验收标准

| 指标 | 当前值 | 阶段目标 | 最终目标 |
| --- | ---: | ---: | ---: |
| 跨领域内部文件依赖 | 373 | 每批只减不增，阶段二降至 200 以下 | 0，或仅剩获批 Shared Kernel |
| 双向领域依赖 | 19 对 | 阶段二降至 5 对以下 | 0 |
| 正式 Application Module | 13 个 | 覆盖十个逻辑领域的全部关键能力 | 所有跨领域调用均经公开入口 |
| 聚合 Wiki Store 非测试调用方 | 65 | 仅保留迁移和未迁移组合根 | 仅基础设施/灾备专用入口 |
| 所有权 `adapting` | 14 项 | 每个纵切至少减少 1 项 | 0，或有明确期限的例外 |
| 所有权 `legacy` | 3 项 | 不新增 | 0 |
| 直接审计调用文件 | 48 | 只减不增 | 仅审计 Adapter 与获批低频边界 |
| 自定义错误结果文件 | 94 | 新流程统一 Result | 稳定领域 code 覆盖全部可失败流程 |

除上述指标外，所有重构必须继续满足：

- 非空产物保存率 100%；
- 重复外部 effect 为 0；
- 终态回退为 0；
- 同一 Job/Schedule 生产 owner 为 1；
- 中文 Chromium Search 与海外英文 Bing Direct 继续隔离；
- 生产部署来自干净且精确的 `origin/main`；
- 每个迁移纵切具备回滚路径，不通过删除数据或重新执行高成本研究回滚。

## 9. 不建议实施的调整

- 不把十个逻辑领域立即拆成十个 HTTP 服务；
- 不引入 Kafka、Kubernetes、服务网格或多数据库解决当前代码依赖问题；
- 不按目录数量继续增加进程；
- 不一次性移动全部文件或重写全部 Store；
- 不为追求统一而合并中文与海外雷达的搜索 Provider、地区政策或预算；
- 不通过扩大架构 baseline、关闭质量门或增加长期兼容层完成迁移。

## 10. 建议的下一步

复用现有 `ewip-system-service-boundary-evolution.md`，不要再创建平行的大型重构总纲。具体批次、依赖、验收和回滚要求见[系统可维护性改造开发计划](system-maintainability-development-plan-2026-10-07.md)。第一个实施批次只完成“领域依赖 manifest + CI no-growth baseline + 依赖图报告”，不改变任何业务行为。该批通过后，再以 `entry ↔ ingest` 为第一条双向依赖切断纵切。
