const { Result } = require("../shared/result.js");
function createFileRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  documentExtractionService
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/uploads/stage") {
      logApi(req.method, url.pathname);
      return json(res, await stageUploadedFile(await readBodyJson(req)));
    }
    if (req.method === "POST" && url.pathname === "/api/extract-file") {
      logApi(req.method, url.pathname);
      return json(res, await documentExtractionService.extractFile(await readBodyJson(req)));
    }
    return false;
  }

  return { handle };
}

async function stageUploadedFile(payload = {}) {
  const fs = require("node:fs/promises");
  const path = require("node:path");
  const filename = sanitizeUploadFilename(payload.filename || "uploaded-file");
  const buffer = Buffer.from(String(payload.dataBase64 || ""), "base64");
  if (!buffer.length) return Result.fail("文件内容为空");
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const dir = path.join(process.cwd(), "data", "uploads", date);
  await fs.mkdir(dir, { recursive: true });
  const unique = Date.now() + "-" + Math.random().toString(36).slice(2, 8) + "-" + filename;
  const stagedPath = path.join(dir, unique);
  await fs.writeFile(stagedPath, buffer);
  return {
    ok: true,
    filename,
    stagedPath,
    size: buffer.length,
    mime: String(payload.mime || "")
  };
}

function sanitizeUploadFilename(value) {
  const path = require("node:path");
  const name = path.basename(String(value || "uploaded-file")).replace(/[\/\\:*?"<>|]/g, "_").trim();
  return name || "uploaded-file";
}

module.exports = { createFileRoutes, stageUploadedFile, sanitizeUploadFilename };
