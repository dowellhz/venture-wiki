---
Author: "@codex"
Created: 2026-08-02
Updated: 2026-08-02
Status: Reference
---

# EWIP: 融资报告统一主题分类服务

## 动机

AI 周报当前在报告生成前调用专用结构化分类，医疗周报和月报则在事件采集与统计阶段分别使用目录字段和关键词过滤。两条路径对“主营业务”“细分赛道”和证据置信度的定义不一致，医疗关键词还会在模型判断前提前丢弃候选事件。周报与月报没有共享可持久化的分类快照，同一公司可能在不同报告中得到不同归类，历史报告也无法精确还原当时使用的样本。

本提案建立独立的融资主题分类领域边界。它不负责撰写报告，只负责把融资事件转换为带版本、证据和决策的主题判断，并冻结成报告 Manifest。第一阶段作为仓库内独立领域模块运行在现有融资报告 worker 中，避免立即引入网络微服务、跨进程协议和新的部署故障面；将来只有在吞吐或隔离需求出现后才拆分部署。

## 方案

### 领域模型

新增 `financing-classification/`：

- `financing-topic-policy-registry.js`：主题 taxonomy、权威目录映射、置信度门槛和分析维度。
- `financing-topic-classifier-service.js`：只负责调用结构化模型，对未被权威证据覆盖的候选做 AI/医疗主营业务判断。
- `financing-topic-assessment-service.js`：读取快照、执行权威判断或模型分类、持久化结果并输出兼容的事件注解。
- `financing-report-manifest-service.js`：冻结某个报告窗口的样本、分类修订和内容哈希。
- `financing-topic-assessment-state-machine.js`：集中管理 `included`、`excluded`、`uncertain` 决策转换。

分类结果将“主垂直领域”“主题成员关系”和“分析维度”分离：

- `primaryVertical`：公司的权威主营垂直领域。
- `topic` + `decision`：公司是否进入 AI 或医疗报告，支持多标签。
- `layer` / `subSector`：AI 技术层和医疗细分赛道，不再把这些维度混为一个行业字符串。

### 自动闭环

- 自动通过：当前人工目录分类命中；当前 AI 目录分类达到目录阈值；或结构化主题分类达到 `0.90` 且有主营业务证据。
- 自动排除：权威目录明确属于其他领域；结构化模型高置信度判为非主营；证据不足时以 `uncertain` 保存并从报告样本排除。
- 自动修复：证据或 taxonomy/classifier 版本变化后产生新修订；报告 worker 下次运行自动重算。模型或存储短暂失败时复用同证据修订的有效快照，否则保留候选为 `uncertain`、记录 warning 并允许后续重试。
- 人工介入：仅限实体身份无法判定、人工目录与高置信度证据冲突，或会显著改变头部样本结论的事实冲突。单个不确定事件不得阻塞整份报告。
- 内容保留：分类服务失败不得删除已有报告或分类快照；已生成正文和 Manifest 原样保留，新一轮报告可带 warning 降级完成。

### 持久化和一致性

新增：

- `wiki_financing_topic_assessments`：按事件、主题、证据修订、taxonomy 版本和 classifier 版本保存不可变判断快照。
- `wiki_financing_report_manifests`：保存报告类型、日期窗口、样本事件 ID、分类快照与 Manifest 修订。

周报和月报均先构建 Manifest，再进行确定性统计和 AI 撰写。报告 prompt 只能看到 Manifest 内样本；研究审计继续校验正文中的公司是否属于样本白名单。旧的 `topicClassification` 字段保留为兼容投影，权威数据改为 `topicClassifications` 与 Manifest。

### 迁移策略

1. 先引入新领域服务、Postgres repository、迁移和单元测试。
2. AI 周报/月报改为通过统一服务，保持旧字段输出兼容。
3. 医疗采集停止关键词提前过滤，统一服务对完整候选集合分类；关键词仅可作为模型候选提示，不作最终语义决定。
4. 周报/月报产物新增 `report-manifest.json`，数据库同时持久化；无 Postgres 的测试和本地降级路径仍可生成内存 Manifest。
5. 稳定后再评估是否将分类 worker 拆为独立 systemd 进程，本阶段不增加网络 API。

## 影响范围

- `financing-classification/`：新领域模块和服务。
- `storage/postgres/`、`sql/migrations/`：分类快照和报告 Manifest repository。
- `weekly-financing/`：候选采集、周报样本选择和兼容投影。
- `financing-trends/`：月报样本选择与行业维度解析。
- `scripts/weekly-financing-digest.mjs`、`scripts/financing-trend-report.mjs`：worker/CLI 依赖装配与 Manifest 产物。
- `tests/`：政策、模型归一化、状态、快照回退、Manifest 和报告集成测试。

## 验收标准

- [x] AI 和医疗周报/月报使用同一分类领域服务与版本化政策。
- [x] 医疗候选不再因关键词预过滤而在结构化分类前丢失。
- [x] 同一事件和证据修订可复用持久化判断，不重复调用模型。
- [x] 报告产物包含可复现的 Manifest，周报/月报只统计 Manifest 样本。
- [x] 模型或持久化失败时保留内容、产生可观测 warning，并可在后续自动重试。
- [x] 只有明确风险冲突需要人工介入，普通 uncertain 不阻塞报告。
- [x] 新模块单元测试、语法检查、lint 和全量测试通过。

## Review 意见

- @codex: 采用仓库内独立领域模块并复用现有融资报告 worker；当前没有足够证据支持立即拆网络微服务。
- @codex: 2026-08-02 完成统一 policy/classifier/assessment/Manifest、Postgres 迁移、周报/月报接入和兼容投影；`npm test` 通过 5891 项（5890 通过、1 跳过）。
