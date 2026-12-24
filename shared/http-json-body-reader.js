"use strict";

const MIB = 1024 * 1024;
const defaultBodyBudget = createBodyReadBudget();
const UPLOAD_PATHS = new Set([
  "/api/uploads/stage", "/api/extract-file", "/api/ingest-materials",
  "/api/batch-ingest", "/api/meeting-sums", "/api/feishu-broadcast-file",
  "/api/industry-papers", "/api/industry-prospectuses"
]);

class HttpBodyError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "HttpBodyError";
    this.statusCode = statusCode;
  }
}

function jsonBodyPolicy(req = {}) {
  const pathname = new URL(req.url || "/", "http://localhost").pathname;
  if (pathname === "/api/client-log") return { maxBytes: 8192, timeoutMs: 5000 };
  const upload = UPLOAD_PATHS.has(pathname) || /^\/api\/legal\/collections\/[^/]+\/files$/.test(pathname);
  if (upload) return { maxBytes: 128 * MIB, timeoutMs: 120000 };
  return { maxBytes: 2 * MIB, timeoutMs: 30000 };
}

async function readBodyJson(req, options = {}) {
  const policy = { ...jsonBodyPolicy(req), ...options };
  if (!Number.isSafeInteger(policy.maxBytes) || policy.maxBytes <= 0
    || !Number.isFinite(policy.timeoutMs) || policy.timeoutMs <= 0) {
    throw new TypeError("JSON body limits must be positive");
  }
  const declared = req.headers?.["content-length"];
  if (declared !== undefined && !/^\d+$/.test(String(declared))) throw new HttpBodyError(400, "Invalid Content-Length");
  if (Number(declared) > policy.maxBytes) throw new HttpBodyError(413, "Request body too large");
  if (req.aborted || req.destroyed) throw new HttpBodyError(400, "Request body interrupted");
  const release = (options.bodyBudget || defaultBodyBudget).acquire(policy.maxBytes);
  if (!release) throw new HttpBodyError(503, "Request body capacity exhausted; retry later");
  try {
    const raw = await readBoundedBody(req, policy);
    if (!raw.trim()) return {};
    try { return JSON.parse(raw); }
    catch { throw new HttpBodyError(400, "Invalid JSON body"); }
  } finally { release(); }
}

function createBodyReadBudget({ maxBytes = 256 * MIB, maxReaders = 32 } = {}) {
  if (![maxBytes, maxReaders].every((value) => Number.isSafeInteger(value) && value > 0)) {
    throw new TypeError("Body capacity must be positive integers");
  }
  let reservedBytes = 0;
  let readers = 0;
  return {
    acquire(bytes) {
      if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new TypeError("Invalid body reservation");
      if (readers >= maxReaders || reservedBytes + bytes > maxBytes) return null;
      readers += 1;
      reservedBytes += bytes;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        readers -= 1;
        reservedBytes -= bytes;
      };
    },
    snapshot: () => ({ readers, reservedBytes, maxReaders, maxBytes })
  };
}

function readBoundedBody(req, { maxBytes, timeoutMs, scheduleTimeout = setTimeout, cancelTimeout = clearTimeout }) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let bytes = 0;
    let settled = false;
    const timer = scheduleTimeout(() => finish(new HttpBodyError(408, "Request body timed out")), timeoutMs);
    function finish(error) {
      if (settled) return;
      settled = true;
      cancelTimeout(timer);
      req.removeListener("data", onData);
      req.removeListener("end", onEnd);
      req.removeListener("error", onError);
      req.removeListener("aborted", onInterrupted);
      req.removeListener("close", onInterrupted);
      if (error) {
        req.pause();
        // IncomingMessage may emit ECONNRESET after its aborted event.
        req.once("error", () => {});
        chunks = [];
        reject(error);
      } else {
        resolve(Buffer.concat(chunks, bytes).toString("utf8"));
      }
    }
    function onData(chunk) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > maxBytes) return finish(new HttpBodyError(413, "Request body too large"));
      chunks.push(buffer);
    }
    function onEnd() { finish(); }
    function onError() { finish(new HttpBodyError(400, "Request body interrupted")); }
    function onInterrupted() { finish(new HttpBodyError(400, "Request body interrupted")); }
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onInterrupted);
    req.on("close", onInterrupted);
    req.on("data", onData);
  });
}

module.exports = { HttpBodyError, jsonBodyPolicy, readBodyJson, createBodyReadBudget };
