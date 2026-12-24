"use strict";
const { createAbortError } = require("../storage/jobs/job-abort.js");
function bindHttpRequestCancellation(req, res, parentSignal) {
  const controller = new AbortController();
  const disconnect = () => controller.abort(Object.assign(createAbortError("HTTP 请求已断开"), { code: "HTTP_REQUEST_DISCONNECTED" }));
  const closed = () => { if (!res.writableEnded) disconnect(); };
  req.once?.("aborted", disconnect);
  res.once?.("close", closed);
  if (req.aborted || (res.destroyed && !res.writableEnded)) disconnect();
  return { signal: parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal,
    dispose: () => { req.removeListener?.("aborted", disconnect); res.removeListener?.("close", closed); } };
}
module.exports = { bindHttpRequestCancellation };
