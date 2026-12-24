---
Status: Reference
Updated: 2026-09-30
---

# 存储降级边界

Postgres 是生产环境的主持久化路径。`state.json` 是兼容快照和灾备输入，不是常规业务写入目标。

## 允许的完整状态降级

- 启动、Bootstrap、Worker 启动、迁移和快照代码；
- 专用读取接口不可用时，为旧客户端提供兼容的路由 Adapter；
- `storage/local` 下明确的本地或灾备 Adapter；
- 拥有本地文件模式持久化边界的专用 Store/Repository；
- `tests/architecture-boundaries.baseline.json` 明确登记的领域模块；
- 未启用 Postgres 时的本地文件模式。

`stateFallbackFiles` 是退出清单，不是永久白名单。每个条目都必须有对应的 `stateFallbackExitPlan`，明确将替代完整状态访问的 Repository、Store、Reader、事务边界或灾备/本地模式条件。

## 当前安全规则

- 启用 Postgres 时，`createPostgresBackedStateAccess()` 只接受 Postgres 权威读取；
- `WIKI_ALLOW_FILE_STATE_FALLBACK` / `WIKI_ALLOW_FILE_STATE_BOOTSTRAP` 及对应旧参数已退出：数据库失败不返回旧文件，空库读取不导入本地数据；
- 灾备导入必须经过独立、显式、幂等的迁移流程；不得通过普通读取触发；人物维护脚本的 `--allow-file-fallback` 会明确报错；
- 主服务与中文雷达、海外雷达、入库、Lint worker 不再通过文件 afterWrite 回调同步 Postgres；
- 启用 Postgres 时，普通文件 stateStore.writeState/resetAll 在文件 IO 前拒绝；只有显式 skipAfterWrite=true 的快照写入可通过，且不会反向同步数据库；
- 共享兼容层 writeState 在 Postgres 模式始终拒绝；旧 WIKI_ALLOW_POSTGRES_FULL_STATE_WRITE / allowFullStateWrite 不能再开启整库同步，写后文件 mirror 参数也不再生效。
- Postgres 写入失败必须快速失败，must not mutate the file snapshot；
- 不依赖非事务的全库内容指纹来授权写入；业务变更必须经领域 Repository 的版本/租约条件更新。

## 退出计划（Exit plan）

- 使用专用 Repository 或 Unit of Work 替换 baseline 中的 `readState`/`writeState` 调用；
- 文件不再直接访问完整状态后，立即从 `stateFallbackFiles` 移除；
- 在同一个提交中移除对应的 `stateFallbackExitPlan`；
- 文件镜像只用于快照和恢复；恢复工具不再依赖后，关闭运行时镜像写入；
- 新业务代码不得增加直接完整状态降级。临时 baseline 必须关联 issue、责任人和到期清理计划。

## 入库边界

- Postgres 模式通过 `ingest-state-repository` 读取分类、匹配条目、活跃重复来源和草稿计数；生成草稿后再读取定向 approval context；
- source、draft、pipeline 和自动发布结果通过 repository/事务接口提交，不允许回退到完整 state 写入；
- 只有未启用 Postgres 的本地模式可以使用 `storage/local/ingest-state-adapter.js`，每次完整状态读取和写入分别记录 `state.full_state_read_fallback` 与 `state.full_state_write_fallback`；
- `stateFallbackFiles` 守卫同时识别直接调用、可选链调用、解构别名和简单赋值别名，禁止通过重命名绕过边界。


## 兼容写入退出后的待迁移调用方

运行时直接 syncState 调用已退出，不代表所有旧业务都已获得替代能力。以下范围必须继续逐条验收：

- 主服务与入库 worker 的条目工作流已按运行模式显式装配：Postgres 模式不注入完整状态 writer、不创建本地 action/regeneration adapter，Repository 能力缺失时以 `ENTRY_WORKFLOW_REPOSITORY_REQUIRED` 失败；本地模式继续使用受保护的文件 adapter。其他旧服务仍需逐领域核对兼容 writeState 注入和真实调用。
- 条目版本服务只接收 Postgres Repository 与可选响应读取器；server 恢复 runner 和 ingest worker 不再向它传入无效的完整状态读写器。ingest worker 的人物 CEO 补全已注入专用 PostgreSQL adapter，也不再同时携带未使用的本地完整状态读写器。
- 人物 CEO 重跑和质量回填脚本已改用人物/公司定向快照与 revision/version 条件批量事务；默认只预览，执行要求精确部署提交且单次最多 200 项，不再调用完整 state 写入。普通 Wiki Lint finding 补检索也已改为单条条件提交，成功生成的草稿在 finding 冲突时仍保留。
- Lint worker 的兼容路径只适用于本地模式，Postgres 正常使用定向 Lint 存储接口；缺失能力必须报错。
- server、ingest worker 和独立 Lint worker 在 Postgres 模式均不再向 Wiki Lint 注入完整状态读写器。非本地候选（如 `web_research`）通过定向 Lint 状态记录需要对应 handler 的失败执行，不再为记录错误而重读、回写完整状态；任何遗漏的完整状态访问以 `WIKI_LINT_FULL_STATE_FALLBACK_DISABLED` 失败。
- Wiki Lint 手工补检索在 Postgres 模式通过 finding/entry 专用读取器取得目标，以入库持久化 `draftId` 回执确认可见产物，不再前后读取完整 app-state 推断新增草稿；缺少专用能力或草稿回执时明确失败并保留已有产出。本地模式仍可比较受保护的文件快照。
- 融资雷达管理路由不再创建或接收通用 `StateUpdateService`/`writeState`；管理动作统一使用雷达专用条件事务。本地模式的雷达数据写动作继续明确拒绝，状态读取仍作为受审计的只读兼容能力。
- 融资雷达治理路由只在明确本地模式装配受审计的文件状态 reader；Postgres 模式只使用 `readFinancingRadarStatusState` 等权威接口，缺失能力不得退回本地快照。旧 US API runtime 的本地目录 reader 也仅在未启用 Postgres 时构造。
- 周融资路由在 Postgres 模式不再注入完整应用状态读写器；订阅和报告输入使用专用 Repository。显式历史 `stateFile/fallbackState` 仍可作为离线输入，本地运行模式继续使用文件 adapter；Postgres 请求不能用 `noPostgres` 隐式退回运行时快照。
- 人物补充 API 在 Postgres 模式只注入专用人物/公司条件提交 adapter；能力不完整时注入显式 unavailable adapter，不再同时携带完整状态读写器。本地模式仍由本地人物 adapter 负责文件状态。
- US 雷达候选命令与 enrichment checkpoint 在 Postgres 模式只使用候选专用读写接口；能力不完整时返回 `US_CANDIDATE_REPOSITORY_UNAVAILABLE`，不得回退整份雷达快照。server 组合层也不再向 Postgres 下的 US 模块暴露完整应用状态 reader/writer 或本地目录 reader；显式本地模式继续使用带 revision 保护的快照 Repository。
- 条目 PDF 服务只消费定向 bundle reader，不接收完整状态 reader；presentation metadata 文件 Store 只在明确本地模式构造，Postgres 模式只装配专用 presentation Repository。
- 飞书连接器在 Postgres 模式使用专用跨领域投影：普通查找读取客户端条目/草稿投影，来源命令和引用详情再按精确 entryId 读取条目来源 bundle；组合根不再向连接器注入完整 `readState`。本地模式继续使用会记录 `state.full_state_read_fallback` 的文件 reader，专用投影缺失时明确失败，不静默读取快照。
- 底层 Postgres Store 已移除 syncState 方法及整库同步实现；显式导入必须使用经核验的领域迁移接口，不能重新接回旧 SQL 同步。

本地模式仍委托已有文件保护，数据库到文件的显式只读快照仍保留。以上是未完成清单，不能用“写入被拒绝”代替对应业务迁移完成。

中文融资雷达是该原则下的显式受限例外：本地模式仅允许带审计的状态查看，不提供自动扫描、自动入库、候选/草稿更新、管理动作、条目删除联动或任务取消。独立 worker 每次调度前都要求已启用 PostgreSQL 及完整原子能力；本地任务取消在读取快照前拒绝，因此不存在把 queued 旧快照写回并覆盖 running/completed 或丢失新增任务的路径。这是运行时强制的只读能力契约，不是对本地整状态读改写并发安全的声明。


## 来源外置对象边界

新来源正文按内容 SHA-256 保存为独立引用，旧正文不被相同 sourceId/字段的新写入覆盖。发布采用临时文件和不覆盖的 link，复用已有文件前校验摘要；读取新引用也校验摘要。历史无摘要引用仅兼容读取，不代表历史来源已完成完整性迁移。单对象读写默认及硬上限为 128 MiB，可通过工厂注入更低限额；来源读取不能访问对象目录外的文件。

行业章节修复已通过独立命令接入权威 revision 与来源版本条件提交，来源读取失败不会用预览充当完整正文；其他旧维护 apply 尚未因此恢复。引用提交失败后的孤立对象、历史迁移和保留清理仍是待完成范围。


报告正文和来源正文复用 `storage/content/immutable-text-content-store.js`，分别限于 objects/entries 与 objects/sources。新报告正文也采用不可变摘要引用，避免条目事务失败时覆盖旧正文文件。两类历史引用仍兼容读取，新引用按摘要验证。

孤立对象保留已接入日常 `jobs:cleanup`：PostgreSQL 当前 schema 全文本/JSON 字段和仍存在的本地状态共同构成保守引用集；旧对象先进入可读隔离区，再经过独立保留期和第二次扫描后删除。扫描不完整、状态损坏或引用超过上限时失败关闭。历史无摘要引用的主动迁移、生产规模扫描成本和其他非对象产物的完整清理仍需继续验收。

融资雷达不可变来源快照 `financing-radar-sources/*.txt` 也接入同一两阶段保留算法，但使用独立的严格引用格式和文件仓储。权威扫描覆盖当前 PostgreSQL schema 的文本/JSON 列并合并本地状态；只有超过最小年龄且两次扫描均无引用的文件才会先隔离、后删除。正式来源读取在隔离期仍可按摘要和大小校验后读取隔离副本。恢复用 `.intent.json`、`.retained.json` 和临时目录不属于正文候选，不会被该清理误删。
