---
Status: Reference
Updated: 2026-09-29
---

# 测试策略

## 目标

测试要保护真实风险，而不是成为每次改动的负担。新增测试前先判断它属于哪一层，避免同一行为在 controller、service、route、UI 多层重复覆盖。

## 分层

### Unit

适用：
- 纯函数、normalizer、formatter、policy、state machine。
- 输入输出明确，不需要数据库、网络、真实文件系统。

要求：
- 使用 mock deps。
- 每个 case 只表达一个差异。
- 优先放在领域对应测试文件，超过 600 行时拆分。

### Contract

适用：
- HTTP route 到 service 的参数和响应契约。
- repository/store 接口行为。
- worker/service 之间的依赖边界。

要求：
- 不跑完整业务流程。
- 验证“输入如何规范化、调用哪个依赖、错误如何返回”。
- route response、request、用户身份等公共对象必须使用 `tests/helpers/`。
- JSDOM 创建、全局 `window/document/localStorage` 挂载与还原必须使用 `tests/helpers/dom.js`。

### Integration

适用：
- draft approve、ingest、wiki lint remediation、radar publish 这类跨模块链路。
- 历史上线上反复出问题的流程。

要求：
- 数量少，覆盖关键路径。
- 不连接真实外部网络。
- 如果需要真实样本，放入 `tests/fixtures/`，避免在测试里内联大对象。

### Smoke / E2E

适用：
- 页面首屏、登录、关键导航、报告详情、引用跳转等浏览器行为。
- 只能由真实 DOM/CSS/路由组合发现的问题。

要求：
- 只覆盖核心路径。
- 不替代 unit/contract。
- 不在每个 UI bug 后都增加一条 e2e。

## 回归测试准入

应加测试：
- 线上复现过并且影响数据、发布、发送邮件、删除、入库、权限或 worker 状态。
- 同类问题出现两次以上。
- 架构边界容易回退，例如绕过 repository、直接读全量 state、直接读 env。
- 数据质量链路有明确坏样本和期望结果。

可以不加测试：
- 纯文案调整。
- 只影响单个页面的低风险视觉微调，已有 class/渲染路径测试覆盖。
- 一次性运维脚本输出格式调整。

## Fixture 规则

- `tests/helpers/` 放测试构造器和断言，不放大样本。
- `tests/fixtures/` 放真实或 golden 样本。
- 大对象不要散落在测试 body 里。
- builder 默认值要保守，测试只覆盖本 case 的差异。
- 通用 Entry/Source/State 构造优先使用 `tests/helpers/entry-fixtures.js`。
- 新增前端测试优先使用 `createTestDom()` 和 `installDomGlobals()`，不要手写全局还原逻辑。
- 新增 wiki lint 测试优先使用 `tests/helpers/wiki-lint.js` 的 entry/source/finding/state builder 和 stateful harness。

## 膨胀治理

新增测试需要先选择最小有效层级：

- 单个纯函数 bug 放 Unit，不上升到 Integration。
- route/service 参数契约放 Contract，不复制完整业务流程。
- UI 闪烁、二次 loading、引用跳转等浏览器组合问题放 Smoke / E2E。
- 数据质量坏样本放 Quality，并尽量使用 `tests/fixtures/quality-cases/`。

硬性预算：

- 单个测试文件超过 600 行必须拆分，除非已有明确拆分计划。
- 单个测试文件超过 25 个 test case，需要优先拆到领域文件或提取 helper。
- 同一个测试标题不能在多个文件重复出现；重复标题通常说明覆盖边界不清。
- 新增大对象 fixture 前先检查 `tests/helpers/` 和 `tests/fixtures/` 是否已有构造器。

治理命令：

- `npm run test:audit`：静态扫描测试膨胀，输出大文件、重复标题、fixture 候选和 backlog。
- `npm run test:contract`：只跑 API、store、repository、worker runtime 等契约测试。
- `npm run test:report`：输出测试规模报告，用于观察趋势。

`test:audit` 默认只报告，不阻塞提交；如果需要在 CI 中强制执行，可使用：

```bash
npm run test:audit -- --fail
```

## 命令

- `npm run eval:model`：运行统一离线评测工作台，汇总内容质量、站内搜索和法律问答 golden fixtures；可用 `--repeat` 重复运行并计算稳定性。
- `npm run eval:model:company`：显式调用当前模型运行隔离的公司档案固定案例，会产生模型费用，但不访问生产存储或触发入库发布。
- `npm run test:fast`：快速 profile，排除已知慢/重集成文件，适合本地频繁运行。
- `npm run test:full`：全量测试，适合发布前和 CI。
- `npm run test:frontend`：前端 view/controller/view-model 相关测试。
- `npm run test:contract`：API、store、repository、worker runtime 等边界契约测试。
- `npm run test:quality`：内容质量、wiki lint、质量门相关测试。
- `npm run test:architecture`：架构边界和文件数量守卫，不放入 fast profile。
- `npm run test:audit`：静态测试治理审计，输出膨胀 backlog。
- `npm run test:report`：输出测试规模报告，用于发现膨胀趋势。
- `npm run test:coverage`：全量测试只执行一次，再从同一份 Node 原生覆盖数据分别计算两层门禁。核心域保持行 85%、分支 80%、函数 80%；包含 `connectors/`、`financing-trends/`、`frontend/`、`radar-company/`、`routes/`、`storage/`、`weekly-financing/` 的扩展平台域保持行 86%、分支 70%、函数 79%。`test:coverage:core` 和 `test:coverage:platform` 仅保留为诊断命令；默认门禁不得通过扩围降低核心域阈值。
- `npm run check:types`：对已纳入的共享基础模块执行渐进式 JSDoc 类型检查；新模块应优先补齐类型后再逐步扩大检查范围，不通过关闭 `strict` 或增加全局忽略消除错误。
- `npm run lint:correctness`：对生产代码、运维脚本和测试统一执行 ESLint correctness；未使用绑定必须删除，只有为保持公开接口、回调签名或参数位置而保留的兼容参数可以使用 `_` 前缀。
- `npm run deps:check`：检查模块循环依赖和重点模块直接依赖预算。
- `npm run complexity:check`：通过 AST 检查生产函数；新函数上限为 250 行/圈复杂度 50，存量超限函数进入只降不升基线，重构达标后必须移除基线。
- `npm run check`：完整本地门禁，依次运行语法、源码格式与 ESLint correctness、渐进式类型检查、测试文件预算、循环依赖、函数复杂度和单次执行的双层覆盖率测试。
- `npm run check:local`：高频本地分层门禁，运行语法、lint、渐进式类型检查、fast profile 和 architecture profile。
- `npm run check:staged`：仅检查暂存区内受支持的源码，包含确定性格式检查、JS 语法和 ESLint correctness。
- `npm run check:ci`：发布/CI 质量门，先执行渐进式类型检查，再由 release readiness 执行语法、lint、full profile 和数据一致性风险专项测试。风险清单包含中文雷达恢复、预算与发布边界；专项仅运行 mock 测试，不自动启动数据库或访问生产。隔离 PostgreSQL 故障验收、历史候选对账及上线观察仍需另行提供证据。
- `npm run check:smoke`：P0 浏览器 smoke 质量门，复用 smoke matrix；需要运行中的服务和登录配置，默认读取 `.env.smoke.local`，也可传 `--smoke-env-file PATH`。

Git hook 分层：

- `pre-commit`：运行 `npm run check:staged`，只检查将进入本次提交的源码。
- `pre-push`：运行 `npm run check:ci`，对完整 Git tree 执行 release readiness，并把验收凭证写入所有 worktree 共享的 Git common dir。

现阶段 `npm test` 仍保持全量；`check:smoke` 需要运行中的服务和登录配置，不放入默认 hook。

## Review 检查点

- 是否复制了已有 fixture/setup？
- 是否能下沉到 unit，而不是加到 integration？
- 是否在多个层级重复测试同一行为？
- 是否因为一个 UI bug 增加了过重的 e2e？
- 是否让测试文件继续超过 600 行？
