const { readFile } = require("node:fs/promises");
const path = require("node:path");

function createSourceArchiveService({ readSourceById, text, corsHeaders, mimeTypes }) {
  async function serveSourceArchiveFile(res, { sourceId, file, download = false }) {
    const source = await readSourceById(sourceId);
    if (!source) return text(res, 404, "Source not found");
    const relativeFile = String(file || "").trim();
    if (!relativeFile || path.isAbsolute(relativeFile) || relativeFile.split(/[\\/]/).includes("..")) {
      return text(res, 400, "Invalid archive file");
    }
    const virtualFile = buildVirtualSourceArchiveFile(source, relativeFile);
    if (virtualFile) return sendArchiveBody(res, source, relativeFile, virtualFile, download, corsHeaders);
    if (!source.archivePath) return text(res, 404, "Source archive not found");
    const archiveRoot = path.resolve(source.archivePath);
    const filePath = path.resolve(archiveRoot, relativeFile);
    if (filePath !== archiveRoot && !filePath.startsWith(`${archiveRoot}${path.sep}`)) {
      return text(res, 400, "Invalid archive path");
    }
    try {
      const body = await readFile(filePath);
      const ext = path.extname(filePath);
      return sendArchiveBody(res, source, relativeFile, {
        body,
        contentType: mimeTypes[ext] || (ext === ".json" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8")
      }, download, corsHeaders);
    } catch {
      return text(res, 404, `Archive file not found: ${relativeFile}`);
    }
  }

  return { serveSourceArchiveFile };
}

function sendArchiveBody(res, source, relativeFile, file, download, corsHeaders) {
  res.writeHead(200, {
    ...corsHeaders(),
    "Content-Type": file.contentType,
    ...(download ? { "Content-Disposition": contentDispositionForDownload(source, relativeFile) } : {}),
    "Cache-Control": "no-store"
  });
  return res.end(file.body);
}

function contentDispositionForDownload(source, relativeFile) {
  const fallbackName = `${source.title || source.id || "source"}-${path.basename(relativeFile || "source.txt")}`.replace(/[\/\\:*?"<>|]/g, "_");
  return `attachment; filename*=UTF-8''${encodeURIComponent(fallbackName)}`;
}

function buildVirtualSourceArchiveFile(source, relativeFile) {
  if (relativeFile === "source.json") return jsonFile(source);
  if (relativeFile === "summary.txt") return textFile(source.summary || "");
  if (relativeFile === "parsed.txt") return textFile(source.parsedText || "");
  const pageMatch = relativeFile.match(/^public-pages\/page-(\d{2})\.(txt|json)$/);
  if (!pageMatch) return null;
  const page = source.publicPages?.[Number(pageMatch[1]) - 1];
  if (!page) return null;
  if (pageMatch[2] === "json") return jsonFile(page);
  return textFile([
    page.url ? `URL: ${page.url}` : "",
    page.title ? `Title: ${page.title}` : "",
    page.query ? `Query: ${page.query}` : "",
    page.intent ? `Intent: ${page.intent}` : "",
    page.rawText ? `\n${page.rawText}` : "",
    !page.rawText && page.searchSummary ? `\nSearch summary:\n${page.searchSummary}` : "",
    !page.rawText && page.searchSnippet ? `\nSearch snippet:\n${page.searchSnippet}` : ""
  ].filter(Boolean).join("\n"));
}

function jsonFile(value) {
  return { contentType: "application/json; charset=utf-8", body: `${JSON.stringify(value, null, 2)}\n` };
}

function textFile(value) {
  return { contentType: "text/plain; charset=utf-8", body: `${value}\n` };
}

module.exports = {
  buildVirtualSourceArchiveFile,
  createSourceArchiveService
};
