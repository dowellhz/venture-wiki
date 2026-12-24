"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

global.window = global;
require("../frontend/legal-document/legal-document-message-view.js");
require("../frontend/legal-document/legal-document-view.js");

test("legal document view renders collections below reader and QA surfaces", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || "")
  });

  view.render({
    collections: [{ id: "legal_collection_1", name: "投资协议审阅", fileCount: 1, visibility: "private", canManage: true }],
    selectedCollectionId: "legal_collection_1",
    files: [{ id: "legal_file_1", name: "投资协议.pdf", contentType: "application/pdf", jurisdiction: "us", indexingStatus: "pending" }],
    sessions: [{ id: "legal_session_1", title: "转让限制", messageCount: 2 }],
    selectedSessionId: "legal_session_1",
    messages: [
      { role: "user", content: "哪些交易需要通知？", retrievalTrace: {} },
      { id: "legal_msg_answer_1", role: "assistant", answer: "初步判断：需要审查交易限制。\n\n需要通知的交易主要包括以下情况： 1. U.S. person进行notifiable transaction。 2. 交易完成后需要通知财政部。 3. 发现重大遗漏后应立即通知。\n\n主要依据如下：\n\nL1. covered transaction\n\nL2. prohibited transaction", retrievalTrace: { status: "no_index", strategy: "vector+keyword", indexedFileCount: 1, pendingFileCount: 1, failedFileCount: 0, candidateChunkCount: 4, hitCount: 2, vectorSearchStatus: "searched", vectorIndexedChunkCount: 4, vectorEmbeddingDim: 1024 } }
    ]
  });

  assert.match(root.innerHTML, /法律资料库/);
  assert.match(root.innerHTML, /投资协议审阅/);
  assert.match(root.innerHTML, /投资协议\.pdf/);
  assert.match(root.innerHTML, /data-legal-delete-file="legal_file_1"/);
  assert.match(root.innerHTML, />删除<\/button>/);
  assert.match(root.innerHTML, /legal-focus-row/);
  assert.match(root.innerHTML, /legal-management-row/);
  assert.match(root.innerHTML, /美国法律/);
  assert.doesNotMatch(root.innerHTML, /data-legal-session/);
  assert.doesNotMatch(root.innerHTML, /legal-session-list/);
  assert.match(root.innerHTML, /法律问答/);
  assert.match(root.innerHTML, /data-legal-clear-session="1"/);
  assert.match(root.innerHTML, />清空<\/button>/);
  assert.doesNotMatch(root.innerHTML, /回答必须基于已上传材料和可校验引用/);
  assert.match(root.innerHTML, /select name="answerMode"/);
  assert.match(root.innerHTML, /根据文件/);
  assert.match(root.innerHTML, /增加常识/);
  assert.doesNotMatch(root.innerHTML, /文件\+联网/);
  assert.match(root.innerHTML, /legal-upload-target/);
  assert.match(root.innerHTML, /资料库：投资协议审阅/);
  assert.doesNotMatch(root.innerHTML, /select name="jurisdiction"/);
  assert.match(root.innerHTML, /legal-current-answer legal-message-list/);
  assert.match(root.innerHTML, /legal-chat-message legal-chat-message-assistant/);
  assert.match(root.innerHTML, /legal-answer-actions/);
  assert.match(root.innerHTML, /data-legal-export-pdf="legal_msg_answer_1"/);
  assert.match(root.innerHTML, /aria-label="下载本条问答 PDF"/);
  assert.match(root.innerHTML, /legal-pdf-icon/);
  assert.match(root.innerHTML, />PDF<\/text>/);
  assert.doesNotMatch(root.innerHTML, /legal-message-heading[\s\S]{0,200}下载 PDF/);
  assert.match(root.innerHTML, /legal-message-content/);
  assert.match(root.innerHTML, /legal-evidence-line/);
  assert.match(root.innerHTML, /初步判断/);
  assert.match(root.innerHTML, /<li>U\.S\. person进行notifiable transaction。<\/li>/);
  assert.match(root.innerHTML, /<li>交易完成后需要通知财政部。<\/li>/);
  assert.match(root.innerHTML, /索引未完成/);
  assert.doesNotMatch(root.innerHTML, /unknown/);
  assert.match(root.innerHTML, /vector\+keyword/);
  assert.match(root.innerHTML, /候选块 4 · 命中 2/);
  assert.match(root.innerHTML, /已向量化 4 块 · 维度 1024/);
  assert.ok(root.innerHTML.indexOf("legal-reader-panel") < root.innerHTML.indexOf("legal-qa-panel"));
  assert.ok(root.innerHTML.indexOf("legal-qa-panel") < root.innerHTML.indexOf("legal-library-panel"));
  assert.ok(root.innerHTML.indexOf("legal-library-panel") < root.innerHTML.indexOf("legal-file-panel"));
});

test("legal document view renders management controls only for collection managers", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || "")
  });

  view.render({
    collections: [{ id: "shared_1", name: "团队资料", fileCount: 1, visibility: "shared", canManage: false }],
    selectedCollectionId: "shared_1",
    files: [{ id: "file_1", name: "规则.pdf" }]
  });
  assert.match(root.innerHTML, /共享资料库：文件由创建者或管理员维护/);
  assert.doesNotMatch(root.innerHTML, /data-legal-add-file/);
  assert.doesNotMatch(root.innerHTML, /data-legal-delete-file/);
  assert.match(root.innerHTML, /团队共享/);

  view.render({
    collections: [{ id: "shared_1", name: "团队资料", fileCount: 1, visibility: "shared", canManage: true }],
    selectedCollectionId: "shared_1",
    files: [{ id: "file_1", name: "规则.pdf" }]
  });
  assert.match(root.innerHTML, /data-legal-visibility="shared_1" checked/);
  assert.match(root.innerHTML, /data-legal-add-file/);
  assert.match(root.innerHTML, /data-legal-delete-file="file_1"/);
});

test("legal document question form keeps stable columns while loading", () => {
  const styles = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  const formRule = styles.match(/\.legal-question-form\s*\{\n\s*grid-template-columns: 96px minmax\(0, 1fr\) 76px;([\s\S]*?)\n\}/)?.[0] || "";
  const buttonRule = styles.match(/\.legal-question-form \.primary-button\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  assert.match(formRule, /grid-template-columns:\s*96px minmax\(0,\s*1fr\) 76px/);
  assert.match(buttonRule, /width:\s*76px/);
  assert.doesNotMatch(buttonRule, /width:\s*auto/);
});

test("legal document view renders assistant answers as markdown and shows asking state", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || ""),
    markdownRenderer: {
      renderMarkdownDocument: (text) => `<h2>标题</h2><ol><li>${text.includes("1. 第一项") ? "第一项" : "missing"}</li></ol>`
    }
  });

  view.render({
    collections: [{ id: "legal_collection_1", name: "美国法律", fileCount: 1 }],
    selectedCollectionId: "legal_collection_1",
    messages: [{ role: "assistant", answer: "结论如下： 1. 第一项。 2. 第二项。" }],
    asking: true
  });

  assert.match(root.innerHTML, /legal-markdown-body/);
  assert.match(root.innerHTML, /<h2>标题<\/h2>/);
  assert.match(root.innerHTML, /<li>第一项<\/li>/);
  assert.match(root.innerHTML, /正在检索法律材料并生成回答/);
  assert.match(root.innerHTML, /查询中/);
  assert.match(root.innerHTML, /textarea name="question" rows="1" disabled/);
});

test("legal document view renders full session history in the scroll area", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || "")
  });

  view.render({
    collections: [{ id: "legal_collection_1", name: "美国法律", fileCount: 1 }],
    selectedCollectionId: "legal_collection_1",
    messages: [
      { role: "user", content: "旧问题" },
      { role: "assistant", answer: "旧回答" },
      { role: "user", content: "当前问题" },
      { role: "assistant", answer: "当前回答" }
    ]
  });

  assert.match(root.innerHTML, /当前问题/);
  assert.match(root.innerHTML, /当前回答/);
  assert.match(root.innerHTML, /旧问题/);
  assert.match(root.innerHTML, /旧回答/);
  assert.match(root.innerHTML, /aria-label="法律问答历史"/);
  assert.ok(root.innerHTML.indexOf("旧问题") < root.innerHTML.indexOf("当前问题"));
});

test("legal document view normalizes stored model citation placeholders", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || "")
  });

  view.render({
    collections: [{ id: "legal_collection_1", name: "美国法律", fileCount: 1 }],
    selectedCollectionId: "legal_collection_1",
    messages: [{
      role: "assistant",
      answer: "需要通知[CITATION:L1]，未展示引用删除[CITATION:L9]。",
      citations: [{ id: "L1", fileId: "file_1", title: "31 CFR.pdf" }]
    }]
  });

  assert.match(root.innerHTML, /需要通知\[L1\]/);
  assert.doesNotMatch(root.innerHTML, /CITATION/);
  assert.doesNotMatch(root.innerHTML, /\[L9\]/);
});

test("legal document view renders pdf original preview for selected pdf files", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || "")
  });

  view.render({
    collections: [{ id: "legal_collection_1", name: "美国法律", fileCount: 1 }],
    selectedCollectionId: "legal_collection_1",
    readerFile: { id: "legal_file_1", name: "31 CFR.pdf", contentType: "application/pdf" },
    readerText: "extracted text"
  });

  assert.match(root.innerHTML, /legal-reader-pdf/);
  assert.match(root.innerHTML, /legal-pdf-frame/);
  assert.match(root.innerHTML, /\/api\/legal\/files\/legal_file_1\/original/);
});

test("legal document view renders compact text preview without visible line numbers", () => {
  const root = { innerHTML: "" };
  const view = global.WikiLegalDocumentView.create({
    query: (selector) => selector === "#legalDocumentView" ? root : null,
    escapeHtml: (value) => String(value || "")
  });

  view.render({
    collections: [{ id: "legal_collection_1", name: "美国法律", fileCount: 1 }],
    selectedCollectionId: "legal_collection_1",
    readerFile: { id: "legal_file_1", name: "31 CFR.txt", contentType: "text/plain" },
    readerText: "第一行\n第二行",
    activeCitation: { id: "L1", lineStart: 2, lineEnd: 2 }
  });

  assert.match(root.innerHTML, /id="legal-line-1"/);
  assert.match(root.innerHTML, /id="legal-line-2" class="active"/);
  assert.doesNotMatch(root.innerHTML, /<b>1<\/b>/);
  assert.doesNotMatch(root.innerHTML, /<b>2<\/b>/);
});
