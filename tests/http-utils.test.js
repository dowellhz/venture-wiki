"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const {
  corsHeaders,
  json,
  noStoreHeaders,
  prepareStaticBody,
  readBodyJson,
  serveStatic,
  staticHeaders,
  text
} = require("../shared/http-utils.js");
const { isPublicStaticPath } = require("../server/public-static-path-policy.js");

function response() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; }
  };
}

test("HTTP response helpers apply JSON, text, CORS and no-store headers", () => {
  let res = response();
  assert.equal(json(res, { ok: true }, 201, { "X-Test": "yes" }), true);
  assert.equal(res.status, 201);
  assert.equal(res.headers["Content-Type"], "application/json; charset=utf-8");
  assert.equal(res.headers["X-Test"], "yes");
  assert.equal(JSON.parse(res.body).ok, true);
  res = response();
  assert.equal(text(res, 418, "teapot"), true);
  assert.equal(res.status, 418);
  assert.equal(res.body, "teapot");
  assert.equal(corsHeaders()["Access-Control-Allow-Origin"], "*");
  assert.equal(noStoreHeaders()["Cache-Control"].includes("no-store"), true);
});

test("HTTP body reader handles empty, chunked and invalid JSON", async () => {
  assert.deepEqual(await readBodyJson(Readable.from([])), {});
  assert.deepEqual(await readBodyJson(Readable.from([Buffer.from('{"a":'), Buffer.from("1}")])), { a: 1 });
  await assert.rejects(() => readBodyJson(Readable.from([Buffer.from("invalid")])), { statusCode: 400 });
});

test("static headers distinguish HTML/no-key from immutable assets", () => {
  assert.equal(staticHeaders({ relativePath: "index.html", cacheKey: "v1" })["Cache-Control"].includes("no-store"), true);
  assert.equal(staticHeaders({ relativePath: "assets\\app.js", cacheKey: "v1" })["Cache-Control"], "public, max-age=31536000, immutable");
  assert.equal(staticHeaders()["Cache-Control"].includes("no-store"), true);
});

test("public static policy only exposes browser assets", () => {
  for (const requestPath of [
    "/",
    "/index.html",
    "/styles.css",
    "/assets/site-icon.png",
    "/frontend/app.js",
    "/frontend/styles/layout.css",
    "/vendor/frontend-shell-bundle.js"
  ]) {
    assert.equal(isPublicStaticPath(requestPath), true, requestPath);
  }
  for (const requestPath of [
    "/.env",
    "/.git/HEAD",
    "/package.json",
    "/server.mjs",
    "/data/state.json",
    "/vendor/open_deep_research/.env",
    "/vendor/open_deep_research/app.js",
    "/frontend/.env",
    "/frontend/%2e%2e/server.mjs",
    "/%2eenv",
    "%"
  ]) {
    assert.equal(isPublicStaticPath(requestPath), false, requestPath);
  }
});

test("static body compression validates extension, size and request headers", async () => {
  const small = Buffer.from("small");
  assert.equal(await prepareStaticBody({ body: small, ext: ".js", headers: {}, requestHeaders: { "accept-encoding": "gzip" } }), small);
  const large = Buffer.from("content".repeat(300));
  assert.equal(await prepareStaticBody({ body: large, ext: ".png", headers: {}, requestHeaders: { "accept-encoding": "gzip" } }), large);
  assert.equal(await prepareStaticBody({ body: large, ext: ".js", headers: {}, requestHeaders: {} }), large);
  const headers = { Vary: "Origin, accept-encoding" };
  const compressed = await prepareStaticBody({ body: large, ext: ".json", headers, requestHeaders: { "Accept-Encoding": "br, gzip" } });
  assert.equal(headers["Content-Encoding"], "gzip");
  assert.equal(headers.Vary, "Origin, accept-encoding");
  assert.deepEqual(zlib.gunzipSync(compressed), large);
  const newHeaders = {};
  await prepareStaticBody({ body: large, ext: ".css", headers: newHeaders, requestHeaders: { "accept-encoding": "gzip" } });
  assert.equal(newHeaders.Vary, "Accept-Encoding");
});

test("static serving supports index, HEAD, gzip, binary and missing paths", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-http-"));
  await mkdir(path.join(rootDir, "dir"));
  await writeFile(path.join(rootDir, "index.html"), "<h1>Home</h1>");
  await writeFile(path.join(rootDir, "app.js"), "const value = 1;\n".repeat(200));
  await writeFile(path.join(rootDir, "data.bin"), Buffer.from([1, 2, 3]));
  const mimeTypes = { ".html": "text/html", ".js": "text/javascript" };
  try {
    let res = response();
    assert.equal(await serveStatic({ requestPath: "/", res, rootDir, mimeTypes }), true);
    assert.equal(res.status, 200);
    assert.equal(String(res.body), "<h1>Home</h1>");
    assert.equal(res.headers["Cache-Control"].includes("no-store"), true);

    res = response();
    await serveStatic({ requestPath: "/app.js", res, rootDir, mimeTypes, headOnly: true, cacheKey: "v1" });
    assert.equal(res.body, undefined);
    assert.equal(res.headers["Content-Type"], "text/javascript");
    assert.equal(res.headers["Cache-Control"].includes("immutable"), true);

    res = response();
    await serveStatic({ requestPath: "/app.js", res, rootDir, mimeTypes, cacheKey: "v1", requestHeaders: { "accept-encoding": "gzip" } });
    assert.equal(res.headers["Content-Encoding"], "gzip");
    assert.match(zlib.gunzipSync(res.body).toString(), /const value/);

    res = response();
    await serveStatic({ requestPath: "/data.bin", res, rootDir, mimeTypes });
    assert.equal(res.headers["Content-Type"], "application/octet-stream");
    res = response();
    await serveStatic({ requestPath: "/dir", res, rootDir, mimeTypes });
    assert.equal(res.status, 404);
    res = response();
    await serveStatic({ requestPath: "/missing", res, rootDir, mimeTypes });
    assert.equal(res.status, 404);
    res = response();
    await serveStatic({ requestPath: "%", res, rootDir, mimeTypes }).catch(() => {});
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});
