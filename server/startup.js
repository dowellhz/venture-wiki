const { createServer } = require("node:http");

function startHttpServer({
  router,
  port,
  host = "127.0.0.1",
  logger,
  isAbortError = () => false,
  onShutdown = async () => {}
} = {}) {
  if (typeof router !== "function") throw new TypeError("startHttpServer requires router");
  const server = createServer(router);
  registerProcessErrorHandlers({ logger, isAbortError });
  configureServerEvents(server, { logger });
  server.keepAliveTimeout = 5000;
  server.headersTimeout = 65000;
  const shutdown = createShutdownHandler({ server, logger, onShutdown });
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  server.listen(port, host, () => {
    const displayHost = host === "0.0.0.0" ? "localhost" : host;
    logger?.info?.(`Enterprise Wiki running at http://${displayHost}:${port}`);
    logger?.info?.("Use the web ingest page to upload files or batch import companies.");
  });
  return { server, shutdown };
}

function registerProcessErrorHandlers({ logger, isAbortError }) {
  process.on("uncaughtException", (error) => {
    if (isAbortError(error)) {
      logger?.info?.("ignored AbortError");
      return;
    }
    logger?.error?.("uncaughtException", error?.stack || error?.message || error);
  });
  process.on("unhandledRejection", (reason) => {
    if (isAbortError(reason)) {
      logger?.info?.("ignored AbortError rejection");
      return;
    }
    logger?.error?.("unhandledRejection", reason?.stack || reason?.message || reason);
  });
}

function configureServerEvents(server, { logger }) {
  server.on("clientError", (error, socket) => {
    logger?.error?.("clientError", error?.code || "", error?.message || error);
    if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
  });
  server.on("error", (error) => {
    logger?.error?.("listen/error", error?.stack || error?.message || error);
  });
}

function createShutdownHandler({ server, logger, onShutdown }) {
  let shuttingDown = false;
  return async function shutdown(signalName) {
    if (shuttingDown) return;
    shuttingDown = true;
    const closeServer = new Promise((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 5000).unref?.();
    });
    try {
      await onShutdown(signalName);
      await closeServer;
      logger?.info?.("graceful shutdown complete");
      process.exit(0);
    } catch (error) {
      logger?.error?.("graceful shutdown failed", error?.stack || error?.message || error);
      process.exit(1);
    }
  };
}

module.exports = {
  createShutdownHandler,
  startHttpServer
};
