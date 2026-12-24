const path = require("node:path");

const PUBLIC_ROOT_FILES = new Set(["index.html", "styles.css"]);
const PUBLIC_DIRECTORY_EXTENSIONS = new Map([
  ["assets", new Set([".gif", ".jpeg", ".jpg", ".png", ".svg", ".webp"])],
  ["frontend", new Set([".css", ".js"])]
]);

function isPublicStaticPath(requestPath) {
  const segments = decodePathSegments(requestPath);
  if (!segments) return false;
  if (!segments.length) return true;
  if (segments.length === 1) return PUBLIC_ROOT_FILES.has(segments[0]);

  const [directory] = segments;
  if (directory === "vendor") {
    return segments.length === 2 && path.posix.extname(segments[1]).toLowerCase() === ".js";
  }
  const extensions = PUBLIC_DIRECTORY_EXTENSIONS.get(directory);
  if (!extensions) return false;
  return extensions.has(path.posix.extname(segments.at(-1)).toLowerCase());
}

function decodePathSegments(requestPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(String(requestPath || "/"));
  } catch {
    return null;
  }
  if (!decoded.startsWith("/") || decoded.includes("\0")) return null;
  const normalized = decoded.replace(/\\/g, "/");
  const segments = normalized.split("/").slice(1);
  if (segments.at(-1) === "") segments.pop();
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.startsWith("."))) {
    return null;
  }
  return segments;
}

module.exports = {
  isPublicStaticPath
};
