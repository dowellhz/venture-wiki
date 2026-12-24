---
Status: Done
Archived: 2026-07-03
ArchiveReason: Completed company module migration plan; retained for history.
---

# 公司代码目录迁移计划

> 日期：2026-06-28  
> 目标：把公司入库、公司证据、公司质量、公司模型相关代码逐步收敛到 `company/` 目录，降低根目录模块数量和跨域耦合。

## 迁移原则

- 每轮只迁移 1 个小模块或一组强相关纯模块。
- 每轮迁移后必须运行相关测试和 `npm run check:syntax`。
- 每轮测试通过后立即提交。
- 根目录保留同名 re-export 文件，避免一次性修改全仓库 import。
- 后续等所有调用点稳定后，再统一切换 import 路径并删除 re-export。
- 不混入已有未提交改动；每轮提交前只暂存本轮迁移文件。

## 目标目录结构

```text
company/
  evidence/
    company-evidence-service.js
  quality/
    company-quality-gate-service.js
    company-quality-audit-service.js
  research/
    company-research-plan-service.js
  model/
    company-intro-builder.js
    company-intro-schema.js
    company-alias-utils.js
    company-name-match-utils.js
    company-profile-formatter.js
  ingest/
    ingest-investment-taxonomy.js
  formatting/
    company-financial-section-structure.js
    company-financing-data-service.js
    company-financial-data-service.js
```

## 每轮计划

### 第 1 轮：迁移公司证据服务

迁移：

- `company-evidence-service.js` -> `company/evidence/company-evidence-service.js`
- 根目录 `company-evidence-service.js` 改为 re-export。

测试：

- `tests/company-evidence-service.test.js`
- `tests/company-quality-gate-service.test.js`
- `tests/ingest-service.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 第 2 轮：迁移公司质量门禁

迁移：

- `company-quality-gate-service.js` -> `company/quality/company-quality-gate-service.js`
- 根目录 `company-quality-gate-service.js` 改为 re-export。

测试：

- `tests/company-quality-gate-service.test.js`
- `tests/draft-quality-service.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 第 3 轮：迁移公司研究计划

迁移：

- `company-research-plan-service.js` -> `company/research/company-research-plan-service.js`
- 根目录 `company-research-plan-service.js` 改为 re-export。

测试：

- `tests/company-research-plan-service.test.js`
- `tests/research-agent-service.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 第 4 轮：迁移公司介绍模型

迁移：

- `company-intro-builder.js` -> `company/model/company-intro-builder.js`
- `company-intro-schema.js` -> `company/model/company-intro-schema.js`

测试：

- `tests/company-intro-schema.test.js`
- `tests/wiki-text-normalizer.test.js`
- `tests/entry-content-normalizer.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 第 5 轮：迁移公司别名和匹配

迁移：

- `company-alias-utils.js` -> `company/model/company-alias-utils.js`
- `company-name-match-utils.js` -> `company/model/company-name-match-utils.js`

测试：

- `tests/company-alias-utils.test.js`
- `tests/company-match.test.js`
- `tests/wiki-repository.test.js`
- `tests/postgres-wiki-store.test.js`
- `npm run check:syntax`

## 完成标准

- 根目录公司相关业务模块逐步变为 re-export 或被删除。
- 新增公司代码统一进入 `company/` 子目录。
- 测试仍从旧路径通过，说明迁移对外兼容。
- 后续可单独开一轮“调用点 import 路径切换”，再删除根目录 re-export。

## 迁移记录

### 2026-06-28 计划文档

提交：`5993fb8 Plan company code directory migration`

完成：

- 新增本迁移计划。
- 明确每轮迁移、测试和提交策略。

### 2026-06-28 第 1 轮：公司证据服务

提交：`3a4651e Move company evidence service into company domain`

完成：

- `company-evidence-service.js` 迁移到 `company/evidence/company-evidence-service.js`。
- 根目录 `company-evidence-service.js` 保留 re-export。
- 修正迁移后内部依赖路径为 `../../...`。

测试：

- `tests/company-evidence-service.test.js`
- `tests/company-quality-gate-service.test.js`
- `tests/ingest-service.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 2 轮：公司质量门禁

提交：`e5aa6e0 Move company quality gate into company domain`

完成：

- `company-quality-gate-service.js` 迁移到 `company/quality/company-quality-gate-service.js`。
- 根目录 `company-quality-gate-service.js` 保留 re-export。

测试：

- `tests/company-quality-gate-service.test.js`
- `tests/draft-quality-service.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 3 轮：公司研究计划

提交：`0d31747 Move company research plan into company domain`

完成：

- `company-research-plan-service.js` 迁移到 `company/research/company-research-plan-service.js`。
- 根目录 `company-research-plan-service.js` 保留 re-export。

测试：

- `tests/company-research-plan-service.test.js`
- `tests/research-agent-service.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 4 轮：公司介绍模型

提交：`490ab28 Move company intro model into company domain`

完成：

- `company-intro-builder.js` 迁移到 `company/model/company-intro-builder.js`。
- `company-intro-schema.js` 迁移到 `company/model/company-intro-schema.js`。
- 根目录两个同名文件保留 re-export。

测试：

- `tests/company-intro-schema.test.js`
- `tests/wiki-text-normalizer.test.js`
- `tests/entry-content-normalizer.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 5 轮：公司别名和名称匹配

提交：`43e7b07 Move company alias utilities into company domain`

完成：

- `company-alias-utils.js` 迁移到 `company/model/company-alias-utils.js`。
- `company-name-match-utils.js` 迁移到 `company/model/company-name-match-utils.js`。
- 根目录两个同名文件保留 re-export。

测试：

- `tests/company-alias-utils.test.js`
- `tests/company-match.test.js`
- `tests/wiki-repository.test.js`
- `tests/postgres-wiki-store.test.js`
- `npm run check:syntax`

### 2026-06-28 第 6 轮：公司资料格式化

提交：`570237c Move company profile formatter into company domain`

完成：

- `company-profile-formatter.js` 迁移到 `company/model/company-profile-formatter.js`。
- 根目录同名文件保留 re-export。
- 新增 `tests/company-profile-formatter.test.js`，直接覆盖新目录实现。

测试：

- `tests/company-profile-formatter.test.js`
- `tests/qa-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 7 轮：公司质量审计

提交：`78a918d Move company quality audit into company domain`

完成：

- `company-quality-audit-service.js` 迁移到 `company/quality/company-quality-audit-service.js`。
- 根目录同名文件保留 re-export。
- `tests/company-quality-audit-service.test.js` 改为直接覆盖新目录实现。

测试：

- `tests/company-quality-audit-service.test.js`
- `tests/draft-quality-service.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 8 轮：公司入库投资领域分类

提交：`dd45682 Move company ingest taxonomy into company domain`

完成：

- `ingest-investment-taxonomy.js` 迁移到 `company/ingest/ingest-investment-taxonomy.js`。
- 根目录同名文件保留 re-export。
- 新增 `tests/ingest-investment-taxonomy.test.js`，覆盖 taxonomy normalize、state fallback 和业务上下文推断。

测试：

- `tests/ingest-investment-taxonomy.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 9 轮：公司财务和融资格式化

提交：`ba6f6bd Move company financial formatting into company domain`

完成：

- `company-financial-section-structure.js` 迁移到 `company/formatting/company-financial-section-structure.js`。
- `company-financial-data-service.js` 迁移到 `company/formatting/company-financial-data-service.js`。
- `company-financing-data-service.js` 迁移到 `company/formatting/company-financing-data-service.js`。
- 根目录三个同名文件保留 re-export。
- `tests/financial-data-service.test.js` 和 `tests/financing-data-service.test.js` 改为直接覆盖新目录实现。

测试：

- `tests/financial-data-service.test.js`
- `tests/financing-data-service.test.js`
- `tests/company-quality-audit-service.test.js`
- `tests/ingest-service.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 10 轮：服务端调用点切换到 company 路径

提交：`7d164c7 Use company domain imports in services`

完成：

- 核心服务、连接器、person CEO、QA resolver、ingest pipeline 和脚本中的公司相关 require 切换到 `company/...` 新路径。
- 根目录 re-export 暂时保留，少量测试继续覆盖旧路径兼容。
- `company/quality/company-quality-audit-service.js` 内部改为直接引用 `company/formatting/company-financing-data-service.js`。

测试：

- `tests/ingest-service.test.js`
- `tests/entry-workflow-service.test.js`
- `tests/qa-service.test.js`
- `tests/wiki-repository.test.js`
- `tests/postgres-wiki-store.test.js`
- `tests/feishu-intent-router-service.test.js`
- `tests/person-ceo-ingest-service.test.js`
- `tests/person-ceo-enrichment-service.test.js`
- `tests/financial-data-service.test.js`
- `tests/financing-data-service.test.js`
- `tests/company-quality-audit-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 11 轮：删除根目录兼容入口

提交：`5260d79 Remove company root compatibility modules`

完成：

- 删除根目录公司相关 re-export 文件。
- 直接测试统一切换到 `company/...` 新路径。
- 仓库内不再依赖根目录旧路径。

测试：

- `tests/company-alias-utils.test.js`
- `tests/company-research-plan-service.test.js`
- `tests/company-quality-gate-service.test.js`
- `tests/company-evidence-service.test.js`
- `tests/company-intro-schema.test.js`
- `tests/financial-data-service.test.js`
- `tests/financing-data-service.test.js`
- `tests/ingest-investment-taxonomy.test.js`
- `tests/company-profile-formatter.test.js`
- `tests/company-quality-audit-service.test.js`
- `tests/ingest-service.test.js`
- `tests/entry-workflow-service.test.js`
- `tests/qa-service.test.js`
- `tests/wiki-repository.test.js`
- `tests/postgres-wiki-store.test.js`
- `npm run check:syntax`

## 下一步

本阶段目标模块已经迁入 `company/`，服务端调用点已切换到新路径，根目录兼容入口已删除。后续可以继续按领域边界整理：

- 梳理 `person/` 已有未提交改动，决定是否按人物入库/人物补全单独建迁移计划。
- 清理文档中旧路径描述，避免新开发继续引用根目录历史模块。
