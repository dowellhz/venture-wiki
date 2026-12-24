const { buildFeishuSummaryMessage } = require("./feishu-summary-message.js");

function createRadarFeishuNotifier({
  fetchImpl = globalThis.fetch,
  findEntryById,
  claimNotification,
  markNotified,
  internalApiHeaders,
  normalizeCompanyKey = (value) => String(value || "").replace(/\s+/g, "").toLowerCase(),
  describeError = (error) => error?.message || String(error)
} = {}) {
  async function notifyFeishuConnections(candidate, ingestResult, config) {
    const entry = await findEntryById(ingestResult.entryId);
    const summaryResult = await broadcastFeishuText(config, buildFeishuSummaryMessage(candidate, ingestResult, entry));
    const pdfResult = entry
      ? await broadcastFeishuEntryPdf(config, entry)
      : { ok: false, total: 0, sent: 0, failed: 0, skipped: 0, error: "没有找到入库后的公司条目，未发送 PDF" };
    const contextResult = entry
      ? await switchFeishuBroadcastContext(config, entry)
      : { ok: false, total: 0, switched: 0, skipped: 0, error: "没有找到入库后的公司条目，未切换飞书上下文" };
    return {
      ok: Boolean(summaryResult.ok && pdfResult.ok),
      total: Math.max(summaryResult.total || 0, pdfResult.total || 0),
      sent: (summaryResult.sent || 0) + (pdfResult.sent || 0),
      failed: (summaryResult.failed || 0) + (pdfResult.failed || 0),
      skipped: Math.max(summaryResult.skipped || 0, pdfResult.skipped || 0),
      results: [
        { message: "summary", ...summaryResult },
        { message: "pdf", ...pdfResult },
        { message: "context", ...contextResult }
      ],
      error: summaryResult.error || pdfResult.error || contextResult.error || ""
    };
  }

  async function notifyRadarJobFeishuOnce(candidate, ingestResult, config) {
    const jobId = String(ingestResult?.jobId || candidate?.autoIngestJobId || "").trim();
    const companyKey = normalizeCompanyKey(
      candidate?.companyName
      || ingestResult?.companyName
      || ingestResult?.entryTitle
      || ""
    );
    const claim = await claimNotification(jobId, companyKey);
    if (!claim.claimed) {
      return { ...skippedFeishuNotifyResult(
        claim.reason === "already-notified" ? "融资雷达飞书通知已发送过，已跳过重复发送。"
          : claim.reason === "delivery-uncertain" ? "融资雷达通知送达不确定，保留防重记录等待核对。" : "融资雷达飞书通知正在发送中，已跳过重复发送。",
        Boolean(claim.alreadyNotified)
      ), deliveryStatus: claim.alreadyNotified ? "notified" : claim.reason === "in-progress" ? "notifying" : "uncertain" };
    }
    const notifyResult = await notifyFeishuConnections(candidate, ingestResult, config).catch((error) => ({
      ok: false,
      total: 0,
      sent: 0,
      failed: 1,
      skipped: 0,
      error: describeError(error)
    }));
    notifyResult.deliveryStatus = notifyResult.ok && notifyResult.sent > 0 && !notifyResult.failed ? "notified" : "uncertain";
    await markNotified(jobId, notifyResult, companyKey, claim.claim);
    return notifyResult;
  }

  async function broadcastFeishuText(config, text) {
    const url = `${config.serverBaseUrl.replace(/\/+$/, "")}/api/feishu-broadcast`;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: internalApiHeaders({ "Content-Type": "application/json; charset=utf-8" }),
      body: JSON.stringify({
        actor: "融资雷达后台",
        text
      })
    });
    if (!response.ok) return { ok: false, total: 0, sent: 0, failed: 1, error: `飞书广播接口 HTTP ${response.status}` };
    const payload = await response.json().catch(() => ({}));
    return normalizeBroadcastPayload(payload);
  }

  async function broadcastFeishuEntryPdf(config, entry) {
    const serverBaseUrl = config.serverBaseUrl.replace(/\/+$/, "");
    const pdfResponse = await fetchImpl(`${serverBaseUrl}/api/entries/pdf?entryId=${encodeURIComponent(entry.id)}`, {
      headers: internalApiHeaders()
    });
    if (!pdfResponse.ok) {
      return { ok: false, total: 0, sent: 0, failed: 1, skipped: 0, error: `PDF 生成接口 HTTP ${pdfResponse.status}` };
    }
    const buffer = Buffer.from(await pdfResponse.arrayBuffer());
    const response = await fetchImpl(`${serverBaseUrl}/api/feishu-broadcast-file`, {
      method: "POST",
      headers: internalApiHeaders({ "Content-Type": "application/json; charset=utf-8" }),
      body: JSON.stringify({
        actor: "融资雷达后台",
        filename: `${safeFeishuFilename(entry.title || "企业详情")}.pdf`,
        mime: "application/pdf",
        dataBase64: buffer.toString("base64")
      })
    });
    if (!response.ok) return { ok: false, total: 0, sent: 0, failed: 1, skipped: 0, error: `飞书附件广播接口 HTTP ${response.status}` };
    const payload = await response.json().catch(() => ({}));
    return normalizeBroadcastPayload(payload);
  }

  async function switchFeishuBroadcastContext(config, entry) {
    const response = await fetchImpl(`${config.serverBaseUrl.replace(/\/+$/, "")}/api/feishu-switch-context`, {
      method: "POST",
      headers: internalApiHeaders({ "Content-Type": "application/json; charset=utf-8" }),
      body: JSON.stringify({
        actor: "融资雷达后台",
        entryId: entry.id,
        companyName: entry.title
      })
    });
    if (!response.ok) return { ok: false, total: 0, switched: 0, skipped: 0, error: `飞书上下文切换接口 HTTP ${response.status}` };
    const payload = await response.json().catch(() => ({}));
    return {
      ok: Boolean(payload.ok),
      total: payload.total || 0,
      switched: payload.switched || 0,
      skipped: payload.skipped || 0,
      results: Array.isArray(payload.results) ? payload.results : [],
      error: payload.error || ""
    };
  }

  return {
    notifyFeishuConnections,
    notifyRadarJobFeishuOnce
  };
}

function normalizeBroadcastPayload(payload = {}) {
  return {
    ok: Boolean(payload.ok),
    total: payload.total || 0,
    sent: payload.sent || 0,
    failed: payload.failed || 0,
    skipped: payload.skipped || 0,
    results: Array.isArray(payload.results) ? payload.results : [],
    error: payload.error || ""
  };
}

function skippedFeishuNotifyResult(reason, alreadyNotified = false) {
  return {
    ok: true,
    total: 0,
    sent: 0,
    failed: 0,
    skipped: 1,
    alreadyNotified,
    error: reason || ""
  };
}

function safeFeishuFilename(value) {
  return String(value || "企业详情")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "企业详情";
}

module.exports = {
  createRadarFeishuNotifier,
  safeFeishuFilename,
  skippedFeishuNotifyResult
};
