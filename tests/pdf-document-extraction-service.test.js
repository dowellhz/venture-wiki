const test = require("node:test");
const assert = require("node:assert/strict");
const {
  extractPdfDocument,
  mergePdfTextPages
} = require("../ingest/material/pdf-document-extraction-service.js");

test("PDF document extraction merges OCR pages without dropping readable text pages", () => {
  const pages = mergePdfTextPages([
    { page: 1, text: "可读取的第一页文本层" },
    { page: 2, text: "示例创投" },
    { page: 3, text: "可读取的第三页文本层" }
  ], [
    { page: 2, text: "第二页图片 OCR 正文" }
  ], 3);

  assert.deepEqual(pages, [
    { page: 1, text: "可读取的第一页文本层" },
    { page: 2, text: "第二页图片 OCR 正文" },
    { page: 3, text: "可读取的第三页文本层" }
  ]);
});

test("PDF document extraction supports pageNumber and missing page arrays", () => {
  assert.deepEqual(mergePdfTextPages(null, [
    { pageNumber: 2, text: " 第二页 OCR " }
  ], 3), [
    { page: 1, text: "" },
    { page: 2, text: "第二页 OCR" },
    { page: 3, text: "" }
  ]);
});

test("PDF document extraction falls back to injected PDFium text", async () => {
  const result = await extractPdfDocument({
    ...baseDependencies(),
    pdfTextExtractor: async () => ({ ok: false, error: "text layer failed" }),
    doclingLoader: {
      load: async () => ({ ok: false, error: "docling failed" })
    },
    pdfOcrExtractor: {
      extractPdf: async () => ({ ok: false, error: "ocr failed" })
    },
    pdfiumTextExtractor: async (inputPath, options) => {
      assert.equal(inputPath, "/tmp/input.pdf");
      assert.equal(options.pythonPath, "/tmp/python");
      return {
        ok: true,
        markdown: "PDFium 恢复的正文",
        engine: "pypdfium2"
      };
    }
  });

  assert.equal(result.engine, "pypdfium2");
  assert.equal(result.markdown, "PDFium 恢复的正文");
});

test("PDF document extraction retains partial Docling output after later fallbacks fail", async () => {
  const result = await extractPdfDocument({
    ...baseDependencies(),
    pdfTextExtractor: async () => ({
      ok: true,
      markdown: "水印",
      engine: "pdf-parse",
      pageCount: 2,
      pages: [{ page: 1, text: "水印" }]
    }),
    doclingLoader: {
      load: async () => ({
        ok: true,
        markdown: "部分 Docling 正文",
        engine: "docling",
        pages: []
      })
    },
    pdfTextQualityInspector: () => ({
      ok: false,
      requiresOcr: true,
      reason: "文本层不足",
      targetPages: [1, 2]
    }),
    pdfOcrExtractor: {
      extractPdf: async () => ({ ok: false, error: "ocr failed" })
    },
    pdfiumTextExtractor: async () => ({ ok: false, error: "pdfium failed" })
  });

  assert.equal(result.engine, "docling");
  assert.equal(result.markdown, "部分 Docling 正文");
});

test("PDF document extraction reports every exhausted fallback", async () => {
  await assert.rejects(() => extractPdfDocument({
    ...baseDependencies(),
    pdfTextExtractor: async () => ({ ok: false, error: "node failed" }),
    doclingLoader: {
      load: async () => ({ ok: false, error: "docling failed" })
    },
    pdfOcrExtractor: {
      extractPdf: async () => ({ ok: false, error: "ocr failed" })
    },
    pdfiumTextExtractor: async () => ({ ok: false, error: "pdfium failed" })
  }), (error) => {
    assert.match(error.message, /Node 文本层 node failed/);
    assert.match(error.message, /OCR ocr failed/);
    assert.match(error.message, /Python 文本层 pdfium failed/);
    assert.match(error.message, /Docling docling failed/);
    return true;
  });
});

function baseDependencies() {
  return {
    filename: "材料.pdf",
    inputPath: "/tmp/input.pdf",
    buffer: Buffer.from("pdf"),
    stagedPath: "/tmp/staged.pdf",
    tempDir: "/tmp/pdf-test",
    pythonPath: "/tmp/python",
    preservePdfPages: true,
    pdfTextQualityInspector: () => ({
      ok: false,
      requiresOcr: true,
      reason: "文本不足",
      targetPages: [1]
    }),
    collectExtractedAssets: async () => [],
    buildSuccess: (filename, markdown, engine, assets, stagedPath, metadata) => ({
      filename,
      markdown,
      engine,
      assets,
      stagedPath,
      metadata
    })
  };
}

test("PDF extraction forwards durable context and preserves interrupted OCR without launching another parser", async () => {
  const context = { jobId: "ocr", checkpoint: async () => ({ ok: true }) };
  const partial = { ok: false, code: "PDF_OCR_CHECKPOINT_UNCONFIRMED", error: "lost lease",
    partialExtraction: { complete: false, pages: [{ page: 1, text: "saved text" }], text: "saved text" } };
  const result = await extractPdfDocument({ ...baseDependencies(), extractionContext: context,
    pdfTextExtractor: async () => ({ ok: false }), doclingLoader: { load: async () => ({ ok: false }) },
    pdfOcrExtractor: { extractPdf: async (_input, actual) => {
      assert.equal(actual.jobId, context.jobId); assert.equal(actual.checkpoint, context.checkpoint); return partial;
    } }, pdfiumTextExtractor: async () => { assert.fail("must not bypass unconfirmed OCR persistence"); }
  });
  assert.equal(result, partial);
});
