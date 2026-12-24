const test = require("node:test");
const assert = require("node:assert/strict");
const { createPaperAcquisitionService, isPrivateAddress } = require("../industry-paper/paper-acquisition-service.js");

const PDF = Buffer.from("%PDF-1.4\npaper\n%%EOF");

test("paper acquisition rejects private addresses", async () => {
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("10.0.0.5"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  const service = createPaperAcquisitionService({ resolveHostname: async () => ["127.0.0.1"] });
  const result = await service.acquireUrlPdf({ url: "https://example.com/paper.pdf" });
  assert.equal(result.ok, false);
  assert.match(result.error, /内网/);
});

test("paper acquisition reuses an archived staged PDF without storing a duplicate", async () => {
  let stores = 0;
  const service = createPaperAcquisitionService({
    readUpload: async () => PDF,
    storePdf: async () => {
      stores += 1;
      return { pdfRef: "duplicate.pdf" };
    }
  });
  const result = await service.acquire({
    sourceType: "upload",
    filename: "archived.pdf",
    stagedPath: "/archive/paper.pdf",
    pdfRef: "/archive/paper.pdf"
  });

  assert.equal(result.ok, true);
  assert.equal(result.pdfRef, "/archive/paper.pdf");
  assert.equal(result.stagedPath, "/archive/paper.pdf");
  assert.equal(stores, 0);
});

test("paper acquisition discovers pdf links from html", async () => {
  const calls = [];
  const service = createPaperAcquisitionService({
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "stored.pdf", size: buffer.length }),
    fetcher: async (url) => {
      calls.push(url);
      if (url.endsWith("/paper")) {
        return new Response("<html><a href=\"/paper.pdf\">PDF</a></html>", { headers: { "content-type": "text/html" } });
      }
      return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://example.com/paper" });
  assert.equal(result.ok, true);
  assert.equal(result.pdfRef, "stored.pdf");
  assert.equal(result.sourceType, "discovered_pdf");
  assert.equal(calls.length, 2);
});

test("paper acquisition fails when dns resolution times out", async () => {
  const service = createPaperAcquisitionService({
    timeoutMs: 50,
    resolveHostname: async () => new Promise(() => {}),
    fetcher: async () => {
      throw new Error("fetch should not run before safe dns resolution");
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://example.com/paper.pdf" });
  assert.equal(result.ok, false);
  assert.match(result.error, /域名解析超时/);
});

test("paper acquisition converts arxiv html url to pdf url directly", async () => {
  const calls = [];
  const service = createPaperAcquisitionService({
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "arxiv.pdf", size: buffer.length }),
    fetcher: async (url) => {
      calls.push(url);
      return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://arxiv.org/html/2606.19348v1" });
  assert.equal(result.ok, true);
  assert.equal(result.sourceType, "arxiv");
  assert.equal(calls[0], "https://export.arxiv.org/pdf/2606.19348v1");
});

test("paper acquisition gives arxiv pdf downloads a longer timeout", async () => {
  const calls = [];
  const service = createPaperAcquisitionService({
    timeoutMs: 10,
    arxivTimeoutMs: 100,
    retryDelayMs: 0,
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "arxiv.pdf", size: buffer.length }),
    fetcher: async (url) => {
      calls.push(url);
      await new Promise((resolve) => setTimeout(resolve, 30));
      return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://arxiv.org/abs/1706.03762" });
  assert.equal(result.ok, true);
  assert.equal(result.sourceType, "arxiv");
  assert.equal(calls[0], "https://export.arxiv.org/pdf/1706.03762");
});

test("paper acquisition treats pdf download timeout as idle timeout", async () => {
  const chunks = [Buffer.from("%PDF-"), Buffer.from("1.4\npaper\n"), Buffer.from("%%EOF")];
  const service = createPaperAcquisitionService({
    timeoutMs: 15,
    arxivTimeoutMs: 40,
    retryDelayMs: 0,
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "slow.pdf", size: buffer.length }),
    fetcher: async () => ({
      ok: true,
      status: 200,
      headers: { get: (name) => name === "content-type" ? "application/pdf" : "" },
      body: {
        getReader: () => ({
          read: async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
            const value = chunks.shift();
            return value ? { done: false, value } : { done: true };
          }
        })
      }
    })
  });
  const result = await service.acquireUrlPdf({ url: "https://arxiv.org/abs/1706.03762" });
  assert.equal(result.ok, true);
  assert.equal(result.pdfRef, "slow.pdf");
});

test("paper acquisition retries transient pdf fetch failures", async () => {
  const calls = [];
  const progressEvents = [];
  const logs = [];
  const service = createPaperAcquisitionService({
    timeoutMs: 50,
    arxivTimeoutMs: 50,
    arxivRetryAttempts: 2,
    retryDelayMs: 0,
    logger: {
      info: (message, meta) => logs.push({ level: "info", message, meta }),
      warn: (message, meta) => logs.push({ level: "warn", message, meta })
    },
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "retry.pdf", size: buffer.length }),
    fetcher: async (url) => {
      calls.push(url);
      if (calls.length === 1) throw new Error("fetch failed: ECONNRESET");
      return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://arxiv.org/abs/1706.03762" }, {
    reportProgress: (event) => progressEvents.push(event)
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(progressEvents.some((event) => event.status === "retrying"), true);
  assert.equal(logs.some((item) => item.level === "warn" && item.meta.status === "retrying"), true);
});

test("paper acquisition falls back to alternate arxiv download hosts", async () => {
  const calls = [];
  const progressEvents = [];
  const service = createPaperAcquisitionService({
    timeoutMs: 50,
    arxivTimeoutMs: 50,
    arxivRetryAttempts: 1,
    retryDelayMs: 0,
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "fallback.pdf", size: buffer.length }),
    fetcher: async (url) => {
      calls.push(url);
      if (new URL(url).hostname === "export.arxiv.org") throw new Error("fetch failed: ECONNRESET");
      return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://arxiv.org/abs/1706.03762" }, {
    reportProgress: (event) => progressEvents.push(event)
  });
  assert.equal(result.ok, true);
  assert.equal(calls[0], "https://export.arxiv.org/pdf/1706.03762");
  assert.equal(calls[1], "https://arxiv.org/pdf/1706.03762.pdf");
  assert.equal(progressEvents.some((event) => event.status === "candidate-failed"), true);
});

test("paper acquisition can prefer curl downloader for arxiv export", async () => {
  const curlCalls = [];
  const fetchCalls = [];
  const service = createPaperAcquisitionService({
    preferCurlForArxiv: true,
    timeoutMs: 50,
    arxivTimeoutMs: 50,
    resolveHostname: async () => ["8.8.8.8"],
    storePdf: async ({ buffer }) => ({ pdfRef: "curl.pdf", size: buffer.length }),
    curlDownload: async (url) => {
      curlCalls.push(url);
      return { ok: true, buffer: PDF, mime: "application/pdf" };
    },
    fetcher: async (url) => {
      fetchCalls.push(url);
      return new Response(PDF, { headers: { "content-type": "application/pdf" } });
    }
  });
  const result = await service.acquireUrlPdf({ url: "https://arxiv.org/abs/1706.03762" });
  assert.equal(result.ok, true);
  assert.deepEqual(curlCalls, ["https://export.arxiv.org/pdf/1706.03762"]);
  assert.deepEqual(fetchCalls, []);
  assert.equal(result.pdfRef, "curl.pdf");
});

test("paper acquisition times out while reading pdf body", async () => {
  const service = createPaperAcquisitionService({
    timeoutMs: 50,
    resolveHostname: async () => ["8.8.8.8"],
    fetcher: async (_url, options = {}) => ({
      ok: true,
      status: 200,
      headers: { get: (name) => name === "content-type" ? "application/pdf" : "" },
      arrayBuffer: () => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      })
    })
  });
  const result = await service.acquireUrlPdf({ url: "https://example.com/paper.pdf" });
  assert.equal(result.ok, false);
  assert.match(result.error, /抓取超时/);
});
