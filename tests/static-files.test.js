const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");

const { createStaticFileHandler } = require("../server/static-files.js");

test("static file handler keeps shell uncached and caches versioned assets", async () => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "enterprise-wiki-static-"));
  fs.mkdirSync(path.join(rootDir, "frontend"));
  fs.writeFileSync(path.join(rootDir, "index.html"), "<!doctype html>");
  fs.writeFileSync(path.join(rootDir, "frontend", "app.js"), "window.ok=true;".repeat(200));
  fs.writeFileSync(path.join(rootDir, ".env"), "SECRET=do-not-serve");
  const handler = createStaticFileHandler({
    rootDir,
    mimeTypes: { ".html": "text/html", ".js": "text/javascript" }
  });

  const shellRes = createResponse();
  await handler.handle(createRequest("HEAD"), shellRes, new URL("http://localhost/"));
  assert.match(shellRes.headers["Cache-Control"], /no-store/);

  const assetRes = createResponse();
  await handler.handle(createRequest("HEAD"), assetRes, new URL("http://localhost/frontend/app.js?v=1"));
  assert.equal(assetRes.headers["Cache-Control"], "public, max-age=31536000, immutable");
  assert.equal(assetRes.headers.Pragma, undefined);

  const gzipRes = createResponse();
  await handler.handle(createRequest("GET", { "accept-encoding": "br, gzip" }), gzipRes, new URL("http://localhost/frontend/app.js?v=1"));
  assert.equal(gzipRes.headers["Content-Encoding"], "gzip");
  assert.equal(gzipRes.headers.Vary, "Accept-Encoding");
  assert.equal(zlib.gunzipSync(Buffer.from(gzipRes.body, "binary")).toString("utf8"), "window.ok=true;".repeat(200));

  const sensitiveRes = createResponse();
  await handler.handle(createRequest("GET"), sensitiveRes, new URL("http://localhost/.env"));
  assert.equal(sensitiveRes.statusCode, 404);
});

function createRequest(method = "GET", headers = {}) {
  return { method, headers };
}

function createResponse() {
  return {
    body: "",
    headers: {},
    statusCode: 0,
    end(body = "") {
      this.body = Buffer.isBuffer(body) ? body.toString("binary") : String(body || "");
    },
    writeHead(statusCode, headers = {}) {
      this.statusCode = statusCode;
      this.headers = headers;
    }
  };
}
