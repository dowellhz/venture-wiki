---
Status: InProgress
Updated: 2026-07-19
---

# 数据契约与运行稳定性重构

## 背景

当前系统已经具备较完整的测试和领域拆分，但仍有几类问题反复出现：

- 旧结构上叠加保护层，修复分散在抽取、入库、展示和 worker 之间。
- 前端目录页存在页面控制器、缓存、补渲染、异步替换之间的隐性耦合。
- 公司数据从雷达候选到入库、发布、展示缺少统一契约，导致 `10Beauty得2350万美元B轮` 这类标题噪声可能进入公司名。
- Store/Repository 边界仍有 fallback 和兼容路径。
- Worker 行为需要看日志跟踪，管理端缺少统一运行摘要和变更摘要。

本设计采用分阶段重构，目标是让关键链路从“多处兜底”收敛到“契约 + 状态机 + 可观测运行记录”。

## 设计原则

1. 小步迁移，不做一次性大重构。
2. 新代码必须走显式 schema、repository、状态模型。
3. 历史 fallback 只允许保留在兼容层，且要有删除条件。
4. 语义字段由 AI 或领域模型判断；正则只做格式化、噪声识别和防御性校验。
5. 每个阶段都必须有可直接运行的测试和线上可观测指标。

## 阶段 1：公司入库数据契约

### 目标

建立统一的 `CompanyIngestCandidate` 契约，作为雷达候选、手工入库和后续 `CompanyCanonicalProfile` 之间的入口层。

### 数据模型

`CompanyIngestCandidate` 分为四组字段：

1. Identity
   - `companyName`: 已清洗、可展示的公司名。
   - `rawCompanyName`: 原始抽取值。
   - `displayName`: UI 展示名，默认等于 `companyName`。
   - `aliases`: 明确别名，不从句子片段中猜测。
   - `identityKey`: 候选稳定身份。优先 source URL，其次公司名 + 融资事件。

2. Source
   - `sourceUrl`
   - `sourceTitle`
   - `sourceText`
   - `sourceProvider`
   - `sourcePublishedAt`

3. Financing
   - `financingDate`
   - `round`
   - `amount`
   - `investors`

4. Workflow
   - `status`
   - `autoIngestStatus`
   - `quality`
   - `issues`
   - `warnings`

### 校验规则

- `companyName` 不能为空。
- `companyName` 不能是融资标题、金额轮次组合、长描述短语。
- `sourceUrl` 存在时，`identityKey` 必须只依赖 URL，避免清洗前后重复入库。
- `rawCompanyName` 只保留追踪用途，不参与展示。
- `sourceText` 允许包含公司描述，例如 `10Beauty是美国一家智能美甲服务提供商`，但该描述不能进入 `companyName`。
- 字段串位只做确定性修正：轮次在金额字段、金额在投资方字段等。

### 接入点

- 中文融资雷达：`radar-company/*`
- US 雷达：先通过适配器映射，不改变 US 独立候选生命周期。
- 手工入库：第二轮接入，只复用 contract 校验和 identity 生成。

### 验收

- `10Beauty得2350万美元B轮` 入库候选最终公司名为 `10Beauty`。
- 同一 source URL 不因公司名变化重复生成。
- `rawCompanyName`、`sourceTitle`、`sourceText` 都可追踪。
- 相关测试覆盖标题噪声、描述短语、字段串位、URL 去重。

## 阶段 2：前端异步状态统一

### 目标

把目录页、公司列表、人物列表、US 公司列表统一到 `AsyncPageResource` 状态模型，消除二次 loading 闪烁。

### 状态模型

- `idle`: 尚未请求。
- `initializing`: 首屏加载，允许展示 skeleton。
- `refreshing`: 已有数据的后台刷新，不覆盖 ready 数据。
- `ready`: 有可展示数据。
- `empty`: 请求完成但为空。
- `error`: 请求失败，保留 stale data 时显示轻量错误。

### 边界

- Controller 只处理路由和事件。
- ViewModel 管理状态和缓存。
- View 只根据 ViewModel 输出渲染，不自己判断 fallback。
- DataService 只负责请求、缓存键和超时。

### 验收

- 直接打开公司目录、切换列表、刷新页面都不会出现 ready -> loading -> ready。
- 公司、人物、行业、速递、US 公司加载规则一致。

## 阶段 3：Repository 边界收敛

### 目标

减少全量 state fallback，明确读写边界。

### 工作项

- 列出所有 fallback 文件和调用点。
- 新增或完善：
  - `EntryRepository`
  - `DirectoryRepository`
  - `RadarRepository`
  - `SourceRepository`
- API 路由只调用 service/repository，不直接读写 state。
- 每移除一个 fallback，补一个回归测试。

### 验收

- 普通 API 不依赖全量 state。
- 目录页、entry detail、雷达状态走明确 repository 查询。

## 阶段 4：Worker 可观测性

### 目标

不用 SSH 看日志，也能知道 worker 最近一次做了什么。

### 数据模型

`WorkerRunSummary`：

- `workerName`
- `runId`
- `startedAt`
- `finishedAt`
- `status`
- `reason`
- `picked`
- `applied`
- `skipped`
- `failed`
- `error`
- `changes`

### 接入 worker

- `wiki-lint-worker`
- `financing-radar-worker`
- `us-company-radar-worker`
- `ingest-worker`
- `financing-report-worker`

### 验收

- 管理后台可看到最近运行摘要。
- wiki lint 和 radar 能显示前后对比、质量分、是否应用。
- idle gate 跳过原因可见。

## 阶段 5：历史保护层清理

### 目标

把已被契约和状态模型覆盖的 fallback 删除，而不是继续叠加 if/regex。

### 工作项

- 建立 legacy 清单：来源问题、当前用途、删除条件、测试覆盖。
- 优先清理：
  - 公司 intro 旧字段兼容。
  - 融资字段串位 fallback。
  - 目录页缓存补渲染。
  - 雷达候选去重分叉。
- 数据修复沉淀为迁移脚本或 admin 工具。

### 验收

- 新 bug 不再通过新增分散 fallback 解决。
- 关键链路具备 schema、状态模型、测试和可观测摘要。

## 第一轮开发范围

本轮只完成低风险闭环：

1. 新增 `CompanyIngestCandidate` 契约模块。
2. 中文融资雷达候选接入契约适配。
3. 补充回归测试：
   - `10Beauty` 标题噪声。
   - 描述短语不进入公司名。
   - 同 URL 改名不重复。
   - 融资字段串位修正。

暂不改前端目录页和 worker 存储，避免扩大变更面。
