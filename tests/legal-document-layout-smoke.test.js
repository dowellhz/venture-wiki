"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("legal document layout smoke accepts fixed input and scrollable answer", async () => {
  const { evaluateLegalLayoutSnapshot } = await import("../scripts/smoke-legal-document-layout.mjs");
  const result = evaluateLegalLayoutSnapshot({
    legalViewVisible: true,
    qaPanelFound: true,
    readerPanelFound: true,
    questionFormFound: true,
    textareaVisible: true,
    submitVisible: true,
    formVisibleInPanel: true,
    formLayoutStableDuringLoading: true,
    formLayoutShiftPx: 0,
    submitTextOverflows: false,
    answerHasHeight: true,
    answerOverflows: true,
    answerCanScroll: true,
    pageScrolledDuringAnswerScroll: false,
    qaWidthRatio: 0.7
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("legal document layout smoke rejects hidden input and non-scrollable overflow", async () => {
  const { evaluateLegalLayoutSnapshot } = await import("../scripts/smoke-legal-document-layout.mjs");
  const result = evaluateLegalLayoutSnapshot({
    legalViewVisible: true,
    qaPanelFound: true,
    readerPanelFound: true,
    questionFormFound: true,
    textareaVisible: false,
    submitVisible: true,
    formVisibleInPanel: false,
    formLayoutStableDuringLoading: false,
    formLayoutShiftPx: 42,
    submitTextOverflows: true,
    answerHasHeight: true,
    answerOverflows: true,
    answerCanScroll: false,
    pageScrolledDuringAnswerScroll: true,
    qaWidthRatio: 0.5
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /textarea is not visible/);
  assert.match(result.failures.join("\n"), /cannot scroll/);
  assert.match(result.failures.join("\n"), /outside the QA panel/);
  assert.match(result.failures.join("\n"), /layout shifts during loading/);
  assert.match(result.failures.join("\n"), /loading text overflows/);
  assert.match(result.failures.join("\n"), /QA width ratio/);
});

test("legal document preview smoke accepts visible loaded file preview", async () => {
  const { evaluateLegalPreviewSnapshot } = await import("../scripts/smoke-legal-document-preview.mjs");
  const result = evaluateLegalPreviewSnapshot({
    beforeClick: {
      readerPanelFound: true,
      fileItemCount: 2
    },
    citationPreview: {
      citationCount: 1,
      readerFound: true,
      visibleLineNumberCount: 0,
      previewFontPx: 14,
      contentOverflowsPanel: false
    },
    afterClick: {
      readerFound: true,
      previewHasContent: true,
      panelVisibleFromTop: true,
      previewViewportUsable: true
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("legal document preview smoke rejects file preview hidden above viewport", async () => {
  const { evaluateLegalPreviewSnapshot } = await import("../scripts/smoke-legal-document-preview.mjs");
  const result = evaluateLegalPreviewSnapshot({
    beforeClick: {
      readerPanelFound: true,
      fileItemCount: 1
    },
    afterClick: {
      readerFound: true,
      previewHasContent: true,
      panelVisibleFromTop: false,
      previewViewportUsable: true
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /not brought back into view/);
});

test("legal document preview smoke rejects visible line numbers in citation preview", async () => {
  const { evaluateLegalPreviewSnapshot } = await import("../scripts/smoke-legal-document-preview.mjs");
  const result = evaluateLegalPreviewSnapshot({
    beforeClick: {
      readerPanelFound: true,
      fileItemCount: 1
    },
    citationPreview: {
      citationCount: 1,
      readerFound: true,
      visibleLineNumberCount: 3,
      previewFontPx: 14,
      contentOverflowsPanel: false
    },
    afterClick: {
      readerFound: true,
      previewHasContent: true,
      panelVisibleFromTop: true,
      previewViewportUsable: true
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /still shows line numbers/);
});

test("legal document preview smoke rejects content overflowing the preview panel", async () => {
  const { evaluateLegalPreviewSnapshot } = await import("../scripts/smoke-legal-document-preview.mjs");
  const result = evaluateLegalPreviewSnapshot({
    beforeClick: {
      readerPanelFound: true,
      fileItemCount: 1
    },
    citationPreview: {
      citationCount: 1,
      readerFound: true,
      visibleLineNumberCount: 0,
      previewFontPx: 14,
      contentOverflowsPanel: true
    },
    afterClick: {
      readerFound: true,
      previewHasContent: true,
      panelVisibleFromTop: true,
      previewViewportUsable: true
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /overflows the preview panel/);
});

test("legal document preview smoke rejects unreadably small citation text", async () => {
  const { evaluateLegalPreviewSnapshot } = await import("../scripts/smoke-legal-document-preview.mjs");
  const result = evaluateLegalPreviewSnapshot({
    beforeClick: {
      readerPanelFound: true,
      fileItemCount: 1
    },
    citationPreview: {
      citationCount: 1,
      readerFound: true,
      visibleLineNumberCount: 0,
      previewFontPx: 12,
      contentOverflowsPanel: false
    },
    afterClick: {
      readerFound: true,
      previewHasContent: true,
      panelVisibleFromTop: true,
      previewViewportUsable: true
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /outside 14-16px/);
});
