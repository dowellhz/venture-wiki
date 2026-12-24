const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const PDFDocument = require("pdfkit");
const {
  createDocumentExtractionService,
  collectExtractedAssets,
  extractDocxParagraphs,
  textToMarkdown
} = require("../ingest/material/document-extraction-service.js");

test("extractDocxParagraphs reads DOCX XML text and entities", () => {
  const paragraphs = extractDocxParagraphs(`
    <w:document>
      <w:body>
        <w:p><w:r><w:t>EXSTORE De-VIE Round Investment Memo</w:t></w:r></w:p>
        <w:p><w:r><w:t>Date: January 19</w:t></w:r><w:r><w:t xml:space="preserve"> th, 2021</w:t></w:r></w:p>
        <w:p><w:r><w:t>By: Example Author &amp; team</w:t></w:r></w:p>
      </w:body>
    </w:document>
  `);

  assert.deepEqual(paragraphs, [
    "EXSTORE De-VIE Round Investment Memo",
    "Date: January 19 th, 2021",
    "By: Example Author & team"
  ]);
});

test("PDF extraction falls back to Docling when text layer is unavailable", async () => {
  let doclingCalls = 0;
  const service = createDocumentExtractionService({
    pdfTextExtractor: async () => ({ ok: false, error: "node parser unavailable" }),
    doclingLoader: {
      async load() {
        doclingCalls += 1;
        return { ok: true, engine: "docling", markdown: "# PDF Title\n\nDocling markdown content." };
      }
    },
    pythonPath: "/missing/python"
  });

  const result = await service.extractFile({
    filename: "memo.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("%PDF fake content").toString("base64")
  });

  assert.equal(doclingCalls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.engine, "docling");
  assert.match(result.markdown, /Docling markdown content/);
});

test("PDF extraction keeps text layer and runs Docling for figures", async () => {
  let doclingCalls = 0;
  const service = createDocumentExtractionService({
    pdfTextExtractor: async () => ({
      ok: true,
      engine: "pdf-parse",
      markdown: "# PDF Title\n\nThis PDF contains enough legal text to index and answer questions from uploaded materials."
    }),
    doclingLoader: {
      async load() {
        doclingCalls += 1;
        return { ok: false, error: "no figures" };
      }
    },
    pythonPath: "/missing/python"
  });

  const result = await service.extractFile({
    filename: "law.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("%PDF fake content").toString("base64")
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "pdf-parse");
  assert.equal(doclingCalls, 1);
  assert.match(result.markdown, /enough legal text/);
});

test("PDF extraction OCRs an image-only deck whose text layer is only a repeated watermark", async () => {
  let ocrCalls = 0;
  const service = createDocumentExtractionService({
    pdfTextExtractor: async () => ({
      ok: true,
      engine: "pdf-parse",
      markdown: Array.from({ length: 15 }, (_, index) => `## Page ${index + 1}\n\n示例创投`).join("\n\n"),
      pages: Array.from({ length: 15 }, (_, index) => ({ page: index + 1, text: "示例创投" })),
      pageCount: 15
    }),
    doclingLoader: {
      load: async () => ({ ok: false, error: "Docling unavailable" })
    },
    pdfOcrExtractor: {
      async extractPdf(_input, context) {
        ocrCalls += 1;
        context.onProgress?.({ stage: "pdf-ocr", status: "running", message: "OCR" });
        const pages = Array.from({ length: 15 }, (_, index) => ({
          page: index + 1,
          text: index === 1
            ? "蓉泽生物围绕肿瘤免疫治疗研发抗体药物。".repeat(8)
            : "研发与融资材料正文。".repeat(8)
        }));
        return {
          ok: true,
          engine: "tesseract.js",
          pageCount: 15,
          pages,
          markdown: pages.map((page) => `## Page ${page.page}\n\n${page.text}`).join("\n\n")
        };
      }
    }
  });
  const progress = [];
  const result = await service.extractFile({
    filename: "蓉泽生物BP.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("%PDF image deck").toString("base64"),
    onProgress: (event) => progress.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "pdf-parse+tesseract.js");
  assert.match(result.markdown, /蓉泽生物围绕肿瘤免疫治疗/);
  assert.equal(result.pageCount, 15);
  assert.equal(ocrCalls, 1);
  assert.equal(progress.length, 1);
});

test("PDF extraction preserves Docling provenance pages when its text is materially better", async () => {
  const service = createDocumentExtractionService({
    pdfTextExtractor: async () => ({ ok: true, engine: "pdf-parse", markdown: "broken text layer ".repeat(10), pageCount: 2 }),
    doclingLoader: {
      async load() {
        return {
          ok: true,
          engine: "docling",
          markdown: "中文招股书正文".repeat(120),
          pages: [
            { page: 1, text: "第一页中文招股书正文".repeat(40) },
            { page: 2, text: "第二页财务数据与风险".repeat(40) }
          ]
        };
      }
    }
  });

  const result = await service.extractFile({
    filename: "prospectus.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("%PDF fake content").toString("base64"),
    preservePdfPages: true,
    preferDoclingText: true
  });

  assert.equal(result.engine, "docling");
  assert.equal(result.provenancePages, 2);
  assert.match(result.markdown, /^## Page 1/m);
  assert.match(result.markdown, /^## Page 2/m);
});

test("file extraction reads stagedPath when inline base64 is absent", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-extract-test-"));
  const stagedPath = path.join(tempDir, "upload.md");
  await writeFile(stagedPath, "# 行业研究\n\n这是暂存文件正文。", "utf8");
  const service = createDocumentExtractionService();

  try {
    const result = await service.extractFile({
      filename: "upload.md",
      mime: "text/markdown",
      stagedPath
    });

    assert.equal(result.ok, true);
    assert.equal(result.engine, "plain-text");
    assert.equal(result.stagedPath, stagedPath);
    assert.match(result.markdown, /暂存文件正文/);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("document extraction reads a selectable paper PDF", async () => {
  const document = new PDFDocument();
  const chunks = [];
  const pdf = new Promise((resolve, reject) => {
    document.on("data", (chunk) => chunks.push(chunk));
    document.on("end", () => resolve(Buffer.concat(chunks)));
    document.on("error", reject);
  });
  document.fontSize(18).text("Example Wiki Data Cleaning Pipeline");
  const sections = [
    "Source metadata connects records to the original material so readers can verify supporting evidence.",
    "The import step validates document structure and extracts section text into a searchable representation.",
    "The quality review examines contradictions between sources and records how a discrepancy was resolved.",
    "Normalization preserves verified values and records changes in a version that can be reviewed later.",
    "Indexing creates a searchable projection with the source identifier and preserves links to the source.",
    "An operator can review and rerun a failed stage using the recorded inputs of the earlier attempt."
  ];
  document.fontSize(11).text(sections.join("\n\n"));
  document.end();
  const service = createDocumentExtractionService({
    doclingLoader: { load: async () => ({ ok: false, error: "figure extraction is covered separately" }) }
  });
  const result = await service.extractFile({
    filename: "example-wiki-paper.pdf",
    mime: "application/pdf",
    dataBase64: (await pdf).toString("base64")
  });

  assert.equal(result.ok, true);
  assert.match(result.markdown, /(?:data|wiki|clean)/i);
  assert.ok(result.length > 500);
});

test("document extraction rejects empty, unreadable and unsupported uploads", async () => {
  const service = createDocumentExtractionService({ doclingLoader: { load: async () => ({ ok: false, error: "unsupported" }) } });
  assert.match((await service.extractFile({ filename: "empty.txt", dataBase64: "" })).error, /文件内容为空/);
  assert.match((await service.extractFile({ filename: "missing.txt", stagedPath: "/missing/upload.txt" })).error, /文件读取失败/);
  assert.match((await service.extractFile({ filename: "payload.bin", stagedPath: "/fixtures/payload.bin", dataBase64: Buffer.from("binary").toString("base64") })).error, /暂不支持/);
});

test("document extraction handles plain text and preserves markdown", async () => {
  const service = createDocumentExtractionService();
  const markdown = await service.extractFile({
    filename: "../unsafe:name.md",
    mime: "text/markdown",
    stagedPath: "/fixtures/upload.md",
    dataBase64: Buffer.from("# Title\r\n\r\n- item\u0000").toString("base64")
  });
  assert.equal(markdown.ok, true);
  assert.equal(markdown.filename, "unsafe_name.md");
  assert.equal(markdown.markdown, "# Title\n\n- item");
  const csv = await service.extractFile({ filename: "data.csv", stagedPath: "/fixtures/data.csv", dataBase64: Buffer.from("a,b\r\n1,2").toString("base64") });
  assert.equal(csv.markdown, "a,b\n\n1,2");
  const mimeText = await service.extractFile({ filename: "data.unknown", mime: "text/custom", stagedPath: "/fixtures/data", dataBase64: Buffer.from("hello").toString("base64") });
  assert.equal(mimeText.ok, true);
});

test("document extraction uses Docling for supported office documents", async () => {
  const service = createDocumentExtractionService({
    doclingLoader: { load: async () => ({ ok: true, engine: "docling-test", markdown: "# Slides\n\nUseful content" }) }
  });
  for (const [filename, mime] of [["deck.pptx", ""], ["legacy.ppt", "application/vnd.ms-powerpoint"], ["sheet.xlsx", ""], ["page.htm", ""], ["memo.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]]) {
    const result = await service.extractFile({ filename, mime, stagedPath: `/fixtures/${filename}`, dataBase64: Buffer.from("office").toString("base64") });
    assert.equal(result.engine, "docling-test", filename);
  }
});

test("PPTX extraction falls back to native OOXML parsing when Docling is unavailable", async () => {
  const calls = [];
  const service = createDocumentExtractionService({
    doclingLoader: { load: async () => ({ ok: false, error: "Docling Python unavailable" }) },
    pptxFallbackExtractor: async (_buffer, assetsDir) => {
      calls.push(assetsDir);
      return {
        ok: true,
        engine: "pptx-xml-fallback",
        markdown: "# 演示文稿\n\n## 第 1 页\n\n品览科技 Pre-B 轮融资"
      };
    }
  });
  const result = await service.extractFile({
    filename: "品览商业计划书.pptx",
    dataBase64: Buffer.from("pptx").toString("base64")
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "pptx-xml-fallback");
  assert.match(result.markdown, /品览科技 Pre-B 轮融资/);
  assert.equal(calls.length, 1);
});

test("document extraction reports Docling, DOCX and legacy conversion failures", async () => {
  const docx = createDocumentExtractionService({ doclingLoader: { load: async () => ({ ok: false, error: "docling down" }) } });
  assert.match((await docx.extractFile({ filename: "bad.docx", stagedPath: "/fixtures/bad.docx", dataBase64: Buffer.from("not zip").toString("base64") })).error, /docling down|DOCX fallback/);
  const pptx = await docx.extractFile({ filename: "bad.pptx", stagedPath: "/fixtures/bad.pptx", dataBase64: Buffer.from("bad").toString("base64") });
  assert.match(pptx.error, /docling down/);
  const legacy = createDocumentExtractionService({ textutilPath: "/missing/textutil", doclingLoader: { load: async () => ({ ok: false, error: "no docling" }) } });
  assert.match((await legacy.extractFile({ filename: "old.rtf", stagedPath: "/fixtures/old.rtf", dataBase64: Buffer.from("rtf").toString("base64") })).error, /文件解析失败/);
});

test("PDF extraction merges Docling figures and asset metadata into text layer", async () => {
  const service = createDocumentExtractionService({
    pdfTextExtractor: async () => ({ ok: true, engine: "node-text", markdown: "# Report\n\nA sufficiently useful text layer for the uploaded report." }),
    doclingLoader: { load: async (_inputPath, { assetsDir }) => {
      await mkdir(assetsDir, { recursive: true });
      await writeFile(path.join(assetsDir, "chart.png"), Buffer.from("png"));
      return {
        ok: true,
        engine: "docling",
        markdown: "![Chart](assets/chart.png)",
        figures: [{ uri: "assets/chart.png", caption: "Revenue chart", page: 2, selfRef: "#/figures/1" }]
      };
    } }
  });
  const result = await service.extractFile({ filename: "report.pdf", stagedPath: "/fixtures/report.pdf", dataBase64: Buffer.from("pdf").toString("base64") });
  assert.equal(result.engine, "node-text+docling-figures");
  assert.match(result.markdown, /Revenue chart|Chart/);
  assert.equal(result.assets[0].caption, "Chart");
  assert.equal(result.assets[0].page, 2);
  assert.equal(result.assets[0].mime, "image/png");
});

test("PDF extraction returns a structured failure when every engine fails", async () => {
  const service = createDocumentExtractionService({
    pdfTextExtractor: async () => ({ ok: false, error: "node failed" }),
    pdfOcrExtractor: { extractPdf: async () => ({ ok: false, error: "ocr failed" }) },
    pythonPath: "/missing/python",
    doclingLoader: { load: async () => ({ ok: false, error: "docling failed" }) }
  });
  const result = await service.extractFile({ filename: "bad.pdf", stagedPath: "/fixtures/bad.pdf", dataBase64: Buffer.from("pdf").toString("base64") });
  assert.match(result.error, /Node 文本层 node failed/);
  assert.match(result.error, /Docling docling failed/);
});

test("document extraction helpers normalize text, XML and recursive assets", async () => {
  assert.equal(textToMarkdown(" heading  text\r\n\r\n# Header\n- bullet\n1. item\u0000"), "heading text\n\n# Header\n\n- bullet\n\n1. item");
  assert.equal(textToMarkdown(null), "");
  assert.deepEqual(extractDocxParagraphs("<w:p><w:t>&lt;&gt;&quot;&apos;&amp;</w:t><w:tab/><w:br/></w:p>"), ["<>\"'&"]);

  const dir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-assets-"));
  await mkdir(path.join(dir, "nested"));
  await writeFile(path.join(dir, "nested", "image.JPG"), Buffer.from("jpg"));
  await writeFile(path.join(dir, "icon.svg"), Buffer.from("svg"));
  await writeFile(path.join(dir, "ignored.txt"), "ignored");
  try {
    const assets = await collectExtractedAssets(dir);
    assert.deepEqual(assets.map(({ path: assetPath, mime }) => [assetPath, mime]).sort(), [
      ["assets/icon.svg", "image/svg+xml"],
      ["assets/nested/image.JPG", "image/jpeg"]
    ]);
    assert.deepEqual(await collectExtractedAssets(path.join(dir, "missing")), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
