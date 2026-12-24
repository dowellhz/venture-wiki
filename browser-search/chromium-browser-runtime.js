"use strict";

const { createAbortError } = require("../shared/retry-core.js");
const { createSearchQueueFullError } = require("./search-engine-error.js");

class ChromiumBrowserRuntime {
  constructor({
    chromium,
    launchOptions = {},
    contextOptions = {},
    maxConcurrentContexts = 2,
    maxQueuedContexts = 20,
    tokenCache = null,
    logger = null
  } = {}) {
    if (!chromium?.launch) throw new TypeError("chromium.launch is required");
    this.chromium = chromium;
    this.launchOptions = launchOptions;
    this.contextOptions = contextOptions;
    this.maxConcurrentContexts = positiveInt(maxConcurrentContexts, 2);
    this.maxQueuedContexts = positiveInt(maxQueuedContexts, 20);
    this.tokenCache = tokenCache;
    this.logger = logger;
    this.browser = null;
    this.launchPromise = null;
    this.activeContexts = 0;
    this.waiters = [];
  }

  async withPage(run, { signal = null, contextOptions = {}, engine = "" } = {}) {
    if (typeof run !== "function") throw new TypeError("run(page) is required");
    const release = await this.acquire(signal);
    let context = null;
    let abort = null;
    try {
      const browser = await this.getBrowser();
      const tokenOptions = contextOptions.storageState ? {} : this.tokenCache?.getContextOptions?.(engine) || {};
      context = await browser.newContext({ ...this.contextOptions, ...tokenOptions, ...contextOptions });
      const page = await context.newPage();
      abort = () => page.close().catch(() => {});
      signal?.addEventListener?.("abort", abort, { once: true });
      throwIfAborted(signal);
      try {
        return await run(page);
      } catch (error) {
        if (signal?.aborted) throw createAbortError();
        throw error;
      }
    } finally {
      if (abort) signal?.removeEventListener?.("abort", abort);
      if (context && engine) {
        const cookies = typeof context.cookies === "function"
          ? await context.cookies().catch(() => [])
          : [];
        this.tokenCache?.capture?.(engine, cookies);
      }
      await context?.close?.().catch((error) => this.logger?.warn?.("Failed to close browser context", error));
      release();
    }
  }

  async getBrowser() {
    if (this.browser?.isConnected?.()) return this.browser;
    if (!this.launchPromise) {
      this.launchPromise = this.chromium.launch(this.launchOptions)
        .then((browser) => {
          this.browser = browser;
          browser.on?.("disconnected", () => {
            if (this.browser === browser) this.browser = null;
          });
          return browser;
        })
        .finally(() => { this.launchPromise = null; });
    }
    return this.launchPromise;
  }

  status() {
    return {
      browserConnected: Boolean(this.browser?.isConnected?.()),
      activeContexts: this.activeContexts,
      queuedRequests: this.waiters.length,
      maxConcurrentContexts: this.maxConcurrentContexts,
      maxQueuedContexts: this.maxQueuedContexts,
      anonymousTokenCache: this.tokenCache?.status?.() || null
    };
  }

  async close() {
    const browser = this.browser || await this.launchPromise;
    this.browser = null;
    await browser?.close?.();
  }

  async acquire(signal) {
    throwIfAborted(signal);
    if (this.activeContexts < this.maxConcurrentContexts) {
      this.activeContexts += 1;
      return once(() => this.release());
    }
    if (this.waiters.length >= this.maxQueuedContexts) throw createSearchQueueFullError();
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, abort: null };
      waiter.abort = () => {
        this.waiters = this.waiters.filter((item) => item !== waiter);
        reject(createAbortError());
      };
      signal?.addEventListener?.("abort", waiter.abort, { once: true });
      this.waiters.push(waiter);
    });
  }

  release() {
    this.activeContexts = Math.max(0, this.activeContexts - 1);
    while (this.waiters.length) {
      const waiter = this.waiters.shift();
      waiter.signal?.removeEventListener?.("abort", waiter.abort);
      if (waiter.signal?.aborted) continue;
      this.activeContexts += 1;
      waiter.resolve(once(() => this.release()));
      break;
    }
  }
}

function createChromiumBrowserRuntime(options = {}) {
  return new ChromiumBrowserRuntime(options);
}

function positiveInt(value, fallback) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function once(fn) {
  let called = false;
  return () => {
    if (called) return;
    called = true;
    fn();
  };
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  throw createAbortError();
}

module.exports = { ChromiumBrowserRuntime, createChromiumBrowserRuntime };
