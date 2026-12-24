---
Status: Done
Archived: 2026-07-03
ArchiveReason: Completed root module migration plan; retained for history.
---

# 根目录模块五批迁移计划

> 日期：2026-06-28
> 目标：把根目录剩余后端/共享业务模块按清晰边界迁入子目录，保持每批可测试、可提交，并在提交后继续下一批。

## 迁移原则

- 分 5 批迁移，每批只处理一个边界清晰的模块族。
- 每批迁移后更新所有调用点，不保留根目录兼容入口。
- 每批运行针对测试和 `npm run check:syntax`。
- 每批测试通过后单独提交，再继续下一批。
- 如果遇到跨批共享模块依赖，优先按当前批次的目标目录修正相对路径，不做无关重构。

## 第 1 批：storage / Postgres / 状态存储

目标目录：

```text
storage/
  jobs/
  postgres/
  source/
  state/
```

迁移文件：

- `postgres-wiki-store.js` -> `storage/postgres/postgres-wiki-store.js`
- `postgres-vector-store.js` -> `storage/postgres/postgres-vector-store.js`
- `postgres-backed-state-access.js` -> `storage/postgres/postgres-backed-state-access.js`
- `postgres-state-snapshot.js` -> `storage/postgres/postgres-state-snapshot.js`
- `postgres-pool-config.js` -> `storage/postgres/postgres-pool-config.js`
- `state-store.js` -> `storage/state/state-store.js`
- `state-update-service.js` -> `storage/state/state-update-service.js`
- `state-access-observer.js` -> `storage/state/state-access-observer.js`
- `source-content-store.js` -> `storage/source/source-content-store.js`
- `source-content-hydrator.js` -> `storage/source/source-content-hydrator.js`
- `job-store.js` -> `storage/jobs/job-store.js`
- `job-result-store.js` -> `storage/jobs/job-result-store.js`
- `job-manager.js` -> `storage/jobs/job-manager.js`
- `batch-ingest-queue-store.js` -> `storage/jobs/batch-ingest-queue-store.js`

测试：

- `tests/state-store.test.js`
- `tests/postgres-backed-state-access.test.js`
- `tests/postgres-state-snapshot.test.js`
- `tests/postgres-wiki-store.test.js`
- `tests/job-store.test.js`
- `tests/job-manager.test.js`
- `tests/source-content-hydrator.test.js`
- `tests/wiki-lint-service.test.js`
- `tests/entry-version-service.test.js`
- `npm run check:syntax`

## 第 2 批：ingest / material

目标目录：

```text
ingest/
  material/
```

迁移文件：

- `ingest-service.js` -> `ingest/ingest-service.js`
- `ingest-job-protocol.js` -> `ingest/ingest-job-protocol.js`
- `ingest-publish-policy.js` -> `ingest/ingest-publish-policy.js`
- `ingest-state-machine.js` -> `ingest/ingest-state-machine.js`
- `batch-ingest-queue.js` -> `ingest/batch-ingest-queue.js`
- `material-archive.js` -> `ingest/material/material-archive.js`
- `material-document.js` -> `ingest/material/material-document.js`
- `material-vector-indexer.js` -> `ingest/material/material-vector-indexer.js`
- `document-extraction-service.js` -> `ingest/material/document-extraction-service.js`

## 第 3 批：ai / rag / model

目标目录：

```text
ai/
rag/
```

迁移文件：

- `model-analysis-service.js` -> `ai/model-analysis-service.js`
- `model-connection-service.js` -> `ai/model-connection-service.js`
- `open-deep-research-client.js` -> `ai/open-deep-research-client.js`
- `research-agent-service.js` -> `ai/research-agent-service.js`
- `entity-extraction-service.js` -> `ai/entity-extraction-service.js`
- `embedding-rag-service.js` -> `rag/embedding-rag-service.js`
- `reranker-service.js` -> `rag/reranker-service.js`
- `rag-evaluation-service.js` -> `rag/rag-evaluation-service.js`

## 第 4 批：quality / text

目标目录：

```text
quality/
text/
```

迁移文件：

- `wiki-lint-service.js` -> `quality/wiki-lint-service.js`
- `draft-quality-service.js` -> `quality/draft-quality-service.js`
- `data-accuracy-audit-service.js` -> `quality/data-accuracy-audit-service.js`
- `section-integrity-service.js` -> `quality/section-integrity-service.js`
- `field-update-guard.js` -> `quality/field-update-guard.js`
- `wiki-text-normalizer.js` -> `text/wiki-text-normalizer.js`
- `markdown-table-normalizer.js` -> `text/markdown-table-normalizer.js`
- `text-cleaning.js` -> `text/text-cleaning.js`
- `citation-utils.js` -> `text/citation-utils.js`
- `citation-evidence-service.js` -> `quality/citation-evidence-service.js`

## 第 5 批：shared / output cleanup

目标目录：

```text
shared/
output/
```

迁移文件：

- `date-utils.js` -> `shared/date-utils.js`
- `shared-config.js` -> `shared/shared-config.js`
- `http-utils.js` -> `shared/http-utils.js`
- `runtime-config.js` -> `shared/runtime-config.js`
- `token-usage-service.js` -> `shared/token-usage-service.js`
- `observability-service.js` -> `shared/observability-service.js`
- `claim-summary-service.js` -> `shared/claim-summary-service.js`
- `claim-summary-formatters.js` -> `shared/claim-summary-formatters.js`
- `fact-claim-model.js` -> `shared/fact-claim-model.js`
- `analysis-postprocessor.js` -> `shared/analysis-postprocessor.js`

## 保留在根目录

- `server.mjs`
- `package.json`
- `package-lock.json`
- `README.md`
- `ARCHITECTURE.md`
- `DEVELOPMENT_STATUS.md`
- `.env`
- `.gitignore`
- `index.html`
- `styles.css`
- `start.sh`

## 迁移记录

### 2026-06-28 第 1 批：storage / Postgres / 状态存储

完成：

- Postgres store/vector/state access/snapshot/pool 配置迁移到 `storage/postgres/`。
- 状态 store/update/access observer 迁移到 `storage/state/`。
- source content store/hydrator 迁移到 `storage/source/`。
- job store/result store/manager/batch ingest queue store 迁移到 `storage/jobs/`。
- `server.mjs`、脚本、路由、测试和相关服务调用点已切到新路径。
- 根目录不再保留第 1 批兼容入口。

测试：

- `tests/state-store.test.js`
- `tests/postgres-backed-state-access.test.js`
- `tests/postgres-state-snapshot.test.js`
- `tests/postgres-wiki-store.test.js`
- `tests/job-store.test.js`
- `tests/job-manager.test.js`
- `tests/source-content-hydrator.test.js`
- `tests/wiki-lint-service.test.js`
- `tests/entry-version-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 2 批：ingest / material

完成：

- 入库编排、协议、发布策略、状态机和批量队列迁移到 `ingest/`。
- 材料归档、材料文档、材料向量索引和文件抽取服务迁移到 `ingest/material/`。
- `server.mjs`、脚本、路由、entry workflow、测试和相关服务调用点已切到新路径。
- 根目录不再保留第 2 批兼容入口。

测试：

- `tests/ingest-service.test.js`
- `tests/ingest-job-protocol.test.js`
- `tests/ingest-publish-policy.test.js`
- `tests/ingest-state-machine.test.js`
- `tests/batch-ingest-queue.test.js`
- `tests/material-archive.test.js`
- `tests/material-document.test.js`
- `tests/material-vector-indexer.test.js`
- `tests/document-extraction-service.test.js`
- `tests/entry-content-normalizer.test.js`
- `tests/entry-workflow-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 3 批：ai / rag / model

完成：

- 模型分析、模型连通性、Open Deep Research、研究代理和实体抽取服务迁移到 `ai/`。
- embedding RAG、reranker 和 RAG 评估服务迁移到 `rag/`。
- Python runner 默认路径已按新目录修正到仓库根目录的 `.venv` 和 `scripts/`。
- `server.mjs`、脚本、QA、Feishu intent router、ingest/material vector indexer 和相关测试调用点已切到新路径。
- 根目录不再保留第 3 批兼容入口。

测试：

- `tests/model-analysis-service.test.js`
- `tests/open-deep-research-client.test.js`
- `tests/research-agent-service.test.js`
- `tests/embedding-rag-service.test.js`
- `tests/material-vector-indexer.test.js`
- `tests/qa-service.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 4 批：quality / text

完成：

- lint、草稿质量、准确性审计、章节完整性、字段更新门禁和引用证据服务迁移到 `quality/`。
- Wiki 文本标准化、Markdown 表格规范化、公开网页文本清洗和引用工具迁移到 `text/`。
- `index.html` 的浏览器端 `text-cleaning.js` 路径已切到 `text/text-cleaning.js`。
- `server.mjs`、脚本、entry/company/ingest/AI/RAG、测试和相关服务调用点已切到新路径。
- 根目录不再保留第 4 批兼容入口。

测试：

- `tests/citation-utils.test.js`
- `tests/citation-evidence-service.test.js`
- `tests/section-integrity-service.test.js`
- `tests/wiki-text-normalizer.test.js`
- `tests/wiki-lint-service.test.js`
- `tests/data-accuracy-audit-service.test.js`
- `tests/field-update-guard.test.js`
- `tests/draft-quality-service.test.js`
- `tests/draft-normalization-service.test.js`
- `tests/entry-content-normalizer.test.js`
- `tests/entry-workflow-service.test.js`
- `tests/embedding-rag-service.test.js`
- `tests/ingest-service.test.js`
- `npm run check:syntax`

### 2026-06-28 第 5 批：shared / output cleanup

完成：

- 日期、共享配置、HTTP 工具、运行配置、token usage、observability、claim summary、fact claim 和 analysis postprocessor 迁移到 `shared/`。
- `index.html` 的 `shared-config.js` 和 `date-utils.js` 浏览器脚本路径已切到 `shared/`。
- 本地对比 JSON/HTML/PDF 产物从根目录迁移到 `output/`。
- `server.mjs`、脚本、entry/ingest/storage/crawler/AI/RAG、测试和相关服务调用点已切到新路径。
- 根目录不再保留第 5 批兼容入口和本地对比产物。

测试：

- `tests/date-utils.test.js`
- `tests/runtime-config.test.js`
- `tests/token-usage-service.test.js`
- `tests/claim-summary-service.test.js`
- `tests/claim-summary-formatters.test.js`
- `tests/fact-claim-model.test.js`
- `tests/analysis-postprocessor.test.js`
- `tests/entry-claims-service.test.js`
- `tests/ingest-service.test.js`
- `tests/api-router.test.js`
- `tests/wiki-text-normalizer.test.js`
- `tests/embedding-rag-service.test.js`
- `npm run check:syntax`

### 2026-06-28 后续清理：根目录剩余服务模块

完成：

- `auth-service.js` 迁移到 `auth/auth-service.js`。
- `draft-normalization-service.js` 迁移到 `quality/draft-normalization-service.js`。
- `feishu-intent-router-service.js` 迁移到 `connectors/feishu/feishu-intent-router-service.js`。
- `internal-research-search-service.js` 迁移到 `qa/internal-research-search-service.js`。
- `qa-service.js` 迁移到 `qa/qa-service.js`。
- `wiki-analysis-prompt.js` 迁移到 `ai/wiki-analysis-prompt.js`。
- `wiki-repository.js` 迁移到 `repositories/wiki-repository.js`。
- `server.mjs`、脚本、entry/ingest/storage、测试和相关服务调用点已切到新路径。
- 根目录代码文件只保留 `server.mjs`。

测试：

- `tests/auth-service.test.js`
- `tests/draft-normalization-service.test.js`
- `tests/feishu-intent-router-service.test.js`
- `tests/qa-service.test.js`
- `tests/wiki-analysis-prompt.test.js`
- `tests/wiki-repository.test.js`
- `tests/ingest-service.test.js`
- `tests/entry-workflow-service.test.js`
- `tests/state-store.test.js`
- `npm run check:syntax`
