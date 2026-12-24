"use strict";

const { Result } = require("../shared/result.js");

function createMeetingSumRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  meetingSumRuntime,
  startBackgroundJob,
  runCancelableJob
} = {}) {
  async function handle(req, res, url, { currentUser } = {}) {
    if (req.method === "POST" && url.pathname === "/api/meeting-sums") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const input = {
        ...payload,
        requestedBy: payload.requestedBy || currentUser?.username || ""
      };
      const jobId = payload.jobId || `job_meeting_sum_${Date.now().toString(36)}`;
      const run = (context) => meetingSumRuntime.generate(input, context);
      if (payload.background === true) {
        if (typeof startBackgroundJob !== "function") {
          return json(res, Result.fail("background job service is unavailable", { retryable: true }));
        }
        return json(res, startBackgroundJob(jobId, run, {
          type: "meeting-sum",
          payload: redactedJobPayload(input)
        }));
      }
      return json(res, typeof runCancelableJob === "function"
        ? await runCancelableJob(jobId, run)
        : await run({}));
    }

    const pdfMatch = url.pathname.match(/^\/api\/meeting-sums\/([^/]+)\/pdf$/);
    if (req.method === "GET" && pdfMatch) {
      logApi(req.method, url.pathname);
      const result = await meetingSumRuntime.renderPdf(decodeURIComponent(pdfMatch[1]));
      if (!result?.ok) {
        return json(
          res,
          result || Result.fail("meeting-sum PDF unavailable"),
          result?.unavailable ? 503 : 404
        );
      }
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`,
        "Content-Length": result.buffer.length
      });
      res.end(result.buffer);
      return true;
    }

    const versionsMatch = url.pathname.match(/^\/api\/meeting-sums\/([^/]+)\/versions$/);
    if (req.method === "GET" && versionsMatch) {
      logApi(req.method, url.pathname);
      const versions = await meetingSumRuntime.listVersions(decodeURIComponent(versionsMatch[1]), {
        limit: url.searchParams.get("limit")
      });
      return versions?.ok === false
        ? json(res, versions, versions.unavailable ? 503 : 404)
        : json(res, { ok: true, versions });
    }

    const reportMatch = url.pathname.match(/^\/api\/meeting-sums\/([^/]+)$/);
    if (req.method === "GET" && reportMatch) {
      logApi(req.method, url.pathname);
      const report = await meetingSumRuntime.read(decodeURIComponent(reportMatch[1]));
      if (report?.ok === false) return json(res, report, report.unavailable ? 503 : 404);
      return report
        ? json(res, { ok: true, report })
        : json(res, Result.fail("meeting-sum report not found"), 404);
    }
    return false;
  }

  return { handle };
}

function redactedJobPayload(input = {}) {
  return {
    requestId: input.requestId || "",
    filename: input.filename || input.file?.filename || "",
    companyName: input.companyName || input.requestedCompanyName || "",
    meetingAt: input.meetingAt || "",
    requestedBy: input.requestedBy || "",
    hasInlinePdf: Boolean(input.dataBase64 || input.file?.dataBase64),
    stagedPath: input.stagedPath || input.file?.stagedPath || ""
  };
}

module.exports = {
  createMeetingSumRoutes,
  redactedJobPayload
};
