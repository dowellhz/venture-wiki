const { randomUUID } = require("node:crypto");

function observeHttpRequest({
  req,
  res,
  logger,
  now = () => Date.now(),
  createRequestId = () => randomUUID()
} = {}) {
  if (!req || !res || typeof res.once !== "function") return null;
  const startedAt = now();
  const requestId = resolveRequestId(req.headers?.["x-request-id"], createRequestId);
  const method = String(req.method || "GET").toUpperCase();
  const pathname = resolveRequestPathname(req.url);
  let responseBytes = 0;
  let completed = false;

  if (typeof res.setHeader === "function" && !res.headersSent) res.setHeader("X-Request-Id", requestId);
  wrapResponseBodyWriter(res, "write", (chunk, encoding) => {
    responseBytes += byteLength(chunk, encoding);
  });
  wrapResponseBodyWriter(res, "end", (chunk, encoding) => {
    responseBytes += byteLength(chunk, encoding);
  });

  const finish = (outcome) => {
    if (completed) return;
    completed = true;
    // Accepted public telemetry is already sampled and logged at its own boundary.
    if (pathname === "/api/client-log") return;
    logger?.info?.("request complete", JSON.stringify({
      requestId,
      method,
      pathname,
      statusCode: Number(res.statusCode || 0),
      durationMs: Math.max(0, now() - startedAt),
      responseBytes,
      outcome
    }));
  };
  res.once("finish", () => finish("finish"));
  res.once("close", () => finish("close"));
  return { requestId };
}

function wrapResponseBodyWriter(res, method, onChunk) {
  const original = res[method];
  if (typeof original !== "function") return;
  res[method] = function observedBodyWriter(chunk, encoding, ...args) {
    if (chunk !== undefined && chunk !== null && typeof chunk !== "function") onChunk(chunk, encoding);
    return original.call(this, chunk, encoding, ...args);
  };
}

function byteLength(chunk, encoding) {
  if (Buffer.isBuffer(chunk)) return chunk.length;
  if (ArrayBuffer.isView(chunk)) return chunk.byteLength;
  return Buffer.byteLength(String(chunk), typeof encoding === "string" ? encoding : "utf8");
}

function resolveRequestId(value, createRequestId) {
  const candidate = String(value || "").trim();
  if (candidate && candidate.length <= 128 && /^[A-Za-z0-9._:-]+$/.test(candidate)) return candidate;
  return String(createRequestId());
}

function resolveRequestPathname(value) {
  try {
    return new URL(String(value || "/"), "http://localhost").pathname;
  } catch {
    return "<invalid>";
  }
}

module.exports = {
  observeHttpRequest
};
