const { serveStatic, text } = require("../shared/http-utils.js");
const { isPublicStaticPath } = require("./public-static-path-policy.js");

function createStaticFileHandler({ rootDir, mimeTypes = {} } = {}) {
  if (!rootDir) throw new TypeError("createStaticFileHandler requires rootDir");
  return {
    handle(req, res, url) {
      if (!isPublicStaticPath(url.pathname)) return text(res, 404, "Not found");
      return serveStatic({
        requestPath: url.pathname,
        res,
        rootDir,
        mimeTypes,
        headOnly: req.method === "HEAD",
        cacheKey: url.searchParams.get("v") || "",
        requestHeaders: req.headers || {}
      });
    }
  };
}

module.exports = {
  createStaticFileHandler
};
