# 开发状态与未完成功能

本文档用于继续开发前快速判断截至 2026-07-31 的系统状态。项目已经不是早期静态原型，线上主路径是 Node HTTP 服务、Postgres 存储、领域服务和后台 worker。

## 当前开发策略

- Postgres 是生产主存储；`data/state.json` 只作为兼容快照、灾备输入和本地降级视图。
- 新业务字段、任务状态、雷达候选、US 公司档案和审计数据应优先落到 Postgres store、repository 或专用表。
- 不再通过提升 `STATE_SCHEMA_VERSION` 后清空状态来处理结构变化；需要迁移时写可重复执行的迁移或兼容读写层。
- `shared/runtime-config.js` 是配置唯一集中读取层，业务模块不要直接读 `process.env`。
- 大改动按 EWIP 或 GitHub issue 跟踪；小修复必须保持单职责、依赖注入和可测试边界。

## 当前可用主链路

- 资料入库：支持上传文件、粘贴文本、URL、只填公司名检索、批量公司名、人物入库、行业研究报告和飞书消息触发入库。
- 文档解析：文本、Markdown、CSV、JSON 直接读取；PDF、DOCX、RTF、ODT、PPTX、XLSX、HTML 等走统一抽取链路并归档来源。
- 公开资料增强：通过配置化搜索 provider、网页抓取、正文抽取、栏目缺口补充和 RAG/向量召回补强材料。
- 草稿与发布：自动生成内容默认经过结构化质量门后自动批准；阻断时保留可见草稿、原因和重试入口。草稿仍可人工编辑、发布、退回或重新生成，发布后写入来源、版本、审计，并触发 CEO/人物等后续处理。
- 中文公司库：公司目录、详情、来源、版本、问答、投资领域分类、融资/财务/经营进展等结构化栏目。
- 人物库：CEO 派生、人物入库、公开资料补全、事实清洗、重复判断和人物目录。
- 行业研究：Open Deep Research 生成 Markdown 报告，支持行业/技术/商业/投资模板、PDF/Markdown 下载和研究图谱。
- 中文融资雷达：发现融资候选、富集来源、自动入库/归档、状态监控和周报数据源。
- US/海外雷达：独立英文 BingDirect 搜索，与通用 Chromium Search 隔离；候选补全、AI 结构化、自动归档、自动发布到 US 公司库。
- US 公司库：`wiki_us_companies` 独立档案、14 个核心栏目、版本、来源、详情页、目录页和 PDF。
- 飞书接入：支持长连接和 HTTP webhook，文本、链接和文件消息可进入后台任务。
- 企业问答：基于已发布条目、来源记录、全文/向量召回回答问题。
- 运维观测：健康检查、后台任务、Token 消耗、审计日志、wiki lint、雷达 worker 和远端部署脚本。
- 最小权限契约：统一角色—权限矩阵已覆盖用户管理、运行配置、Wiki Lint 修复、
  中文融资雷达操作和原始来源归档；普通用户保留必要的只读状态。

## 当前存储状态

- Postgres 已覆盖 entries、drafts、sources、pipeline/jobs、audit、app state、lint、中文融资雷达、US 雷达、US 公司、研究图谱和向量索引。
- 大型 source 正文、材料归档和大型 job result 走 `data/objects/...` 等外置对象存储，Postgres 保存引用和摘要。
- 普通生产业务路径已迁移到专用 store/repository；full-state 只保留在显式 local、
  disaster recovery 和历史迁移 adapter。部署后仍需通过 fallback 审计持续证明普通路径为 0。
- 需要继续把高频 JSONB 字段拆成可索引列。核心、US 公司、vector 和 legal document schema
  已统一接入带版本表、checksum、advisory lock 和事务的 migration runner；普通业务路径只做
  readiness 校验，不再隐式执行 DDL。

## 未完成或半完成能力

- 来源粒度：事实 claim 已统一 `source locator v1`，支持页码、章节、行范围、
  网页 fragment 和 quote，且不会为缺失信息伪造坐标；表格单元格、网页快照版本
  和更多旧证据 backfill 仍需继续细化。
- 搜索质量：外部搜索已自动排除结构化材料中的历史来源，并接入不影响生产结果的
  Shadow Rerank、分数缓存和失败恢复；中文公司研究同时完成零正文来源隔离、每轮主体
  审校、安全查询词来源约束、栏目写入前语义校验和证据驱动停止。仍需用服务器真实
  运行审计验证实体错配、栏目覆盖、强来源比例和延迟后再决定是否灰度切换。
- 模型降级：`ingest/local-analyzer.js` 仍会在模型不可用时组装带语义外观的公司栏目；需要把它收敛为确定性结构 fallback，并让 CEO、融资、风险等未确认语义进入 AI 重试或保留阻断草稿。
- US 雷达质量：搜索调试审计已补齐，但仍需要更多针对 discovery query、候选重试、归档恢复和自动发布门禁的回归测试。
- 权限系统：最小 RBAC 已落地并在高风险后台动作上强制执行；后续仍需增加来源级
  ACL、更多业务角色、资源所有权和权限变更审计，不能退回到前端页面约定。
- 高风险操作治理：普通知识生产不需要固定多级审批；不可逆删除、无法隔离的实体冲突等高风险动作仍缺少可选的指派、复核意见和双人确认能力。
- 前端架构：`frontend/app.js` 已缩为 wiring 入口；部分目录、雷达、审核和复杂页面的 view/controller/view-model 仍需要继续减小职责并统一异步状态。
- 后端架构：`server.mjs`、`ingest/ingest-service.js` 和 `entry/entry-workflow-service.js` 已瘦身；当前风险集中在接近 500 行上限的 worker、抓取编排、报告、会议和 Postgres 组合模块，需要继续按 Pipeline/Step/Store 边界拆分。
- 数据库抽象：部分 Postgres store 仍有重复事务和 CRUD 样板，Unit of Work/Base store/Repository 边界还需推进。
- 测试体系：Node 单测覆盖主流程较多，Postgres migration 已有临时真实数据库与 CI 回归；
  2026-07-27 生产 P0/P1、融资雷达、周报和飞书同机 loopback 已通过，真实材料入库
  Nightly、大数据量性能和运行中 worker 重启 smoke 仍不足。
- 人物 Deep Research：研究计划、字段覆盖、缺口补搜、质量门、CEO/发布/详情/手工资料入口已完成；
  旧人物派生数据的确定性 backfill 与 strict audit 已完成，后续观察新任务的低覆盖与同名冲突率。
- Chromium Search：匿名令牌内存缓存、三引擎独立 smoke 和 required/optional
  分层门禁已完成。Bing 是生产 required gate；Brave、Startpage 属于 optional diversity，
  限流和 challenge 等第三方状态应从 `/health`、`/stats` 和 smoke 结果读取，不在长期文档中
  固化为“当前状态”。
- Open Deep Research：本地 checkpoint 可止血，生产 readiness gate 已落地；生产级
  PostgreSQL/Redis Agent Server 仍缺 LangSmith/LangGraph 授权、独立存储、镜像和
  容器运行时，运行中重启恢复尚未验收。

## 下一步优先级建议

1. 补齐 ODR 生产授权、独立 PostgreSQL、Redis、Agent Server image 和容器运行时，
   再执行运行中重启恢复 smoke。
2. 持续运行 Bing required smoke，并按 `/health`、`/stats` 的实时结果决定是否启用
   Brave/Startpage 多样性；optional provider 失败不得拖垮 required gate。
3. 在 GitHub CI 和后续生产部署中验证 migration head；后续 schema 变更只新增有序 migration，
   不修改已冻结的 baseline。
4. 扩展来源级 ACL、locator 旧数据 backfill 和表格/网页快照定位，不新增无风险依据的强制审批。
5. 继续拆分大文件和大服务，优先处理入库编排、entry workflow、weekly financing 和前端复杂页面。

## 继续开发前检查清单

- 确认目标分支和远端同步，检查 `git status --short --branch`。
- 阅读 `AGENTS.md`、`ARCHITECTURE.md` 和本文件，确认变更属于哪个领域边界。
- 本地启动使用 `npm start`，默认健康检查为 `http://127.0.0.1:1234/api/health`。
- 提交前至少运行 `npm run check:syntax`、`npm run lint` 和相关测试；较大改动运行 `npm run check`。
