---
Status: Done
Archived: 2026-07-03
ArchiveReason: Completed person code migration plan; retained for history.
---

# 人物代码目录迁移计划

> 日期：2026-06-28
> 目标：把人物质量、研究计划和兼容入口逐步收敛到 `person/` 目录，减少根目录业务模块，并保持每一步可测试、可提交、可回退。

## 迁移原则

- 每一步只迁移一组强相关文件。
- 每一步完成后运行对应单测和 `npm run check:syntax`。
- 每一步测试通过后单独提交。
- 迁移实现文件时，根目录先保留同名 re-export，避免一次性修改所有调用点。
- 调用点切换完成并验证后，再删除根目录兼容入口。
- 不纳入无关未提交改动；提交前只暂存本步骤涉及文件。

## 目标目录结构

```text
person/
  ceo/
    person-ceo-enrichment-service.js
    person-ceo-ingest-service.js
  quality/
    person-quality-gate-service.js
  research/
    person-research-plan-service.js
  services/
    person-source-enrichment-service.js
```

## 每步计划

### 第 1 步：迁移人物质量门禁

迁移：

- `person-quality-gate-service.js` -> `person/quality/person-quality-gate-service.js`
- 根目录 `person-quality-gate-service.js` 改为 re-export。

测试：

- `tests/person-quality-gate-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `npm run check:syntax`

提交：

- `Move person quality gate into person domain`

### 第 2 步：迁移人物研究计划

迁移：

- `person-research-plan-service.js` -> `person/research/person-research-plan-service.js`
- 根目录 `person-research-plan-service.js` 改为 re-export。
- 调整 `person/ceo/person-ceo-enrichment-service.js` 内部相对路径。

测试：

- `tests/person-research-plan-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `npm run check:syntax`

提交：

- `Move person research plan into person domain`

### 第 3 步：切换人物兼容入口调用点

迁移：

- 测试和服务调用点切换到 `person/...` 新路径。
- 根目录兼容入口暂时保留：
  - `person-ceo-enrichment-service.js`
  - `person-ceo-ingest-service.js`
  - `person-enrichment-service.js`
  - `person-quality-gate-service.js`
  - `person-research-plan-service.js`

测试：

- `tests/person-ceo-ingest-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `tests/person-enrichment-service.test.js`
- `tests/person-quality-gate-service.test.js`
- `tests/person-research-plan-service.test.js`
- `npm run check:syntax`

提交：

- `Use person domain imports in tests`

### 第 4 步：删除人物根目录兼容入口

删除：

- `person-ceo-enrichment-service.js`
- `person-ceo-ingest-service.js`
- `person-enrichment-service.js`
- `person-quality-gate-service.js`
- `person-research-plan-service.js`

验证：

- `rg "require\\(\\\"\\.\\./person-(ceo|enrichment|quality|research)" tests person entry scripts`
- `rg "person-(ceo-enrichment|ceo-ingest|enrichment|quality-gate|research-plan)-service" . -g '!node_modules/**' -g '!.git/**'`

测试：

- `tests/person-ceo-ingest-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `tests/person-enrichment-service.test.js`
- `tests/person-quality-gate-service.test.js`
- `tests/person-research-plan-service.test.js`
- `npm run check:syntax`

提交：

- `Remove person root compatibility modules`

## 当前注意事项

- 当前工作区已有未提交改动：`scripts/person/backfill-person-quality.mjs`。迁移步骤不修改、不暂存该文件。

## 迁移记录

### 2026-06-28 第 1 步：人物质量门禁

完成：

- `person-quality-gate-service.js` 迁移到 `person/quality/person-quality-gate-service.js`。
- 根目录 `person-quality-gate-service.js` 保留 re-export。
- `person/ceo/person-ceo-enrichment-service.js` 改为引用 `person/quality/person-quality-gate-service.js`。

测试：

- `tests/person-quality-gate-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 2 步：人物研究计划

完成：

- `person-research-plan-service.js` 迁移到 `person/research/person-research-plan-service.js`。
- 根目录 `person-research-plan-service.js` 保留 re-export。
- `person/ceo/person-ceo-enrichment-service.js` 改为引用 `person/research/person-research-plan-service.js`。

测试：

- `tests/person-research-plan-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 3 步：测试调用点切换到人物目录

完成：

- `tests/person-ceo-ingest-service.test.js` 改为直接覆盖 `person/ceo/person-ceo-ingest-service.js`。
- `tests/person-ceo-enrichment-service.test.js` 改为直接覆盖 `person/ceo/person-ceo-enrichment-service.js`。
- `tests/person-enrichment-service.test.js` 改为直接覆盖 `person/services/person-source-enrichment-service.js`。
- `tests/person-quality-gate-service.test.js` 改为直接覆盖 `person/quality/person-quality-gate-service.js`。
- `tests/person-research-plan-service.test.js` 改为直接覆盖 `person/research/person-research-plan-service.js`。

测试：

- `tests/person-ceo-ingest-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `tests/person-enrichment-service.test.js`
- `tests/person-quality-gate-service.test.js`
- `tests/person-research-plan-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 4 步：删除人物根目录兼容入口

完成：

- 删除 `person-ceo-enrichment-service.js`。
- 删除 `person-ceo-ingest-service.js`。
- 删除 `person-enrichment-service.js`。
- 删除 `person-quality-gate-service.js`。
- 删除 `person-research-plan-service.js`。
- 代码调用点已直接使用 `person/...` 新路径。

验证：

- 旧根目录 require 扫描无命中。
- `tests/person-ceo-ingest-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `tests/person-enrichment-service.test.js`
- `tests/person-quality-gate-service.test.js`
- `tests/person-research-plan-service.test.js`
- `npm run check:syntax`
