const path = require("node:path");

function createServerPaths(rootDir, env = process.env) {
  const dataDir = env.WIKI_DATA_DIR ? path.resolve(rootDir, env.WIKI_DATA_DIR) : path.join(rootDir, "data");
  return {
    rootDir,
    port: Number(env.PORT || 1234),
    host: env.HOST || "127.0.0.1",
    dataDir,
    stateFile: env.WIKI_STATE_FILE ? path.resolve(rootDir, env.WIKI_STATE_FILE) : path.join(dataDir, "state.json"),
    auditFile: env.WIKI_AUDIT_FILE ? path.resolve(rootDir, env.WIKI_AUDIT_FILE) : path.join(dataDir, "audit-log.jsonl"),
    materialsDir: env.WIKI_MATERIALS_DIR ? path.resolve(rootDir, env.WIKI_MATERIALS_DIR) : path.join(dataDir, "materials"),
    envFile: env.WIKI_ENV_FILE ? path.resolve(rootDir, env.WIKI_ENV_FILE) : path.join(rootDir, ".env")
  };
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml"
};

module.exports = {
  createServerPaths,
  mimeTypes
};
