---
Author: "@codex"
Created: 2026-07-22
Updated: 2026-07-22
Status: Reference
---

# 招股书内容与任务可靠性闭环

## 动机

星辰天合线上任务完整解析了 569 页招股书并生成约 2.1 万字报告，但最终仍未发布，并长期显示 `running`。线上证据表明这不是 PDF、模型速度或单一质量门问题，而是两个闭环同时失效：

- 报告已经包含 `Bear/Base/Bull 估值情景`，但修复模型把它移动到错误的一级章节。装配器只在规范父栏目内查找，既不会归位已有区块，也无法在估值档案输入不足时重新生成，因此把“位置错误”误报为“内容缺失”。这又导致最终局部事实隔离后的结构检查失败。
- 报告中的研发费用占比存在可精确定位的前后矛盾。事实隔离本可删除这一局部错误，但被上述结构误判连带拒绝。
- 报告和阻断草稿已经成功落库，后台任务终态却仍通过包含 PDF base64 的完整任务对象执行 upsert；终态写入失败被 `.catch(() => {})` 静默吞掉。结果文件已经存在，数据库仍为 `running`，队列每五秒重复尝试恢复同一任务。

本改造不增加审核轮次，也不放宽真实事实冲突。目标是让可确定恢复的问题由程序闭环，并保证“发布、阻断草稿、生成失败”三种业务结果都能可靠结束后台任务。

## 设计原则

1. 结构存在性与结构位置分开处理。已存在的规范区块优先归位，不重新生成、不丢正文。
2. 局部高置信事实冲突可以隔离；隔离后的结构必须由确定性装配器恢复，不能因模型移动标题而失败。
3. 后台任务终态是独立持久化动作，不重写大 payload，不静默吞错。
4. 结果文件是终态提交凭证。若进程在“结果文件已写、数据库终态未写”之间中断，恢复器先对账终态，不重复执行模型任务。
5. 质量阻断草稿是成功完成的业务结果，后台任务状态应为 `completed`，而不是 `running` 或 `failed`。

## 方案

### 1. 结构化区块归位

装配器对每个固定区块执行以下顺序：

1. 在规范父栏目内查找区块；存在则规范标题。
2. 若只在其他章节存在，连同其正文整体移动到规范父栏目。
3. 删除同一结构化区块的跨章节重复副本。
4. 全文不存在时，才从结构化尽调档案生成。
5. 档案不足且全文也不存在时，才产生 `structured_block_unbuildable` finding。

归位操作必须幂等，并在任务进度中记录 `relocatedBlocks` 和 `removedDuplicateBlocks`。

### 2. 跨审计通道 finding 去重

多通道审计可能对同一段落返回不同 code。合并时在相同 category 下识别包含关系明显的 `reportMatch`，保留严重度更高且定位更完整的一项，合并更强的证据页和修正说明。去重只影响重复计数，不降低事实问题严重度。

### 3. 终态原子提交

Postgres Job Store 新增 `finalizeJob`：只更新状态、结果摘要、错误、完成时间、进度及 `data` 中对应终态字段，不重写原始 payload 和 checkpoint。后台执行器：

- 先把终态写入内存完成表，避免队列重复恢复；
- 使用统一 `withRetry` 对终态提交重试；
- 成功后移出 active map；
- 失败时保留可观测错误并记录审计事件，不再静默吞掉。

### 4. 结果凭证恢复

大结果仍写入 `data/objects/jobs/<jobId>/result.json`。恢复 `running` 任务前，先检查该结果文件：

- 文件存在且可解析：根据 `result.ok` 恢复为 `completed` 或 `failed`，调用 `finalizeJob`，不重新运行模型；
- 文件不存在：按原逻辑恢复任务；
- 文件损坏：记录恢复告警，继续原任务恢复路径。

### 5. 生成、审核与存储使用同一发布决策

后续线上回放发现，星辰天合任务虽然可靠结束，但同一份报告在不同层得到了不同结论：工作流把披露受限的内容深度视为 warning，Postgres 行业报告 Store 又重新执行旧的严格质量门，最终阻断写入。为避免“前门通过、后门拒绝”，招股书发布只保留一个权威决策：

1. 质量检查一次返回全部独立 finding，不再只返回第一个错误。
2. finding 显式区分 `warning`、`repairable`、`fatal`，并标记修复次数耗尽后是否仍需阻断。
3. 工作流、自动批准和 Postgres Store 统一调用 `evaluateProspectusPublication`；Store 只执行该决策，不再平行重跑另一套门禁。
4. 发行价、募资额等申请版本尚未披露导致的栏目偏薄保留可见 warning；事实冲突、正文不可用和无法复现的估值计算继续阻断。
5. 发布决策记录报告内容哈希，便于把线上决策与实际入库正文一一对账；事实 finding 仍按可定位原文判断在修复后的正文中是否有效。

### 6. 生成前契约与存量草稿确定性修复

- 初次生成与局部修复共用同一套基本面判断枚举和精确输出格式，不等生成后再临时补要求。
- Bear/Base/Bull 表已有收入基数与倍数、但价值和公式为空时，程序确定性计算敏感性结果；不调用 AI 猜数，也不把系统测算伪装成招股书事实。
- 已生成的旧草稿在自动批准前执行同一发布契约规范化，因此修复上线后可以直接恢复发布，无需重新跑整份 ODR。
- 前端按最终 `status=published` 跳转知识库；只有真实阻断或发布失败才进入审核页，不能因为响应同时携带 `draftId` 就误导用户。

## 不采用的方案

- 不继续增加第三、第四轮 AI 修复：会增加时延和新事实漂移，无法解决区块位置与任务终态问题。
- 不因为报告有错误就把所有质量门降为 warning：研发费用占比这类可验证数值冲突仍必须修正或隔离。
- 不用正则替换具体百分比：数值语义和口径由事实审计识别，程序只执行结构化编辑或安全隔离。
- 不在恢复器中看到 `running` 就直接重跑：必须先检查终态结果凭证，避免重复模型调用和重复草稿。

## 影响范围

- `industry-prospectus/prospectus-structured-section-assembler.js`
- `industry-prospectus/prospectus-report-contract-service.js`
- `industry-prospectus/prospectus-report-fact-audit-service.js`
- `storage/jobs/background-job-starter.js`
- `storage/jobs/persisted-job-service.js`
- `storage/jobs/job-result-store.js`
- `storage/jobs/job-store.js`
- `storage/postgres/postgres-job-store.js`
- `storage/postgres/wiki-store/postgres-wiki-store-api.js`
- `report/prospectus-analysis-quality-service.js`
- `report/prospectus-valuation-scenario-quality-service.js`
- `industry-prospectus/prospectus-quality-decision-service.js`
- `industry-prospectus/prospectus-review-disposition-service.js`
- `industry-prospectus/prospectus-stance-policy.js`
- `industry-prospectus/prospectus-valuation-table-builder.js`
- `entry/entry-approval-content-preparation-service.js`
- `storage/postgres/postgres-industry-report-store.js`
- `frontend/ingest-action-prospectus-analysis.js`
- 对应单元与回归测试

## 验收标准

- [x] 位于错误父栏目的估值情景整体归位，内容不丢失且重复装配幂等。
- [x] 归位后局部事实隔离不会再被“缺少估值情景”误阻断。
- [x] 相同数值冲突的跨通道重复 finding 合并为一个阻断问题。
- [x] 阻断草稿返回 `ok: true, status: draft` 时，后台任务可靠进入 `completed`。
- [x] 终态提交不重写大 payload，并对暂时性失败执行统一重试。
- [x] 已有 `result.json` 的遗留 `running` 任务只做终态对账，不重新调用 handler。
- [x] 终态持久化失败不再静默，状态 API 和审计可见失败原因。
- [x] 一次质量检查返回全部 finding，不再被首个错误遮蔽后续问题。
- [x] 工作流、自动批准与 Store 对同一报告产生一致的发布结论。
- [x] 存量草稿能在批准前规范判断格式并补全可复现估值公式。
- [x] 披露受限的栏目深度问题保留 warning，但不阻断可读报告发布。
- [x] 已发布结果即使携带 `draftId`，前端仍进入知识库而非审核页。
- [x] 定向测试、语法、lint 与全量测试通过。

## 验证记录

- 原可靠性闭环的招股书与任务相关测试：217 项通过；本轮发布一致性招股书相关回归：158 项通过。
- 星辰天合结构归位、事实隔离与发布路径端到端回归：12 项通过。
- 全量测试：4296 项通过、0 项失败、1 项跳过。
- `npm run check:syntax`、`npm run lint`、`git diff --check` 全部通过。
- 星辰天合线上真实报告离线回放：判断格式与三情景估值均被确定性修复；估值检查通过；最终发布决策为 `warning`、`approvalBlocked=false`，仅保留“IPO 安排栏目因申请版本披露不足而偏薄”的提示。
