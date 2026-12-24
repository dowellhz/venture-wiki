const assert = require("node:assert/strict");
const test = require("node:test");
const { Cache, createCache } = require("../shared/cache.js");

test("cache expires entries by ttl", () => {
  let now = 1000;
  const cache = createCache({ ttlMs: 50, now: () => now, name: "ttl-test" });

  cache.set("a", 1);
  assert.equal(cache.get("a"), 1);

  now = 1050;
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.has("a"), false);
  assert.equal(cache.size, 0);
});

test("cache evicts least recently used entries when maxSize is reached", () => {
  const cache = new Cache({ maxSize: 2 });

  cache.set("a", 1);
  cache.set("b", 2);
  assert.equal(cache.get("a"), 1);
  cache.set("c", 3);

  assert.equal(cache.has("a"), true);
  assert.equal(cache.has("b"), false);
  assert.equal(cache.has("c"), true);
  assert.deepEqual(Array.from(cache.keys()), ["a", "c"]);
});

test("cache exposes map-like iteration over live values", () => {
  const cache = createCache();
  cache.set("a", { value: 1 });
  cache.set("b", { value: 2 });

  assert.deepEqual(Array.from(cache.entries()), [
    ["a", { value: 1 }],
    ["b", { value: 2 }]
  ]);
  assert.deepEqual(Array.from(cache.values()), [{ value: 1 }, { value: 2 }]);
  assert.deepEqual(Array.from(cache), [
    ["a", { value: 1 }],
    ["b", { value: 2 }]
  ]);
});

test("cache invalidates one key or all keys", () => {
  const cache = createCache();
  cache.set("a", 1);
  cache.set("b", 2);

  assert.equal(cache.invalidate("a"), true);
  assert.equal(cache.has("a"), false);
  assert.equal(cache.size, 1);

  assert.equal(cache.invalidate(), true);
  assert.equal(cache.size, 0);
});

test("cache getOrSet memoizes async factory results", async () => {
  const cache = createCache();
  let calls = 0;
  const factory = async () => {
    calls += 1;
    return `value-${calls}`;
  };

  assert.equal(await cache.getOrSet("key", factory), "value-1");
  assert.equal(await cache.getOrSet("key", factory), "value-1");
  assert.equal(calls, 1);
});

test("cache stats include size, limits and hit counters", () => {
  const cache = createCache({ ttlMs: 100, maxSize: 2, name: "stats-test" });
  cache.set("a", 1);
  cache.get("a");
  cache.get("missing");

  assert.deepEqual(cache.stats(), {
    name: "stats-test",
    size: 1,
    ttlMs: 100,
    maxSize: 2,
    hits: 1,
    misses: 1,
    evictions: 0
  });
});
