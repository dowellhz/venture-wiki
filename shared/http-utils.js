const { open } = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const zlib = require("node:zlib");
const { readBodyJson } = require("./http-json-body-reader.js");

const gzipAsync = promisify(zlib.gzip);
const COMPRESSIBLE_STATIC_EXTENSIONS = new Set([
  ".css",
  ".html",
  ".js",
  ".json",
  ".mjs",
  ".svg",
  ".txt"
]);

async function serveStatic({ requestPath, res, rootDir, mimeTypes, headOnly = false, cacheKey = "", requestHeaders = {} }) {
  const normalized = path.normalize(decodeURIComponent(requestPath)).replace(/^(\.\.[/\\])+/, "");
  const relativePath = normalized === "/" ? "index.html" : normalized.replace(/^[/\\]/, "");
  const filePath = path.join(rootDir, relativePath);
  if (!filePath.startsWith(rootDir)) return text(res, 403, "Forbidden");
  let file;
  try {
    file = await open(filePath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const info = await file.stat();
    if (!info.isFile()) return text(res, 404, "Not found");
    const ext = path.extname(filePath);
    const headers = {
      ...staticHeaders({ relativePath, cacheKey }),
      "Content-Type": mimeTypes[ext] || "application/octet-stream"
    };
    if (headOnly) {
      res.writeHead(200, {
        ...headers,
        "Content-Length": info.size
      });
      res.end();
      return true;
    }
    const body = await prepareStaticBody({
      body: await file.readFile(),
      ext,
      headers,
      requestHeaders
    });
    res.writeHead(200, {
      ...headers,
      "Content-Length": body.length
    });
    res.end(body);
    return true;
  } catch {
    return text(res, 404, "Not found");
  } finally {
    await file?.close();
  }
}

// Callers opting into compression must await the response before releasing request capacity.
function json(res, payload, status = 200, headers = {}, requestHeaders) {
  const responseHeaders = { ...noStoreHeaders(), ...headers, "Content-Type": "application/json; charset=utf-8" };
  const body = JSON.stringify(payload);
  if (requestHeaders && Buffer.byteLength(body) >= 4096) {
    responseHeaders.Vary = appendVaryHeader(responseHeaders.Vary, "Accept-Encoding");
    if (acceptsGzip(requestHeaders)) return sendGzipJson(res, status, responseHeaders, body);
  }
  res.writeHead(status, responseHeaders);
  res.end(body);
  return true;
}

async function sendGzipJson(res, status, headers, body) {
  const compressed = await gzipAsync(body, { level: zlib.constants.Z_BEST_SPEED });
  res.writeHead(status, { ...headers, "Content-Encoding": "gzip", "Content-Length": compressed.length });
  res.end(compressed);
  return true;
}

function text(res, status, body) {
  res.writeHead(status, { ...noStoreHeaders(), "Content-Type": "text/plain; charset=utf-8" });
  res.end(body);
  return true;
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,HEAD,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Internal-Worker-Token, MCP-Protocol-Version, MCP-Session-Id, Last-Event-ID"
  };
}

function noStoreHeaders() {
  return {
    ...corsHeaders(),
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0, s-maxage=0",
    "Pragma": "no-cache",
    "Expires": "0",
    "Surrogate-Control": "no-store"
  };
}

function staticHeaders({ relativePath = "", cacheKey = "" } = {}) {
  const normalized = String(relativePath || "").replace(/\\/g, "/");
  if (!cacheKey || normalized === "index.html") return noStoreHeaders();
  return {
    ...corsHeaders(),
    "Cache-Control": "public, max-age=31536000, immutable"
  };
}

async function prepareStaticBody({ body, ext, headers, requestHeaders }) {
  if (!shouldGzipStaticBody({ body, ext, requestHeaders })) return body;
  headers["Content-Encoding"] = "gzip";
  headers.Vary = appendVaryHeader(headers.Vary, "Accept-Encoding");
  return gzipAsync(body);
}

function shouldGzipStaticBody({ body, ext, requestHeaders }) {
  if (!COMPRESSIBLE_STATIC_EXTENSIONS.has(ext)) return false;
  if (!body || body.length < 1024) return false;
  return acceptsGzip(requestHeaders);
}

function acceptsGzip(requestHeaders) {
  const value = requestHeaders["accept-encoding"] || requestHeaders["Accept-Encoding"] || "";
  return String(value).split(",").some((item) => {
    const match = /^gzip(?:\s*;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(item.trim());
    return match && (match[1] === undefined || Number(match[1]) > 0);
  });
}

function appendVaryHeader(current, value) {
  const items = String(current || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (!items.some((item) => item.toLowerCase() === value.toLowerCase())) items.push(value);
  return items.join(", ");
}

module.exports = {
  serveStatic,
  readBodyJson,
  json,
  text,
  corsHeaders,
  noStoreHeaders,
  staticHeaders,
  prepareStaticBody
};
