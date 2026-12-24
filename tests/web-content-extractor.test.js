const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createWebContentExtractor,
  dedupeRepeatedBlocks,
  scoreExtractedText,
  selectBestCandidate
} = require("../crawler/web-content-extractor.js");

test("web content extractor prefers crawl4ai url extraction when available", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "wiki-crawl4ai-test-"));
  const script = path.join(tempDir, "fake-crawl4ai.js");
  fs.writeFileSync(script, [
    "let input = '';",
    "process.stdin.on('data', (chunk) => { input += chunk; });",
    "process.stdin.on('end', () => {",
    "  process.stdout.write(JSON.stringify({ ok: true, engine: 'crawl4ai', title: 'Crawl Title', markdown: '# Crawl Title\\n\\n测试公司由 Crawl4AI 抽取正文。', text: '测试公司由 Crawl4AI 抽取正文。' }));",
    "});"
  ].join("\n"));
  const extractor = createWebContentExtractor({
    crawl4aiPythonPath: process.execPath,
    crawl4aiScript: script,
    cleanPublicPageText: (text) => String(text || "").replace(/\s+/g, " ").trim(),
    minParsedTextLength: 10
  });

  const result = await extractor.extractUrl("https://example.com/news");

  assert.equal(result.engine, "crawl4ai");
  assert.equal(result.title, "Crawl Title");
  assert.match(result.text, /Crawl4AI 抽取正文/);
});

test("web content extractor prefers Playwright and does not require Crawl4AI when browser rendering succeeds", async () => {
  let crawl4aiCalls = 0;
  const extractor = createWebContentExtractor({
    playwrightPageRenderer: {
      render: async () => ({
        ok: true,
        engine: "playwright",
        title: "Acme raises Series A",
        text: "Acme raised a $20M Series A led by Example Ventures.",
        markdown: "Acme raised a $20M Series A led by Example Ventures.",
        finalUrl: "https://example.com/acme"
      })
    },
    crawl4aiBrowserClient: {
      extract: async () => {
        crawl4aiCalls += 1;
        return { ok: false, error: "should not run" };
      }
    },
    minParsedTextLength: 20
  });

  const result = await extractor.extractUrl("https://example.com/acme");

  assert.equal(result.engine, "playwright");
  assert.match(result.text, /\$20M Series A/);
  assert.equal(crawl4aiCalls, 0);
});

test("web content extractor falls back to readability when trafilatura is unavailable", async () => {
  const extractor = createWebContentExtractor({
    pythonPath: "/missing/python",
    cleanPublicPageText: (text) => String(text || "").replace(/\s+/g, " ").trim(),
    minParsedTextLength: 20
  });
  const result = await extractor.extract(`
    <html>
      <head><title>测试公司 - 新闻</title></head>
      <body>
        <nav>首页 产品 登录 注册</nav>
        <article>
          <h1>测试公司完成融资</h1>
          <p>测试公司是一家企业服务公司，主要提供数据平台产品。</p>
          <p>该公司近期完成新一轮融资，用于产品研发和市场拓展。</p>
        </article>
      </body>
    </html>
  `, { url: "https://example.com/news" });

  assert.equal(result.engine, "readability");
  assert.match(result.text, /测试公司是一家企业服务公司/);
  assert.ok(result.quality > 0);
  assert.ok(result.markdown.includes("# 测试公司完成融资") || result.markdown.includes("测试公司完成融资"));
  assert.equal(result.candidates.some((item) => item.engine === "trafilatura"), false);
});

test("candidate selection prefers cleaner extraction over boilerplate-heavy text", () => {
  const best = selectBestCandidate([
    {
      ok: true,
      engine: "html-to-text",
      text: "首页 新闻 产品 登录 注册 Copyright ICP备案 隐私政策 用户协议"
    },
    {
      ok: true,
      engine: "trafilatura",
      text: "测试公司成立于2023年。测试公司主要提供企业知识管理平台。"
    }
  ], 10);
  assert.equal(best.engine, "trafilatura");
  assert.ok(scoreExtractedText(best.text, best.engine) > 0);
});

test("dedupeRepeatedBlocks removes exact duplicated extraction blocks", () => {
  assert.equal(
    dedupeRepeatedBlocks("# 标题\n\n正文第一段。\n\n正文第二段。\n\n正文第一段。"),
    "# 标题\n\n正文第一段。\n\n正文第二段。"
  );
});

test("web content extractor bounds isolated HTML fallback extraction", async () => {
  const calls = [];
  const extractor = createWebContentExtractor({
    pythonPath: "/missing/python",
    htmlFallbackTimeoutMs: 25,
    extractHtmlFallback: async (payload, options) => {
      calls.push({ payload, options });
      throw new Error("html fallback extraction timeout");
    }
  });

  const result = await extractor.extract("<html><body><article>正文</article></body></html>", {
    url: "https://example.com/blocked"
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.timeoutMs, 25);
  assert.equal(result.candidates.some((item) => item.engine === "readability" && /timeout/.test(item.error)), true);
  assert.equal(result.candidates.some((item) => item.engine === "html-to-text" && /timeout/.test(item.error)), true);
});
