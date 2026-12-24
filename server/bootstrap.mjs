import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), "..");
const require = createRequire(import.meta.url);
const { createServerBootstrapRuntime } = require("./server-bootstrap-runtime.js");

export const app = await createServerBootstrapRuntime({
  rootDir,
  env: process.env
});

export default app;
