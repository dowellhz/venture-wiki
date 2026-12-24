---
Status: Reference
Created: 2026-07-06
Updated: 2026-07-30
---

# 法律文档问答设计

## 背景

系统已经提供独立的法律栏目，支持上传法律文件并基于文件内容回答问题。文件格式包括 PDF、TXT、DOCX 等。用户界面采用左右分栏：左侧是文件阅读器，右侧是问答。回答必须给出引用内容；用户点击引用后，左侧阅读器会打开对应文件并定位到相关内容，用户可以继续阅读上下文。

现有项目已经具备部分基础能力：

- `rag/`：文本切片、embedding、检索和 RAG 输入构建。
- `document-loaders/docling-loader.js`：Docling PDF 解析入口。
- `sql/postgres-vector-index.sql`：Postgres + pgvector 的文档和 chunk 表。
- `qa/qa-service.js`：问答编排和来源优先级的基础模式。
- `ingest/material/document-extraction-service.js`：上传材料解析、DOCX 文本抽取等逻辑。

法律模块应复用这些基础设施，但业务边界独立，不把法律文档逻辑继续堆到通用入库或公司问答里。

## 目标

- 支持上传法律文件：PDF、TXT、DOCX，后续扩展 DOC、RTF、ODT。
- 上传时必须标记法域：中国法律或美国法律；法域写入文件和 chunk 元数据，后续用于检索过滤、排序和引用展示。
- 上传文件和抽取文本必须永久保存到法律资料库持久化目录或 Postgres，不随会话结束丢失。
- 上传后自动解析、切片、生成 embedding，并写入向量索引。
- 用户原始问题在检索前先由 AI 隐藏改写为更专业的法律检索句；改写句不展示给用户，只用于索引检索。
- 用户提问时，从向量库检索相关片段，使用 AI 生成回答。
- 回答必须带引用，引用能定位到原文件的页码、段落或文本片段。
- 左侧阅读器展示原文件或可阅读副本，右侧展示问答流。
- 点击引用后，左侧阅读器跳转到对应文件位置并高亮引用内容。
- 支持多文件、多项目/案件/专题维度隔离。
- 所有回答默认基于上传材料，不把 AI 生成内容当作无来源事实。

## 非目标

- 第一版不做法律意见书自动生成、合同自动修改或对外正式法律意见签发。
- 第一版不做多人协同批注、红线对比、版本合并。
- 第一版不做复杂 OCR 训练；扫描件 OCR 作为增强能力逐步接入。
- 第一版不引入 OnlyOffice 作为核心依赖，避免部署和 AGPL 许可复杂度。
- 第一版不要求 Word 文件精确还原页码；如需页码级引用，优先把 Word 转成 PDF 阅读副本。

## 核心原则

### 1. 引用优先

法律问答不允许只给“看起来合理”的结论。每个关键判断必须绑定引用：

```js
{
  answer: "根据第 8.2 条，承租人未经出租人书面同意不得转租。",
  citations: [
    {
      fileId: "legal_file_x",
      chunkId: "legal_chunk_x",
      quote: "未经出租人书面同意，承租人不得将房屋全部或部分转租给第三方。",
      pageNumber: 12,
      locator: { type: "pdf-page", pageNumber: 12 }
    }
  ]
}
```

无足够依据时，回答应明确说明“未在已上传材料中找到依据”，并给出已检索过的相关材料。

### 2. 阅读定位优先保存结构化定位

切片入库时不只保存纯文本，还要保存定位信息：

- PDF：页码、文本片段、可选 bbox。
- TXT/Markdown：字符偏移、行号。
- DOCX：段落序号、标题路径；如生成 PDF 阅读副本，则额外保存 PDF 页码。

### 3. 文件解析和阅读展示分离

解析层为问答服务输出规范化文本和定位信息；阅读层负责视觉展示原文件或阅读副本。不要让问答逻辑依赖某个前端阅读器内部状态。

### 4. 复用现有 RAG 基础设施

优先扩展现有 `rag/`、`qa/`、`document-loaders/`、`sql/postgres-vector-index.sql`，不要新建第二套 chunker、embedding provider 或向量存储抽象。

### 5. 法域隔离和隐藏检索改写

法律文件上传时必须选择法域：

- `cn`：中国法律文件、合同、法规、司法解释、中文尽调材料。
- `us`：美国法律文件、英文合同、SEC/Delaware/州法相关文件。

法域是文件级属性，同一个资料库可以同时包含中国法律和美国法律文件。切片时 chunk 继承文件法域，检索层可以按问题、资料库和法域组合过滤或加权。

用户问题不直接用于检索。问答编排先调用法律查询改写服务，把口语化问题改写为专业法律检索句，例如：

```json
{
  "question": "这个能转吗？",
  "rewrittenQuestion": "合同权益转让是否需要出租人书面同意"
}
```

`rewrittenQuestion` 不进入用户可见消息，不在前端展示；只进入检索层。用户会话里仍保存用户原始问题。

## 开源组件选择

### PDF 阅读器：PDF.js

推荐使用 Mozilla PDF.js。

- 项目地址：https://github.com/mozilla/pdf.js
- License：Apache-2.0
- 用途：左侧 PDF 阅读、页码跳转、文本层搜索、高亮。
- 当前实现：
  - `frontend/legal-document/legal-document-view.js` 通过受鉴权 API 的 iframe 展示 PDF 原文。
  - `frontend/legal-document/legal-document-controller.js` 与 `frontend/legal-document/legal-document-controller-support.js` 负责打开引用及文本行定位。
- 后续增强：
  - 引入 PDF.js text layer 后，再支持 `open(fileId, { pageNumber, quote, bbox })`。
  - 若有 bbox，直接区域高亮；无 bbox 时在该页文本层搜索 quote 并高亮。

### Word 阅读器：docx-preview + Mammoth

第一版建议组合使用：

- `docx-preview`：浏览器中预览 DOCX，尽量保持排版。
  - 项目地址：https://github.com/VolodymyrBaydalka/docxjs
- `Mammoth`：把 DOCX 转成语义化 HTML/Markdown，适合抽取正文和切片。
  - 项目地址：https://github.com/mwilliamson/mammoth.js
  - License：BSD-2-Clause

定位策略：

- 第一版 DOCX 引用定位到段落或标题位置。
- 如果需要页码级定位，入库时用 LibreOffice headless 或后续转换服务生成 PDF 阅读副本，阅读器统一用 PDF.js。

### 多格式解析：现有解析 + Docling，必要时补 Apache Tika

现有 `document-loaders/docling-loader.js` 已有 Docling 入口，适合复杂 PDF 解析。

可选增强：

- Apache Tika：https://tika.apache.org/
  - License：Apache-2.0
  - 适合做多格式文本抽取兜底，尤其 DOC、RTF、ODT、HTML。

第一版策略：

- PDF：优先 PDF.js/PDF 文本层或 Docling；复杂版面用 Docling。
- DOCX：优先现有 DOCX 抽取 + Mammoth。
- TXT/MD：直接读取文本。
- 其他格式：先标记 unsupported，后续用 Tika/LibreOffice 扩展。

### 向量库：pgvector

推荐继续使用 Postgres + pgvector。

- 项目地址：https://github.com/pgvector/pgvector
- License：PostgreSQL License
- 原因：
  - 项目已经使用 Postgres。
  - `sql/postgres-vector-index.sql` 已有基础表和 HNSW 索引。
  - 法律文档需要强权限过滤和结构化条件过滤，Postgres 更容易和现有权限、项目、文件元数据放在同一个事务边界。

后续当文档量或并发明显超过 Postgres 能力时，再考虑 Qdrant。

- Qdrant：https://github.com/qdrant/qdrant
- License：Apache-2.0

## 产品形态

### 页面布局

```text
┌──────────────────────────────┬──────────────────────────────┐
│ 左侧文件阅读器                │ 右侧问答                      │
│                              │                              │
│ 文件列表 / 当前文件标题        │ 问题输入框                    │
│ PDF/DOCX/TXT 阅读区域          │ 回答正文                      │
│ 页码、搜索、缩放、上下翻页      │ 引用卡片                      │
│ 引用高亮                      │ 检索证据 / 风险提示            │
└──────────────────────────────┴──────────────────────────────┘
```

### 用户流程

1. 用户进入法律栏目。
2. 创建或选择一个法律资料库，例如“某基金投资协议审阅”。
3. 上传多个文件。
4. 后台异步解析、切片、向量化。
5. 文件状态从 `uploaded` 变为 `indexed`。
6. 用户在右侧提问。
7. 系统检索相关 chunk，生成带引用的回答。
8. 用户点击引用。
9. 左侧阅读器打开对应文件并跳转、高亮。

## 模块设计

当前后端目录：

```text
legal-document/
  routes.js
  legal-document-service.js
  legal-document-file-store.js
  legal-document-store.js
  legal-file-indexing-service.js
  legal-chunk-service.js
  legal-vector-index-service.js
  legal-retrieval-service.js
  legal-query-rewrite-service.js
  legal-answer-service.js
  legal-citation-service.js
  legal-collection-access.js
```

当前前端目录：

```text
frontend/legal-document/
  legal-document-client.js
  legal-document-runtime.js
  legal-document-view-model.js
  legal-document-view.js
  legal-document-controller.js
  legal-document-controller-support.js
  legal-document-message-view.js
  legal-document-view-formatters.js
```

职责边界：

- `legal-document-service.js`：法律资料库、文件、状态入口。
- `legal-file-indexing-service.js`：调用注入的材料抽取服务，切片、embedding 并写入向量索引。
- `legal-chunk-service.js`：按法域识别标题、条款和行号定位，生成规范化 chunk。
- `legal-vector-index-service.js`：向量生成和索引数据准备。
- `legal-retrieval-service.js`：按资料库文件集合执行混合检索和邻接片段扩展。
- `legal-query-rewrite-service.js`：隐藏改写与检索查询扩展。
- `legal-answer-service.js`：问答 prompt、模型调用和回答质量门。
- `legal-citation-service.js`：引用去重、quote 校验、定位修正。
- `legal-collection-access.js`：资料库可见性和管理权限判断。
- `legal-document-store.js`：SQL 和持久化细节。

## 数据模型

### legal_collections

法律资料库或专题。

```sql
CREATE TABLE legal_collections (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
```

### legal_files

上传文件和阅读副本。

```sql
CREATE TABLE legal_files (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT,
  file_ext TEXT,
  original_path TEXT NOT NULL,
  display_path TEXT,
  display_mime_type TEXT,
  content_hash TEXT NOT NULL,
  byte_size BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'uploaded',
  parse_error TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
```

`display_path` 用于保存转换后的 PDF 或 HTML 阅读副本。原始文件不被覆盖。

### legal_documents

解析后的规范化文档。

```sql
CREATE TABLE legal_documents (
  id TEXT PRIMARY KEY,
  file_id TEXT NOT NULL REFERENCES legal_files(id) ON DELETE CASCADE,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  title TEXT,
  parser TEXT NOT NULL,
  markdown_path TEXT,
  text_content TEXT,
  content_hash TEXT NOT NULL,
  page_count INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
```

### legal_chunks

法律专用 chunk 表。不要直接复用 `wiki_chunks` 的公司字段，避免语义污染。可以复用相同的 pgvector 技术和 embedding provider。

```sql
CREATE TABLE legal_chunks (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES legal_files(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES legal_documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  heading_path TEXT[] NOT NULL DEFAULT '{}',
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  token_estimate INTEGER NOT NULL DEFAULT 0,
  locator JSONB NOT NULL DEFAULT '{}'::jsonb,
  embedding_model TEXT,
  embedding_dim INTEGER,
  embedding vector(1024),
  embedding_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
```

`locator` 示例：

```js
{
  type: "pdf-page",
  pageNumber: 12,
  quote: "未经出租人书面同意，承租人不得转租",
  bbox: { x: 88, y: 420, width: 360, height: 42 }
}
```

或：

```js
{
  type: "text-range",
  startLine: 120,
  endLine: 128,
  startOffset: 5020,
  endOffset: 5488
}
```

### legal_qa_sessions / legal_qa_messages

保存问答历史和引用。

```sql
CREATE TABLE legal_qa_sessions (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES legal_collections(id) ON DELETE CASCADE,
  title TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE legal_qa_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES legal_qa_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  citations JSONB NOT NULL DEFAULT '[]'::jsonb,
  retrieval_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);
```

## 文件处理流程

```text
upload
  -> store original file
  -> create legal_files(status='uploaded')
  -> enqueue legal-document-index job

index job
  -> parse file
  -> create display copy if needed
  -> normalize markdown/text
  -> split chunks with locators
  -> embed chunks
  -> upsert legal_documents/legal_chunks
  -> legal_files.status='indexed'
```

### 解析输出结构

解析服务输出统一结构：

```js
{
  text: "...",
  markdown: "...",
  pages: [
    {
      pageNumber: 1,
      text: "...",
      spans: [
        {
          text: "合同期限为三年",
          bbox: { x: 100, y: 240, width: 180, height: 18 }
        }
      ]
    }
  ],
  blocks: [
    {
      type: "paragraph",
      text: "...",
      headingPath: ["第八条 转让与转租"],
      locator: { type: "pdf-page", pageNumber: 12 }
    }
  ]
}
```

第一版若解析器拿不到 bbox，可以只保存页码和 quote。前端用文本层搜索高亮。

## 切片策略

法律文档不适合只按固定长度切。第一版采用“标题/条款优先，长度兜底”：

1. 优先按标题、条款号、章节拆分：
   - `第八条`
   - `8.2`
   - `Section 8.2`
   - `Article 10`
2. 条款过长时再按段落和句子切。
3. chunk 保留 heading path。
4. chunk 保留前后少量上下文，便于回答时解释。
5. 每个 chunk 必须带 locator。

建议默认参数：

```js
{
  chunkSize: 1200,
  chunkOverlap: 180,
  maxChunkSize: 1800,
  minChunkSize: 120
}
```

当前由 `legal-document/legal-chunk-service.js` 实现“标题/条款优先、长度兜底”的法律切片，并保存行号和章节定位。若继续增强通用切片能力，应抽取可复用部分到 shared/RAG，避免再新增第二套法律 chunker。

## 检索和回答流程

```text
question
  -> normalize question
  -> infer legal intent
  -> embed question
  -> vector search with collection_id/user permission filter
  -> keyword/heading hybrid search
  -> rerank
  -> build legal QA prompt
  -> AI structured answer
  -> validate citations
  -> return answer + citations + reader locators
```

### 检索策略

第一版使用混合检索：

- 向量相似度：找语义相关条款。
- 关键词：合同条款号、主体名称、金额、日期、专有名词。
- 标题路径加权：问题提到“违约责任”“管辖”“保密”时，相关标题 chunk 加权。
- 文件过滤：用户可指定只问某几个文件。
- 权限过滤：只检索用户有权限的 collection/file。

### 回答约束

Prompt 需要明确：

- 你是法律文档分析助手，不输出无依据结论。
- 只能基于提供的材料回答。
- 对关键判断必须引用材料。
- 如果材料不足，说明不足，并列出缺失信息。
- 区分“材料明确写明”“根据材料可推断”“材料未说明”。
- 不把常识、模型记忆或外部法律条文当作上传材料事实。

输出 schema：

```js
{
  answer: "string",
  summary: "string",
  confidence: "high | medium | low",
  citations: [
    {
      chunkId: "string",
      fileId: "string",
      quote: "string",
      explanation: "string"
    }
  ],
  missingInformation: ["string"],
  riskNotes: ["string"]
}
```

### 引用校验

`legal-citation-service.js` 必须做防御性校验：

- `chunkId` 必须来自本次 retrieval snapshot。
- `quote` 必须能在 chunk content 中找到，或与 chunk content 高相似。
- 引用数量不能为 0，除非回答明确为“未找到依据”。
- AI 输出的文件名、页码不能直接信任；以数据库 locator 为准。

## API 设计

```text
GET  /api/legal/collections
POST /api/legal/collections
GET  /api/legal/collections/:id

POST /api/legal/collections/:id/files
GET  /api/legal/collections/:id/files
GET  /api/legal/files/:fileId
GET  /api/legal/files/:fileId/content
GET  /api/legal/files/:fileId/display

POST /api/legal/collections/:id/qa
GET  /api/legal/qa/sessions/:sessionId
POST /api/legal/qa/sessions/:sessionId/messages

GET  /api/legal/citations/:messageId/:citationIndex/locator
```

上传接口返回：

```js
{
  ok: true,
  file: {
    id: "legal_file_x",
    filename: "投资协议.pdf",
    status: "uploaded"
  },
  jobId: "job_legal_index_x"
}
```

问答接口返回：

```js
{
  ok: true,
  message: {
    id: "legal_msg_x",
    answer: "...",
    citations: [
      {
        fileId: "legal_file_x",
        filename: "投资协议.pdf",
        pageNumber: 12,
        quote: "...",
        locator: {
          type: "pdf-page",
          pageNumber: 12,
          highlightText: "..."
        }
      }
    ]
  }
}
```

## 前端交互

### 左侧阅读器

统一接口：

```js
reader.openFile(fileId)
reader.goToLocator(locator)
reader.highlight(locator)
reader.clearHighlight()
```

当前没有按文件类型拆分独立 adapter：

- `frontend/legal-document/legal-document-view.js`：PDF 使用 iframe 原文预览；引用场景以及 TXT、DOCX 等文件展示抽取文本。
- `frontend/legal-document/legal-document-controller.js`：加载文件展示内容并打开引用。
- `frontend/legal-document/legal-document-controller-support.js`：根据行号滚动并定位引用。

PDF.js text layer、DOCX 排版预览和 bbox 高亮仍是后续增强，不能按已实现能力对外承诺。

### 右侧问答

右侧应显示：

- 当前资料库。
- 问题输入框。
- 回答正文。
- 引用卡片：文件名、页码/段落、短 quote。
- 风险提示：材料不足、引用不足、低置信度。

点击引用时：

1. 调用 `reader.openFile(fileId)`。
2. 调用 `reader.goToLocator(locator)`。
3. 调用 `reader.highlight(locator)`。

## 权限和安全

法律文件通常敏感，第一版必须做到：

- 文件下载和 display 访问都走鉴权 API，不暴露静态目录直链。
- 向量检索必须按 `collection_id` 和用户权限过滤。
- 问答历史只对有权限用户可见。
- 上传文件限制大小、扩展名、MIME 类型。
- 解析任务运行在受限目录，不执行文件内宏。
- 日志不打印完整合同正文、密钥、隐私字段。
- AI prompt 和 retrieval snapshot 只保存必要信息；如保存完整上下文，需要在 metadata 标记敏感等级。

## 任务和运行

新增 job type：

```text
legal-document-index
legal-document-reindex
legal-document-delete-index
```

worker 行为：

- 上传后异步索引。
- 文件 hash 相同则跳过重复索引。
- parser 失败时 status=`failed`，保留错误信息。
- embedding 失败时可重试。
- 删除文件时清理 chunks、display copy、原始文件。

## 测试计划

新增测试：

```text
tests/legal-document-parser-service.test.js
tests/legal-document-index-service.test.js
tests/legal-document-retrieval-service.test.js
tests/legal-qa-service.test.js
tests/legal-citation-service.test.js
tests/legal-reader-locator.test.js
tests/legal-document-routes.test.js
```

重点覆盖：

- PDF/DOCX/TXT 解析输出统一结构。
- chunk 必须带 locator。
- collection 权限过滤不能串库。
- 问答无引用时被拒绝或降级为“未找到依据”。
- AI 引用了未检索 chunk 时被过滤。
- 点击 citation 能得到 reader locator。
- 上传失败、解析失败、embedding 失败状态正确。

测试不得依赖真实数据库、真实网络或真实 AI；使用 mock store、mock parser、mock embedding、mock model。

## 分阶段开发计划

### Phase 1：设计和存储

- 新增法律模块目录和 store/service 边界。
- 新增 SQL migration：`legal_collections`、`legal_files`、`legal_documents`、`legal_chunks`、`legal_qa_sessions`、`legal_qa_messages`。
- 新增基础 API：collection、file list、file status。
- 单元测试覆盖 store/service 输入输出。

### Phase 2：文件上传和索引

- 支持 PDF/TXT/DOCX 上传。
- 接入解析服务。
- 生成 chunk 和 locator。
- 调用现有 embedding provider。
- 写入 `legal_chunks`。
- 文件状态展示为 uploaded/indexing/indexed/failed。

### Phase 3：问答和引用

- 实现法律资料库内检索。
- 实现法律 QA prompt 和结构化输出。
- 实现 citation 校验。
- 保存问答历史和 retrieval snapshot。
- 回答中展示引用卡片。

### Phase 4：左侧阅读器

- 接入 PDF.js。
- 实现 PDF 页码跳转和 quote 高亮。
- 接入 TXT/Markdown 阅读器。
- DOCX 第一版可用 HTML 阅读副本或 docx-preview。
- 点击引用联动左侧阅读器。

### Phase 5：质量和增强

- 增加条款号感知切片。
- 增加混合检索和 rerank。
- 增加 Word 转 PDF 阅读副本。
- 增加 OCR/Docling/Tika 兜底策略。
- 增加导出问答报告。

## 验收标准

- [ ] 用户能创建法律资料库并上传 PDF、TXT、DOCX。
- [ ] 上传文件能异步解析并生成向量索引。
- [ ] 用户能基于一个资料库提问。
- [ ] 回答包含可点击引用。
- [ ] 点击 PDF 引用后左侧跳转到对应页并高亮引用文本。
- [ ] 未找到依据的问题不会编造答案。
- [ ] 不同资料库之间检索结果隔离。
- [ ] 单元测试覆盖解析、索引、检索、引用校验和阅读定位。
- [ ] `npm run check` 通过。

## 待确认问题

- 法律资料库是否需要按“项目/客户/案件”做更细权限模型。
- Word 文件是否必须页码级定位；如果必须，需要第一版就引入 DOCX 转 PDF。
- 是否需要 OCR 扫描件支持；如果需要，应明确是否允许引入 Docling/OCR 的 Python 运行依赖。
- 是否需要外部法律法规检索；如果需要，必须和“仅基于上传材料回答”模式分开，避免引用混淆。
- 是否需要问答导出 PDF 或邮件发送。
