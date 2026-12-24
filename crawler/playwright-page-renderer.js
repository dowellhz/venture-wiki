"use strict";

const DEFAULT_USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
  + "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function createPlaywrightPageRenderer({
  browserType = null,
  launchOptions = {},
  userAgent = DEFAULT_USER_AGENT,
  locale = "en-US",
  logger = null
} = {}) {
  let browserPromise = null;

  async function render(url, { signal, timeoutMs = 30000 } = {}) {
    if (!browserType?.launch) {
      return unavailableResult(url, "Playwright Chromium runtime is unavailable");
    }
    let context = null;
    try {
      throwIfAborted(signal);
      const browser = await getBrowser();
      context = await browser.newContext({
        userAgent,
        locale,
        viewport: { width: 1365, height: 900 },
        ignoreHTTPSErrors: true
      });
      const page = await context.newPage();
      const abort = () => page.close().catch(() => {});
      signal?.addEventListener?.("abort", abort, { once: true });
      try {
        const response = await page.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: positiveNumber(timeoutMs, 30000)
        });
        await page.waitForLoadState("networkidle", {
          timeout: Math.min(10000, positiveNumber(timeoutMs, 30000))
        }).catch(() => {});
        throwIfAborted(signal);
        const [title, html, text] = await Promise.all([
          page.title().catch(() => ""),
          page.content(),
          extractVisibleText(page)
        ]);
        const finalUrl = page.url() || url;
        const blocked = detectBlockedPage({ title, text, finalUrl });
        if (blocked) {
          return {
            ok: false,
            engine: "playwright",
            url,
            finalUrl,
            title,
            statusCode: response?.status?.() || 0,
            markdown: "",
            text: "",
            error: `browser access blocked: ${blocked}`,
            errorCode: "BROWSER_ACCESS_BLOCKED",
            fetchBlocked: true
          };
        }
        return {
          ok: Boolean(String(text || "").trim()),
          engine: "playwright",
          url,
          finalUrl,
          title,
          statusCode: response?.status?.() || 0,
          html,
          markdown: text,
          text,
          error: text ? "" : "browser rendered an empty page",
          errorCode: text ? "" : "BROWSER_EMPTY_BODY",
          fetchBlocked: !text
        };
      } finally {
        signal?.removeEventListener?.("abort", abort);
      }
    } catch (error) {
      if (signal?.aborted) throw createAbortError();
      if (isBrowserDisconnected(error)) browserPromise = null;
      logger?.warn?.("playwright page rendering failed", {
        url,
        error: error?.message || String(error)
      });
      return {
        ok: false,
        engine: "playwright",
        url,
        finalUrl: url,
        title: "",
        statusCode: 0,
        markdown: "",
        text: "",
        error: error?.message || String(error),
        errorCode: "PLAYWRIGHT_RENDER_FAILED",
        infrastructureFailure: true,
        fetchBlocked: true
      };
    } finally {
      await context?.close?.().catch(() => {});
    }
  }

  async function close() {
    const browser = await browserPromise?.catch(() => null);
    browserPromise = null;
    await browser?.close?.().catch(() => {});
  }

  async function probe() {
    if (!browserType?.launch) return unavailableResult("", "Playwright Chromium runtime is unavailable");
    try {
      await getBrowser();
      return {
        ok: true,
        engine: "playwright",
        error: "",
        errorCode: ""
      };
    } catch (error) {
      return {
        ok: false,
        engine: "playwright",
        error: error?.message || String(error),
        errorCode: "PLAYWRIGHT_UNAVAILABLE",
        infrastructureFailure: true,
        fetchBlocked: true
      };
    }
  }

  async function getBrowser() {
    if (!browserPromise) {
      browserPromise = browserType.launch({
        headless: true,
        args: ["--disable-dev-shm-usage", "--no-sandbox"],
        ...launchOptions
      }).catch((error) => {
        browserPromise = null;
        throw error;
      });
    }
    const browser = await browserPromise;
    if (typeof browser.isConnected === "function" && !browser.isConnected()) {
      browserPromise = null;
      return getBrowser();
    }
    return browser;
  }

  return { close, probe, render };
}

async function extractVisibleText(page) {
  return page.evaluate(() => Array.from(document.body?.innerText?.split(/\n+/) || [])
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n"));
}

function detectBlockedPage({ title = "", text = "", finalUrl = "" } = {}) {
  const value = [title, String(text).slice(0, 2400), finalUrl].join("\n").toLowerCase();
  if (/captcha|verify you are human|unusual traffic|security check|checkpoint|challenge/.test(value)) {
    return "challenge";
  }
  if (/sign in to continue|log in to continue|subscribe to continue/.test(value)) return "login_or_paywall";
  return "";
}

function unavailableResult(url, error) {
  return {
    ok: false,
    engine: "playwright",
    url,
    finalUrl: url,
    title: "",
    statusCode: 0,
    markdown: "",
    text: "",
    error,
    errorCode: "PLAYWRIGHT_UNAVAILABLE",
    infrastructureFailure: true,
    fetchBlocked: true
  };
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw createAbortError();
}

function createAbortError() {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

function isBrowserDisconnected(error) {
  return /browser.*(?:closed|disconnected)|target page.*closed/i.test(String(error?.message || error || ""));
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

module.exports = {
  createPlaywrightPageRenderer,
  detectBlockedPage
};
