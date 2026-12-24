"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createProspectusPdfExtractionService,
  resolveProspectusLanguageExpectation,
  selectBestTextLayerPages
} = require("../industry-prospectus/prospectus-pdf-extraction-service.js");
const {
  inspectProspectusPageText,
  buildProspectusOcrBatches,
  planProspectusDoclingRouting,
  selectProspectusDoclingTargetPages
} = require("../industry-prospectus/prospectus-page-quality-service.js");

test("prospectus page quality distinguishes unreadable pages from layout-sensitive pages", () => {
  const unreadable = inspectProspectusPageText({ page: 1, text: "English CID text 123" });
  const readable = inspectProspectusPageText({ page: 2, text: "本公司主要提供企业级基础软件产品及服务。".repeat(12) });
  const financial = inspectProspectusPageText({ page: 3, text: "本公司财务收入及现金流表现如下：2024年收入1,234.56万元，增长20%。".repeat(12) });

  assert.equal(unreadable.requiresDocling, true);
  assert.equal(readable.requiresDocling, false);
  assert.equal(financial.textLayerReadable, true);
  assert.equal(financial.layoutSensitive, true);
  assert.equal(financial.tableCandidate, true);
  assert.equal(financial.needsLayoutReview, true);
  assert.equal(financial.requiresDocling, false);
});

test("prospectus page quality accepts sparse Traditional Chinese pages in a readable document", () => {
  const quality = inspectProspectusPageText({
    page: 250,
    text: "本文件為草擬本。其所載資料並不完整及可作更改。閱讀本文件有關資料時，必須一併細閱警告一節。"
  }, { documentChineseReadable: true });

  assert.equal(quality.textChars < 80, true);
  assert.equal(quality.textLayerReadable, true);
  assert.equal(quality.requiresDocling, false);
});

test("prospectus text layer selection prefers readable Chinese from PDFium", () => {
  const selected = selectBestTextLayerPages([
    { ok: true, engine: "pdf-parse", pageCount: 2, pages: [{ page: 1, text: "Infrawaves 123" }, { page: 2, text: "English CID placeholders" }] },
    { ok: true, engine: "pypdfium2", pageCount: 2, pages: [chinesePage(1), chinesePage(2)] }
  ]);

  assert.equal(selected.ok, true);
  assert.equal(selected.engine, "pypdfium2");
  assert.equal(selected.pages.every((page) => page.extractionEngine === "pypdfium2"), true);
  assert.match(selected.pages[0].text, /本公司提供/);
});

test("prospectus OCR batches preserve contiguous page ranges", () => {
  assert.deepEqual(buildProspectusOcrBatches([1, 2, 3, 7, 8, 11], 2).map((batch) => [batch.startPage, batch.endPage]), [
    [1, 2],
    [3, 3],
    [7, 8],
    [11, 11]
  ]);
});

test("prospectus Docling routing keeps unreadable pages and bounds table work", () => {
  const quality = [
    { page: 1, textLayerReadable: false, tableCandidate: false, numericRatio: 0 },
    ...Array.from({ length: 80 }, (_, index) => ({
      page: index + 20,
      textLayerReadable: true,
      tableCandidate: true,
      numericRatio: (index + 1) / 100
    }))
  ];
  const targets = selectProspectusDoclingTargetPages(quality, { maxTablePages: 12 });

  assert.equal(targets.includes(1), true);
  assert.equal(targets.length, 13);
  assert.equal(targets.includes(99), true);
  assert.equal(targets.includes(20), false);
});

test("prospectus Docling routing does not OCR readable tables by default", () => {
  const targets = selectProspectusDoclingTargetPages([
    { page: 20, textLayerReadable: true, tableCandidate: true, numericRatio: 0.4 },
    { page: 21, textLayerReadable: false, tableCandidate: false, numericRatio: 0 }
  ]);

  assert.deepEqual(targets, [21]);
});

test("prospectus Docling routing skips textless trailing covers after a readable long filing", () => {
  const qualities = [
    ...Array.from({ length: 19 }, (_, index) => inspectProspectusPageText(chinesePage(index + 1), { documentChineseReadable: true })),
    inspectProspectusPageText({ page: 20, text: "" }, { documentChineseReadable: true })
  ];

  const routing = planProspectusDoclingRouting(qualities);

  assert.deepEqual(routing.targetPages, []);
  assert.deepEqual(routing.skippedTrailingPages, [20]);
});

test("prospectus Docling routing skips a short bilingual trailing cover", () => {
  const qualities = [
    ...Array.from({ length: 19 }, (_, index) => inspectProspectusPageText(englishPage(index + 1), {
      expectsChinese: false
    })),
    inspectProspectusPageText({
      page: 20,
      text: "中際旭創股份有限公司\nZHONGJI INNOLIGHT CO., LTD."
    }, { expectsChinese: false })
  ];

  const routing = planProspectusDoclingRouting(qualities);

  assert.deepEqual(routing.targetPages, []);
  assert.deepEqual(routing.skippedTrailingPages, [20]);
});

test("prospectus Docling routing keeps a textless interior page while skipping the trailing cover", () => {
  const qualities = Array.from({ length: 20 }, (_, index) => inspectProspectusPageText(
    { page: index + 1, text: [10, 20].includes(index + 1) ? "" : chinesePage(index + 1).text },
    { documentChineseReadable: true }
  ));

  const routing = planProspectusDoclingRouting(qualities);

  assert.deepEqual(routing.targetPages, [10]);
  assert.deepEqual(routing.skippedTrailingPages, [20]);
});

test("prospectus Docling routing keeps a textless last page in a short document", () => {
  const qualities = [
    ...Array.from({ length: 11 }, (_, index) => inspectProspectusPageText(chinesePage(index + 1), { documentChineseReadable: true })),
    inspectProspectusPageText({ page: 12, text: "" }, { documentChineseReadable: true })
  ];

  const routing = planProspectusDoclingRouting(qualities);

  assert.deepEqual(routing.targetPages, [12]);
  assert.deepEqual(routing.skippedTrailingPages, []);
});

test("prospectus PDF extraction OCRs only targeted batches and reports checkpoints", async () => {
  const calls = [];
  const progress = [];
  const checkpointStore = createMemoryCheckpointStore();
  const service = createProspectusPdfExtractionService({
    pdfTextExtractor: async () => ({
      ok: true,
      engine: "pdf-parse",
      pageCount: 4,
      pages: [
        chinesePage(1),
        { page: 2, text: "English CID placeholders" },
        { page: 3, text: "" },
        chinesePage(4)
      ]
    }),
    pdfiumTextExtractor: async () => ({ ok: false, error: "not available in unit test" }),
    doclingLoader: {
      load: async (_inputPath, options) => {
        calls.push(options);
        return {
          ok: true,
          pages: Array.from({ length: options.pageRange[1] - options.pageRange[0] + 1 }, (_, index) => ({
            page: options.pageRange[0] + index,
            text: `OCR繁體中文第${options.pageRange[0] + index}頁`.repeat(30)
          }))
        };
      }
    },
    checkpointStore,
    batchSize: 2,
    concurrency: 2
  });

  const result = await service.extractPdf({ buffer: Buffer.from("pdf-one"), stagedPath: "/tmp/filing.pdf" }, {
    reportProgress: (value) => progress.push(value)
  });

  assert.equal(result.ok, true);
  assert.equal(result.pageCount, 4);
  assert.deepEqual(calls.map((call) => call.pageRange), [[2, 3]]);
  assert.equal(calls[0].forceFullPageOcr, true);
  assert.equal(calls[0].generatePictureImages, false);
  assert.match(result.pages[1].text, /OCR繁體中文/);
  assert.equal(result.ocr.targetPages, 2);
  assert.equal(checkpointStore.writes.length, 1);
  assert.match(progress.at(-1).message, /2\/2/);
});

test("prospectus PDF extraction does not invoke Docling for a textless trailing cover", async () => {
  const calls = [];
  const progress = [];
  const pages = [
    ...Array.from({ length: 19 }, (_, index) => chinesePage(index + 1)),
    { page: 20, text: "" }
  ];
  const service = createProspectusPdfExtractionService({
    pdfTextExtractor: async () => ({ ok: true, engine: "pdf-parse", pageCount: pages.length, pages }),
    pdfiumTextExtractor: async () => ({ ok: false, error: "not available in unit test" }),
    doclingLoader: { load: async (...args) => calls.push(args) },
    checkpointStore: createMemoryCheckpointStore()
  });

  const result = await service.extractPdf({ buffer: Buffer.from("pdf-cover"), stagedPath: "/tmp/filing.pdf" }, {
    reportProgress: (value) => progress.push(value)
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "pdf-parse");
  assert.equal(result.pages[19].text, "");
  assert.deepEqual(result.ocr.skippedTrailingPages, [20]);
  assert.equal(result.ocr.targetPages, 0);
  assert.equal(calls.length, 0);
  assert.equal(progress.at(-1).monitor.activity, "ocr_routing");
  assert.equal(progress.at(-1).monitor.skippedPageRanges, "20");
  assert.match(progress.at(-1).detail, /跳过无实质内容尾页 1 页；需 Docling 0 页/u);
});

test("prospectus PDF extraction auto-detects a readable English filing without OCR", async () => {
  const calls = [];
  const pages = [
    ...Array.from({ length: 19 }, (_, index) => englishPage(index + 1)),
    { page: 20, text: "中際旭創股份有限公司\nZHONGJI INNOLIGHT CO., LTD." }
  ];
  const service = createProspectusPdfExtractionService({
    pdfTextExtractor: async () => ({ ok: true, engine: "pdf-parse", pageCount: pages.length, pages }),
    pdfiumTextExtractor: async () => ({ ok: false, error: "not available in unit test" }),
    doclingLoader: { load: async (...args) => calls.push(args) },
    checkpointStore: createMemoryCheckpointStore()
  });

  const result = await service.extractPdf({
    buffer: Buffer.from("english-prospectus"),
    stagedPath: "/tmp/english-prospectus.pdf"
  });

  assert.equal(result.ok, true);
  assert.equal(result.language.detected, "en");
  assert.equal(result.language.expectsChinese, false);
  assert.equal(result.ocr.targetPages, 0);
  assert.deepEqual(result.ocr.skippedTrailingPages, [20]);
  assert.equal(calls.length, 0);
});

test("prospectus language expectation keeps unreadable documents on the OCR path", () => {
  assert.equal(resolveProspectusLanguageExpectation(null, {
    textChars: 120000,
    cjkRatio: 0.003,
    latinRatio: 0.72
  }), false);
  assert.equal(resolveProspectusLanguageExpectation(null, {
    textChars: 0,
    cjkRatio: 0,
    latinRatio: 0
  }), true);
  assert.equal(resolveProspectusLanguageExpectation(true, {
    textChars: 120000,
    cjkRatio: 0.003,
    latinRatio: 0.72
  }), true);
});

test("prospectus PDF extraction resumes from the last successful batch", async () => {
  const calls = [];
  let failSecondBatch = true;
  const checkpointStore = createMemoryCheckpointStore();
  const service = createProspectusPdfExtractionService({
    pdfTextExtractor: async () => ({
      ok: true,
      engine: "pdf-parse",
      pageCount: 4,
      pages: Array.from({ length: 4 }, (_, index) => ({ page: index + 1, text: "CID" }))
    }),
    pdfiumTextExtractor: async () => ({ ok: false, error: "not available in unit test" }),
    doclingLoader: {
      load: async (_inputPath, options) => {
        calls.push(options.pageRange);
        if (options.pageRange[0] === 3 && failSecondBatch) return { ok: false, error: "worker stopped" };
        return {
          ok: true,
          pages: Array.from({ length: 2 }, (_, index) => ({
            page: options.pageRange[0] + index,
            text: `恢復後中文頁面${options.pageRange[0] + index}`.repeat(30)
          }))
        };
      }
    },
    checkpointStore,
    batchSize: 2,
    concurrency: 1,
    retryPolicy: { maxAttempts: 1 }
  });

  const first = await service.extractPdf({ buffer: Buffer.from("pdf-resume"), stagedPath: "/tmp/filing.pdf" });
  assert.equal(first.ok, false);
  assert.deepEqual(calls, [[1, 2], [3, 4]]);
  assert.equal(checkpointStore.writes.length, 1);

  failSecondBatch = false;
  calls.length = 0;
  const resumed = await service.extractPdf({ buffer: Buffer.from("pdf-resume"), stagedPath: "/tmp/filing.pdf" });
  assert.equal(resumed.ok, true);
  assert.deepEqual(calls, [[3, 4]]);
  assert.equal(resumed.ocr.reusedPages, 2);
});

function chinesePage(page) {
  return { page, text: "本公司提供企业级基础软件产品及专业服务。".repeat(12) };
}

function englishPage(page) {
  return {
    page,
    text: "The Company develops high-speed optical modules and serves global cloud infrastructure customers. ".repeat(12)
  };
}

function createMemoryCheckpointStore() {
  const values = new Map();
  const writes = [];
  return {
    writes,
    async readCheckpoint(key) {
      return values.get(key) || null;
    },
    async writeCheckpoint(key, value) {
      const cloned = JSON.parse(JSON.stringify(value));
      values.set(key, cloned);
      writes.push(cloned);
      return `memory://${key}`;
    },
    getCheckpointRef(key) {
      return `memory://${key}`;
    }
  };
}
