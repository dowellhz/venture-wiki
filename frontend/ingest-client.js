(function (root, factory) {
  const client = factory();
  if (typeof module === "object" && module.exports) module.exports = client;
  root.WikiIngestClient = client;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function create({ apiBase, apiClient } = {}) {
    async function extractUploadedFile(file) {
      if (!file) throw new Error("文件为空");
      if (!apiBase || !apiClient) {
        if (isBrowserReadableTextFile(file)) {
          return { markdown: await file.text(), engine: "browser-text" };
        }
        throw new Error(`文件「${file.name}」需要后端解析。请通过 http://localhost:4173 打开系统后上传 PDF、Word 或 Office 文件。`);
      }
      const staged = await stageUploadedFile(file, apiClient);
      const payload = await apiClient.postJson("/api/extract-file", {
        filename: file.name,
        mime: file.type || "",
        size: file.size,
        stagedPath: staged.stagedPath
      });
      if (!payload.ok) throw new Error(payload.error || `文件「${file.name}」解析失败`);
      return {
        markdown: payload.markdown || payload.text || "",
        engine: payload.engine || "server-extract",
        assets: Array.isArray(payload.assets) ? payload.assets : [],
        stagedPath: payload.stagedPath || staged.stagedPath
      };
    }

    return { extractUploadedFile };
  }

  async function stageUploadedFile(file, apiClient) {
    const dataBase64 = await fileToBase64(file);
    const payload = await apiClient.postJson("/api/uploads/stage", {
      filename: file.name,
      mime: file.type || "",
      size: file.size,
      dataBase64
    });
    if (!payload.ok) throw new Error(payload.error || `文件「${file.name}」暂存失败`);
    return payload;
  }

  function isBrowserReadableTextFile(file) {
    return file.type.startsWith("text/") || /\.(md|markdown|txt|csv|json)$/i.test(file.name);
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const value = String(reader.result || "");
        resolve(value.includes(",") ? value.split(",").pop() : value);
      };
      reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
  }

  return { create, isBrowserReadableTextFile, fileToBase64, stageUploadedFile };
});
