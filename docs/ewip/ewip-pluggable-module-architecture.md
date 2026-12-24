---
Author: "@codex"
Created: 2026-07-31
Updated: 2026-07-31
Status: InProgress
---

# 可插拔模块化单体架构

## 动机

Enterprise Wiki 已完成文件级拆分、Service 依赖注入、Repository、Pipeline、EventBus 和启动层容器建设，但“文件较小”不等于“领域模块可以独立装配”。当前仍存在以下结构性限制：

- 路由注册中心、Postgres 聚合 Store 和 Server 组合根拥有较高直接依赖数；
- 部分业务模块直接依赖 runtime config、具体存储或其他领域内部文件；
- Server 与 Worker 分别维护装配逻辑，同一能力可能出现不同依赖图；
- 前端依赖固定脚本顺序和全局命名空间，无法按 feature 独立挂载；
- 依赖检查主要防止循环依赖，没有系统约束领域到基础设施的依赖方向。

本 EWIP 把系统收敛为可插拔的模块化单体。模块可以独立启动、使用内存适配器测试，并在统一组合根中按能力契约装配。这里的“可组合”是契约约束下的合法组合，不追求没有业务语义的任意拼接。

## 目标

1. 每个领域模块声明稳定名称、版本、依赖能力和提供能力。
2. 模块只通过公开入口和 Port 契约调用其他模块或基础设施。
3. Server、Worker、测试使用同一模块定义，组合根只选择适配器和启用模块。
4. 路由、Worker、健康检查和事件订阅由模块贡献，不由中央文件复制领域知识。
5. 前端 feature 可以独立注册导航、路由、视图和动作，并支持延迟加载。
6. 依赖方向由自动化架构测试约束，现有债务只能减少，不能增加。

## 非目标

- 本阶段不拆微服务，不引入跨进程 RPC。
- 不把每个文件发布为独立 npm package。
- 不改变现有 API、数据库 schema、自动发布规则和用户可见行为。
- 不为追求形式上的“纯净”复制共享领域模型。
- 不一次性移动全部目录；迁移必须保持每批可测试、可回滚。

## 目标结构

```text
<domain>/
  module.js          # 唯一装配入口和能力声明
  public.js          # 跨模块公开 API
  domain/            # 实体、状态机、领域规则
  application/       # Command、Query、Pipeline
  ports/             # Repository、模型、搜索、发布、时钟契约
  adapters/          # Postgres、HTTP、模型等适配器
```

模块入口返回可选贡献：`commands`、`queries`、`routes`、`workers`、`subscriptions` 和 `health`。模块不得直接读取 `process.env`，不得从其他领域导入内部实现，不得在领域或应用层创建 Postgres、HTTP、模型或浏览器客户端。

## 模块契约

模块定义至少包含：

- `name`：稳定且唯一的模块名；
- `version`：模块契约版本；
- `requires`：启动所需能力；
- `optional`：存在时使用、缺失时可安全降级的能力；
- `provides`：模块对组合根提供的能力；
- `create(context)`：只使用声明能力创建模块实例。

模块目录必须在创建实例前校验模块名和能力名唯一、必需能力存在、实际提供能力与声明一致，并在失败信息中包含模块名和缺失能力。

## 六阶段实施计划

### 1. 模块契约与架构守卫

- 新增共享模块契约和模块目录；
- 为现有跨领域、基础设施和 runtime config 依赖建立只减不增 baseline；
- 增加模块契约、缺失能力、重复能力和循环依赖测试；
- 保持现有 Service Container，用模块目录组织更高层领域能力，不重复实现 DI 容器。

验收：测试中可以只用内存能力独立装配一个示例模块；新业务文件无法新增反向基础设施依赖。

### 2. US 雷达试点

- 建立 `us-company/module.js` 和公开 API；
- 将候选 Repository、英文搜索、页面读取、模型、发布、审计、时钟和配置声明为 Port；
- 模块贡献 Query、Command、路由、Worker 和健康状态；
- 保留现有 14 栏目、纠错、质量门和自动发布行为；
- 删除业务层对全局 runtime config 和具体 Postgres Store 的直接依赖。

验收：内存 Repository + fake search/model 可以跑通发现、纠错、等待证据和发布状态机；Server 与 Worker 复用同一模块入口。

### 3. 行业文档模块

- 将论文和招股书的任务类型、恢复入口、工作流和健康检查收敛到 `industry-document/module.js`；
- PDF、ODR、Crawler、Draft Store、Publish Port 和 Job Lease 均作为能力注入；
- 论文与招股书复用 Worker 壳，但保持各自的质量契约和内容模板。

验收：模块可独立领取并恢复两类任务；没有 Server runtime 时可使用内存适配器完成契约测试。

### 4. 路由模块注册

- 引入分阶段 Route Contribution：public、pre-auth、protected、internal；
- 领域模块自行贡献路由，不再由 `api-route-registry.js` 理解所有领域构造参数；
- 认证、权限、JSON 响应和错误映射保留为平台能力；
- 保证现有路由优先级和 API 路径兼容。

验收：启用或禁用 US 雷达/行业文档模块不需要修改 API Router；路由顺序有确定性测试。

### 5. Server/Worker 统一组合根

- 建立共享模块目录构建器；
- Server 选择 HTTP、Postgres、连接器适配器；
- Worker 选择 Job、Crawler、模型和发布适配器；
- 删除 `ingest-worker-runtime-deps.js` 中与 Server 重复的服务创建；
- 模块注册健康检查、事件订阅和生命周期清理。

验收：相同模块在 Server 与 Worker 中具有相同 capability graph；启动时输出可审计模块清单和版本。

### 6. 前端 Feature Registry

- 定义 `registerFeature({ name, routes, navigation, mount, unmount, preload })`；
- 先迁移 US 雷达和运行控制台；
- 逐步把固定脚本清单迁移为 ES Module 和按 feature 加载；
- 保留初始 HTML、缓存版本和首屏性能契约。

验收：移除一个 feature 注册项即可隐藏其导航和路由，不影响其他页面；feature 测试不依赖完整 `window` 全局集合。

## 依赖方向

允许：`composition -> adapters -> application -> domain`、`application -> ports`、`module A -> module B public API`。

禁止：`domain -> storage/postgres`、`application -> server/routes`、模块导入其他领域内部文件、业务模块读取 runtime env、前端 feature 依赖无关 feature 全局变量。

共享模块只保留真正稳定、无领域所有权的抽象。公司名称、融资事实等共享领域概念继续由 `shared-company` 等权威实现拥有，不迁入通用工具目录。

## 自动闭环约束

- 结构化质量门通过且不存在 critical/high 阻断时自动发布；
- 可修复失败由模块 Command/Pipeline 自动重试和定点修复；
- 人工审核只处理无法安全判定的异常；
- 失败时保留草稿、来源、检查点、阻断原因和重试入口；
- 模块被禁用或依赖不可用时不得丢弃已生成内容。

## 兼容与迁移

- 使用 Strangler 方式：先由模块入口包装现有实现，再逐步把依赖改为 Port；
- 每个阶段保持旧调用入口，调用方迁移完成后再删除兼容层；
- 数据 schema 和 API 路径默认不变；需要改变时另写迁移 EWIP；
- 每次只迁移一个可观测闭环，避免同时改搜索、生成、发布和存储语义。

## 验收标准

- 模块契约和模块目录具备单元测试；
- US 雷达与行业文档拥有独立模块入口及内存装配契约测试；
- API Router 不再手工构造已迁移领域路由；
- Server 与 Worker 不重复创建已迁移模块的业务服务；
- 前端至少两个 feature 通过 Registry 装配；
- 依赖 baseline 持续缩减，禁止新增业务到基础设施的反向依赖；
- `npm run check:syntax`、`npm run lint`、`npm test` 和架构测试通过；
- 每阶段更新本 EWIP 的完成记录和剩余债务。

## 实施记录

- 2026-07-31：完成代码依赖审计，确认采用可插拔模块化单体而非微服务或全量 package 化；开始阶段 1。
- 2026-07-31：完成首批纵向切片：新增 Application Module 契约、Catalog、统一 composition helper 和模块入口边界测试；US 雷达 worker 与行业文档 worker 已通过各自 `module.js` 装配。
- 2026-07-31：API Router 改为有序 public/protected contribution 分发，并可读取 Application Module 的 `api-routes` 贡献；原 API 路径、认证顺序和 route group 构造暂时保持兼容。
- 2026-07-31：主 Server 与两个 worker 统一使用模块 Catalog；前端新增 Feature Registry，并迁移 US 企业和运行控制台的注册、解析及生命周期元数据。
- 2026-07-31：完成第二批纵向切片：抽取 US 雷达 discovery/enrichment 共享 runtime factory，主 Server 默认启用与独立 worker 相同的 `us-company/module.js`，US API 主路径复用 Catalog admin capability。
- 2026-07-31：Route Contribution 补齐 public、pre-auth、internal、protected 四阶段；行业论文和招股书 runtime 从 routes 迁回领域目录，Server/worker 复用显式 PDF、研究、搜索、Draft、Publish、模型配置和超时 Port 的 workflow runtime。
- 2026-07-31：新增全仓依赖 baseline，锁定 61 个业务到 runtime config 的历史例外和 3 条业务到 Postgres 实现的历史边；`deps:check` 同时阻止新增债务并要求已清理例外立即缩减 baseline。
- 2026-07-31：US 模块开始直接贡献完整 protected HTTP route factory；API Router 依据 `replaces` 元数据停用中央兼容 route，主 Server 不再通过 `api-route-registry.js` 创建 US 路由，直接创建仅保留给无模块测试和回滚。

## 当前剩余债务

- `api-route-registry.js` 仍集中创建多数 route group；US 已迁出主路径，后续应让行业文档及其他领域依次贡献完整 route group。
- US 模块已经拥有雷达 admin 与 HTTP route factory；`createUsCompanyRoutes` 内部仍同时装配详情、目录和更新服务，后续可进一步拆为独立 Query/Command capability。
- 行业文档 workflow runtime 已显式注入核心 Port；`createIngestWorkerRuntimeDeps` 中与 Server 重复的 crawler、模型和存储适配器仍需继续拆为组合根能力。
- 全仓 baseline 已建立，但 61 个 runtime config 例外与 3 条 Postgres 实现边仍需逐项迁移和清零。
- 前端 Feature Registry 已提供 route/navigation/preload/mount/unmount 契约，但固定脚本清单和全局 factory 仍需按 feature 渐进迁移。

## Review 意见

- @codex: 用户确认按六阶段方案制定计划并开始开发；EWIP 直接进入 InProgress，首批只改变装配与架构守卫，不改变线上业务行为。
