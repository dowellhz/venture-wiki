process.argv.push("--runtime-unit=content-worker");
await import("./ingest-worker.mjs");
