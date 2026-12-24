const fs = require("fs");
const path = require("path");

function createFeishuConversationFileStorage({ cwd = process.cwd() } = {}) {
  return {
    deleteJson(relativePath) {
      const filePath = resolvePath(cwd, relativePath);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    },
    readJson(relativePath, fallback = null) {
      const filePath = resolvePath(cwd, relativePath);
      if (!fs.existsSync(filePath)) return fallback;
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    },
    writeJson(relativePath, payload) {
      const filePath = resolvePath(cwd, relativePath);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
    }
  };
}

function resolvePath(cwd, relativePath) {
  return path.join(cwd, relativePath);
}

module.exports = {
  createFeishuConversationFileStorage
};
