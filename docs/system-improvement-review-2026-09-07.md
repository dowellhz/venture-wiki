---
Status: InProgress
Created: 2026-09-07
Updated: 2026-09-11
---

# 系统运行与程序改进清单

## 结论与范围

本次将线上运行检查与程序审查统一整理。系统目前可用，既有测试基线通过；主要改进方向是高成本任务的阶段持久化、取消与并发控制、业务状态可观测性，以及质量门的证据完整性。优先修复这些数据流和契约问题，不以加长超时、增加 prompt 或无差别放宽质量门替代。

## 运行预算与保留规则

- 发布与来源补充默认两次自动尝试、累计 30 分钟；`PIPELINE_RECOVERY_MAX_ATTEMPTS` 可设 1–5，`PIPELINE_RECOVERY_MAX_DURATION_MS` 可设 60000–3600000，`PIPELINE_RECOVERY_RETENTION_DAYS` 可设 1–365（默认 30 天）。只在启动层读取，不向设置输入框填入运行默认值。
- 每完成可复用阶段/栏目即保存。输入、来源、模型或阶段设计版本变化按依赖后缀失效。手工续跑记录操作人、时间与追加执行预算；自动执行不会据此无限增额。
- 数据库提交和阶段效果同事务；来源补充发现公司已被其他任务更新时拒绝覆盖，保留本次生成结果供检查。成功 checkpoint 过期清理每批 100 条，失败/未完成产物保留。
- 普通 JSON 2 MiB/30 秒，遥测 8 KiB/5 秒，上传白名单 128 MiB/120 秒（含 base64 开销）。共享读取及请求处理各最多 32 个、按请求类别预留最多 256 MiB 原始请求体容量；这不是整个进程堆内存上限，JSON 解码及业务对象另有开销。公开 liveness/readiness 保留独立通路。
- frontier 每域一个租约槽位；已有队列背压保持。每任务的截止信号为 90 秒，域租约 120 秒，迟到完成不能更新新持有者状态。

## 改进优先级

P1：优先处理数据保留、重复执行、取消失效和入口资源边界；P2：解决吞吐、误阻断和诊断缺口；P3：持续工程治理。未发现可确认的全站不可用或数据破坏事件，因此不设置 P0。

| 编号 | 优先级 | 问题 | 证据 |
| --- | --- | --- | --- |
| I01 | P1 | 海外生成后缺少逐阶段持久化与可见草稿 | 代码确认，线上超时积压提供风险背景 |
| I02 | P1 | 取消信号和执行上下文未贯通 | 已复现 |
| I03 | P1 | checkpoint 保存失败仍推进内存状态 | 已复现 |
| I04 | P1 | checkpoint 无租约入口可覆盖完成态，来源补充未使用租约 | 代码确认 |
| I05 | P2 | 旧候选生成占用扫描调度；扫描运行记录延迟写入 | 代码确认 |
| I06 | P1 | 文件锁过期与释放存在所有权风险 | 活进程过期判定已复现，竞争后果待验证 |
| I07 | P2 | 发布状态、可生成统计和实际可重试性不统一 | 代码与线上确认 |
| I08 | P2 | 中文恢复阻断理由不完整，修复预算缺少阶段区分 | 空阻断消息代码与线上确认；门禁准确性待验证 |
| I09 | P2 | 国内主体证据门需要误报评测与完整证据追踪 | 线上确认阻断，是否误报待验证 |
| I10 | P2 | 业务健康、来源健康及通知投递未形成统一闭环 | 代码与线上确认 |
| I11 | P2 | 数据库超时缺少连接池及查询层观测 | 线上异常确认，根因待验证 |
| I12 | P2 | 抓取队列需要来源质量与域级资源控制 | 已有背压；改进效果待验证 |
| I13 | P1 | JSON 请求体无应用层字节上限，公共日志入口缺少收敛 | 代码确认；未对生产发起攻击测试 |
| I14 | P3 | 类型检查范围很窄，领域代码仍反向依赖 CLI | 代码确认 |
| I15 | P1 | 同名重复候选合并后被吸收行成为孤儿，被无限重复整理 | 线上复现（2026-09-11） |
| I16 | P1 | Open Deep Research 内存运行时整盘转储状态，磁盘 IO 饱和 | 线上确认（2026-09-11） |
| I17 | P1 | 系统自动升级重启生产服务 | 线上确认（2026-09-11） |
| I18 | P2 | 仓库 Actions 关闭，生产依赖审计门失败 | 已复现（2026-09-11） |
| I19 | P2 | 排序依赖进程 locale，Node 版本三环境不一致 | 已复现（2026-09-11） |
| I20 | P2 | 中外雷达真实积压扩大，自动入库被反压停住 | 线上确认（2026-09-11） |

## I01：让生成成果在发布前逐阶段保留

**依据：** [海外入库服务](../us-company/ingest-service.js) 的 `publishCandidate` 顺序执行来源补全、复杂生成、融资参与方审查、分类，最后才调用 `commitUsCompanyPublish`。[发布生命周期](../us-company/candidate-publish-lifecycle.js) 记录起止及重试信息，失败后的下一步仍为 `generate_complex_profile`，没有这些中间阶段的产物引用。[复杂生成服务](../us-company/profile-complex-service.js) 默认预算为 600 秒。候选已有 publishCheckpoint，不应描述成“完全没有 checkpoint”，但它不足以恢复每个高成本阶段。

**影响：** 生成正文后，后续审查、分类或数据库提交失败，可能只保留候选而没有新正文；下次重试仍会再次生成。线上 13 个超时与此风险相关，但本次没有证明每个超时都已经产生可用正文。

**最小方案：** 在现有领域服务和共享 checkpoint 上定义 `sources_completed → profile_generated → participants_reviewed → classified → published`。每阶段存储产物引用、输入 hash、模型/prompt/设计版本、预算与下一步；非空且未严重截断正文先保存可查看草稿/版本，再进入后续门禁。租约与写入栅栏依赖 I03/I04。保留 14 个核心栏目，不通过删栏目降低生成成本。

**验收：** 在每个阶段后注入进程中断、存储失败和租约丢失；重启复用兼容的已完成产物；分类失败不再次调用正文生成；草稿和失败原因可查；同一候选不重复发布。记录每阶段耗时与 token，使 600 秒预算的瓶颈可定位。模型单次尚未产出可复用结果时不伪造“已恢复正文”。

## I02：贯通取消、任务 ID 与进度上下文

**依据：** [海外入库服务](../us-company/ingest-service.js) 传入 `{ companyId, now, sources, versions, meta }`；[复杂生成服务](../us-company/profile-complex-service.js) 却读取 `{ sources, versions, context = {} }` 中的 `context.signal`。父级 `meta.signal` 因参数形状不匹配而丢失。[来源补充服务](../us-company/source-supplement-service.js) 重建时也仅传 actor，遗漏 payload.signal。

**复现：** 注入停止执行的 profileService，调用 `publishCandidate(..., { signal })`，观察到 `received.meta.signal === signal`，但 `received.context === undefined`。这是独立契约缺陷，不意味着内部 600 秒超时完全失效；内部计时器仍存在。

**最小方案：** 定义统一执行上下文并在装配层传递 signal、taskId、actor、checkpoint、reportProgress；取消前已生成内容先保留，停止派发新请求。区分用户取消、阶段超时、数据库失败及预算耗尽。

**验收：** 测试从发布入口取消能到达真实 profile 包装层和注入模型 transport；取消后不继续下一阶段、不错误标记完成、产物仍可见。来源补充使用同一契约。

## I03：持久化成功后才能推进 checkpoint

**依据：** [共享 checkpoint 服务](../shared/pipeline-stage-checkpoint-service.js) 的 `save` 先修改 current，再 await `context.checkpoint`，既不检查 `{ ok:false, conflict:true }`，也没有在抛异常时回滚 current。

**复现：** checkpoint 回调返回 `{ ok:false, conflict:true }`，`save('generated', {text:'inspection'})` 仍正常返回，随后 `restore('generated')` 能读到该内存产物。月报适配器另行设置 writeConflict 并检查，属于局部防护，不代表共享契约已经安全。

**最小方案：** 先构造候选快照，写成功再替换 current；统一将 Result 失败/冲突转换为可识别的失败，停止下游阶段。高成本流程不能静默退回仅内存模式，纯内存工具明确声明用途。

**验收：** 回调抛异常、返回失败或租约冲突时，completedStages 不前进，下游不执行；并发 save 必须序列化或版本校验。失败保留当前最佳产物引用，不覆盖先前成功快照。

## I04：统一 checkpoint 租约、完成态与版本规则

**依据：** [Postgres checkpoint store](../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js) 的无 leaseId `ON CONFLICT DO UPDATE` 无完成态/租约条件；有 leaseId 写入检查有效期但没有完成态防回退条件。[来源补充 checkpoint](../us-company/source-supplement-checkpoint-service.js) 使用无租约入口，没有调用 claim，modelRevision 默认只是 `configured`，也没有设置 expiresAt。

**影响：** 并发补充同一来源时可能重复生成；迟到写入可能覆盖新快照或完成态；模型更换不一定使旧产物失效。尚未确认生产已发生覆盖。

**最小方案：** 所有生产生成入口使用租约和版本校验；完成态只能通过新输入版本创建下一次运行，不能原地回退；使用实际模型与 prompt/design 版本。区分任务族 ID 与内容修订 ID，并按阶段依赖失效，而不是任一版本变化就重跑全部阶段。设置可配置保留期限，失败且关联可见草稿的记录不得被普通完成态清理提前删除。

**验收：** 两 worker 同时启动只允许一方生成；旧 lease、过期 lease、无 lease 写入不能覆盖持有中的任务或完成态；只修改分类实现不重新抓取来源；历史数据迁移后仍可查看草稿与重试依据。

## I05：拆开扫描与长耗时候选处理

**依据：** [worker tick](../us-company/worker/us-company-radar-worker-tick.mjs) 在判断扫描到期前 await housekeeping，其中包含 process-existing；执行期间 cycleRunning 阻止后续 tick。[扫描服务](../us-company/admin-scan-run-service.js) 等发现、补全和自动发布全部结束后，才写完成 run，没有在入口先写该 run 的 running 记录。来源/候选已有独立持久化路径，不应推断整个扫描产物全在内存。

**最小方案：** 调度只创建可恢复扫描任务，扫描完成后将候选交给持久化生成队列；设置每轮数量、时间和 token 预算。扫描与生成分开租约，共享数据库与模型的全局并发预算。复用现有任务/队列，不另造进程内任务系统。

**验收：** 注入一个长耗时旧候选，新扫描仍按时入队；界面立即出现 running、heartbeat、nextStep；进程重启后 run 能恢复或明确失败，不长期只显示旧 completed run。

## I06：修复文件锁所有权语义

**依据：** [US worker 文件锁](../us-company/worker/us-company-radar-worker-lock.mjs) 即使 isProcessAlive=true，超过 staleMs 仍视为过期；release 无条件 unlink 路径，不核对 owner token。

**复现：** 注入“持有者存活、锁已创建 3 小时”的读取结果，默认 2 小时 staleMs 下 `isStaleLock()` 返回 true。由此存在旧持有者继续运行、其他执行者接管后旧 release 删除新锁的竞争窗口；未证明线上已触发。

**最小方案：** 生产使用统一持久化租约与 fencing token，心跳续租、失租停止副作用；若暂保留文件兼容模式，至少校验唯一所有权且避免误删新锁。不要仅提高 staleMs。

**验收：** 覆盖活进程超时、旧 owner 迟到释放、两接管者竞争、worker 崩溃恢复；同一副作用只执行一次。

## I07：统一业务状态和可执行动作

**依据：** [前端候选模型](../frontend/us-company/view-radar-candidate-model.js) 的 ready 数量与筛选仅检查 `status === auto_publish_ready`，失败统计另查 ingestStatus。因此同一候选可同时计入 ready 与 failed。前端已有失败 badge 和 holdStatus，不应说界面完全隐藏失败，但数字含义容易误读。

**最小方案：** 后端领域投影输出互斥主状态及辅助维度：正在生成、等待重试、预算耗尽、实体核验、已发布；“前置检查通过”作为属性保留。明确 nextAction、nextRetryAt、可见产物和阻断原因。前端消费投影，避免再实现一套状态决策。

**验收：** 同一数据集的主状态计数合计等于候选总数；预算耗尽不显示可自动执行；人工重试必须复用产物且不能绕过仍有效的事实阻断。保留原状态兼容投影供渐进迁移。

## I08：中文草稿修复改为证据明确的阶段重试

**依据：** [恢复执行器](../radar-company/financing-retained-draft-recovery-executor.js) 的 `scheduleRecoverableRetry` 直接拼接 `fatalCategories.join`，空数组也会产生“仍有可重建阻断项：”。线上已有 4 条对应消息。47 个未归档失败中，42 个有草稿引用，说明优先利用现有草稿有实际基础。

**最小方案：** 持久化 code、severity、fieldPath、evidenceRefs、repairAction、attempts 和预算；没有明确阻断项时不能按未知事实错误耗尽重建预算，应复审门禁结果与错误分类。把来源补证、正文定点修复、审计服务重试与整条入库次数分开记录，优先复用已有内容。

**验收：** 所有停止自动处理的候选都有可解释 code 和下一步；medium/low 或可选证据缺口不阻止发布；critical/high 必须有定位依据，无法隔离时才人工介入；预算到期停止自动消耗且草稿仍可见。对线上真实失败样本建立误报/漏报回归集，不直接批量放行。

## I09：核验国内主体门的证据链与误报

**依据：** [主体路由规则](../radar-company/financing-candidate-library-routing-service.js) 要求 semanticNormalization confirmed、grounded、domestic、地区、evidenceQuote、置信度；[生成后路由](../radar-company/financing-post-generation-routing-service.js) 不满足时返回 unknown。线上有 13 个生成后主体核验阻断。

**最小方案：** 保存归属判断引用的来源、原文片段、来源时间和判断版本，确认是搜索未获得证据、结构化字段丢失、归一化覆盖还是实体确有冲突。复用来源让 AI 做有预算的定点判定；用真实样本评估后再调整门禁。中文公司名不是可靠归属证据。

**验收：** 国内主体证据完整且发布质量通过时自动发布；实体歧义保留草稿并进入核验。US 候选被高置信证据确认是中国公司时仅在 US 归档，不转交中文建档；其他海外地区不得因非美国而拒绝。

## I10：业务健康和告警投递闭环

**依据：** [健康路由](../routes/basic-api-routes.js) 正确区分 liveness/readiness，但不能反映全部 worker 产出。[发现健康评估](../us-company/discovery-health-alert-service.js) 对零新建仅在第 3/6 次、来源失败仅在第 3/10 次设置 notify，且新建指标来自已完成扫描。长批次和批次外恢复发布会让该指标滞后；并非没有健康评估实现。

**最小方案：** 复用 [现有运行投影](../operations/operation-run-projection-service.js) 增加受保护的业务健康：最近扫描/发现/发布成功时间、队列年龄、预算耗尽量、worker 心跳、来源漏斗、数据库等待。保留轻量 liveness，避免业务告警导致容器重启。告警按指纹持久化投递、有限重试、冷却提醒和恢复事件，而非只依赖阈值相等。飞书区分连接就绪、接收目标就绪和投递结果。

**验收：** 告警服务短暂失败后下一轮能补发；持续异常不会刷屏；恢复发布后指标及时反映；429 冷却状态不能被等同于来源成功；RSS/Bing 低结果能显示查询与筛选原因，但不会触发无限扩大搜索预算。

## I11：连接池观测和全局资源预算

**依据：** [pool lifecycle](../storage/postgres/postgres-wiki-pool-lifecycle.js) 统一了 query、withClient，withClient 有 finally release，也处理 idle client error。本次没有证据认定连接泄漏。该边界未记录 acquisition wait、waitingCount、查询耗时等；[pool 配置](../storage/postgres/postgres-pool-config.js) 按进程设上限，多个 worker 的总预算仍需结合部署计算。

**最小方案：** 记录进程角色、pool total/idle/waiting、连接等待分位数、查询模板 ID 和超时分类，避免记录完整 SQL 参数。统计所有进程池上限，对高成本生成、关系推荐和 HTTP 请求分别设置并发/背压。只有确认根因后才调整池大小或 timeout，重试遵循统一 Retry，仅重试幂等或有幂等键的操作。

**验收：** 模拟数据库重启、池耗尽、慢查询、锁等待，能区分失败类型，服务恢复后队列继续推进；HTTP 不被后台任务无限占池；重试不会重复发通知或重复发布。

## I12：保留既有抓取背压，补充域级收益控制

**依据：** [frontier 候选服务](../crawler/web-corpus-frontier-candidate-service.js) 已有限量、每主机数量及公开 URL 校验；[frontier job](../crawler/web-corpus-frontier-job.js) 已有队列背压、租约检查和退避。仍会因无正文搜索结果进入后台抓取，非空正文作为 usable，缺少在这一层明确体现的任务相关性和页面价值反馈。

**最小方案：** 沿 originTask/query/intent 追踪低收益页面，复用已有 AI 相关性判断与来源领域模型；结合抓取器错误分类做域级冷却、导航失败上限和单位有效来源成本统计。正则仅做 URL/页面格式防御，不承担公司语义判断；不要一刀切封锁整个电商域名。

**验收：** 重复错误 URL 在冷却期不重复消耗，失租任务不继续写结果；比较有效正文率、来源采纳率及抓取成本，保证中文 Chromium 和海外英文 Bing 配置仍独立。

## I13：收紧公共 HTTP 输入与诊断输出

**依据：** [readBodyJson](../shared/http-utils.js) 将请求 chunks 全部缓存后解析，没有累计字节上限；[公共 client-log](../routes/basic-api-routes.js) 直接记录请求 event/detail。健康输出还包含内部 stateFile 路径、连接器及内部服务详情。[顶层 router](../server/router.js) 将 JSON 解析异常统一返回 500。

**影响与边界：** 应用层可被大请求或大量日志消耗内存/磁盘；部署代理是否另有限流/大小约束本次未验证，不能据此宣称线上已被攻击或代理毫无防护。公开健康信息属于不必要暴露，本次未发现密钥泄露。

**最小方案：** 在统一 HTTP 边界设置按路由的字节上限、读取超时、客户端中止处理；无效 JSON 返回 400，超限返回 413。日志仅接受受限事件名和字段，截断并去敏感值，设置有界采样/限流。公开 health 只暴露最小状态，内部诊断移到鉴权端点；上传业务另设适配其体量的限制。

**验收：** 用本地流式 mock 测试无 Content-Length、超限分块、客户端中断和非法 JSON，保证有界内存且错误码正确；日志字段过滤不泄露 token；合法上传与登录前必要诊断仍可用。不得在生产做资源耗尽测试。

## I14：扩大真正能发现跨模块问题的工程检查

**依据：** [jsconfig.quality.json](../jsconfig.quality.json) 当前仅 include `shared/retry-core.js` 与 `shared/unit-of-work.js`；check:types 通过不代表全仓类型安全。[复杂生成服务](../us-company/profile-complex-service.js) 从 CLI 脚本反向导入领域函数；[AI 重建模块](../us-company/profile-rebuild-ai.js) 在调用内默认创建模型服务。现有源码文件均未超过 500 行，问题不是“大文件普遍超标”。

**最小方案：** 先将发布上下文、checkpoint 返回值、候选状态投影纳入 checkJs/JSDoc，补跨模块契约测试，再逐域扩大。将默认服务创建移至装配层，领域直接引用领域模块，CLI 仅负责参数与启动。复用已有 Result、Retry、logger、Unit of Work，不新增平行抽象。

**验收：** 错误形状的 `{meta.signal}` 调用在类型或契约检查阶段失败；checkpoint 返回失败的路径有真实断言；测试使用注入依赖，不依赖真实网络、数据库或改动全局 env。

## I15：同名重复候选合并后清理被吸收行，停止无限重复整理

**依据：** 线上复现（2026-09-11）。[候选工具](../us-company/candidate-utils.js) 的 `canMergeCandidates` 对名称兼容且共享来源 URL 的候选返回可合并，`mergeCandidate` 以 `selectCandidateSurvivor` 选出的较早发现者 id 作为幸存者；[整理动作服务](../us-company/admin-enrichment-action-service.js) 在每个目标整理后调用 `mergeCandidates`，整理结果只写入幸存者；[US 雷达 store](../storage/postgres/postgres-us-company-radar-store.js) 自 7dd50e02 起不再删除快照中缺失的行，且 upsert 被 `WHERE` 条件跳过时仍返回 `ok:true`。被吸收行因此保留为孤儿，永远满足 `shouldEnrichCandidate`，每次 housekeeping 被重新整理。AfterQuery 自 9 月 7 日 16:00 起被整理 210 次，行数据一次未变；候选表当前 47 条 enrichmentAttempts≥2。

**影响：** 每 15 分钟一次的模型调用与搜索消耗，没有任何产出；候选计数和 ready 统计失真。开始整理时的写入为何同样未落到该行尚未定位；孤儿循环从 9 月 7 日部署后开始的因果链是待验证假设。

**最小方案：** 合并时把被吸收行显式标记为 merged（记录 survivorId）或加入 `deletedCandidateIds`，不依赖快照缺失；store 检查 `rowCount`，被跳过时返回冲突而不是 `ok:true`；整理循环每个目标前重新读取候选，不复用循环开始时的快照；`shouldEnrichCandidate` 对 merged 状态直接返回 false。禁止用批量重置预算掩盖。

**验收：** 注入两条同名共享 URL 的候选，一轮整理后其中一条被标记 merged 且后续 tick 不再选中；upsert 被 `WHERE` 跳过时调用方收到冲突；线上 AfterQuery、Cloverleaf Bio、Blank Street、Dimenso 四组重复行在修复部署后 24 小时内不再出现 enrich-target-start。

## I16：Open Deep Research 状态持久化改为增量或外部存储

**依据：** 线上确认（2026-09-11）。[启动脚本](../scripts/start-open-deep-research.sh) 以 `langgraph dev` 加 `langgraph-runtime-inmem` 运行，`.langgraph_api` 目录跨部署保留并已增长到 673 MB；运行时在空闲（active=0、n_pending=0）时也每 1–2 分钟整体重写全部 pickle 文件，进程 4 小时累计写入约 460 GB，iostat 显示 sda 利用率 95.9%、写延迟约 2.6 秒、IO 压力 full avg60 约 48%。

**影响：** 所有依赖磁盘的路径（PostgreSQL 提交、抓取正文落盘、日志）被拖慢；这是此前间歇性数据库连接超时的最可能来源（待验证）。ODR RSS 约 1.9 GB，与状态体积同向增长。

**最小方案：** 先在维护窗口归档状态目录（脚本已有 `OPEN_DEEP_RESEARCH_RESET_STATE_ON_START=1` 分支）并确认没有需要恢复的活动线程；再为 ODR 接入 PostgreSQL checkpointer 或生产 Agent Server，使 checkpoint 按线程增量写入；为状态目录设置大小阈值告警。不通过调低转储频率掩盖体积增长。

**验收：** 空闲时 ODR 进程写入速率接近 0；IO 压力 full avg60 回到个位数；重启后进行中的研究线程可从外部 checkpoint 恢复；状态体积有上限并可观测。

## I17：把系统自动升级的服务重启纳入受控维护窗口

**依据：** 线上确认（2026-09-11）。`/etc/apt/apt.conf.d/20auto-upgrades` 开启无人值守升级；06:42 `apt-daily-upgrade` 触发 systemd 重新执行并依次重启 PostgreSQL、主站、Chromium Search、ODR，14 天内共 5 次，包括 9 月 7 日 06:31 的 PostgreSQL 重启；无人工操作记录。Azure 代理同日反复安装 aadsshlogin 失败 78 次，占用 dpkg 锁。

**影响：** 进行中的入库任务、worker 租约和研究线程被打断；重启与部署时间不对应，事故归因困难。

**最小方案：** 关闭 unattended-upgrade 对服务的自动重启（needrestart 设为 list 模式或限制包范围），把系统升级并入 `deploy:remote` 之外的显式维护步骤并记录；核查 aadsshlogin 安装循环的错误并修复或禁用该扩展。

**验收：** 连续 14 天 systemd 日志中生产服务的停止事件均对应部署或人工维护记录；dpkg 不再出现重复失败安装。

## I18：恢复独立的持续集成与依赖审计门

**依据：** 已复现（2026-09-11）。GitHub 仓库 Actions 在仓库层关闭，Quality Gate、CodeQL、PostgreSQL Migrations 自 8 月 14 日未运行，此后近 300 次提交仅有本机 pre-push 与 attestation；`npm audit --omit=dev --audit-level=high` 退出码 1，`@tiptap/core` 3.26.1 有 2 条 high 公告（GHSA-cp6q-959q-f8rh、GHSA-j95f-988m-3j2f），修复版本 >3.30.4。

**影响：** 质量门的独立性缺失；一旦 Actions 恢复，生产依赖审计会立即失败。

**最小方案：** 明确 Actions 关闭是否有意并记录；若恢复，先升级 tiptap 及其扩展并跑前端回归，再启用；本机 attestation 应把 `security:audit` 结果一并记录。

**验收：** main 每次推送有独立环境的 Quality Gate 与依赖审计结果；`security:audit` 退出码 0。

## I19：消除依赖进程 locale 的排序与 Node 版本漂移

**依据：** 已复现（2026-09-11）。[趋势统计](../financing-trends/financing-trend-statistics.js) 的 `compareByDateThenAmount` 用无 locale 的 `localeCompare` 做并列排序，LANG=zh_CN 下 `tests/monthly-financing-trend-service.test.js` 失败 1 例，LANG=en_US 下通过；非测试源码约 128 处无显式 locale 的 `localeCompare`（grep 粗略计数）。线上 Node 20.20.2、CI 24、本机 26，package.json 无 engines。

**影响：** 月报/周报事件顺序取决于服务器 LANG 与 ICU 版本；测试结果不可跨环境复现。

**最小方案：** 提供共享的固定 locale `Intl.Collator`（如 zh-Hans-CN 或 en）并逐步替换；测试运行器固定 LANG；package.json 增加 engines 并在部署脚本校验 Node 主版本。

**验收：** `npm run test:fast` 在 zh_CN 与 en_US 下结果一致；三个环境 Node 主版本一致或有显式兼容声明。

## I20：清理中外雷达的真实积压

**依据：** 线上确认（2026-09-11）。中文雷达未归档失败 62（新公司 51、待更新融资历史 11），9 月 7 日为 47；worker 持续 `skip auto-ingest radar-backlog=2/2`，新候选不再进入自动入库。海外 15 条 auto_publish_ready 且 ingestStatus=failed 的候选与 9 月 7 日完全一致，24 小时内候选表仅 12 行更新。

**影响：** 两条发现链路的产出停滞；积压槽位被反复失败的候选占满。

**最小方案：** 沿 I07–I09 的路径按样本核验阻断原因；对达到预算且有可见草稿的候选转入人工审核并释放积压槽位；对海外 15 条按 I01/I04 的 checkpoint 定点续跑，不整条重跑。

**验收：** radar-backlog 低于上限且自动入库恢复；海外失败候选数在一个扫描周期内下降并有可查的原因。

## 自动闭环与实施约束

- **自动通过：** 正文非空且完整、14 栏目结构保留、发布质量门通过、无仍有效 critical/high 事实阻断，即自动批准发布；medium/low、可选来源缺口和文风提示保留但不拦截。
- **自动修复：** 定位到字段和来源，执行有限补证、AI 定点修复、确定性格式清理和定向复审；预算按任务及阶段持久化，复用已有 checkpoint。
- **人工介入：** 审计不可用、正文严重不完整、实体无法可靠判定、关键证据矛盾且无法安全隔离等明确异常。失败本身不自动等于需要人工逐条批准。
- **内容保留：** 已生成可用正文先保存可见草稿/版本；附来源、warning、阻断代码、预算和重试入口。失租停止写入但保留已成功持久化的产物。
- **推进方式：** 涉及多日开发的阶段先补对应 EWIP；本台账用于问题收敛，不能代替实现设计。每阶段独立验收，线上数据修复通过已有领域命令按样本逐步扩大，禁止裸改 status 或全量重跑研究。

## 建议实施顺序与关闭标准

| 阶段 | 范围 | 关闭标准 |
| --- | --- | --- |
| A：边界修复 | I02、I03、I06、I13 | 取消贯通、失败不推进 checkpoint、旧 owner 不删新锁、HTTP 输入有界；对应回归测试通过 |
| B：可恢复生产 | I04 → I01 → I05 | 先完善租约和版本，再接阶段产物与任务拆分；注入崩溃可恢复，长任务不推迟扫描 |
| C：清理真实积压 | I07、I08、I09 | 样本事实核验后有限恢复，所有残留项有可见产物/未产出原因、风险依据与下一步 |
| D：质量与成本 | I10、I11、I12 | 建立稳定指标基线，再验证发现率、发布时延、池等待和来源成本的改善 |
| 持续治理 | I14 | 新改模块进入契约/类型约束，逐步消除默认硬创建依赖与 CLI 反向依赖 |

暂不预设缺少样本支持的发布率或来源数量强门槛。每轮记录扫描延迟、候选到发布时延、阶段复用率、单公司 token/成本、人工介入率、门禁误报率和告警送达率，以真实样本决定阈值。

## 初次审查验证基线（历史记录）

| 检查 | 结果 | 实际覆盖边界 |
| --- | --- | --- |
| `npm run check:syntax` | 通过，3670 个 JS 文件 | 语法，不证明业务正确 |
| `npm run lint` | 通过，3739 个 tracked 源文件，原有 128 份文档 | 样式、ESLint、文档治理 |
| `npm run check:types` | 通过 | 当前仅上述 2 个 include 文件 |
| `npm run test:audit -- --fail` | 通过，1457 个测试文件、静态识别 6770 个测试 | 测试治理元数据，不是执行数量 |
| `npm run complexity:check` | 通过，2005 文件、26890 函数 | 复杂度脚本既有范围 |
| 风险相关定向测试 | 45/45 通过 | 发布生命周期、worker tick、checkpoint、pool、路由、草稿恢复与发现健康 |
| `npm test` | 6764 通过、0 失败、1 跳过，共 6765 | 现有完整测试命令；不含真实线上模型/搜索验收 |
| 注入 mock 复现 | 3 个问题确认 | I02 参数形状；I03 保存失败仍可 restore；I06 活持有者超时判过期 |
| 源文件长度盘点 | 0 个超过 500 行 | tracked JS/MJS/CJS，排除 tests/vendor/node_modules |

测试通过与发现缺陷并不矛盾：本次问题集中在尚未覆盖的调用契约、部分失败和并发恢复边界。实施时应将这些复现升级为持续回归测试，不能只补正常路径测试。
