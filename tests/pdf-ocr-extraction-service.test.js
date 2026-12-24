const test = require("node:test");
const assert = require("node:assert/strict");
const { stat } = require("node:fs/promises");
const path = require("node:path");
const {
  createLanguageDirectory,
  createPdfOcrExtractionService,
  normalizeOcrText,
  normalizeTargetPages
} = require("../ingest/material/pdf-ocr-extraction-service.js");

test("PDF OCR renders target pages and reuses one local worker", async () => {
  const events = [];
  let parserDestroyed = false;
  let workerTerminated = false;
  let languageCleaned = false;
  const service = createPdfOcrExtractionService({
    createParser: () => ({
      getInfo: async () => ({ total: 2 }),
      getScreenshot: async ({ partial }) => ({
        pages: partial.map((page) => ({
          pageNumber: page,
          data: Buffer.from(`page-${page}`)
        }))
      }),
      destroy: async () => {
        parserDestroyed = true;
      }
    }),
    createOcrWorker: async (langPath) => {
      assert.equal(langPath, "/tmp/test-languages");
      return {
        recognize: async (image) => ({
          data: {
            text: image.toString().endsWith("1")
              ? "蓉 泽 生 物 聚 焦 肿 瘤 免 疫 治 疗。".repeat(8)
              : "本 轮 融 资 用 于 临 床 前 研 发 与 团 队 建 设。".repeat(8)
          }
        }),
        terminate: async () => {
          workerTerminated = true;
        }
      };
    },
    languageDirectoryFactory: async () => ({
      path: "/tmp/test-languages",
      cleanup: async () => {
        languageCleaned = true;
      }
    }),
    renderBatchSize: 1
  });

  const result = await service.extractPdf({
    buffer: Buffer.from("%PDF"),
    filename: "蓉泽生物.pdf",
    targetPages: [1, 2]
  }, {
    onProgress: (event) => events.push(event)
  });

  assert.equal(result.ok, true);
  assert.equal(result.engine, "tesseract.js");
  assert.equal(result.pageCount, 2);
  assert.match(result.markdown, /蓉泽生物聚焦肿瘤免疫治疗/);
  assert.match(result.markdown, /^## Page 2/m);
  assert.equal(events.length, 2);
  assert.equal(parserDestroyed, true);
  assert.equal(workerTerminated, true);
  assert.equal(languageCleaned, true);
});

test("PDF OCR validates page limits and always cleans resources", async () => {
  let parserDestroyed = false;
  const service = createPdfOcrExtractionService({
    createParser: () => ({
      getInfo: async () => ({ total: 81 }),
      destroy: async () => {
        parserDestroyed = true;
      }
    }),
    createOcrWorker: async () => {
      throw new Error("worker should not start");
    },
    languageDirectoryFactory: async () => {
      throw new Error("language data should not load");
    },
    maxPages: 80
  });
  const result = await service.extractPdf({ buffer: Buffer.from("%PDF") });

  assert.equal(result.ok, false);
  assert.match(result.error, /页数超过限制/);
  assert.equal(parserDestroyed, true);
});

test("PDF OCR rejects empty, unreadable and insufficient inputs", async () => {
  const emptyService = createPdfOcrExtractionService();
  assert.match((await emptyService.extractPdf({ buffer: Buffer.alloc(0) })).error, /输入为空/);

  const unreadableService = createPdfOcrExtractionService({
    createParser: () => ({
      getInfo: async () => ({ total: 0 }),
      destroy: async () => {}
    })
  });
  assert.match(
    (await unreadableService.extractPdf({ buffer: Buffer.from("%PDF") })).error,
    /无法读取页数/
  );

  const insufficientService = createPdfOcrExtractionService({
    createParser: () => ({
      getInfo: async () => ({ total: 1 }),
      getScreenshot: async () => ({
        pages: [{ pageNumber: 1, data: Buffer.from("page") }]
      }),
      destroy: async () => {}
    }),
    createOcrWorker: async () => ({
      recognize: async () => ({ data: { text: "示例创投" } }),
      terminate: async () => {}
    }),
    languageDirectoryFactory: async () => ({
      path: "/tmp/test-languages",
      cleanup: async () => {}
    })
  });
  assert.match(
    (await insufficientService.extractPdf({ buffer: Buffer.from("%PDF") })).error,
    /未抽取到足够文本/
  );
});

test("PDF OCR propagates cancellation and normalizes ordinary failures", async () => {
  const failed = createPdfOcrExtractionService({
    createParser: () => ({
      getInfo: async () => {
        throw new Error("broken PDF");
      },
      destroy: async () => {}
    })
  });
  assert.match(
    (await failed.extractPdf({ buffer: Buffer.from("%PDF") })).error,
    /broken PDF/
  );

  let workerStarted = false;
  const cancelled = createPdfOcrExtractionService({
    createParser: () => ({
      getInfo: async () => ({ total: 1 }),
      destroy: async () => {}
    }),
    createOcrWorker: async () => { workerStarted = true; return { terminate: async () => {} }; },
    languageDirectoryFactory: async () => ({
      path: "/tmp/test-languages",
      cleanup: async () => {}
    })
  });
  await assert.rejects(
    cancelled.extractPdf(
      { buffer: Buffer.from("%PDF") },
      { signal: { aborted: true } }
    ),
    /PDF OCR 已取消/
  );
  assert.equal(workerStarted, false);
});

test("PDF OCR local language directory contains bundled Chinese and English data", async () => {
  const languages = await createLanguageDirectory();
  try {
    assert.ok((await stat(path.join(languages.path, "chi_sim.traineddata.gz"))).size > 1000);
    assert.ok((await stat(path.join(languages.path, "eng.traineddata.gz"))).size > 1000);
  } finally {
    await languages.cleanup();
  }
  await assert.rejects(stat(languages.path));
});

test("PDF OCR helpers normalize Chinese spacing and page selections", () => {
  assert.equal(
    normalizeOcrText("执 行 摘 要\n\n本 轮 资 金 800 万 ， 已 锁 定 400 万"),
    "执行摘要\n本轮资金 800 万, 已锁定 400 万"
  );
  assert.deepEqual(normalizeTargetPages([3, 1, 3, 0, 9], 4), [1, 3]);
  assert.deepEqual(normalizeTargetPages([], 3), [1, 2, 3]);
});
