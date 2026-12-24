const { spawn } = require("node:child_process");
const path = require("node:path");
const { dedupeRepeatedBlocks } = require("./extraction-text-utils.js");
const { runHtmlFallbackExtraction } = require("./html-fallback-worker-runner.js");
const { extractTitle } = require("./url-utils.js");

const REPO_ROOT = path.join(__dirname, "..");

function createWebContentExtractor({
  pythonPath = path.join(REPO_ROOT, ".venv/bin/python"),
  crawl4aiPythonPath = path.join(REPO_ROOT, ".venv-crawl4ai/bin/python"),
  crawl4aiScript = path.join(REPO_ROOT, "scripts/extract-web-content-crawl4ai.py"),
  crawl4aiBrowserClient = null,
  playwrightPageRenderer = null,
  trafilaturaScript = path.join(REPO_ROOT, "scripts/extract-web-content.py"),
  cleanPublicPageText = (text) => String(text || ""),
  minParsedTextLength = 80,
  maxHtmlChars = 800000,
  htmlFallbackTimeoutMs = 8000,
  extractHtmlFallback = runHtmlFallbackExtraction
} = {}) {
  async function extract(html, { url = "", title = "", signal } = {}) {
    const rawHtml = limitHtmlForExtraction(html, maxHtmlChars);
    const candidates = [];
    try {
      candidates.push(...await extractHtmlFallback({ html: rawHtml, url, title }, { timeoutMs: htmlFallbackTimeoutMs, signal }));
    } catch (error) {
      candidates.push({ ok: false, engine: "readability", error: error.message });
      candidates.push({ ok: false, engine: "html-to-text", error: error.message });
    }
    const readable = candidates.find((item) => (
      item?.ok
      && item.engine === "readability"
      && String(item.text || item.markdown || "").trim().length >= minParsedTextLength
    ));
    if (!readable) {
      candidates.push(await extractWithTrafilatura(rawHtml, { url, signal }));
    }
    const best = selectBestCandidate(candidates, minParsedTextLength);
    const cleaned = cleanPublicPageText(best.text || best.markdown || "");
    return {
      ...best,
      title: best.title || title || extractTitle(rawHtml) || url,
      markdown: best.markdown || cleaned,
      text: cleaned || cleanPublicPageText(best.markdown || ""),
      quality: scoreExtractedText(cleaned || best.text || best.markdown || "", best.engine),
      candidates: candidates.map((item) => ({
        engine: item.engine,
        ok: item.ok,
        length: String(item.text || item.markdown || "").trim().length,
        error: item.error || ""
      }))
    };
  }

  async function extractUrl(url, { title = "", signal, refresh = false } = {}) {
    const candidates = [];
    candidates.push(await extractWithPlaywright(url, { signal }));
    if (!hasReadableCandidate(candidates, minParsedTextLength)) {
      candidates.push(await extractWithCrawl4AI(url, { signal, refresh }));
    }
    const best = selectBestCandidate(candidates, minParsedTextLength);
    const cleaned = cleanPublicPageText(best.text || best.markdown || "");
    return {
      ...best,
      title: best.title || title || url,
      markdown: best.markdown || cleaned,
      text: cleaned || cleanPublicPageText(best.markdown || ""),
      statusCode: best.statusCode ?? null,
      finalUrl: best.finalUrl || best.url || url,
      errorCode: best.errorCode || "",
      infrastructureFailure: Boolean(best.infrastructureFailure),
      fetchBlocked: Boolean(best.fetchBlocked),
      quality: scoreExtractedText(cleaned || best.text || best.markdown || "", best.engine),
      candidates: candidates.map((item) => ({
        engine: item.engine,
        ok: item.ok,
        length: String(item.text || item.markdown || "").trim().length,
        error: item.error || "",
        errorCode: item.errorCode || "",
        infrastructureFailure: Boolean(item.infrastructureFailure)
      }))
    };
  }

  async function extractWithPlaywright(url, { signal } = {}) {
    if (!String(url || "").trim()) return { ok: false, engine: "playwright", error: "missing url" };
    if (!playwrightPageRenderer?.render) {
      return {
        ok: false,
        engine: "playwright",
        error: "Playwright renderer is not configured",
        errorCode: "PLAYWRIGHT_UNAVAILABLE",
        infrastructureFailure: true,
        fetchBlocked: true
      };
    }
    try {
      return await playwrightPageRenderer.render(url, { signal, timeoutMs: 30000 });
    } catch (error) {
      if (signal?.aborted) throw error;
      return {
        ok: false,
        engine: "playwright",
        error: error.message,
        errorCode: "PLAYWRIGHT_RENDER_FAILED",
        infrastructureFailure: true,
        fetchBlocked: true
      };
    }
  }

  async function extractWithCrawl4AI(url, { signal, refresh = false } = {}) {
    if (!String(url || "").trim()) return { ok: false, engine: "crawl4ai", error: "missing url" };
    try {
      const result = crawl4aiBrowserClient?.extract
        ? await crawl4aiBrowserClient.extract(url, {
          signal,
          refresh,
          timeoutMs: 30000
        })
        : await runPythonJson({
          pythonPath: crawl4aiPythonPath,
          scriptPath: crawl4aiScript,
          payload: { url, timeoutMs: 20000 },
          signal,
          timeoutMs: 30000,
          timeoutLabel: "crawl4ai timeout"
        });
      return {
        ok: result.ok === undefined
          ? Boolean(String(result.text || result.markdown || "").trim())
          : Boolean(result.ok),
        engine: result.engine || "crawl4ai",
        title: result.title || "",
        url: result.url || url,
        finalUrl: result.finalUrl || result.url || url,
        statusCode: result.statusCode ?? null,
        markdown: dedupeRepeatedBlocks(result.markdown || ""),
        text: dedupeRepeatedBlocks(result.text || result.markdown || ""),
        error: result.error || ""
      };
    } catch (error) {
      return {
        ok: false,
        engine: "crawl4ai",
        error: error.message,
        errorCode: isInfrastructureExtractionError(error) ? "CRAWL4AI_UNAVAILABLE" : "CRAWL4AI_FAILED",
        infrastructureFailure: isInfrastructureExtractionError(error),
        fetchBlocked: true
      };
    }
  }

  async function extractWithTrafilatura(html, { url, signal } = {}) {
    if (!html.trim()) return { ok: false, engine: "trafilatura", error: "empty html" };
    try {
      const result = await runPythonJson({
        pythonPath,
        scriptPath: trafilaturaScript,
        payload: { html, url },
        signal,
        timeoutMs: 12000,
        timeoutLabel: "trafilatura timeout"
      });
      return {
        ok: Boolean(result.ok),
        engine: result.engine || "trafilatura",
        title: result.title || "",
        markdown: dedupeRepeatedBlocks(result.markdown || ""),
        text: dedupeRepeatedBlocks(result.text || result.markdown || ""),
        metadata: {
          author: result.author || "",
          date: result.date || "",
          sitename: result.sitename || ""
        },
        error: result.error || ""
      };
    } catch (error) {
      return { ok: false, engine: "trafilatura", error: error.message };
    }
  }

  return { extract, extractUrl };
}

function limitHtmlForExtraction(html, maxHtmlChars) {
  const value = String(html || "");
  const limit = Number(maxHtmlChars);
  if (!Number.isFinite(limit) || limit <= 0 || value.length <= limit) return value;
  return value.slice(0, limit);
}

function selectBestCandidate(candidates, minParsedTextLength) {
  const scored = candidates
    .filter((item) => item?.ok)
    .map((item) => ({
      ...item,
      score: scoreExtractedText(item.text || item.markdown || "", item.engine)
    }))
    .sort((a, b) => b.score - a.score);
  const strong = scored.find((item) => String(item.text || item.markdown || "").trim().length >= minParsedTextLength);
  return strong || scored[0] || candidates.find(Boolean) || { ok: false, engine: "none", markdown: "", text: "" };
}

function hasReadableCandidate(candidates = [], minParsedTextLength = 0) {
  return candidates.some((item) => item?.ok
    && String(item.text || item.markdown || "").trim().length >= minParsedTextLength);
}

function isInfrastructureExtractionError(error) {
  return /ENOENT|not configured|runtime is unavailable|spawn .* failed/i.test(String(error?.message || error || ""));
}

function scoreExtractedText(text, engine = "") {
  const value = String(text || "").replace(/\s+/g, " ").trim();
  if (!value) return 0;
  const lengthScore = Math.min(60, Math.floor(value.length / 60));
  const sentenceScore = Math.min(20, (value.match(/[。！？.!?]/g) || []).length * 2);
  const boilerplatePenalty = [
    /首页\s+新闻\s+产品/,
    /登录\s+注册/,
    /责任编辑|相关阅读|推荐阅读/,
    /Copyright|ICP备|隐私政策|用户协议/i,
    /职位\s+经验\s+城市\s+薪资/
  ].reduce((sum, pattern) => sum + (pattern.test(value) ? 12 : 0), 0);
  const engineBonus = engine === "crawl4ai" ? 18 : engine === "trafilatura" ? 15 : engine === "readability" ? 10 : 0;
  return Math.max(0, lengthScore + sentenceScore + engineBonus - boilerplatePenalty);
}

function runPythonJson({ pythonPath, scriptPath, payload, signal, timeoutMs, timeoutLabel = "python extractor timeout" }) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonPath, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      signal
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    let killTimer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      fn(value);
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 1500);
      finish(reject, new Error(timeoutLabel));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      finish(reject, error);
    });
    child.on("close", (code) => {
      if (code !== 0) {
        finish(reject, new Error(stderr.trim() || `trafilatura exited ${code}`));
        return;
      }
      try {
        finish(resolve, JSON.parse(stdout));
      } catch (error) {
        finish(reject, new Error(`invalid trafilatura output: ${error.message}`));
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

module.exports = {
  createWebContentExtractor,
  dedupeRepeatedBlocks,
  limitHtmlForExtraction,
  scoreExtractedText,
  selectBestCandidate
};
