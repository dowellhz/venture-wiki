import { createRequire } from "node:module";
import { app } from "./server/bootstrap.mjs";

const require = createRequire(import.meta.url);
const { createRequestRouter } = require("./server/router.js");
const { createStaticFileHandler } = require("./server/static-files.js");
const { startHttpServer } = require("./server/startup.js");

const staticFileHandler = createStaticFileHandler({
  rootDir: app.rootDir,
  mimeTypes: app.mimeTypes
});

const router = createRequestRouter({
  apiRouter: app.apiRouter,
  logger: app.logger,
  staticFileHandler
});

startHttpServer({
  router,
  port: app.port,
  host: app.host,
  logger: app.logger,
  isAbortError: app.isAbortError,
  onShutdown: app.onShutdown
});
