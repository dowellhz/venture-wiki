---
Author: "Codex"
Created: 2026-07-18
Updated: 2026-07-18
Status: Reference
---

# EWIP: 知识运营与企业洞察闭环

## 动机

系统已经具备草稿审核、人物去重、关系候选、质量清洗、来源抓取、相似公司、重点监控和行业分类能力，但这些能力分散在审核、管理、雷达、详情和状态页面。用户无法在一个入口回答“现在有什么需要处理”“一个 URL 为什么没有采用”“两个实体是否应该合并”“推荐是否正确”“关注对象发生了什么变化”。

继续增加孤立栏目会扩大入口和状态分散问题。本项目把已有能力收敛为七个可独立验收的闭环，同时保持公司、人物、海外公司、内容关系和雷达各自的领域边界。

## 方案

### 1. 统一待办与审核中心

- 新增只读 `ReviewInboxService`，从 Draft、人物去重、内容关系候选、Wiki Lint 和雷达状态适配器聚合标准 `ReviewItem`。
- API 提供 summary、分页、类型与严重度筛选；具体写操作继续调用各领域现有 Command/API。
- 前端新增“待办”入口和列表，卡片深链到原领域页面，不复制审核状态机。

### 2. URL 与来源处理记录

- 建立标准 `SourceProcessingTrace`：抓取、抽取、实体匹配、采用、字段映射、翻译引用和失败原因。
- 普通公司与海外公司共用展示契约，各领域通过适配器提供数据。
- 重试使用现有抓取/来源补充 Command，不直接修改 Source 状态。

### 3. 实体核验与合并候选

- 在统一审核入口展示人物重复、公司候选重复和未解析关系实体。
- 合并仍由人物/公司各自领域服务执行；中心只负责查询和路由。
- “保持分开”写入结构化阻断记录，避免同一候选反复出现。

### 4. 相似公司反馈闭环

- 新增 `SimilarityFeedback` 领域模型，动作包括同赛道、不相关和暂不判断。
- 反馈通过 Store 持久化，并作为可解释排序特征。
- 负反馈是实体对级阻断，不用 prompt 或正则实现。

### 5. 真正的重点监控

- 将发布时默认 `watch=true` 改为显式关注动作。
- 订阅保留站内、邮件和飞书通道契约，当前页面提供站内关注。
- 第一阶段从版本记录投影变化流，并提供未读和已读状态。

### 6. 行业公司地图

- 不做不透明“好公司总分”，按细分赛道、阶段、地区、商业模式和近期活跃度分组。
- 第一阶段从有至少两条证据的内容关系中输出行业公司，并按证据和信任度排序。
- 页面采用紧凑列表，不新增强制关系图。

### 7. 关联内容渐进解释

- 默认继续只显示图标和名称。
- 展开后显示关系类型、更新时间、信任等级和至少两条证据。
- 管理员纠错复用内容关系审核 Command，避免直接改断言状态。

## 权威数据契约

```js
ReviewItem = {
  id, kind, title, summary, severity, status, createdAt,
  target: { refType, refId, label },
  actions: [{ command, label }]
}

SourceProcessingTrace = {
  sourceId, url, status, fetch, extraction, entityMatch,
  adoption, fieldMappings, translationLineage, attempts
}

SimilarityFeedback = {
  subjectRef, objectRef, decision, reason, actor, createdAt, updatedAt
}

WatchSubscription = {
  entryId, dimensions, enabled, actor, createdAt, updatedAt
}
```

## 实施顺序

1. 待办中心查询契约、API 和前端入口。
2. 来源处理记录和重试。
3. 实体核验查询与保持分开记录。
4. 相似公司反馈持久化及排序接入。
5. 关注订阅和变化流。
6. 行业公司地图。
7. 关系解释和纠错。
8. 全量测试、架构审计与线上发布前检查。

每个阶段必须独立通过目标测试、`npm run check:syntax` 和 `npm run lint`。跨阶段共享逻辑放到单一领域模块，不在路由、`server.mjs` 或 `ingest-service.js` 中堆业务逻辑。

## 影响范围

- 后端：`review-inbox/`、`source-trace/`、`entity-resolution/`、`company-similarity/`、`watch/`、`industry-map/`、`content-relation/`。
- 路由：新增小型 route group，通过 `routes/api-route-registry.js` 装配。
- 存储：通过 Postgres Store API 增加聚焦读写方法；业务 Service 不写 SQL。
- 前端：新增待办页、实体核验页、关注变化流、行业地图和详情渐进展开组件。
- 测试：每个新 Service、Route、ViewModel 和 View 都有对应单元测试；关键写操作增加 smoke。

## 验收标准

- [x] 一个入口能看到待处理类型及数量，并能深链到现有领域动作。
- [x] 公司和海外公司的 URL 都能解释抓取、采用、字段和引用状态，并可安全重试。
- [x] 人物、公司和跨库实体候选进入统一核验入口。
- [x] 相似公司反馈持久化并影响排序，负反馈可阻断错误推荐。
- [x] 关注由用户显式控制，并能看到版本变化和未读状态。
- [x] 行业页展示至少两条证据支持的紧凑公司列表，不提供无依据总分。
- [x] 关联内容默认紧凑，展开后有关系类型、时间、信任等级和两条证据。
- [x] 完整质量门、架构门禁和全量测试通过。

## Review 意见

- 2026-07-18：采用“聚合查询、领域写入”的方式，避免建立第二套审核状态机。
- 2026-07-18：行业“好公司”改为可解释公司地图，不实现黑盒综合排名。
- 2026-07-18：不新增默认展开图谱；关系解释采用渐进披露。
- 2026-07-18：七个阶段完成；`npm run check` 通过，覆盖率达到 95.71% 行、81.65% 分支、92.26% 函数。
