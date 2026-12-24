"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const {
  createCrawl4AIBrowserClient
} = require("../crawler/crawl4ai-browser-client.js");

test("crawl4ai browser client reuses one persistent Python process for multiple URLs", async () => {
  let spawnCount = 0;
  const spawnImpl = () => {
    spawnCount += 1;
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      child.emit("close", 0, null);
    };
    child.stdin.on("data", (chunk) => {
      for (const line of String(chunk).trim().split("\n")) {
        const request = JSON.parse(line);
        child.stdout.write(`${JSON.stringify({
          id: request.id,
          ok: true,
          result: {
            url: request.url,
            text: `body:${request.url}`,
            markdown: `body:${request.url}`
          }
        })}\n`);
      }
    });
    return child;
  };
  const client = createCrawl4AIBrowserClient({
    pythonPath: "/fake/python",
    scriptPath: "/fake/service.py",
    spawnImpl
  });
  const first = await client.extract("https://example.com/a");
  const second = await client.extract("https://example.com/b");
  assert.equal(spawnCount, 1);
  assert.equal(first.text, "body:https://example.com/a");
  assert.equal(second.text, "body:https://example.com/b");
  assert.deepEqual(client.stats(), { running: true, pending: 0, requests: 2 });
  await client.close();
});

test("stale process close cannot terminate a restarted browser process", async () => {
  let spawnCount = 0;
  const spawnImpl = () => {
    spawnCount += 1;
    const generation = spawnCount;
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      setImmediate(() => child.emit("close", 0, null));
    };
    child.stdin.on("data", (chunk) => {
      if (generation !== 2) return;
      const request = JSON.parse(String(chunk).trim());
      setTimeout(() => child.stdout.write(`${JSON.stringify({
        id: request.id,
        ok: true,
        result: { url: request.url, text: "restarted", markdown: "restarted" }
      })}\n`), 5);
    });
    return child;
  };
  const client = createCrawl4AIBrowserClient({
    pythonPath: "/fake/python",
    scriptPath: "/fake/service.py",
    spawnImpl
  });
  const controller = new AbortController();
  const interrupted = client.extract("https://example.com/blocked", {
    signal: controller.signal
  });
  controller.abort();
  await assert.rejects(interrupted, { name: "AbortError" });

  const restarted = await client.extract("https://example.com/restarted");
  assert.equal(restarted.text, "restarted");
  assert.equal(spawnCount, 2);
  assert.equal(client.stats().running, true);
  await client.close();
});
