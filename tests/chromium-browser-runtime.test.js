const assert = require("node:assert/strict");
const test = require("node:test");

const { createChromiumBrowserRuntime } = require("../browser-search/chromium-browser-runtime.js");

test("chromium browser runtime reuses browser and isolates each search context", async () => {
  const calls = [];
  const browser = {
    isConnected: () => true,
    on: () => {},
    newContext: async (options) => {
      calls.push(["context", options]);
      return {
        newPage: async () => ({ id: calls.length }),
        close: async () => calls.push(["close-context"])
      };
    },
    close: async () => calls.push(["close-browser"])
  };
  const runtime = createChromiumBrowserRuntime({
    chromium: { launch: async (options) => { calls.push(["launch", options]); return browser; } },
    launchOptions: { headless: true },
    contextOptions: { locale: "zh-CN" }
  });

  assert.equal(await runtime.withPage((page) => page.id), 2);
  assert.equal(await runtime.withPage((page) => page.id, { contextOptions: { locale: "en-US" } }), 4);
  assert.equal(calls.filter(([name]) => name === "launch").length, 1);
  assert.deepEqual(calls.filter(([name]) => name === "context").map(([, value]) => value.locale), ["zh-CN", "en-US"]);
  assert.equal(runtime.status().activeContexts, 0);
  await runtime.close();
  assert.equal(calls.at(-1)[0], "close-browser");
});

test("chromium browser runtime queues work at the configured context limit", async () => {
  let unblock;
  const gate = new Promise((resolve) => { unblock = resolve; });
  const runtime = createChromiumBrowserRuntime({
    chromium: {
      launch: async () => ({
        isConnected: () => true,
        on: () => {},
        newContext: async () => ({ newPage: async () => ({}), close: async () => {} }),
        close: async () => {}
      })
    },
    maxConcurrentContexts: 1
  });
  const first = runtime.withPage(async () => gate);
  const second = runtime.withPage(async () => "second");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(runtime.status().activeContexts, 1);
  assert.equal(runtime.status().queuedRequests, 1);
  unblock("first");
  assert.deepEqual(await Promise.all([first, second]), ["first", "second"]);
});

test("chromium browser runtime rejects work beyond the bounded queue", async () => {
  let unblock;
  const gate = new Promise((resolve) => { unblock = resolve; });
  const runtime = createChromiumBrowserRuntime({
    chromium: {
      launch: async () => ({
        isConnected: () => true,
        on: () => {},
        newContext: async () => ({ newPage: async () => ({}), close: async () => {} }),
        close: async () => {}
      })
    },
    maxConcurrentContexts: 1,
    maxQueuedContexts: 1
  });
  const first = runtime.withPage(async () => gate);
  const second = runtime.withPage(async () => "second");
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(() => runtime.withPage(async () => "third"), (error) => error.code === "queue_full");
  assert.equal(runtime.status().maxQueuedContexts, 1);
  unblock("first");
  assert.deepEqual(await Promise.all([first, second]), ["first", "second"]);
});

test("chromium browser runtime restores and captures declared anonymous engine state", async () => {
  const contexts = [];
  const captured = [];
  const runtime = createChromiumBrowserRuntime({
    chromium: {
      launch: async () => ({
        isConnected: () => true,
        on: () => {},
        newContext: async (options) => {
          contexts.push(options);
          return {
            newPage: async () => ({}),
            cookies: async () => [{ name: "MUID", value: "next", domain: ".bing.com" }],
            close: async () => {}
          };
        },
        close: async () => {}
      })
    },
    tokenCache: {
      getContextOptions: () => ({ storageState: { cookies: [{ name: "MUID", value: "cached", domain: ".bing.com" }], origins: [] } }),
      capture: (engine, cookies) => captured.push({ engine, cookies })
    }
  });

  await runtime.withPage(async () => "ok", { engine: "bing" });

  assert.equal(contexts[0].storageState.cookies[0].value, "cached");
  assert.equal(captured[0].engine, "bing");
  assert.equal(captured[0].cookies[0].value, "next");
});
