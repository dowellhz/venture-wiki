"use strict";

const LEVELS = ["debug", "info", "warn", "error"];

function createLogger({
  name = "",
  sink = console,
  now = () => new Date().toISOString(),
  level = "info",
  context = {},
  enabled = true
} = {}) {
  const label = String(name || "").trim();
  const target = sink || {};
  const threshold = LEVELS.includes(level) ? LEVELS.indexOf(level) : LEVELS.indexOf("info");

  function shouldWrite(levelName) {
    return enabled && LEVELS.indexOf(levelName) >= threshold;
  }

  function formatMeta(meta) {
    return Object.keys(meta).length ? [JSON.stringify(meta)] : [];
  }

  function write(level, args) {
    if (!shouldWrite(level)) return;
    const method = typeof target[level] === "function" ? level : "log";
    const prefix = label ? `${now()} [${label}]` : now();
    target[method](prefix, ...args, ...formatMeta(context));
  }

  const logger = {
    debug: (...args) => write("debug", args),
    info: (...args) => write("info", args),
    warn: (...args) => write("warn", args),
    error: (...args) => write("error", args),
    child: (next = {}) => createLogger({
      name: next.name || name,
      sink,
      now,
      level,
      enabled,
      context: { ...context, ...(next.context || next) }
    })
  };
  return logger;
}

module.exports = {
  createLogger,
  logger: createLogger()
};
