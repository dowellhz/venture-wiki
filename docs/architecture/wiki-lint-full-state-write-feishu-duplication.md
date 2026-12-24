---
Status: Reference
Updated: 2026-07-19
---

# Wiki Lint 全量状态回写导致飞书附件重复发送

## 状态

- 发现时间：2026-07-15
- 当前状态：已增加独立通知 claim 最终防线并完成部署；本文保留为事故复盘和回归约束

## 现象

融资雷达完成公司入库后，会向飞书发送摘要和公司 PDF。生产环境存在同一个 `jobId`、同一家公司重复发送多份相同 PDF 的情况。

线上审计示例：

- 公司：`萝博派对RoboParty`
- Job：`job_financing_radar_mrlh4a94_vgw4p`
- 同一 PDF 共发送 4 次：2026-07-15 10:44、10:51、10:57、11:03（Asia/Shanghai）
- 对应附件：`萝博派对RoboParty.pdf`

最近 7 天还有多家公司出现相同模式，包括阿兹特克、大潮炭能、光智时空 Looki、莫界科技等。

## 已确认结论

重复发送不是因为飞书客户端重复展示，也不是因为发送成功后从未落库。

融资雷达发送前会持久化通知 claim，发送成功后会把 claim 更新为 `notified`，并记录：

- `feishuNotifiedJobIds`
- `feishuNotifiedCompanyKeys`
- `feishuNotifyClaims`

这些记录确实成功写入 PostgreSQL，但随后被其他任务使用较早读取的整份 state 覆盖。下一轮融资雷达 reconcile 因此认为该 job 尚未通知，再次发送。

服务重启可能扩大触发窗口，但不是根因。同一个 job 的第 2、3、4 次发送发生在 worker 未重启期间。

## 关键时间线

以下时间均为 2026-07-15，Asia/Shanghai：

1. 10:44:11，Wiki Lint 读取整份旧 state。
2. 10:44:22，融资雷达首次发送 PDF，并写入通知去重状态。
3. 10:50:32，Wiki Lint 触发 `wiki.lint.run.write` 全量 fallback，把 10:44:11 读取的旧 state 写回，覆盖通知去重状态。
4. 10:51:21，融资雷达再次发送同一个 job。
5. 10:50:39 开始的另一轮 Wiki Lint 在 10:56:18 全量回写。
6. 10:57:21，融资雷达第三次发送。
7. 11:02:27，材料入库触发 `materials.ingest.full_state_write`，再次覆盖状态。
8. 11:03:21，融资雷达第四次发送。

其中与 Wiki Lint 直接相关的审计事件为：

- `state.full_state_read_fallback`, scope=`wiki.lint.scan.read`
- `state.full_state_write_fallback`, scope=`wiki.lint.run.write`
- reason=`wiki lint targeted state unavailable`

生产审计中 `entityChanged=true` 和 `entityChanged=false` 两种运行都出现过全量回写。

## Wiki Lint 调用链问题

Wiki Lint 的合理职责是扫描 entry/source、维护 findings/health/runs，并在需要时局部修正某个 entry 或 source。它不应修改融资雷达状态。

当前 fallback 位于 `storage/local/wiki-lint-state-adapter.js` 的 `persistLintRunState()`：

- 没有 `writeLintState` 时，即使只更新 Lint 元数据，也会调用整份 `writeState()`。
- 自动修正实体后，如果缺少 `writeEntryRecord` 或 `writeSourceRecord`，也会调用整份 `writeState()`。

已发现两个装配缺口：

1. 主服务创建 Wiki Lint 时传入了 `writeLintState`，但没有同时传入 `writeEntryRecord`、`writeSourceRecord`；实体发生自动修正时会 fallback。
2. ingest worker 创建 Wiki Lint 时只传了 `readState`、`writeState` 和 Lint config 读写，没有传入 `readLintScanState`、`readLintApplyState`、`writeLintState` 及 entry/source 局部 writer；即使 `entityChanged=false` 也可能 fallback。

Lint 扫描和 AI 检查可能持续数分钟，因此“先读整份 state，数分钟后再整份写回”会稳定制造 lost update。

## 建议修复

1. 主服务和 ingest worker 均完整注入 PostgreSQL Lint 局部读写接口。
2. Lint findings、health、runs、executions 只通过 `writeLintState` 持久化。
3. 自动修正只通过 `writeEntryRecord` / `writeSourceRecord` 或等价的原子 target commit 持久化。
4. PostgreSQL 启用时禁止 `wiki.lint.run.write` 退回全量 `writeState`；局部接口缺失应明确失败并记录错误，不能牺牲其他领域状态。
5. 材料入库的 `materials.ingest.full_state_write` 是同类覆盖源，应另行消除；仅修 Wiki Lint 不能完全根治所有 lost update。
6. 飞书通知幂等记录长期应迁移到独立表，并以 `job_id` / 标准化 `company_key` 唯一约束和原子 claim 作为最终防线。

## 已实施修复

- 主服务已向 Wiki Lint 注入 entry/source 局部 writer。
- ingest worker 已向 Wiki Lint 注入 PostgreSQL scan/apply/lint-state 和 entry/source 局部读写端口。
- 独立 Wiki Lint worker、主服务和 ingest worker 在 PostgreSQL 模式均要求局部持久化。
- 局部端口缺失时会拒绝本次 Lint run-state 写入，不再退回整份 state 覆盖。
- 已增加并发回归测试，确认 Lint 持久化不会覆盖同期写入的飞书通知 claim。
- 飞书通知 claim 已迁移到独立的 `wiki_financing_radar_notify_claims` 表，并分别对 `job_id` 和标准化 `company_key` 建立唯一约束。
- 通知发送前通过原子 `INSERT ... ON CONFLICT DO NOTHING` 抢占发送权；其他 worker 或后续 reconcile 无法重复获得同一发送权。
- worker 首次通知前会把现有 `feishuNotifiedJobIds`、`feishuNotifiedCompanyKeys`、`feishuNotifyClaims` 和候选通知状态写入独立表，避免上线迁移导致历史通知重新发送。
- 普通 PostgreSQL 全量状态同步默认不再写入 `financingRadar` 元数据，人物、材料和条目再生成的旧状态不能覆盖雷达状态。
- 已增加“旧雷达状态被覆盖后再次 reconcile”的回归测试，确认第二轮不会再次调用飞书接口。

## 验收条件

- PostgreSQL 模式运行 Wiki Lint，`entityChanged=false` 时只更新 Lint 专用状态。
- PostgreSQL 模式运行 Wiki Lint，`entityChanged=true` 时只更新发生变化的 entry/source 和 Lint 专用状态。
- 不再产生 scope=`wiki.lint.run.write` 的 `state.full_state_write_fallback` 审计。
- 在 Lint 扫描期间并发写入 `financingRadar.feishuNotifyClaims`，Lint 完成后该记录仍存在。
- 同一个融资雷达 `jobId` 多次 reconcile 时，飞书附件最多发送一次。
- 增加覆盖主服务装配、ingest worker 装配以及并发 lost-update 场景的回归测试。
