---
Status: Archived
Archived: 2026-07-19
---

# 测试膨胀治理 Backlog

快照日期：2026-07-08。第一轮测试文件体量治理当时已完成；当前治理规则以测试策略和自动检查为准。

## 当前规模

- 测试文件：466 个。
- Test case：2109 个。
- 分层分布：
  - Unit：183 个文件。
  - Integration：113 个文件。
  - Frontend：73 个文件。
  - Contract：48 个文件。
  - Quality：41 个文件。
  - Architecture：8 个文件。

## 已完成拆分

| 文件 | 行数 | Case 数 | 建议 |
| --- | ---: | ---: | --- |
| `tests/us-company-radar.test.js` | 2980 | 81 | 已拆成 admin、candidate、discovery、enrichment、publish、routes 等文件。 |
| `tests/entry-workflow-service.test.js` | 2735 | 37 | 已拆成 approval、actions、regeneration 等文件。 |
| `tests/feishu-connector.test.js` | 2585 | 41 | 已拆成 commands、context、events、ingest、QA 等文件。 |
| `tests/api-router.test.js` | 2118 | 58 | 已拆成 directory、entry、radar、state、search、wiki-lint 等 route 文件。 |
| `tests/ingest-service.test.js` | 1394 | 25 | 已拆成 analysis、industry report、materials、quality、persistence 等文件。 |
| `tests/wiki-lint-service.test.js` | 1404 | 37 | 已拆成 scan、apply、fingerprint、remediation、rules 等文件。 |
| `tests/company-directory-page-controller.test.js` | 1090 | 19 | 已拆成 core、generic、pagination、route-state 等文件。 |
| `tests/entry-detail-controller.test.js` | 1059 | 17 | 已拆成 core、US、person、graph、hydration 等文件。 |
| `tests/model-analysis-service.test.js` | 1042 | 16 | 已拆成 core、translation、progressive、US radar 等文件。 |
| `tests/weekly-financing-data-service.test.js` | 828 | 21 | 已拆成 CN、US、utils 等文件。 |
| `tests/app-events.test.js` | 791 | 14 | 已拆成 upload、navigation、search、async actions 等文件。 |
| `tests/crawler-service.test.js` | 783 | 16 | 已拆成 public page、company search、configured search 等文件。 |
| `tests/company-intro-schema.test.js` | 705 | 40 | 已拆成 basic info、canonical、core、financing、progress 等文件。 |
| `tests/person-ceo-ingest-service.test.js` | 644 | 20 | 已拆成 seeds、profile、taxonomy、merge 等文件。 |
| `tests/wiki-text-normalizer.test.js` | 623 | 38 | 已拆成 cleaning、company intro、normalize sections 等文件。 |
| `tests/job-manager.test.js` | 614 | 18 | 已拆成 background、cleanup、resume、status 等文件。 |
| `tests/formatters.test.js` | 406 | 26 | 已按 case 预算拆成 company intro、financial data、financing history、markdown document。 |

## 剩余治理项

当前没有超过治理预算的测试文件。`npm run test:audit` 仍会报告若干 fixture builder 候选，这些不阻塞审计通过，但后续做对应领域改动时应该顺手提取。

## 优先提取 Fixture Builder

| 文件 | 内联对象块 | 建议 |
| --- | ---: | --- |
| `tests/company-quality-gate-service.test.js` | 13 | 提取 company quality gate fixture builder。 |
| `tests/us-company-radar-view-panel.test.js` | 12 | 提取 US radar view state builder。 |
| `tests/entry-detail-controller-hydration.test.js` | 11 | 提取 detail hydration/evidence builder。 |
| `tests/postgres-wiki-store.test.js` | 11 | 提取 postgres store test state builder。 |
| `tests/wiki-lint-patch-generator-service.test.js` | 11 | 提取 wiki lint patch fixture。 |

## 执行顺序

1. 后续修改对应领域时，优先把 `test:audit` 报告的 fixture builder 候选抽到 `tests/helpers/`。
2. 对新增测试保持单文件小于 500 行、单文件不超过 25 个 case。
3. 如果某个领域重新接近预算，优先拆测试 helper，再拆测试文件。

## 验收标准

- `npm run test:audit` 必须保持通过。
- 新增测试默认进入明确 profile：unit、contract、quality、frontend、integration 或 smoke。
- 不再新增超过 500 行或超过 25 个 case 的测试文件。
- 大对象只放在 `tests/helpers/` 或 `tests/fixtures/`。
