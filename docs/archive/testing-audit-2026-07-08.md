---
Status: Archived
Archived: 2026-07-19
---

# 测试审计

快照日期：2026-07-08。数字只反映当时仓库，不作为当前测试规模依据。

## 当前规模

通过 `npm run test:report` 统计：

- 测试文件：360 个
- 测试用例：2127 个
- 测试代码：63351 行
- 超过 600 行的测试文件：17 个
- JSDOM setup：42 处
- VM context load：15 处

这些数字说明测试已经覆盖了大量真实风险，但也已经进入维护成本较高的阶段。后续新增测试应优先复用 helper、contract 和 golden fixture，而不是继续复制大段 setup。

## 最大测试文件

| 行数 | 用例数 | 文件 |
| ---: | ---: | --- |
| 2980 | 83 | `tests/us-company-radar.test.js` |
| 2735 | 37 | `tests/entry-workflow-service.test.js` |
| 2585 | 41 | `tests/feishu-connector.test.js` |
| 2118 | 58 | `tests/api-router.test.js` |
| 1404 | 37 | `tests/wiki-lint-service.test.js` |
| 1394 | 25 | `tests/ingest-service.test.js` |
| 1090 | 19 | `tests/company-directory-page-controller.test.js` |
| 1059 | 17 | `tests/entry-detail-controller.test.js` |
| 1042 | 17 | `tests/model-analysis-service.test.js` |
| 924 | 36 | `tests/us-company-radar-view.test.js` |

## 主要膨胀来源

1. 大型流程测试持续追加 case  
   `api-router`、`entry-workflow-service`、`us-company-radar`、`feishu-connector` 同时承担 contract、integration 和回归 case，文件不断变长。

2. 测试 fixture 重复  
   entry、source、draft、route response、controller deps 在多个文件内重复手写。后续应迁移到 `tests/helpers/`。

3. 前端测试 setup 分散  
   `JSDOM`、`vm.runInContext`、controller mock deps 在多个测试文件中重复，容易让小 UI 修复带来大段样板。

4. wiki lint 和内容质量 case 缺少 golden fixture 层  
   真实坏数据需要保留，但应集中为少量“原内容/材料/patch/质量门/结果”的 fixture，而不是无限增加分散 case。

## 已建立的治理入口

- `npm run test:report`：输出测试规模、最大文件和 prefix 分布。
- `npm run test:fast`：排除已知慢/重集成文件和架构守卫的快速测试 profile。
- `npm run test:full`：显式运行全部 `tests/*.test.js`。
- `npm run test:architecture`：单独运行架构边界和文件数量守卫。
- `tests/helpers/http.js`：统一 HTTP route 测试的 mock response。
- `tests/helpers/dom.js`：统一 JSDOM 创建、全局挂载和还原，避免前端测试复制 setup。
- `tests/helpers/api-route.js`：统一 API router contract 测试的 router 创建、默认 auth、请求执行和 JSON 解析。
- `tests/helpers/wiki-lint.js`：统一 wiki lint 的 entry/source/finding/state fixture 和 stateful service harness。

## 第二阶段进展

- `tests/api-router.test.js` 已从 2257 行降到 2118 行，保留 58 个 route contract case。
- 首批迁移覆盖 health、auth bootstrap、token usage、Feishu webhook、wiki lint status、ODR connection、research graph 和 internal research search。
- 后续继续迁移时，应优先按领域拆分剩余 route contract，而不是把所有业务 mock 都塞进 helper。

## 第三阶段进展

- `tests/wiki-lint-service.test.js` 已从 1513 行降到 1404 行，保留 37 个 wiki lint 核心 case。
- 首批迁移覆盖脏来源清洗、引用重建、Trust AI 自动应用和 `flushFindings` 状态保持。
- 后续 wiki lint 新增回归时，应优先复用 `createLintState()`、`createCompanyEntry()`、`createSource()`、`createLintFinding()` 和 `createStatefulWikiLintHarness()`。

## 下一批建议处理对象

1. `tests/us-company-radar.test.js`  
   拆分候选发现、搜索、发布、归档、质量门几个文件，避免单文件继续接近 3000 行。

2. `tests/entry-workflow-service.test.js`  
   拆成发布、退回、版本、source 同步几个文件，减少跨流程 fixture 互相污染。

3. `tests/feishu-connector.test.js`  
   抽飞书消息、事件、上下文和 connector deps fixture，减少长对象内联。

4. `tests/api-router.test.js`  
   剩余部分继续按领域拆分 route contract，而不是把所有 mock 都塞进 helper。

## 验收标准

- 新增高风险回归测试时，优先复用 helper 或 fixture。
- 新增测试文件超过 600 行时，需要拆分或说明原因。
- route 测试优先验证 contract，不重复完整业务流程。
- UI 字号/样式类问题优先测试稳定 class 和渲染路径，少用大段 HTML 正则。
